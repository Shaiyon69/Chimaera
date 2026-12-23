//! Mods that live inside the game folder (Nexus games): where an archive's files go, and a tracked
//! deploy that can always be undone. Spec: `.scratch/nexus-mods/spec.md` (Cyberpunk, Stardew, generic).
//!
//! The store keeps each mod already laid out game-relative (`store/nexus-<domain>/<id>-<version>/`).
//! Deploy links those files into the game folder and records each one in the profile's
//! `deployed.json`; a game file it would replace is moved to the profile's `backup/` first and put
//! back on undeploy. Files Chimaera did not place are never deleted.

use super::deploy::{Conflicts, Entry};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

const MANIFEST: &str = "deployed.json";
const BACKUP_DIR: &str = "backup";

/// Cyberpunk's top folders: an archive is rooted where one of these appears.
const CYBERPUNK_ROOTS: [&str; 7] = ["archive", "r6", "red4ext", "bin", "engine", "mods", "tools"];

/// Every regular file under `dir`, relative to it. Symlinks are skipped so an archive cannot point
/// a deploy outside the store.
fn files(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        for entry in fs::read_dir(&current).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_file() {
                if let Ok(rel) = entry.path().strip_prefix(dir) {
                    out.push(rel.to_path_buf());
                }
            }
        }
    }
    out.sort();
    out
}

fn child_names(dir: &Path) -> Vec<String> {
    fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str().map(str::to_lowercase)).collect()
}

/// Skips one wrapper folder (an archive holding a single folder and nothing else). Only one level:
/// deeper single folders (`data/`) are usually where the game wants the files.
fn unwrap(dir: PathBuf) -> PathBuf {
    let entries: Vec<_> = fs::read_dir(&dir).into_iter().flatten().flatten().collect();
    match entries.as_slice() {
        [only] if only.file_type().is_ok_and(|t| t.is_dir()) => only.path(),
        _ => dir,
    }
}

/// The shallowest folder (breadth first, 5 levels) for which `is_root` holds.
fn find_root(top: &Path, is_root: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let mut level = vec![top.to_path_buf()];
    for _ in 0..5 {
        if let Some(found) = level.iter().find(|d| is_root(d)) {
            return Some(found.clone());
        }
        level = level.iter().flat_map(|d| fs::read_dir(d).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path())).collect();
    }
    None
}

fn has_bepinex_folder(dir: &Path) -> bool {
    fs::read_dir(dir).into_iter().flatten().flatten().any(|e| e.file_name().eq_ignore_ascii_case("BepInEx") && e.file_type().is_ok_and(|t| t.is_dir()))
}

/// BepInEx's own folder names in their real letter case: on Linux `bepinex/Plugins` would become a
/// second folder beside the loader's `BepInEx/plugins`.
fn bepinex_case(rel: &Path) -> PathBuf {
    let mut parts: Vec<_> = rel.iter().map(|p| p.to_owned()).collect();
    if parts.len() > 1 && parts[0].eq_ignore_ascii_case("BepInEx") {
        parts[0] = "BepInEx".into();
        if parts.len() > 2 {
            if let Some(name) = ["plugins", "patchers", "config", "core"].iter().find(|n| parts[1].eq_ignore_ascii_case(n)) {
                parts[1] = name.into();
            }
        }
    }
    parts.iter().collect()
}

