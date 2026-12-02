//! Reads the Nexus Mods app's loadouts (its MnemonicDB on RocksDB), read-only, from a copy.
//! Layout found in `.scratch/nexus-mods/issues/01-nexus-db-spike.md`:
//! key = tx (5 bytes) | index (1, 2 = current EAVT) | attribute (2, LE) | value tag (1) | entity (7, LE,
//! top byte the partition) | value. Reference values are 8 bytes LE with the partition in the top byte.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// One mod of a Nexus app loadout, with its game-relative files.
#[derive(Debug, Clone)]
pub struct AppMod {
    pub name: String,
    pub file_name: String,
    pub disabled: bool,
    pub mod_id: Option<u64>,
    pub version: String,
    /// (game-relative path, size, content hash: XXH3, the name the file has inside the app's `.nx` archives)
    pub files: Vec<(PathBuf, u64, Option<u64>)>,
}

#[derive(Debug, Clone)]
pub struct Loadout {
    pub name: String,
    pub game_name: String,
    pub mods: Vec<AppMod>,
}

/// The app's downloads, as `.nx` archives, beside the database.
pub fn archives_dir(db: &Path) -> PathBuf {
    db.with_file_name("Archives")
}

/// `~/.local/share/NexusMods.App/DataModel/MnemonicDB.rocksdb` (Linux) or `%LOCALAPPDATA%\NexusMods.App\...`.
pub fn db_dir(data_dir: &Path, local_data_dir: &Path) -> Option<PathBuf> {
    [data_dir, local_data_dir].iter().map(|d| d.join("NexusMods.App").join("DataModel").join("MnemonicDB.rocksdb")).find(|p| p.join("CURRENT").exists())
}

type Datoms = HashMap<u64, HashMap<String, Vec<Vec<u8>>>>;

