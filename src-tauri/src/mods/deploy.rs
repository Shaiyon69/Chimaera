//! Builds a profile folder from extracted packages, and points the game's Doorstop shim at it.
//!
//! Layout matches Gale: the profile holds the whole `BepInEx/` tree, and the game folder only gets
//! the loader shim (`winhttp.dll`, `doorstop_config.ini`, ...), whose `target_assembly` names the profile.

use super::thunderstore::Game;
use crate::launch::LaunchCommand;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const PROFILE_FILE: &str = "profile.json";
const DEPLOYED_FILE: &str = ".deployed.json";
const BACKUP_SUFFIX: &str = ".chimaera-backup";

/// One mod in a profile; the list order is the load order (later wins a file conflict).
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: String,
    pub version: String,
    pub enabled: bool,
}

impl Entry {
    pub fn store_name(&self) -> String {
        format!("{}-{}", self.id, self.version)
    }
}

pub fn read_profile(dir: &Path) -> Vec<Entry> {
    let Ok(text) = fs::read_to_string(dir.join(PROFILE_FILE)) else { return Vec::new() };
    let value: Value = serde_json::from_str(&text).unwrap_or_default();
    value["mods"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| Some(Entry { id: m["id"].as_str()?.to_string(), version: m["version"].as_str()?.to_string(), enabled: m["enabled"].as_bool().unwrap_or(true) }))
        .collect()
}

pub fn write_profile(dir: &Path, mods: &[Entry]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let list: Vec<Value> = mods.iter().map(|m| json!({"id": m.id, "version": m.version, "enabled": m.enabled})).collect();
    let text = serde_json::to_string_pretty(&json!({"mods": list})).map_err(|e| e.to_string())?;
    fs::write(dir.join(PROFILE_FILE), text).map_err(|e| e.to_string())
}

/// Extracts a package zip into `dest`, refusing entries that would escape it.
pub fn extract(zip_file: &Path, dest: &Path) -> Result<(), String> {
    if dest.join(".complete").exists() {
        return Ok(());
    }
    let file = fs::File::open(zip_file).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("{}: {e}", zip_file.display()))?;
    let _ = fs::remove_dir_all(dest);
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        // Thunderstore zips made on Windows use backslashes.
        let name = entry.name().replace('\\', "/");
        let Some(rel) = safe_relative(&name) else { continue };
        let out = dest.join(rel);
        if entry.is_dir() || name.ends_with('/') {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut writer = fs::File::create(&out).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut writer).map_err(|e| e.to_string())?;
    }
    fs::write(dest.join(".complete"), "").map_err(|e| e.to_string())
}

fn safe_relative(name: &str) -> Option<PathBuf> {
    let path = Path::new(name);
    let ok = path.components().all(|c| matches!(c, Component::Normal(_)));
    (ok && !name.is_empty()).then(|| path.to_path_buf())
}

/// Where a file from a package goes inside the profile, or None to leave it out.
/// The loader package's root folder maps to the profile root; other packages follow the game's
/// install rules (r2modman's legacy installer): a top folder named like a route goes there, a loose
/// file goes to the route its extension names, everything else under the default route.
pub fn map_file(game: &Game, id: &str, rel: &Path) -> Option<PathBuf> {
    if rel == Path::new(".complete") {
        return None;
    }
    let parts: Vec<String> = rel.components().filter_map(|c| c.as_os_str().to_str().map(str::to_string)).collect();
    if let Some(root) = game.loader_root(id) {
        let first = parts.first()?;
        return (first.eq_ignore_ascii_case(root) && parts.len() > 1).then(|| parts[1..].iter().collect());
    }
    let parts: &[String] = if parts.len() > 1 && parts[0].eq_ignore_ascii_case("BepInEx") { &parts[1..] } else { &parts };
    let under = |rule: &super::thunderstore::Rule, rest: &[String]| -> PathBuf {
        let mut out = PathBuf::from(&rule.route);
        if rule.subdir {
            out.push(id);
        }
        out.extend(rest);
        out
    };
    if parts.len() > 1 {
        if let Some(rule) = game.rules.iter().find(|r| r.route.rsplit('/').next().is_some_and(|last| last.eq_ignore_ascii_case(&parts[0]))) {
            return Some(under(rule, &parts[1..]));
        }
    }
    if parts.len() == 1 {
        let lower = parts[0].to_lowercase();
        // Longest extension first, so `.mm.dll` beats `.dll`.
        let mut by_ext: Vec<(&str, &super::thunderstore::Rule)> = game.rules.iter().flat_map(|r| r.extensions.iter().map(move |e| (e.as_str(), r))).collect();
        by_ext.sort_by_key(|(e, _)| std::cmp::Reverse(e.len()));
        if let Some((_, rule)) = by_ext.into_iter().find(|(e, _)| lower.ends_with(e)) {
            return Some(under(rule, parts));
        }
    }
    let default = game.rules.iter().find(|r| r.default)?;
    Some(under(default, parts))
}