/// Where each extracted file goes in the game folder: `(file in extracted, game-relative path)`.
/// `bepinex`: the game folder has the BepInEx loader. Errors name what the user must do when no rule fits.
pub fn plan(domain: &str, extracted: &Path, bepinex: bool) -> Result<Vec<(PathBuf, PathBuf)>, String> {
    let all = files(extracted);
    if all.is_empty() {
        return Err("The download has no files".into());
    }
    let fomod = all.iter().any(|f| f.components().any(|c| c.as_os_str().eq_ignore_ascii_case("fomod")));
    let under = |root: &Path, prefix: &Path| -> Vec<(PathBuf, PathBuf)> {
        let base = root.strip_prefix(extracted).unwrap_or(Path::new("")).to_path_buf();
        all.iter().filter_map(|f| Some((extracted.join(f), prefix.join(f.strip_prefix(&base).ok()?)))).filter(|(_, rel)| !is_fomod(rel)).collect()
    };
    match domain {
        "cyberpunk2077" => {
            if let Some(root) = find_root(extracted, |d| child_names(d).iter().any(|n| CYBERPUNK_ROOTS.contains(&n.as_str()))) {
                return Ok(under(&root, Path::new("")));
            }
            // Loose .archive files (older mods) go to archive/pc/mod.
            if all.iter().all(|f| f.extension().is_some_and(|e| e.eq_ignore_ascii_case("archive") || e.eq_ignore_ascii_case("xl") || e.eq_ignore_ascii_case("txt") || e.eq_ignore_ascii_case("md"))) {
                return Ok(all.iter().filter(|f| !f.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt") || e.eq_ignore_ascii_case("md"))).map(|f| (extracted.join(f), Path::new("archive/pc/mod").join(f.file_name().unwrap_or_default()))).collect());
            }
        }
        "stardewvalley" => {
            // Each folder with a manifest.json is one SMAPI mod; several can come in one archive.
            let mods: Vec<PathBuf> = all.iter().filter(|f| f.file_name().is_some_and(|n| n.eq_ignore_ascii_case("manifest.json"))).filter_map(|f| f.parent().map(Path::to_path_buf)).filter(|p| !p.as_os_str().is_empty()).collect();
            let outer: Vec<&PathBuf> = mods.iter().filter(|m| !mods.iter().any(|o| o != *m && m.starts_with(o))).collect();
            if !outer.is_empty() {
                return Ok(outer
                    .iter()
                    .flat_map(|m| {
                        let name = m.file_name().unwrap_or_default().to_owned();
                        all.iter().filter(move |f| f.starts_with(m)).filter_map(move |f| Some((extracted.join(f), Path::new("Mods").join(&name).join(f.strip_prefix(m).ok()?))))
                    })
                    .collect());
            }
        }
        _ => {
            if let Some(root) = find_root(extracted, has_bepinex_folder).filter(|_| !fomod) {
                return Ok(under(&root, Path::new("")).into_iter().map(|(from, rel)| (from, bepinex_case(&rel))).collect());
            }
            // Plugins packed without the BepInEx folder. The loader's own files belong next to the game exe.
            let named = |name: &str| all.iter().any(|f| f.file_name().is_some_and(|n| n.eq_ignore_ascii_case(name)));
            let loader = named("winhttp.dll") || named("doorstop_config.ini");
            if bepinex && !fomod && !loader && all.iter().any(|f| f.extension().is_some_and(|e| e.eq_ignore_ascii_case("dll"))) {
                return Ok(under(extracted, Path::new("BepInEx/plugins")));
            }
        }
    }
    if fomod {
        return Err("This mod uses a FOMOD installer, which Chimaera does not support yet".into());
    }
    Ok(under(&unwrap(extracted.to_path_buf()), Path::new("")))
}

fn is_fomod(rel: &Path) -> bool {
    rel.components().next().is_some_and(|c| c.as_os_str().eq_ignore_ascii_case("fomod"))
}

/// Copies the planned files into the store folder, then marks it complete.
pub fn fill_store(planned: &[(PathBuf, PathBuf)], dest: &Path) -> Result<(), String> {
    let _ = fs::remove_dir_all(dest);
    for (from, rel) in planned {
        let to = dest.join(safe_rel(rel).ok_or_else(|| format!("unsafe path in archive: {}", rel.display()))?);
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(from, &to).map_err(|e| format!("{}: {e}", rel.display()))?;
    }
    fs::write(dest.join(".complete"), "").map_err(|e| e.to_string())
}

/// Only plain relative paths; no `..`, roots or prefixes.
fn safe_rel(rel: &Path) -> Option<PathBuf> {
    rel.components().all(|c| matches!(c, Component::Normal(_))).then(|| rel.to_path_buf()).filter(|p| !p.as_os_str().is_empty())
}

fn read_manifest(profile: &Path) -> Value {
    fs::read_to_string(profile.join(MANIFEST)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}))
}

/// True when this profile's files are in the game folder.
pub fn is_deployed(profile: &Path) -> bool {
    read_manifest(profile)["files"].as_object().is_some_and(|f| !f.is_empty())
}