/// Every current datom, by entity then attribute name. Opens a copy in `scratch`: the app may hold the lock.
fn read_datoms(db: &Path, scratch: &Path) -> Result<Datoms, String> {
    let _ = std::fs::remove_dir_all(scratch);
    std::fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(db).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name();
        if name != "LOCK" && entry.file_type().is_ok_and(|t| t.is_file()) {
            std::fs::copy(entry.path(), scratch.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    let mut options = rocksdb::Options::default();
    // Only the name has to match for a full scan; the order is irrelevant here.
    options.set_comparator("GlobalCompare", Box::new(|a: &[u8], b: &[u8]| a.cmp(b)));
    let rows: Vec<Box<[u8]>> = {
        let db = rocksdb::DB::open_for_read_only(&options, scratch, false).map_err(|e| format!("Nexus app database: {e}"))?;
        db.iterator(rocksdb::IteratorMode::Start).filter_map(Result::ok).map(|(k, _)| k).collect()
    };
    let _ = std::fs::remove_dir_all(scratch);
    let current: Vec<(u16, u64, Vec<u8>)> = rows
        .iter()
        .filter(|k| k.len() >= 16 && k[5] == 2)
        .map(|k| (u16::from_le_bytes([k[6], k[7]]), le(&k[9..16]), k[16..].to_vec()))
        .collect();
    // Attribute names are themselves datoms: attribute 1 (`DatomStore/UniqueId`) on the attribute's entity.
    let names: HashMap<u64, String> = current.iter().filter(|(a, _, _)| *a == 1).filter_map(|(_, e, v)| Some((*e, String::from_utf8(v.clone()).ok()?))).collect();
    let mut datoms: Datoms = HashMap::new();
    for (attr, entity, value) in current {
        let Some(name) = names.get(&u64::from(attr)) else { continue };
        // `NexusMods.Loadouts.LoadoutItem/Name` -> `Name`; one entity rarely has two attributes of one name.
        let short = name.rsplit('/').next().unwrap_or(name).to_string();
        datoms.entry(entity).or_default().entry(short).or_default().push(value);
    }
    Ok(datoms)
}

fn le(bytes: &[u8]) -> u64 {
    bytes.iter().rev().fold(0, |acc, b| (acc << 8) | u64::from(*b))
}

/// A reference value as a key entity id (partition moved from bit 56 to bit 48).
fn reference(value: &[u8]) -> Option<u64> {
    (value.len() == 8).then(|| {
        let x = le(value);
        (x & 0x0000_ffff_ffff_ffff) | ((x >> 56) << 48)
    })
}

fn text(datoms: &Datoms, entity: u64, attr: &str) -> Option<String> {
    datoms.get(&entity)?.get(attr)?.first().map(|v| String::from_utf8_lossy(v).into_owned())
}

fn reference_of(datoms: &Datoms, entity: u64, attr: &str) -> Option<u64> {
    reference(datoms.get(&entity)?.get(attr)?.first()?)
}

fn number(datoms: &Datoms, entity: u64, attr: &str) -> Option<u64> {
    datoms.get(&entity)?.get(attr)?.first().filter(|v| v.len() <= 8).map(|v| le(v))
}

/// Nexus download names: `TweakXL 4197 1.12.2 2026-11-13T09-01Z bWY8WhwOP.zip` (current) and
/// `Better Netrunning-2302-0-7-1714002370.zip` (old). Gives (name, mod id, version).
pub fn parse_download_name(file_name: &str) -> Option<(String, u64, String)> {
    let stem = file_name.rsplit_once('.').map_or(file_name, |(s, _)| s);
    let words: Vec<&str> = stem.split(' ').collect();
    if words.len() >= 5 {
        let n = words.len();
        let (id, version, date) = (words[n - 4], words[n - 3], words[n - 2]);
        if let (Ok(id), true) = (id.parse::<u64>(), date.len() >= 10 && date.as_bytes()[4] == b'-' && date.contains('T')) {
            return Some((words[..n - 4].join(" "), id, version.to_string()));
        }
    }
    let parts: Vec<&str> = stem.split('-').collect();
    // name-<id>-<version parts>-<unix time>; the name itself may contain dashes.
    let stamp = parts.last()?;
    if parts.len() >= 3 && stamp.len() >= 9 && stamp.bytes().all(|b| b.is_ascii_digit()) {
        let id_at = parts.iter().position(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))?;
        if id_at > 0 && id_at < parts.len() - 1 {
            let version = parts[id_at + 1..parts.len() - 1].join(".");
            return Some((parts[..id_at].join("-").trim().to_string(), parts[id_at].parse().ok()?, if version.is_empty() { "0".into() } else { version }));
        }
    }
    None
}

/// The app's loadouts with their mods and files. Collections and the "Overrides" group are skipped.
pub fn loadouts(db: &Path, scratch: &Path) -> Result<Vec<Loadout>, String> {
    let datoms = read_datoms(db, scratch)?;
    let mut parents: HashMap<u64, Vec<u64>> = HashMap::new();
    for (entity, attrs) in &datoms {
        if let Some(parent) = attrs.get("Parent").and_then(|v| v.first()).and_then(|v| reference(v)) {
            parents.entry(parent).or_default().push(*entity);
        }
    }
    let mut out = Vec::new();
    for &loadout in datoms.iter().filter(|(_, a)| a.contains_key("Name") && a.contains_key("LoadoutKind")).map(|(e, _)| e) {
        let name = text(&datoms, loadout, "Name").unwrap_or_else(|| "Nexus app".into());
        let game_name = reference_of(&datoms, loadout, "Installation").and_then(|g| text(&datoms, g, "Name")).unwrap_or_default();
        let mut mods: Vec<(u64, AppMod)> = datoms
            .iter()
            .filter(|(_, a)| a.contains_key("LibraryItem") && a.get("Loadout").and_then(|v| v.first()).and_then(|v| reference(v)) == Some(loadout))
            .map(|(&group, a)| {
                let library_item = reference_of(&datoms, group, "LibraryItem");
                let file_name = library_item.and_then(|l| text(&datoms, l, "FileName")).or_else(|| text(&datoms, group, "Name")).unwrap_or_default();
                let parsed = parse_download_name(&file_name);
                // Mods downloaded through the app carry their Nexus ids; local files only the name.
                let meta = library_item.and_then(|l| reference_of(&datoms, l, "FileMetadata"));
                let page = meta.and_then(|m| reference_of(&datoms, m, "ModPage"));
                let mod_id = page.and_then(|p| number(&datoms, p, "Uid")).map(|uid| uid & 0xffff_ffff).or(parsed.as_ref().map(|p| p.1));
                let version = meta.and_then(|m| text(&datoms, m, "Version")).or(parsed.as_ref().map(|p| p.2.clone())).unwrap_or_else(|| "0".into());
                let name = meta.and_then(|m| page.and_then(|p| text(&datoms, p, "Name")).or_else(|| text(&datoms, m, "Name"))).or(parsed.map(|p| p.0)).unwrap_or_else(|| file_name.clone());
                let files = collect_files(&datoms, &parents, group);
                (group, AppMod { name, file_name, disabled: a.contains_key("Disabled"), mod_id, version, files })
            })
            .collect();
        // Entity ids grow as mods are added, so this is the order they were installed in.
        mods.sort_by_key(|(group, _)| *group);
        out.push(Loadout { name, game_name, mods: mods.into_iter().map(|(_, m)| m).collect() });
    }
    Ok(out)
}

/// Files under a mod group (nested groups included): `TargetPath` is (loadout ref, location, path).
fn collect_files(datoms: &Datoms, parents: &HashMap<u64, Vec<u64>>, group: u64) -> Vec<(PathBuf, u64, Option<u64>)> {
    let mut files = Vec::new();
    let mut stack = vec![group];
    while let Some(current) = stack.pop() {
        for &child in parents.get(&current).into_iter().flatten() {
            if let Some(target) = datoms.get(&child).and_then(|a| a.get("TargetPath")).and_then(|v| v.first()) {
                if target.len() > 10 {
                    let path = String::from_utf8_lossy(&target[10..]).replace('\\', "/");
                    files.push((PathBuf::from(path), number(datoms, child, "Size").unwrap_or(0), number(datoms, child, "Hash")));
                }
            } else {
                stack.push(child);
            }
        }
    }
    files.sort();
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nexus_download_names() {
        assert_eq!(parse_download_name("TweakXL 4197 1.12.2 2026-11-13T09-01Z bWY8WhwOP.zip"), Some(("TweakXL".into(), 4197, "1.12.2".into())));
        assert_eq!(
            parse_download_name("CET 1.38.1 - Game version 2.5 107 1.38.1 2026-10-26T01-28Z ozVyzbb0n.zip"),
            Some(("CET 1.38.1 - Game version 2.5".into(), 107, "1.38.1".into()))
        );
        assert_eq!(parse_download_name("Better Netrunning-2302-0-7-1714002370.zip"), Some(("Better Netrunning".into(), 2302, "0.7".into())));
        assert_eq!(
            parse_download_name("Cyber Vehicle Overhaul - Version 2.1-3016-2-1-1753476141.zip"),
            Some(("Cyber Vehicle Overhaul - Version 2.1".into(), 3016, "2.1".into()))
        );
        assert_eq!(parse_download_name("Edgerunners sandevistan sounds-6107-1-1666659931.rar"), Some(("Edgerunners sandevistan sounds".into(), 6107, "1".into())));
        assert_eq!(parse_download_name("random.zip"), None);
    }

    /// Live, read-only, on a copy: `cargo test --lib mods::nexus_app -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_reads_the_users_loadout() {
        let home = PathBuf::from(std::env::var("HOME").unwrap());
        let db = db_dir(&home.join(".local/share"), &home.join(".local/share")).expect("Nexus app data");
        let scratch = std::env::temp_dir().join(format!("chimaera-nexus-db-{}", uuid::Uuid::new_v4()));
        let list = loadouts(&db, &scratch).unwrap();
        for l in &list {
            println!("{} ({}): {} mods, {} files", l.name, l.game_name, l.mods.len(), l.mods.iter().map(|m| m.files.len()).sum::<usize>());
            for m in l.mods.iter() {
                println!("  {} | id {:?} | v{} | {} files, first {:?}", m.name, m.mod_id, m.version, m.files.len(), m.files.first());
            }
        }
        assert!(list.iter().any(|l| l.mods.iter().filter(|m| !m.files.is_empty()).count() >= 39));
        let (_, by_hash) = crate::mods::nx::index(&archives_dir(&db));
        let files: Vec<_> = list.iter().flat_map(|l| &l.mods).flat_map(|m| &m.files).collect();
        let found = files.iter().filter(|f| f.2.is_some_and(|h| by_hash.contains_key(&h))).count();
        println!("{found} of {} files are in the app's archives", files.len());
        assert!(found * 10 >= files.len() * 9);
    }
}
