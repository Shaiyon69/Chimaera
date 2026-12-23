//! Brings the library saved on the Friends server back into this device's store.
//! Without it a new PC would start empty and its first sync would delete the saved copy.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Map, Value};

use crate::games::{game_key, update};
use crate::library::{get_library, iso_now, now_ms};
use crate::steam::{later_iso, parse_iso_ms, put_art};
use crate::store::Store;

const LAUNCHER_PARTS: [&str; 3] = ["steamPlayTimeInMilliseconds", "gogPlayTimeInMilliseconds", "epicPlayTimeInMilliseconds"];
/// How much of the playtime came from the server, which does not say what part a launcher reported.
pub const RESTORED: &str = "restoredPlayTimeInMilliseconds";

fn ms(v: Option<&Value>) -> f64 {
    v.and_then(Value::as_f64).unwrap_or(0.0).max(0.0)
}

fn launcher_ms(game: &Value) -> f64 {
    LAUNCHER_PARTS.iter().map(|part| ms(game.get(part))).sum()
}

/// A launcher's first playtime report after a restore is already inside the restored total,
/// so that much leaves Chimaera's own part instead of counting twice.
pub fn absorb(game: &mut Map<String, Value>, reported_ms: f64) {
    let restored = ms(game.get(RESTORED));
    if restored <= 0.0 || reported_ms <= 0.0 {
        return;
    }
    game.remove(RESTORED);
    let own = ms(game.get("playTimeInMilliseconds"));
    game.insert("playTimeInMilliseconds".into(), json!((own - reported_ms.min(restored)).max(0.0).round() as u64));
}

/// Puts a restored record's own data back on top of the full one its launcher just made, art included.
pub fn claim(store: &Store, key: &str, restored: &Value) -> Result<(), String> {
    update(store, key, |g| {
        for (field, value) in restored.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()) {
            g.insert(field.clone(), value.clone());
        }
        g.remove("restored");
    })
    .map(|_| ())
}

/// Creates the games this device lacks and lifts lower playtimes. Games removed here stay removed.
///
/// A PC does this once per account, because from then on its own library is the source.
/// `mirror` (the phone) follows the server every time, including games that left it.
/// Returns how many records changed.
pub fn restore(store: &Store, user: &str, rows: &[Value], mirror: bool) -> Result<usize, String> {
    if user.is_empty() {
        return Err("restoreLibrary needs a user".into());
    }
    if !mirror && store.get("libraryRestored", user)? == json!(true) {
        return Ok(0);
    }
    // The rows were made from this grouped view, so totals are compared against it.
    let shown: HashMap<String, f64> = get_library(store, true)?
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| Some((g["id"].as_str()?.to_string(), ms(g.get("playTimeInMilliseconds")) + launcher_ms(g))))
        .collect();
    let mut keep = HashSet::new();
    let mut changed = 0;
    for row in rows {
        let (Some(shop), Some(id), Some(title)) = (row["shop"].as_str(), row["object_id"].as_str(), row["title"].as_str()) else { continue };
        let key = game_key(shop, id);
        keep.insert(key.clone());
        let saved = ms(row.get("playtime_ms"));
        let last = row["last_played_at"].as_str().and_then(parse_iso_ms);
        let game = store.get("games", &key)?;
        if game.is_null() {
            create(store, &key, shop, id, title, row, mirror)?;
            update(store, &key, |g| {
                g.insert("lastTimePlayed".into(), later_iso(&Value::Null, last));
            })?;
            changed += 1;
            continue;
        }
        if game["isDeleted"] == json!(true) {
            continue;
        }
        // Not in the view: a copy shown under another launcher's record.
        let Some(total) = shown.get(&key) else { continue };
        let mirrored = mirror && game["mirrored"] == json!(true);
        let delta = saved - total;
        let mut next = game.clone();
        let Some(fields) = next.as_object_mut() else { continue };
        // A launcher's own number wins: the saved total may still hold a family member's hours.
        if (delta > 0.0 && launcher_ms(&game) == 0.0) || (mirrored && delta < 0.0) {
            let own = ms(game.get("playTimeInMilliseconds"));
            fields.insert("playTimeInMilliseconds".into(), json!((own + delta).max(0.0).round() as u64));
            fields.insert(RESTORED.into(), json!((ms(game.get(RESTORED)) + delta).max(0.0).round() as u64));
        }
        if last.is_some() {
            fields.insert("lastTimePlayed".into(), later_iso(game.get("lastTimePlayed").unwrap_or(&Value::Null), last));
        }
        if mirrored {
            fields.insert("unlockedAchievementCount".into(), json!(row["achievements_unlocked"].as_u64().unwrap_or(0)));
            fields.insert("achievementCount".into(), json!(row["achievements_total"].as_u64().unwrap_or(0)));
        }
        let new_art = mirrored && shop != "steam" && put_saved_art(store, &key, shop, id, title, row)?;
        if new_art {
            fields.insert("iconUrl".into(), row["icon_url"].clone());
            fields.insert("libraryHeroImageUrl".into(), row["icon_url"].clone());
        }
        if next != game {
            store.put("games", &key, &next)?;
        }
        if new_art || next != game {
            changed += 1;
        }
    }
    if mirror {
        for (key, game) in store.entries("games")? {
            if game["mirrored"] == json!(true) && !keep.contains(&key) {
                store.del("games", &key)?;
                changed += 1;
            }
        }
    } else {
        store.put("libraryRestored", user, &json!(true))?;
    }
    Ok(changed)
}