/// True when the game folder holds mods Chimaera did not place (Nexus app, Vortex, by hand).
/// Only games with known mod folders are checked; others report false.
pub fn has_foreign_mods(domain: &str, game_dir: &Path) -> bool {
    match domain {
        "cyberpunk2077" => ["archive/pc/mod", "r6/scripts", "r6/tweaks", "red4ext/plugins", "bin/x64/plugins/cyber_engine_tweaks/mods", "mods"]
            .iter()
            .any(|d| !files(&game_dir.join(d)).is_empty()),
        // SMAPI ships ConsoleCommands and SaveBackup itself.
        "stardewvalley" => child_names(&game_dir.join("Mods")).iter().any(|n| n != "consolecommands" && n != "savebackup"),
        _ => BEPINEX_MOD_DIRS.iter().any(|d| !files(&game_dir.join(d)).is_empty()),
    }
}

const BEPINEX_MOD_DIRS: [&str; 2] = ["BepInEx/plugins", "BepInEx/patchers"];

/// BepInEx mods in the game folder that this profile does not own: name -> game-relative files.
/// A mod is a folder, or a loose dll with its same-named files. Empty while Vortex manages the
/// folder (it would put back or remove the same files), and when the profile's own mods are off.
pub fn unlisted_bepinex_mods(profile: &Path, game_dir: &Path, mods: &[Entry]) -> BTreeMap<String, Vec<String>> {
    let manifest = read_manifest(profile);
    let owned: Vec<&String> = manifest["files"].as_object().into_iter().flat_map(|f| f.keys()).collect();
    if owned.is_empty() && !mods.is_empty() {
        return BTreeMap::new();
    }
    // `BepInEx/plugins/<folder or file>`; lowercase, as Windows ignores case.
    let top = |rel: &str| rel.split('/').take(3).collect::<Vec<_>>().join("/").to_lowercase();
    let owned: std::collections::HashSet<String> = owned.into_iter().map(|rel| top(rel)).collect();
    let mut found: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for dir in BEPINEX_MOD_DIRS {
        for file in files(&game_dir.join(dir)) {
            let Some(first) = file.iter().next().and_then(|n| n.to_str()) else { continue };
            if first.to_lowercase().starts_with("vortex.deployment") {
                return BTreeMap::new();
            }
            let Some(rel) = file.to_str().map(|f| format!("{dir}/{}", f.replace('\\', "/"))) else { continue };
            if owned.contains(&top(&rel)) {
                continue;
            }
            let loose = file.components().count() == 1;
            let name = if loose { file.file_stem().and_then(|n| n.to_str()).unwrap_or(first) } else { first };
            found.entry(name.to_string()).or_default().push(rel);
        }
    }
    found.retain(|_, files| files.iter().any(|f| f.to_lowercase().ends_with(".dll")));
    found
}

/// Adds files already in the game folder to what this profile owns. The game folder is not touched.
pub fn adopt_more(profile: &Path, placed: &[(String, String)]) -> Result<(), String> {
    let mut manifest = read_manifest(profile);
    for (rel, id) in placed {
        manifest["files"][rel] = Value::String(id.clone());
    }
    fs::write(profile.join(MANIFEST), manifest.to_string()).map_err(|e| e.to_string())
}

pub fn read_conflicts(profile: &Path) -> Conflicts {
    serde_json::from_value(read_manifest(profile)["conflicts"].clone()).unwrap_or_default()
}

fn link_or_copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    // A hard link to `from` left here would make the copy fallback truncate both files.
    if to.symlink_metadata().is_ok() {
        fs::remove_file(to)?;
    }
    fs::hard_link(from, to).or_else(|_| copy_keeping_time(from, to))
}

/// A copy (game on another drive) keeps the store file's time, so the REDmod stamp
/// (`cyberpunk::deploy_stamp`) does not change on every apply.
fn copy_keeping_time(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::copy(from, to)?;
    // The copy keeps a read-only mode; Unix sets times through a read handle (owner), Windows needs write.
    // Best effort: a missed time only costs an extra REDmod deploy.
    let file = if cfg!(windows) { fs::File::options().write(true).open(to) } else { fs::File::open(to) };
    if let (Ok(file), Ok(time)) = (file, fs::metadata(from).and_then(|m| m.modified())) {
        let _ = file.set_modified(time);
    }
    Ok(())
}

/// Rename, or copy and delete when the two paths are on different drives.
fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to).or_else(|_| fs::copy(from, to).and_then(|_| fs::remove_file(from)))
}

