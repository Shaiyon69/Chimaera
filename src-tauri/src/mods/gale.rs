//! Reads Gale's profiles for import. Gale's files are only read: its database is copied first,
//! so an open Gale (holding the WAL) is never touched.

use super::deploy::Entry;
use super::thunderstore::split_version;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub struct GaleProfile {
    pub name: String,
    pub path: PathBuf,
    pub mods: Vec<Entry>,
}

/// Gale keeps its data under the OS data folder (`~/.local/share`, `%APPDATA%`).
pub fn gale_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("com.kesomannen.gale")
}

pub fn profiles(gale: &Path, community: &str, scratch: &Path) -> Result<Vec<GaleProfile>, String> {
    let db = gale.join("data.sqlite3");
    if !db.exists() {
        return Ok(Vec::new());
    }
    fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
    let copy = scratch.join("gale.sqlite3");
    for suffix in ["", "-wal", "-shm"] {
        let from = PathBuf::from(format!("{}{suffix}", db.display()));
        let to = PathBuf::from(format!("{}{suffix}", copy.display()));
        let _ = fs::remove_file(&to);
        if from.exists() {
            fs::copy(&from, &to).map_err(|e| e.to_string())?;
        }
    }
    let result = read(&copy, community);
    for suffix in ["", "-wal", "-shm"] {
        let _ = fs::remove_file(format!("{}{suffix}", copy.display()));
    }
    result
}

fn read(db: &Path, community: &str) -> Result<Vec<GaleProfile>, String> {
    let conn = rusqlite::Connection::open(db).map_err(|e| e.to_string())?;
    let mut statement = conn.prepare("SELECT name, path, mods FROM profiles WHERE game_slug = ?1 ORDER BY id").map_err(|e| e.to_string())?;
    let rows = statement
        .query_map([community], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?)))
        .map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    for row in rows {
        let (name, path, mods) = row.map_err(|e| e.to_string())?;
        list.push(GaleProfile { name, path: PathBuf::from(path), mods: parse_mods(&mods) });
    }
    Ok(list)
}

/// Gale's `mods` column: `[{fullName: "owner-name-1.2.3", enabled, backend: "Thunderstore"}]`.
/// Local (non-Thunderstore) mods cannot be re-downloaded, so they are skipped.
pub fn parse_mods(json: &str) -> Vec<Entry> {
    let value: Value = serde_json::from_str(json).unwrap_or_default();
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["backend"].as_str().is_none_or(|b| b == "Thunderstore"))
        .filter_map(|m| {
            let (id, version) = split_version(m["fullName"].as_str()?)?;
            Some(Entry { id: id.to_string(), version: version.to_string(), enabled: m["enabled"].as_bool().unwrap_or(true) })
        })
        .collect()
}

/// Copies Gale's `BepInEx/config` into the new profile, never replacing a file already there.
pub fn copy_configs(gale_profile: &Path, profile: &Path) -> Result<usize, String> {
    let from = gale_profile.join("BepInEx/config");
    let to = profile.join("BepInEx/config");
    let mut copied = 0;
    let mut stack = vec![from.clone()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let rel = path.strip_prefix(&from).map_err(|e| e.to_string())?;
            if path.is_dir() {
                stack.push(path.clone());
                continue;
            }
            let target = to.join(rel);
            if target.exists() {
                continue;
            }
            fs::create_dir_all(target.parent().unwrap_or(&to)).map_err(|e| e.to_string())?;
            fs::copy(&path, &target).map_err(|e| e.to_string())?;
            copied += 1;
        }
    }
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gale_mod_lists() {
        let json = r#"[
            {"enabled":true,"fullName":"denikson-BepInExPack_Valheim-5.4.2360","backend":"Thunderstore"},
            {"enabled":false,"fullName":"shudnal-Seasons-1.6.6","backend":"Thunderstore"},
            {"enabled":true,"fullName":"local-Thing-1.0.0","backend":"Local"},
            {"enabled":true,"fullName":"broken"}
        ]"#;
        let mods = parse_mods(json);
        assert_eq!(mods.len(), 2);
        assert_eq!((mods[0].id.as_str(), mods[0].version.as_str(), mods[0].enabled), ("denikson-BepInExPack_Valheim", "5.4.2360", true));
        assert!(!mods[1].enabled);
        assert!(parse_mods("not json").is_empty());
    }

    #[test]
    fn reads_profiles_from_a_copy_and_copies_configs() {
        let root = std::env::temp_dir().join(format!("chimaera-gale-{}", uuid::Uuid::new_v4()));
        let gale = root.join("gale");
        fs::create_dir_all(&gale).unwrap();
        let conn = rusqlite::Connection::open(gale.join("data.sqlite3")).unwrap();
        conn.execute_batch("CREATE TABLE profiles (id INTEGER PRIMARY KEY, name TEXT, path TEXT, game_slug TEXT, mods JSON);").unwrap();
        let gale_profile = root.join("gp");
        conn.execute("INSERT INTO profiles (name, path, game_slug, mods) VALUES ('Default', ?1, 'valheim', '[{\"fullName\":\"a-B-1.0.0\",\"enabled\":true}]'), ('Other', 'x', 'among-us', '[]')", [gale_profile.to_string_lossy()]).unwrap();
        drop(conn);
        let before = fs::read(gale.join("data.sqlite3")).unwrap();

        let list = profiles(&gale, "valheim", &root.join("scratch")).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].name.as_str(), list[0].mods.len()), ("Default", 1));
        assert_eq!(fs::read(gale.join("data.sqlite3")).unwrap(), before, "Gale's database is untouched");
        assert!(profiles(&root.join("none"), "valheim", &root.join("scratch")).unwrap().is_empty());

        fs::create_dir_all(gale_profile.join("BepInEx/config/sub")).unwrap();
        fs::write(gale_profile.join("BepInEx/config/a.cfg"), "gale").unwrap();
        fs::write(gale_profile.join("BepInEx/config/sub/b.cfg"), "gale b").unwrap();
        let ours = root.join("ours");
        fs::create_dir_all(ours.join("BepInEx/config")).unwrap();
        fs::write(ours.join("BepInEx/config/a.cfg"), "mine").unwrap();
        assert_eq!(copy_configs(&gale_profile, &ours).unwrap(), 1);
        assert_eq!(fs::read_to_string(ours.join("BepInEx/config/a.cfg")).unwrap(), "mine");
        assert_eq!(fs::read_to_string(ours.join("BepInEx/config/sub/b.cfg")).unwrap(), "gale b");
        let _ = fs::remove_dir_all(root);
    }
}