/// Config files are copied once and never replaced: mods and the user edit them in place.
fn is_config(dest: &Path) -> bool {
    let mut parts = dest.components().filter_map(|c| c.as_os_str().to_str());
    parts.next().is_some_and(|p| p.eq_ignore_ascii_case("BepInEx")) && parts.next().is_some_and(|p| p.eq_ignore_ascii_case("config"))
}

fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        for entry in fs::read_dir(&d).into_iter().flatten().flatten() {
            let path = entry.path();
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(path),
                Ok(_) => out.extend(path.strip_prefix(dir).ok().map(Path::to_path_buf)),
                Err(_) => {}
            }
        }
    }
    out.sort();
    out
}

/// Hardlinks when store and profile share a drive, else copies.
fn link_or_copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if to.symlink_metadata().is_ok() {
        fs::remove_file(to)?;
    }
    fs::hard_link(from, to).or_else(|_| fs::copy(from, to).map(|_| ()))
}

/// Result of a deploy: for each mod id, the other mods whose files it replaced or lost to.
pub type Conflicts = BTreeMap<String, Vec<String>>;

/// Rebuilds the profile's linked files from the store. Files a previous deploy placed are removed
/// first; configs and anything else a mod or the user created are left alone.
pub fn deploy(profile: &Path, store: &Path, game: &Game, mods: &[Entry]) -> Result<Conflicts, String> {
    fs::create_dir_all(profile).map_err(|e| e.to_string())?;
    let previous: Vec<String> = fs::read_to_string(profile.join(DEPLOYED_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["files"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(str::to_string)).collect()))
        .unwrap_or_default();
    for rel in &previous {
        let Some(rel) = safe_relative(rel) else { continue };
        let path = profile.join(&rel);
        if path.symlink_metadata().is_ok() {
            fs::remove_file(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        }
        // Drop folders left empty, up to the profile root.
        let mut dir = path.parent();
        while let Some(d) = dir.filter(|d| *d != profile) {
            if fs::remove_dir(d).is_err() {
                break;
            }
            dir = d.parent();
        }
    }

    let mut owner: BTreeMap<PathBuf, (String, PathBuf)> = BTreeMap::new();
    let mut conflicts: Conflicts = BTreeMap::new();
    for entry in mods.iter().filter(|m| m.enabled) {
        let source = store.join(entry.store_name());
        for rel in files_under(&source) {
            let Some(dest) = map_file(game, &entry.id, &rel) else { continue };
            if is_config(&dest) {
                let target = profile.join(&dest);
                if !target.exists() {
                    if let Some(parent) = target.parent() {
                        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                    }
                    fs::copy(source.join(&rel), &target).map_err(|e| e.to_string())?;
                }
                continue;
            }
            if let Some((prior, _)) = owner.insert(dest, (entry.id.clone(), source.join(&rel))) {
                if prior != entry.id {
                    push_unique(conflicts.entry(entry.id.clone()).or_default(), &prior);
                    push_unique(conflicts.entry(prior).or_default(), &entry.id);
                }
            }
        }
    }
    let mut placed = Vec::new();
    for (dest, (_, from)) in &owner {
        link_or_copy(from, &profile.join(dest)).map_err(|e| format!("{}: {e}", dest.display()))?;
        placed.push(dest.to_string_lossy().replace('\\', "/"));
    }
    let record = json!({"files": placed, "conflicts": conflicts});
    fs::write(profile.join(DEPLOYED_FILE), record.to_string()).map_err(|e| e.to_string())?;
    Ok(conflicts)
}

fn push_unique(list: &mut Vec<String>, id: &str) {
    if !list.iter().any(|x| x == id) {
        list.push(id.to_string());
    }
}

pub fn read_conflicts(profile: &Path) -> Conflicts {
    fs::read_to_string(profile.join(DEPLOYED_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| serde_json::from_value(v["conflicts"].clone()).ok())
        .unwrap_or_default()
}

/// Top-level profile entries that belong next to the game exe (the Doorstop shim).
fn shim_entries(profile: &Path) -> Vec<PathBuf> {
    let skip: HashSet<&str> = ["BepInEx", PROFILE_FILE, DEPLOYED_FILE].into();
    let mut list: Vec<PathBuf> = fs::read_dir(profile)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_str().is_some_and(|n| !skip.contains(n)))
        .map(|e| e.path())
        .collect();
    list.sort();
    list
}

fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    if from.is_dir() {
        fs::create_dir_all(to)?;
        for entry in fs::read_dir(from)?.flatten() {
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        // New file then rename: a DLL the game has mapped keeps its old inode instead of being truncated.
        let part = to.with_file_name(format!("{}.chimaera-part", to.file_name().and_then(|n| n.to_str()).unwrap_or("file")));
        fs::copy(from, &part)?;
        fs::rename(&part, to)
    }
}

/// The Doorstop config's value for `key` in its main section, if set.
pub fn ini_get(text: &str, keys: &[&str]) -> Option<String> {
    text.lines().find_map(|line| {
        let (k, v) = line.split_once('=')?;
        keys.iter().any(|key| k.trim().eq_ignore_ascii_case(key)).then(|| v.trim().to_string())
    })
}

/// Sets keys in a Doorstop config, keeping comments and everything else. Doorstop 4 uses
/// `[General] enabled / target_assembly`, Doorstop 3 `[UnityDoorstop] enabled / targetAssembly`.
pub fn ini_set(text: &str, values: &[(&[&str], &str)]) -> String {
    let mut done = vec![false; values.len()];
    let mut out: Vec<String> = text
        .lines()
        .map(|line| {
            if let Some((k, _)) = line.split_once('=') {
                if let Some(i) = values.iter().position(|(keys, _)| keys.iter().any(|key| k.trim().eq_ignore_ascii_case(key))) {
                    done[i] = true;
                    return format!("{}={}", k.trim(), values[i].1);
                }
            }
            line.to_string()
        })
        .collect();
    let section = out.iter().position(|l| {
        let l = l.trim();
        l.eq_ignore_ascii_case("[General]") || l.eq_ignore_ascii_case("[UnityDoorstop]")
    });
    let mut at = section.map_or(0, |i| i + 1);
    if section.is_none() {
        out.insert(0, "[General]".into());
        at = 1;
    }
    for (i, (keys, value)) in values.iter().enumerate() {
        if !done[i] {
            out.insert(at, format!("{}={value}", keys[0]));
            at += 1;
        }
    }
    out.join("\n") + "\n"
}

const ENABLED: &[&str] = &["enabled"];
const TARGET: &[&str] = &["target_assembly", "targetAssembly"];

/// How the game process sees a host path: Proton maps `/` to `Z:\`.
pub fn game_path(path: &Path, proton: bool) -> String {
    let text = path.to_string_lossy();
    if proton { format!("Z:{}", text.replace('/', "\\")) } else { text.into_owned() }
}

/// The profile's preloader, from the loader pack's own relative `target_assembly`.
fn preloader(profile: &Path) -> Result<PathBuf, String> {
    let text = fs::read_to_string(profile.join("doorstop_config.ini")).map_err(|_| "No mod loader in this profile yet. Install a mod first.")?;
    let rel = ini_get(&text, TARGET).filter(|t| !t.is_empty()).ok_or("The loader's doorstop_config.ini has no target_assembly")?;
    let rel = rel.replace('\\', "/");
    let rel = safe_relative(&rel).ok_or("Unexpected target_assembly in the loader config")?;
    Ok(profile.join(rel))
}

/// Copies the shim into the game folder and points it at this profile. The game folder's own
/// `doorstop_config.ini` is backed up once (`.chimaera-backup`) before the first change.
pub fn activate(profile: &Path, game_dir: &Path, proton: bool) -> Result<(), String> {
    let target = preloader(profile)?;
    if !target.exists() {
        return Err(format!("Loader file missing: {}", target.display()));
    }
    let ini = game_dir.join("doorstop_config.ini");
    let backup = game_dir.join(format!("doorstop_config.ini{BACKUP_SUFFIX}"));
    if ini.exists() && !backup.exists() {
        fs::copy(&ini, &backup).map_err(|e| e.to_string())?;
    }
    for entry in shim_entries(profile) {
        let name = entry.file_name().ok_or("bad shim entry")?;
        copy_tree(&entry, &game_dir.join(name)).map_err(|e| format!("{}: {e}", entry.display()))?;
    }
    let text = fs::read_to_string(&ini).map_err(|e| e.to_string())?;
    let target = game_path(&target, proton);
    fs::write(&ini, ini_set(&text, &[(ENABLED, "true"), (TARGET, &target)])).map_err(|e| e.to_string())
}

/// Wine loads its own `winhttp` unless told to take the shim next to the exe.
const SHIM_OVERRIDE: &str = "winhttp=n,b";

/// Lets the Doorstop shim load when Chimaera itself starts this Windows game through Proton or Wine.
pub fn add_launch_needs(launch: &mut LaunchCommand, exe: &Path) {
    let windows_exe = exe.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe"));
    let shimmed = exe.parent().is_some_and(|dir| dir.join("winhttp.dll").is_file() && dir.join("doorstop_config.ini").is_file());
    if cfg!(windows) || !windows_exe || !shimmed {
        return;
    }
    match launch.env.iter_mut().find(|(k, _)| k == "WINEDLLOVERRIDES") {
        Some((_, value)) if value.contains("winhttp") => {}
        Some((_, value)) if !value.is_empty() => value.push_str(&format!(";{SHIM_OVERRIDE}")),
        Some((_, value)) => *value = SHIM_OVERRIDE.into(),
        None => launch.env.push(("WINEDLLOVERRIDES".into(), SHIM_OVERRIDE.into())),
    }
}

/// The same for a Steam install, which starts through Steam and its launch options.
pub fn steam_launch_line() -> String {
    format!("WINEDLLOVERRIDES=\"{SHIM_OVERRIDE}\" %command%")
}

/// "Disable all": the shim stays, Doorstop just stops loading mods.
pub fn disable(game_dir: &Path) -> Result<(), String> {
    let ini = game_dir.join("doorstop_config.ini");
    let Ok(text) = fs::read_to_string(&ini) else { return Ok(()) };
    fs::write(&ini, ini_set(&text, &[(ENABLED, "false")])).map_err(|e| e.to_string())
}

/// "chimaera" when the game folder loads this profile, "disabled" when Doorstop is off,
/// "other" when another manager (Gale) owns it, "none" with no shim at all.
pub fn status(profile: &Path, game_dir: &Path, proton: bool) -> &'static str {
    let Ok(text) = fs::read_to_string(game_dir.join("doorstop_config.ini")) else { return "none" };
    if ini_get(&text, ENABLED).is_some_and(|v| v.eq_ignore_ascii_case("false")) {
        return "disabled";
    }
    let ours = preloader(profile).ok().map(|t| game_path(&t, proton));
    match (ini_get(&text, TARGET), ours) {
        (Some(t), Some(ours)) if t == ours => "chimaera",
        _ => "other",
    }
}