/// Removes every file the last deploy placed and puts the backed-up game files back.
pub fn undeploy(profile: &Path, game_dir: &Path) -> Result<(), String> {
    let manifest = read_manifest(profile);
    for rel in manifest["files"].as_object().into_iter().flat_map(|f| f.keys()) {
        let Some(rel) = safe_rel(Path::new(rel)) else { continue };
        match fs::remove_file(game_dir.join(&rel)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{}: {e}", rel.display())),
        }
    }
    let backups = profile.join(BACKUP_DIR);
    for rel in files(&backups) {
        move_file(&backups.join(&rel), &game_dir.join(&rel)).map_err(|e| format!("restore {}: {e}", rel.display()))?;
    }
    let _ = fs::remove_dir_all(&backups);
    fs::write(profile.join(MANIFEST), json!({}).to_string()).map_err(|e| e.to_string())
}

/// Puts the enabled mods' files into the game folder, later mods winning a shared path.
pub fn deploy(profile: &Path, store: &Path, game_dir: &Path, mods: &[Entry]) -> Result<Conflicts, String> {
    undeploy(profile, game_dir)?;
    let mut owner: BTreeMap<PathBuf, &Entry> = BTreeMap::new();
    let mut conflicts: Conflicts = BTreeMap::new();
    for entry in mods.iter().filter(|m| m.enabled) {
        let dir = store.join(entry.store_name());
        for rel in files(&dir).into_iter().filter(|r| r != Path::new(".complete")) {
            if let Some(previous) = owner.insert(rel, entry) {
                if previous.id != entry.id {
                    push_unique(conflicts.entry(entry.id.clone()).or_default(), &previous.id);
                    push_unique(conflicts.entry(previous.id.clone()).or_default(), &entry.id);
                }
            }
        }
    }
    let backups = profile.join(BACKUP_DIR);
    let mut placed = serde_json::Map::new();
    let mut result = Ok(());
    for (rel, entry) in &owner {
        let to = game_dir.join(rel);
        if to.symlink_metadata().is_ok() {
            // A game or hand-placed file: keep it safe, restored on undeploy.
            if let Err(e) = move_file(&to, &backups.join(rel)) {
                result = Err(format!("back up {}: {e}", rel.display()));
                break;
            }
        }
        if let Err(e) = link_or_copy(&store.join(entry.store_name()).join(rel), &to) {
            result = Err(format!("{}: {e}", rel.display()));
            break;
        }
        placed.insert(rel.to_string_lossy().replace('\\', "/"), Value::String(entry.id.clone()));
    }
    if result.is_ok() {
        result = write_modlist(game_dir, &backups, mods, &owner, &mut placed);
    }
    // Written even on failure, so undeploy can still take back what did get placed.
    fs::write(profile.join(MANIFEST), json!({"files": placed, "conflicts": conflicts}).to_string()).map_err(|e| e.to_string())?;
    result.map(|_| conflicts)
}

/// Cyberpunk's `archive/pc/mod/modlist.txt`: the game loads the archives it lists first, in order,
/// and the first to change a resource wins. Later in Chimaera's list wins, so the list is written
/// reversed. Archives not listed (placed by hand) load after, alphabetically. Recorded with an
/// empty owner so undeploy removes it and restores a modlist.txt that was there before.
fn write_modlist(game_dir: &Path, backups: &Path, mods: &[Entry], owner: &BTreeMap<PathBuf, &Entry>, placed: &mut serde_json::Map<String, Value>) -> Result<(), String> {
    let mod_dir = Path::new("archive/pc/mod");
    let mut lines = Vec::new();
    for entry in mods.iter().rev().filter(|m| m.enabled) {
        for (rel, _) in owner.iter().filter(|(rel, e)| e.id == entry.id && rel.parent() == Some(mod_dir) && rel.extension().is_some_and(|x| x.eq_ignore_ascii_case("archive"))) {
            lines.push(rel.file_name().unwrap_or_default().to_string_lossy().into_owned());
        }
    }
    if lines.is_empty() {
        return Ok(());
    }
    let rel = mod_dir.join("modlist.txt");
    let to = game_dir.join(&rel);
    if to.symlink_metadata().is_ok() {
        move_file(&to, &backups.join(&rel)).map_err(|e| format!("back up {}: {e}", rel.display()))?;
    }
    fs::write(&to, lines.join("\n") + "\n").map_err(|e| format!("{}: {e}", rel.display()))?;
    placed.insert("archive/pc/mod/modlist.txt".into(), Value::String(String::new()));
    Ok(())
}

