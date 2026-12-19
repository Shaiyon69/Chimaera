//! PS3 trophies earned in RPCS3: each user's TROPUSR.DAT, and the trophy set's own names and
//! icons as the catalogue when Hydra has none (its LaunchBox lists need a login).
//! Ported from services/emulators/rpcs3-trophies.ts at Hydra v4.4.2.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

use regex::Regex;
use serde_json::{json, Value};

use crate::achievement_files::Unlock;
use crate::store::Store;

/// Finding a game's trophy folders reads its disc, so the result is reused between ticks.
const DISCOVERY_TTL: Duration = Duration::from_secs(30);
/// Milliseconds from 0001-01-01, where the PS3 clock starts, to 1970-01-01.
const RTC_EPOCH_OFFSET_MS: u64 = 62_135_596_800_000;

static NP_COMM_ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?i)NPWR\d{5}_\d{2}$").unwrap());
static TROPHY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)<trophy\s([^>]*[^>/])>(.*?)</trophy>"#).unwrap());
static ATTRIBUTE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(\w+)\s*=\s*"([^"]*)""#).unwrap());

/// A game as (shop, objectId, its TROPUSR.DAT files).
type GameFiles = (String, String, Vec<PathBuf>);

#[derive(Default)]
struct State {
    found: Option<(Instant, Vec<GameFiles>)>,
    /// Per game and file: two library entries may share one trophy set.
    mtimes: HashMap<(String, PathBuf), SystemTime>,
    /// Trophy set ids per ISO, which do not change; a disc that could not be read is tried again.
    isos: HashMap<PathBuf, Vec<String>>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);

fn state() -> std::sync::MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

fn number<const N: usize>(data: &[u8], at: usize) -> Option<u64> {
    let bytes = data.get(at..at.checked_add(N)?)?;
    Some(bytes.iter().fold(0, |n, b| n << 8 | u64::from(*b)))
}

/// The unlocked trophies in a TROPUSR.DAT, named by trophy id like Hydra's catalogue.
/// None for a file that is truncated (RPCS3 may be writing it) or not one.
fn parse(data: &[u8], fallback_time: i64) -> Option<Vec<Unlock>> {
    let u32_at = |at| number::<4>(data, at);
    if u32_at(0)? != 0x818f_54ad {
        return None;
    }
    let table = (0..u32_at(8)? as usize).map(|i| 0x30 + i * 0x20).take_while(|at| *at < data.len()).find(|at| u32_at(*at) == Some(6))?;
    let (entry_size, count) = (u32_at(table + 4)? as usize, u32_at(table + 12)? as usize);
    let start = usize::try_from(number::<8>(data, table + 16)?).ok()?;
    if entry_size < 0x20 || start.checked_add(count.checked_mul(entry_size + 0x10)?)? > data.len() {
        return None;
    }
    let mut unlocks = Vec::new();
    for entry in (0..count).map(|i| start + i * (entry_size + 0x10) + 0x10) {
        if u32_at(entry + 4)? == 0 {
            continue;
        }
        let time = (number::<8>(data, entry + 16)? / 1000).checked_sub(RTC_EPOCH_OFFSET_MS).filter(|t| *t > 0);
        unlocks.push(Unlock { name: u32_at(entry)?.to_string(), unlock_time: time.map_or(fallback_time, |t| t as i64) });
    }
    Some(unlocks)
}

fn unescape(text: &str) -> String {
    text.trim().replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// The trophies a set describes (TROP.SFM), as catalogue entries with the icons beside it.
fn parse_set(text: &str, folder: &Path) -> Vec<Value> {
    TROPHY_RE
        .captures_iter(text)
        .filter_map(|trophy| {
            let attributes: HashMap<&str, &str> = ATTRIBUTE_RE.captures_iter(trophy.get(1)?.as_str()).filter_map(|a| Some((a.get(1)?.as_str(), a.get(2)?.as_str()))).collect();
            let id: u32 = attributes.get("id")?.parse().ok()?;
            let tag = |name: &str| trophy[2].split_once(&format!("<{name}>")).and_then(|(_, rest)| rest.split_once(&format!("</{name}>"))).map(|(value, _)| unescape(value));
            let icon = format!("local:{}", folder.join(format!("TROP{id:03}.PNG")).display());
            Some(json!({
                "name": id.to_string(), "displayName": tag("name")?, "description": tag("detail").unwrap_or_default(),
                "icon": icon, "icongray": icon, "hidden": attributes.get("hidden") == Some(&"yes"),
            }))
        })
        .collect()
}

fn folder_names(dir: &Path) -> Vec<String> {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    entries.filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).collect()
}