/// The server keeps one picture per game, so it fills every slot of a game no store has art for.
/// Returns whether it was new.
fn put_saved_art(store: &Store, key: &str, shop: &str, id: &str, title: &str, row: &Value) -> Result<bool, String> {
    let url = &row["icon_url"];
    if !url.is_string() || store.get("gameShopAssets", key)?["coverImageUrl"] == *url {
        return Ok(false);
    }
    store.put("gameShopAssets", key, &json!({
        "updatedAt": now_ms(),
        "objectId": id,
        "shop": shop,
        "title": title,
        "iconUrl": url,
        "coverImageUrl": url,
        "libraryImageUrl": url,
        "libraryHeroImageUrl": url,
    }))?;
    Ok(true)
}

fn create(store: &Store, key: &str, shop: &str, id: &str, title: &str, row: &Value, mirror: bool) -> Result<(), String> {
    let playtime = ms(row.get("playtime_ms")).round() as u64;
    if shop == "steam" && store.get("gameShopAssets", key)?.is_null() {
        // updatedAt 0: the guessed art shows now and the real one replaces it on the next refresh.
        let mut assets = Map::from_iter([("updatedAt".into(), json!(0)), ("shop".into(), json!(shop)), ("objectId".into(), json!(id)), ("title".into(), json!(title))]);
        put_art(&mut assets, id, None);
        store.put("gameShopAssets", key, &Value::Object(assets))?;
    } else if shop != "steam" {
        put_saved_art(store, key, shop, id, title, row)?;
    }
    let assets = store.get("gameShopAssets", key)?;
    let mut game = json!({
        "title": title,
        "iconUrl": row["icon_url"],
        "libraryHeroImageUrl": assets["libraryHeroImageUrl"],
        "logoImageUrl": assets["logoImageUrl"],
        "objectId": id,
        "shop": shop,
        "remoteId": null,
        "isDeleted": false,
        "playTimeInMilliseconds": playtime,
        RESTORED: playtime,
        // Until its launcher claims it.
        "restored": true,
        "achievementCount": row["achievements_total"].as_u64().unwrap_or(0),
        "unlockedAchievementCount": row["achievements_unlocked"].as_u64().unwrap_or(0),
        "addedToLibraryAt": iso_now(),
        "platform": null,
        "source": "hydra",
    });
    if mirror {
        game["mirrored"] = json!(true);
    }
    store.put("games", key, &game)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, ms: u64) -> Value {
        json!({ "shop": "steam", "object_id": id, "title": id, "icon_url": null, "playtime_ms": ms,
                "last_played_at": "2026-12-20T10:00:00.000Z", "achievements_unlocked": 2, "achievements_total": 5 })
    }

    fn game(store: &Store, id: &str) -> Value {
        store.get("games", &format!("steam:{id}")).unwrap()
    }

    #[test]
    fn a_pc_restores_once_and_never_lowers_or_revives() {
        let store = Store::memory().unwrap();
        // Titles differ, because the library shows same-title copies as one game.
        let local = |id: &str, ms: u64, deleted: bool| json!({ "shop": "steam", "title": id, "objectId": id, "playTimeInMilliseconds": ms, "isDeleted": deleted });
        store.put("games", "steam:2", &local("2", 900, false)).unwrap();
        store.put("games", "steam:3", &local("3", 10, false)).unwrap();
        store.put("games", "steam:4", &local("4", 0, true)).unwrap();
        let mut from_steam = local("5", 0, false);
        from_steam["steamPlayTimeInMilliseconds"] = json!(50);
        store.put("games", "steam:5", &from_steam).unwrap();
        let rows = [row("1", 500), row("2", 100), row("3", 100), row("4", 100), row("5", 9000)];
        restore(&store, "me", &rows, false).unwrap();
        assert_eq!(game(&store, "1")["playTimeInMilliseconds"], 500);
        assert_eq!(game(&store, "1")["lastTimePlayed"], "2026-12-20T10:00:00.000Z");
        assert_eq!(game(&store, "2")["playTimeInMilliseconds"], 900);
        assert_eq!(game(&store, "3")["playTimeInMilliseconds"], 100);
        assert_eq!(game(&store, "4"), local("4", 0, true));
        assert_eq!(game(&store, "5")["playTimeInMilliseconds"], 0);
        assert_eq!(restore(&store, "me", &[row("9", 1)], false).unwrap(), 0);
        assert!(game(&store, "9").is_null());
    }

    #[test]
    fn a_launcher_report_is_not_counted_on_top_of_the_restored_total() {
        let store = Store::memory().unwrap();
        restore(&store, "me", &[row("1", 500)], false).unwrap();
        let mut fields = game(&store, "1").as_object().unwrap().clone();
        absorb(&mut fields, 0.0);
        absorb(&mut fields, 400.0);
        assert_eq!(fields["playTimeInMilliseconds"], 100);
        absorb(&mut fields, 450.0);
        assert_eq!(fields["playTimeInMilliseconds"], 100);
    }

    #[test]
    fn a_claimed_game_gets_art_and_keeps_its_playtime() {
        let store = Store::memory().unwrap();
        let saved = json!({ "shop": "custom", "object_id": "g", "title": "G", "icon_url": null, "playtime_ms": 500 });
        restore(&store, "me", &[saved], false).unwrap();
        let restored = store.get("games", "custom:g").unwrap();
        crate::artwork::create_custom_game(&store, "g", "G", None, Some(&json!("https://art")), None, None).unwrap();
        claim(&store, "custom:g", &restored).unwrap();
        let game = store.get("games", "custom:g").unwrap();
        assert_eq!((game["iconUrl"].as_str(), game["playTimeInMilliseconds"].as_u64()), (Some("https://art"), Some(500)));
        assert!(game["restored"].is_null());
    }

    #[test]
    fn a_phone_shows_a_custom_games_picture_once_the_pc_shares_it() {
        let store = Store::memory().unwrap();
        let mut saved = json!({ "shop": "custom", "object_id": "g", "title": "G", "icon_url": null, "playtime_ms": 5 });
        restore(&store, "me", &[saved.clone()], true).unwrap();
        saved["icon_url"] = json!("https://art");
        assert_eq!(restore(&store, "me", &[saved.clone()], true).unwrap(), 1);
        assert_eq!(get_library(&store, true).unwrap()[0]["coverImageUrl"], "https://art");
        assert_eq!(restore(&store, "me", &[saved], true).unwrap(), 0);
    }

    #[test]
    fn a_phone_follows_the_server_but_keeps_its_own_games() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:7", &json!({ "shop": "steam", "title": "own", "objectId": "7", "isDeleted": false })).unwrap();
        restore(&store, "me", &[row("1", 500), row("2", 5)], true).unwrap();
        assert_eq!(restore(&store, "me", &[row("1", 500), row("2", 5)], true).unwrap(), 0);
        restore(&store, "me", &[row("1", 300)], true).unwrap();
        assert_eq!(game(&store, "1")["playTimeInMilliseconds"], 300);
        assert!(game(&store, "2").is_null());
        assert!(!game(&store, "7").is_null());
    }
}