#[cfg(test)]
mod tests {
    use super::super::thunderstore::Rule;
    use super::*;

    fn game() -> Game {
        let rule = |route: &str, ext: &[&str], subdir: bool, default: bool| Rule { route: route.into(), extensions: ext.iter().map(|e| e.to_string()).collect(), subdir, default };
        Game {
            community: "valheim".into(),
            name: "Valheim".into(),
            package_index: String::new(),
            rules: vec![
                rule("BepInEx/plugins", &[".dll"], true, true),
                rule("BepInEx/patchers", &[], true, false),
                rule("BepInEx/monomod", &[".mm.dll"], true, false),
                rule("BepInEx/config", &[], false, false),
            ],
            loaders: vec![("denikson-BepInExPack_Valheim".into(), "BepInExPack_Valheim".into())],
        }
    }

    fn m(rel: &str, id: &str) -> Option<String> {
        map_file(&game(), id, Path::new(rel)).map(|p| p.to_string_lossy().replace('\\', "/"))
    }

    #[test]
    fn maps_files_like_r2modman() {
        assert_eq!(m("Seasons.dll", "shudnal-Seasons").unwrap(), "BepInEx/plugins/shudnal-Seasons/Seasons.dll");
        assert_eq!(m("README.md", "shudnal-Seasons").unwrap(), "BepInEx/plugins/shudnal-Seasons/README.md");
        assert_eq!(m("plugins/sub/A.dll", "a-B").unwrap(), "BepInEx/plugins/a-B/sub/A.dll");
        assert_eq!(m("BepInEx/patchers/P.dll", "a-B").unwrap(), "BepInEx/patchers/a-B/P.dll");
        assert_eq!(m("config/a.cfg", "a-B").unwrap(), "BepInEx/config/a.cfg");
        assert_eq!(m("Fix.mm.dll", "a-B").unwrap(), "BepInEx/monomod/a-B/Fix.mm.dll");
        assert_eq!(m("assets/x.png", "a-B").unwrap(), "BepInEx/plugins/a-B/assets/x.png");
        assert_eq!(m("BepInExPack_Valheim/BepInEx/core/BepInEx.dll", "denikson-BepInExPack_Valheim").unwrap(), "BepInEx/core/BepInEx.dll");
        assert_eq!(m("BepInExPack_Valheim/winhttp.dll", "denikson-BepInExPack_Valheim").unwrap(), "winhttp.dll");
        assert_eq!(m("icon.png", "denikson-BepInExPack_Valheim"), None, "loader files outside its root folder are left out");
        assert_eq!(m(".complete", "a-B"), None);
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("chimaera-mods-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entry(id: &str, enabled: bool) -> Entry {
        Entry { id: id.into(), version: "1.0.0".into(), enabled }
    }

    #[test]
    fn deploys_links_reports_conflicts_and_keeps_configs() {
        let root = temp("deploy");
        let (store, profile) = (root.join("store"), root.join("profile"));
        write(&store.join("denikson-BepInExPack_Valheim-1.0.0/BepInExPack_Valheim/BepInEx/core/BepInEx.Preloader.dll"), "pre");
        write(&store.join("denikson-BepInExPack_Valheim-1.0.0/BepInExPack_Valheim/BepInEx/config/BepInEx.cfg"), "default");
        write(&store.join("a-A-1.0.0/plugins/shared.txt"), "from A");
        write(&store.join("a-A-1.0.0/A.dll"), "A");
        write(&store.join("b-B-1.0.0/BepInEx/config/shared.cfg"), "B cfg");
        write(&store.join("b-B-1.0.0/B.dll"), "B");
        write(&store.join("c-C-1.0.0/patchers/x.dll"), "C1");
        write(&store.join("d-D-1.0.0/patchers/x.dll"), "D wins");
        // Subdir routes never collide; a shared route without subdirs does.
        write(&store.join("e-E-1.0.0/BepInEx/core/extra.dll"), "E1");
        write(&store.join("f-F-1.0.0/BepInEx/core/extra.dll"), "F wins");

        let mut mods = vec![entry("denikson-BepInExPack_Valheim", true), entry("a-A", true), entry("b-B", true), entry("e-E", true), entry("f-F", true), entry("c-C", false)];
        let mut g = game();
        g.rules.push(Rule { route: "BepInEx/core".into(), extensions: vec![], subdir: false, default: false });
        let conflicts = deploy(&profile, &store, &g, &mods).unwrap();
        assert_eq!(fs::read_to_string(profile.join("BepInEx/core/BepInEx.Preloader.dll")).unwrap(), "pre");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/plugins/a-A/shared.txt")).unwrap(), "from A");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/config/shared.cfg")).unwrap(), "B cfg");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/core/extra.dll")).unwrap(), "F wins", "later mod wins");
        assert_eq!(conflicts.get("e-E").unwrap(), &["f-F".to_string()]);
        assert_eq!(conflicts.get("f-F").unwrap(), &["e-E".to_string()]);
        assert!(!profile.join("BepInEx/patchers/c-C").exists(), "disabled mods are not deployed");
        assert_eq!(read_conflicts(&profile), conflicts);

        // A config the game rewrote survives a redeploy; removed mods leave nothing behind.
        fs::write(profile.join("BepInEx/config/BepInEx.cfg"), "edited").unwrap();
        fs::write(profile.join("BepInEx/config/runtime.cfg"), "made by a mod").unwrap();
        mods.retain(|m| m.id != "a-A" && m.id != "e-E");
        mods.push(entry("d-D", true));
        let conflicts = deploy(&profile, &store, &g, &mods).unwrap();
        assert!(conflicts.is_empty());
        assert!(!profile.join("BepInEx/plugins/a-A").exists(), "an emptied mod folder is removed");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/config/BepInEx.cfg")).unwrap(), "edited");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/config/runtime.cfg")).unwrap(), "made by a mod");
        assert_eq!(fs::read_to_string(profile.join("BepInEx/patchers/d-D/x.dll")).unwrap(), "D wins");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn extracts_zips_without_escaping() {
        let root = temp("zip");
        let zip_path = root.join("p.zip");
        {
            use std::io::Write;
            let mut w = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
            let options = zip::write::SimpleFileOptions::default();
            w.start_file("ok\\inner.txt", options).unwrap();
            w.write_all(b"in").unwrap();
            w.start_file("../evil.txt", options).unwrap();
            w.write_all(b"x").unwrap();
            w.finish().unwrap();
        }
        let dest = root.join("out");
        extract(&zip_path, &dest).unwrap();
        assert_eq!(fs::read_to_string(dest.join("ok/inner.txt")).unwrap(), "in");
        assert!(!root.join("evil.txt").exists());
        assert!(dest.join(".complete").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn edits_doorstop_configs_in_place() {
        let v4 = "# comment\n[General]\nenabled = true\ntarget_assembly=BepInEx\\core\\BepInEx.Preloader.dll\nredirect_output_log = false\n";
        let out = ini_set(v4, &[(ENABLED, "true"), (TARGET, "Z:\\p\\BepInEx\\core\\BepInEx.Preloader.dll")]);
        assert!(out.starts_with("# comment\n[General]\nenabled=true\ntarget_assembly=Z:\\p\\"));
        assert!(out.contains("redirect_output_log = false"));
        let v3 = "[UnityDoorstop]\nenabled=true\ntargetAssembly=BepInEx\\core\\BepInEx.Preloader.dll\n";
        assert_eq!(ini_get(&ini_set(v3, &[(TARGET, "X")]), TARGET).unwrap(), "X");
        assert_eq!(ini_set("", &[(ENABLED, "false")]), "[General]\nenabled=false\n");
        assert_eq!(game_path(Path::new("/home/u/p.dll"), true), "Z:\\home\\u\\p.dll");
    }

    #[cfg(not(windows))]
    #[test]
    fn launch_loads_the_shim_only_where_there_is_one() {
        let dir = temp("launch-needs");
        let exe = dir.join("Game.exe");
        let env = |exe: &Path, set: Option<&str>| {
            let mut launch = LaunchCommand { command: "x".into(), args: vec![], env: set.map(|v| ("WINEDLLOVERRIDES".to_string(), v.to_string())).into_iter().collect() };
            add_launch_needs(&mut launch, exe);
            launch.env.pop().map(|(_, v)| v)
        };
        assert_eq!(env(&exe, None), None);
        write(&dir.join("winhttp.dll"), "shim");
        write(&dir.join("doorstop_config.ini"), "");
        assert_eq!(env(&exe, None).as_deref(), Some("winhttp=n,b"));
        assert_eq!(env(&exe, Some("dxgi=n")).as_deref(), Some("dxgi=n;winhttp=n,b"));
        assert_eq!(env(&exe, Some("winhttp=n")).as_deref(), Some("winhttp=n"));
        assert_eq!(env(&dir.join("Game.x86_64"), None), None);
    }

    #[test]
    fn activates_disables_and_reports_status() {
        let root = temp("activate");
        let (profile, game_dir) = (root.join("profile"), root.join("game"));
        write(&profile.join("doorstop_config.ini"), "[General]\nenabled = true\ntarget_assembly=BepInEx\\core\\BepInEx.Preloader.dll\n");
        write(&profile.join("winhttp.dll"), "shim");
        write(&profile.join("doorstop_libs/libdoorstop_x64.so"), "so");
        write(&profile.join("BepInEx/core/BepInEx.Preloader.dll"), "pre");
        write(&profile.join(PROFILE_FILE), "{}");
        write(&game_dir.join("doorstop_config.ini"), "[General]\nenabled = true\ntarget_assembly=Gale\n");
        assert_eq!(status(&profile, &game_dir, true), "other");

        activate(&profile, &game_dir, true).unwrap();
        assert_eq!(fs::read_to_string(game_dir.join("winhttp.dll")).unwrap(), "shim");
        assert!(game_dir.join("doorstop_libs/libdoorstop_x64.so").exists());
        assert!(!game_dir.join("BepInEx").exists() && !game_dir.join(PROFILE_FILE).exists());
        assert!(fs::read_to_string(game_dir.join("doorstop_config.ini.chimaera-backup")).unwrap().contains("Gale"));
        assert_eq!(status(&profile, &game_dir, true), "chimaera");
        assert_eq!(status(&profile, &game_dir, false), "other", "the path form must match the platform");

        // The backup keeps the very first config, not Chimaera's own.
        activate(&profile, &game_dir, true).unwrap();
        assert!(fs::read_to_string(game_dir.join("doorstop_config.ini.chimaera-backup")).unwrap().contains("Gale"));

        disable(&game_dir).unwrap();
        assert_eq!(status(&profile, &game_dir, true), "disabled");
        assert_eq!(status(&profile, &root.join("nowhere"), true), "none");
        assert!(activate(&root.join("empty"), &game_dir, true).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn profile_file_round_trips() {
        let root = temp("profile");
        let mods = vec![entry("a-A", true), entry("b-B", false)];
        write_profile(&root, &mods).unwrap();
        assert_eq!(read_profile(&root), mods);
        assert!(read_profile(&root.join("none")).is_empty());
        let _ = fs::remove_dir_all(root);
    }
}