/// The trophy set ids on a disc: a game folder, an EBOOT.BIN inside one, or an ISO.
fn disc_sets(disc: &Path, isos: &mut HashMap<PathBuf, Vec<String>>) -> Vec<String> {
    if disc.is_dir() {
        return [disc.join("PS3_GAME").join("TROPDIR"), disc.join("TROPDIR")].iter().flat_map(|dir| folder_names(dir)).collect();
    }
    if disc.extension().is_some_and(|e| e.eq_ignore_ascii_case("iso")) {
        if let Some(known) = isos.get(disc) {
            return known.clone();
        }
        let Some(sets) = crate::rom_scan::ps3_iso_trophy_sets(disc) else { return Vec::new() };
        isos.insert(disc.to_path_buf(), sets.clone());
        return sets;
    }
    disc.parent().and_then(Path::parent).map(|game| folder_names(&game.join("TROPDIR"))).unwrap_or_default()
}

/// A game's TROPUSR.DAT files, one per RPCS3 user and trophy set.
fn game_files(game: &Value, hdd0s: &[PathBuf], isos: &mut HashMap<PathBuf, Vec<String>>) -> Vec<PathBuf> {
    let discs = game["discs"].as_array().cloned().unwrap_or_default();
    let paths = discs.iter().map(|d| &d["path"]).chain([&game["selectedDiscPath"]]).filter_map(Value::as_str);
    let mut sets: Vec<String> = paths.flat_map(|path| disc_sets(Path::new(path), isos)).collect();
    for sku in discs.iter().filter_map(|d| d["sku"].as_str()) {
        let title_id: String = sku.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_uppercase();
        if !title_id.is_empty() {
            sets.extend(hdd0s.iter().flat_map(|hdd0| folder_names(&hdd0.join("game").join(&title_id).join("TROPDIR"))));
        }
    }
    sets.retain(|set| NP_COMM_ID_RE.is_match(set));
    sets.iter_mut().for_each(|set| set.make_ascii_uppercase());
    sets.sort();
    sets.dedup();
    let homes = hdd0s.iter().map(|hdd0| hdd0.join("home"));
    let mut users: Vec<PathBuf> = homes.flat_map(|home| folder_names(&home).into_iter().filter(|u| u.len() == 8 && u.bytes().all(|b| b.is_ascii_digit())).map(move |u| home.join(u))).collect();
    users.sort();
    // Trophy ids repeat across sets, and the catalogue lists one set, so only the first set played counts.
    // shortcut: a disc with several sets shows only one; name trophies "<set>/<id>" when one turns up.
    sets.iter()
        .map(|set| users.iter().map(|user| user.join("trophy").join(set).join("TROPUSR.DAT")).filter(|f| f.is_file()).collect::<Vec<_>>())
        .find(|files| !files.is_empty())
        .unwrap_or_default()
}

fn hdd0s(store: &Store) -> Vec<PathBuf> {
    let config = crate::emulators::get_config(store, "ps3").unwrap_or(Value::Null);
    crate::rpcs3_root::hdd0_folders(config["executablePath"].as_str(), config["rpcs3ConfigRoot"].as_str())
}

fn is_ps3(game: &Value) -> bool {
    !game["isDeleted"].as_bool().unwrap_or(false) && game["platform"].as_str().is_some_and(crate::classics_launch::is_ps3_platform)
}

fn discover(store: &Store, isos: &mut HashMap<PathBuf, Vec<String>>) -> Vec<GameFiles> {
    let games: Vec<Value> = store.entries("games").unwrap_or_default().into_iter().map(|(_, game)| game).filter(is_ps3).collect();
    if games.is_empty() {
        return Vec::new();
    }
    let hdd0s = hdd0s(store);
    games.iter().filter_map(|game| Some((game["shop"].as_str()?.to_string(), game["objectId"].as_str()?.to_string(), game_files(game, &hdd0s, isos)))).collect()
}

/// The unlocks of every PS3 game whose trophy files changed since the last call.
pub fn changed(store: &Store) -> Vec<(String, String, Vec<Unlock>)> {
    let mut state = state();
    let state = &mut *state;
    if !state.found.as_ref().is_some_and(|(at, _)| at.elapsed() < DISCOVERY_TTL) {
        state.found = Some((Instant::now(), discover(store, &mut state.isos)));
    }
    let mut out = Vec::new();
    for (shop, object_id, files) in state.found.iter().flat_map(|(_, games)| games) {
        let mut unlocks: Vec<Unlock> = Vec::new();
        for file in files {
            let Ok(modified) = std::fs::metadata(file).and_then(|m| m.modified()) else { continue };
            let seen = (object_id.clone(), file.clone());
            if state.mtimes.get(&seen) == Some(&modified) {
                continue;
            }
            let fallback = modified.duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
            // A half-written file is not marked as seen, so the next tick reads it again.
            let Some(found) = std::fs::read(file).ok().and_then(|data| parse(&data, fallback)) else { continue };
            state.mtimes.insert(seen, modified);
            unlocks.extend(found);
        }
        if !unlocks.is_empty() {
            // Several users may have the same trophy; the earliest one counts.
            unlocks.sort_by_key(|u| u.unlock_time);
            out.push((shop.clone(), object_id.clone(), unlocks));
        }
    }
    out
}