/// Takes over files already in the game folder (placed by another manager) as this profile's own,
/// without touching the game folder. `placed` is game-relative path -> mod id, in load order.
pub fn adopt(profile: &Path, placed: &[(String, String)]) -> Result<Conflicts, String> {
    let mut files = serde_json::Map::new();
    let mut conflicts: Conflicts = BTreeMap::new();
    for (rel, id) in placed {
        if let Some(Value::String(previous)) = files.insert(rel.clone(), Value::String(id.clone())) {
            if &previous != id {
                push_unique(conflicts.entry(id.clone()).or_default(), &previous);
                push_unique(conflicts.entry(previous).or_default(), id);
            }
        }
    }
    fs::create_dir_all(profile).map_err(|e| e.to_string())?;
    fs::write(profile.join(MANIFEST), json!({"files": files, "conflicts": conflicts}).to_string()).map_err(|e| e.to_string())?;
    Ok(conflicts)
}

/// Placed files that are no longer in the game folder.
pub fn missing_files(profile: &Path, game_dir: &Path) -> Vec<(String, String)> {
    read_manifest(profile)["files"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(rel, id)| id.as_str().is_some_and(|id| !id.is_empty()) && safe_rel(Path::new(rel)).is_some_and(|r| !game_dir.join(r).exists()))
        .map(|(rel, id)| (rel.clone(), id.as_str().unwrap_or_default().to_string()))
        .collect()
}

pub fn link_or_copy_file(from: &Path, to: &Path) -> std::io::Result<()> {
    link_or_copy(from, to)
}