/// The game's trophy list as RPCS3 installed it; empty until the game has run once.
pub fn catalogue(store: &Store, key: &str) -> Vec<Value> {
    let game = store.get("games", key).unwrap_or(Value::Null);
    if !is_ps3(&game) {
        return Vec::new();
    }
    let files = game_files(&game, &hdd0s(store), &mut state().isos);
    let set = files
        .iter()
        .filter_map(|file| file.parent())
        .flat_map(|folder| ["TROP.SFM", "TROPCONF.SFM"].map(|name| (folder, folder.join(name))))
        .filter_map(|(folder, file)| std::fs::read(file).ok().map(|data| parse_set(&String::from_utf8_lossy(&data), folder)))
        .find(|set| !set.is_empty());
    set.unwrap_or_default()
}

/// Deletes the game's trophy progress, for `resetGameAchievements`.
pub fn reset(store: &Store, game: &Value) {
    if !is_ps3(game) {
        return;
    }
    let mut state = state();
    for file in game_files(game, &hdd0s(store), &mut state.isos) {
        eprintln!("[achievements] deleting {}", file.display());
        let _ = std::fs::remove_file(&file);
        state.mtimes.retain(|(_, seen), _| *seen != file);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const REAL: &[u8] = include_bytes!("fixtures/rpcs3-tropusr.dat");

    #[test]
    fn reads_a_file_written_by_rpcs3() {
        let unlocks = parse(REAL, 0).unwrap();
        assert_eq!(unlocks, [Unlock { name: "25".into(), unlock_time: 1_577_836_800_000 }, Unlock { name: "29".into(), unlock_time: 1_577_837_100_500 }]);
        assert!(parse(&REAL[..REAL.len() - 1], 0).is_none(), "truncated");
        assert!(parse(&[0; 64], 0).is_none(), "another format");
        let mut huge = REAL.to_vec();
        huge[8..12].fill(0xff);
        huge[0x30..].fill(0xff);
        assert!(parse(&huge, 0).is_none(), "absurd sizes");
    }

    #[test]
    fn finds_every_users_files_and_the_set() {
        let root = std::env::temp_dir().join(format!("chimaera-trophies-{}", uuid::Uuid::new_v4()));
        let (disc, hdd0) = (root.join("disc"), root.join("dev_hdd0"));
        std::fs::create_dir_all(disc.join("PS3_GAME/TROPDIR/NPWR00160_00")).unwrap();
        std::fs::create_dir_all(hdd0.join("game/BCUS98148/TROPDIR/NPWR00161_00")).unwrap();
        for (user, set) in [("00000001", "NPWR00160_00"), ("00000002", "NPWR00160_00"), ("00000001", "NPWR00161_00"), ("00000001", "NPWR99999_00"), ("backup", "NPWR00160_00")] {
            let folder = hdd0.join("home").join(user).join("trophy").join(set);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("TROPUSR.DAT"), REAL).unwrap();
        }
        let game = json!({ "platform": "Sony Playstation 3", "discs": [{ "path": disc, "sku": "BCUS-98148" }] });
        let files = game_files(&game, std::slice::from_ref(&hdd0), &mut HashMap::new());
        let home = hdd0.join("home");
        assert_eq!(files, [home.join("00000001/trophy/NPWR00160_00/TROPUSR.DAT"), home.join("00000002/trophy/NPWR00160_00/TROPUSR.DAT")]);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_names_from_the_trophy_set() {
        let set = r#"<trophyconf><trophy id="000" hidden="no" ttype="P" pid="-1"><name>Slayer &amp; King</name><detail>All of them.</detail></trophy>
            <trophy id="012" hidden="yes" ttype="B" pid="000"/>
            <trophy id="013" hidden="yes" ttype="B" pid="000"><name>Secret</name><detail>Shh.</detail></trophy></trophyconf>"#;
        let list = parse_set(set, Path::new("/set"));
        assert_eq!(list.len(), 2);
        assert_eq!((list[0]["name"].as_str(), list[0]["displayName"].as_str(), list[0]["hidden"].as_bool()), (Some("0"), Some("Slayer & King"), Some(false)));
        assert_eq!((list[1]["name"].as_str(), list[1]["hidden"].as_bool()), (Some("13"), Some(true)));
        assert!(list[1]["icon"].as_str().unwrap().ends_with("TROP013.PNG"));
    }
}