fn push_unique(list: &mut Vec<String>, id: &str) {
    if !list.iter().any(|x| x == id) {
        list.push(id.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relinking_an_existing_hard_link_keeps_the_content() {
        let root = std::env::temp_dir().join(format!("chimaera-relink-{}", uuid::Uuid::new_v4()));
        let (game, store) = (root.join("game.archive"), root.join("store/x.archive"));
        fs::create_dir_all(&root).unwrap();
        fs::write(&game, b"data").unwrap();
        link_or_copy_file(&game, &store).unwrap();
        link_or_copy_file(&game, &store).unwrap();
        assert_eq!(fs::read(&game).unwrap(), b"data");
        assert_eq!(fs::read(&store).unwrap(), b"data");
        fs::remove_dir_all(&root).unwrap();
    }

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("chimaera-loose-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn put(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn rels(planned: &[(PathBuf, PathBuf)]) -> Vec<String> {
        let mut v: Vec<String> = planned.iter().map(|(_, r)| r.to_string_lossy().replace('\\', "/")).collect();
        v.sort();
        v
    }

    #[test]
    fn plans_cyberpunk_stardew_and_generic_layouts() {
        let wrapped = tmp("cp-wrapped");
        put(&wrapped, "TweakXL-1.12/red4ext/plugins/TweakXL/TweakXL.dll", "x");
        put(&wrapped, "TweakXL-1.12/r6/scripts/TweakXL/a.reds", "x");
        assert_eq!(rels(&plan("cyberpunk2077", &wrapped, false).unwrap()), ["r6/scripts/TweakXL/a.reds", "red4ext/plugins/TweakXL/TweakXL.dll"]);

        let loose = tmp("cp-loose");
        put(&loose, "MyMod.archive", "x");
        put(&loose, "readme.txt", "x");
        assert_eq!(rels(&plan("cyberpunk2077", &loose, false).unwrap()), ["archive/pc/mod/MyMod.archive"]);

        let sdv = tmp("sdv");
        put(&sdv, "Pack/[CP] Thing/manifest.json", "{}");
        put(&sdv, "Pack/[CP] Thing/content.json", "{}");
        put(&sdv, "Pack/LookupAnything/manifest.json", "{}");
        put(&sdv, "Pack/LookupAnything/i18n/default.json", "{}");
        assert_eq!(
            rels(&plan("stardewvalley", &sdv, false).unwrap()),
            ["Mods/LookupAnything/i18n/default.json", "Mods/LookupAnything/manifest.json", "Mods/[CP] Thing/content.json", "Mods/[CP] Thing/manifest.json"]
        );

        let generic = tmp("generic");
        put(&generic, "Wrapper/data/a.pak", "x");
        assert_eq!(rels(&plan("somegame", &generic, false).unwrap()), ["data/a.pak"]);

        let fomod = tmp("fomod");
        put(&fomod, "fomod/ModuleConfig.xml", "x");
        put(&fomod, "Options/a.esp", "x");
        assert!(plan("somegame", &fomod, false).unwrap_err().contains("FOMOD"));

        // A bare dll is a plugin only where BepInEx loads it.
        let dll = tmp("bare");
        put(&dll, "Mod.dll", "x");
        assert_eq!(rels(&plan("somegame", &dll, false).unwrap()), ["Mod.dll"]);
        assert_eq!(rels(&plan("somegame", &dll, true).unwrap()), ["BepInEx/plugins/Mod.dll"]);

        for d in [wrapped, loose, sdv, generic, fomod] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn plans_moon_sweepers_bepinex_layouts() {
        let cases: [(&str, &[&str], &[&str]); 7] = [
            ("bepinex-only", &["BepInEx/plugins/Mod.dll"], &["BepInEx/plugins/Mod.dll"]),
            ("bepinex-readme", &["BepInEx/plugins/Mod.dll", "README.md"], &["BepInEx/plugins/Mod.dll", "README.md"]),
            ("bare-dll", &["Mod.dll"], &["BepInEx/plugins/Mod.dll"]),
            ("folder-dll", &["LandmarkRadar/LandmarkRadar.dll", "LandmarkRadar/icons/a.png"], &["BepInEx/plugins/LandmarkRadar/LandmarkRadar.dll", "BepInEx/plugins/LandmarkRadar/icons/a.png"]),
            (
                "loader",
                &["BepInEx/core/BepInEx.Core.dll", "doorstop_config.ini", "dotnet/coreclr.dll", "winhttp.dll"],
                &["BepInEx/core/BepInEx.Core.dll", "doorstop_config.ini", "dotnet/coreclr.dll", "winhttp.dll"],
            ),
            ("loader-without-folder", &["doorstop_config.ini", "winhttp.dll"], &["doorstop_config.ini", "winhttp.dll"]),
            ("wrapped-other-case", &["Mod-1.0/bepinex/Plugins/Mod.dll"], &["BepInEx/plugins/Mod.dll"]),
        ];
        for (name, archive, expected) in cases {
            let dir = tmp(name);
            for file in archive {
                put(&dir, file, "x");
            }
            assert_eq!(rels(&plan("moonsweepers", &dir, true).unwrap()), expected, "{name}");
            let _ = fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn lists_hand_placed_bepinex_mods_once() {
        let root = tmp("unlisted");
        let (profile, game) = (root.join("profile"), root.join("game"));
        fs::create_dir_all(&profile).unwrap();
        for file in ["plugins/Foo.dll", "plugins/Foo.xml", "plugins/notes.txt", "plugins/Radar/Radar.dll", "plugins/Radar/a.png", "patchers/Radar/Pre.dll"] {
            put(&game, &format!("BepInEx/{file}"), "x");
        }
        let found = unlisted_bepinex_mods(&profile, &game, &[]);
        assert_eq!(found.keys().collect::<Vec<_>>(), ["Foo", "Radar"]);
        assert_eq!(found["Foo"], ["BepInEx/plugins/Foo.dll", "BepInEx/plugins/Foo.xml"]);
        assert_eq!(found["Radar"].len(), 3);

        let mods = [Entry { id: "local-foo".into(), version: "0".into(), enabled: true }];
        // Listed but turned off as a whole: nothing is taken over.
        assert!(unlisted_bepinex_mods(&profile, &game, &mods).is_empty());
        adopt_more(&profile, &found["Foo"].iter().map(|f| (f.clone(), "local-foo".to_string())).collect::<Vec<_>>()).unwrap();
        assert_eq!(unlisted_bepinex_mods(&profile, &game, &mods).keys().collect::<Vec<_>>(), ["Radar"]);
        adopt_more(&profile, &found["Radar"].iter().map(|f| (f.clone(), "local-radar".to_string())).collect::<Vec<_>>()).unwrap();
        assert!(is_deployed(&profile) && missing_files(&profile, &game).is_empty());
        // A file a listed mod writes into its own folder is not a new mod.
        put(&game, "BepInEx/plugins/Radar/extra.dll", "x");
        assert!(unlisted_bepinex_mods(&profile, &game, &mods).is_empty());

        put(&game, "BepInEx/plugins/New.dll", "x");
        assert_eq!(unlisted_bepinex_mods(&profile, &game, &mods).len(), 1);
        put(&game, "BepInEx/plugins/vortex.deployment.json", "{}");
        assert!(unlisted_bepinex_mods(&profile, &game, &mods).is_empty());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn spots_mods_placed_by_other_apps() {
        let game = tmp("foreign");
        put(&game, "bin/x64/Cyberpunk2077.exe", "x");
        put(&game, "r6/cache/final.redscripts", "x");
        assert!(!has_foreign_mods("cyberpunk2077", &game));
        put(&game, "archive/pc/mod/a.archive", "x");
        assert!(has_foreign_mods("cyberpunk2077", &game));
        put(&game, "Mods/ConsoleCommands/manifest.json", "{}");
        assert!(!has_foreign_mods("stardewvalley", &game));
        put(&game, "Mods/LookupAnything/manifest.json", "{}");
        assert!(has_foreign_mods("stardewvalley", &game));
        put(&game, "BepInEx/core/BepInEx.Core.dll", "x");
        assert!(!has_foreign_mods("moonsweepers", &game));
        put(&game, "BepInEx/plugins/Mod.dll", "x");
        assert!(has_foreign_mods("moonsweepers", &game));
        let _ = fs::remove_dir_all(game);
    }

    #[test]
    fn deploys_tracks_backs_up_and_undoes() {
        let root = tmp("deploy");
        let (store, profile, game) = (root.join("store"), root.join("profile"), root.join("game"));
        put(&game, "bin/x64/game.exe", "game");
        put(&game, "r6/config/settings.json", "original");
        put(&game, "user-added.txt", "mine");
        let a = Entry { id: "nexus-1".into(), version: "1.0".into(), enabled: true };
        let b = Entry { id: "nexus-2".into(), version: "2.0".into(), enabled: true };
        put(&store.join(a.store_name()), "archive/pc/mod/a.archive", "a");
        put(&store.join(a.store_name()), "r6/config/settings.json", "from a");
        put(&store.join(b.store_name()), "r6/config/settings.json", "from b");
        put(&store.join(b.store_name()), "archive/pc/mod/b.archive", "b");
        put(&game, "archive/pc/mod/modlist.txt", "hand.archive\n");
        put(&store.join(b.store_name()), ".complete", "");
        fs::create_dir_all(&profile).unwrap();

        let conflicts = deploy(&profile, &store, &game, &[a.clone(), b.clone()]).unwrap();
        assert_eq!(fs::read_to_string(game.join("r6/config/settings.json")).unwrap(), "from b");
        assert_eq!(fs::read_to_string(game.join("archive/pc/mod/a.archive")).unwrap(), "a");
        assert!(!game.join(".complete").exists());
        assert_eq!(conflicts["nexus-1"], ["nexus-2"]);
        assert_eq!(fs::read_to_string(game.join("archive/pc/mod/modlist.txt")).unwrap(), "b.archive\na.archive\n");
        assert!(is_deployed(&profile));

        // Order swap: a now wins; the game's original stays backed up once.
        deploy(&profile, &store, &game, &[b.clone(), a.clone()]).unwrap();
        assert_eq!(fs::read_to_string(game.join("r6/config/settings.json")).unwrap(), "from a");

        undeploy(&profile, &game).unwrap();
        assert_eq!(fs::read_to_string(game.join("r6/config/settings.json")).unwrap(), "original");
        assert!(!game.join("archive/pc/mod/a.archive").exists());
        assert_eq!(fs::read_to_string(game.join("user-added.txt")).unwrap(), "mine");
        assert_eq!(fs::read_to_string(game.join("archive/pc/mod/modlist.txt")).unwrap(), "hand.archive\n");
        assert_eq!(fs::read_to_string(game.join("bin/x64/game.exe")).unwrap(), "game");
        assert!(!is_deployed(&profile));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn refuses_unsafe_paths() {
        assert!(safe_rel(Path::new("../x")).is_none());
        assert!(safe_rel(Path::new("/etc/passwd")).is_none());
        assert!(safe_rel(Path::new("a/b.txt")).is_some());
    }
}
