//! Achievements: the catalogue from Hydra, unlocks kept in the store, and a watcher
//! that reads emulator achievement files while games run. Ported from
//! src/main/services/achievements/ (achievement-watcher-manager.ts, merge-achievements.ts,
//! get-game-achievement-data.ts) and events/user/get-unlocked-achievements.ts.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::achievement_files::{self, AchievementFile, Roots, Unlock};
use crate::achievement_popup;
use crate::games::{game_key, update};
use crate::library::{chosen_steam_app_id, group_winners, now_ms};
use crate::store::Store;

const INTERVAL: Duration = Duration::from_secs(2);
/// Folder discovery walks every emulator location and the game folder, so reuse it between ticks.
const DISCOVERY_TTL: Duration = Duration::from_secs(30);
const CATALOGUE_TTL_MS: u64 = 60 * 60 * 1000;
pub(crate) const UNLOCKED: &str = "unlockedAchievements";
pub(crate) const CATALOGUE: &str = "achievementCatalogue";

#[derive(Default)]
pub struct AchievementWatcher {
    /// Last seen modification time per file; None when it could not be read.
    mtimes: Mutex<HashMap<PathBuf, Option<SystemTime>>>,
    files: Mutex<HashMap<String, (Instant, Vec<AchievementFile>)>>,
    /// Games whose files were read once this session for the game page (firstSyncWithRemoteIfNeeded).
    synced: Mutex<HashSet<String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn language(store: &Store) -> String {
    store.get("", "language").ok().and_then(|v| v.as_str().map(str::to_string)).filter(|l| !l.is_empty()).unwrap_or_else(|| "en".into())
}

fn preferences(store: &Store) -> Value {
    store.get("", "userPreferences").unwrap_or(Value::Null)
}

/// The Steam install whose caches hold the user's real unlocks; on unless turned off in settings.
fn steam_client(store: &Store) -> Option<PathBuf> {
    preferences(store)["enableSteamAchievements"].as_bool().unwrap_or(true).then(crate::steam_shortcuts::steam_path).flatten()
}

/// The game's achievement list from Hydra, cached per language. `fresh` asks for a
/// refetch once the cache is an hour old; a failed fetch falls back to the cache.
pub async fn catalogue(app: &AppHandle, shop: &str, object_id: &str, fresh: bool) -> Vec<Value> {
    let store = app.state::<Store>();
    let key = game_key(shop, object_id);
    // A custom game tied to a Steam appid uses that game's list, cached under its own key.
    let chosen = (shop == "custom").then(|| chosen_steam_app_id(&store.get("games", &key).unwrap_or(Value::Null))).flatten();
    if shop == "custom" && chosen.is_none() {
        // Hydra has no list for custom games; a store sync (GOG) may have cached one.
        // Bundled games (Bloodborne's trophies) store theirs at startup in bundled_games::seed.
        return store.get(CATALOGUE, &key).ok().and_then(|c| c["achievements"].as_array().cloned()).unwrap_or_default();
    }
    let (shop, object_id) = match &chosen {
        Some(app_id) => ("steam", app_id.as_str()),
        None => (shop, object_id),
    };
    let lang = language(&store);
    let cached = store.get(CATALOGUE, &key).unwrap_or(Value::Null);
    let cached_list = || cached["achievements"].as_array().cloned().unwrap_or_default();
    let same_language = cached["language"].as_str() == Some(lang.as_str());
    let young = cached["updatedAt"].as_u64().is_some_and(|at| at + CATALOGUE_TTL_MS > now_ms());
    if same_language && !cached_list().is_empty() && (!fresh || young) {
        return cached_list();
    }

    let version = app.package_info().version.to_string();
    let request = json!({
        "method": "get", "url": format!("/games/{shop}/{object_id}/achievements"),
        "params": { "language": lang }, "options": { "needsAuth": false },
    });
    let mut response = crate::hydra_api::call(&store, &version, &request).await;
    // Hydra wants a login for games it has not cached; without a list their unlocks cannot be shown.
    if shop == "steam" && cached_list().is_empty() && !matches!(&response, Ok(Value::Array(list)) if !list.is_empty()) {
        match crate::steam::public_catalogue(object_id, &lang).await {
            Ok(list) if !list.is_empty() => response = Ok(Value::Array(list)),
            Ok(_) => {}
            Err(error) => eprintln!("[achievements] Steam catalogue for {key} failed: {error}"),
        }
    }
    if shop == "launchbox" && cached_list().is_empty() && !matches!(&response, Ok(Value::Array(list)) if !list.is_empty()) {
        let set = crate::rpcs3_trophies::catalogue(&store, &key);
        if !set.is_empty() {
            response = Ok(Value::Array(set));
        }
    }
    match response {
        Ok(Value::Array(list)) if !list.is_empty() => {
            let _ = store.put(CATALOGUE, &key, &json!({ "language": lang, "achievements": list, "updatedAt": now_ms() }));
            list
        }
        // Remember "no achievements" so the startup backfill does not ask again every launch.
        Ok(Value::Array(_)) if cached.is_null() => {
            let _ = store.put(CATALOGUE, &key, &json!({ "language": lang, "achievements": [], "updatedAt": now_ms() }));
            Vec::new()
        }
        Ok(_) => cached_list(),
        Err(error) => {
            eprintln!("[achievements] catalogue for {key} failed: {error}");
            cached_list()
        }
    }
}

/// Stored unlocks, first entry per name. Earlier builds could store each unlock twice.
pub fn unlocked(store: &Store, key: &str) -> Vec<Value> {
    let list = store.get(UNLOCKED, key).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default();
    let mut seen = HashSet::new();
    list.into_iter().filter(|u| seen.insert(upper(u))).collect()
}

/// Rewrites every game's stored counts from its deduplicated unlocks and cached catalogue.
fn recount_all(store: &Store) -> Result<(), String> {
    // A catalogue cached before the game joined the library never reached the game record.
    for (key, cached) in store.entries(CATALOGUE)? {
        let catalogue = cached["achievements"].as_array().cloned().unwrap_or_default();
        if !catalogue.is_empty() {
            store_counts(store, &key, &unlocked(store, &key), &catalogue)?;
        }
    }
    Ok(())
}

/// Library games whose catalogue was never fetched; the profile hides games with no count.
fn missing_catalogues(store: &Store) -> Vec<(String, String)> {
    live_games(store)
        .into_iter()
        .filter(|(key, g)| g["shop"] != "custom" && store.get(CATALOGUE, key).map_or(true, |c| c.is_null()))
        .filter_map(|(_, g)| Some((g["shop"].as_str()?.to_string(), g["objectId"].as_str()?.to_string())))
        .collect()
}

/// A game just joined the library: fetch its catalogue now, not at the next start.
pub fn backfill_in_background(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { backfill_catalogues(&app).await });
}

/// Fetches each missing catalogue once, one at a time, and stores the game's counts.
pub(crate) async fn backfill_catalogues(app: &AppHandle) {
    let missing = missing_catalogues(&app.state::<Store>());
    let any_missing = !missing.is_empty();
    for (shop, id) in missing {
        let catalogue = catalogue(app, &shop, &id, false).await;
        if catalogue.is_empty() {
            continue;
        }
        let store = app.state::<Store>();
        let key = game_key(&shop, &id);
        if let Err(error) = store_counts(&store, &key, &unlocked(&store, &key), &catalogue) {
            eprintln!("[achievements] backfill {key} failed: {error}");
        }
    }
    if any_missing {
        let _ = app.emit("on-library-batch-complete", ());
    }
}

fn upper(v: &Value) -> String {
    v["name"].as_str().unwrap_or_default().to_uppercase()
}

/// The unlocks in `found` not yet stored, uppercased, first occurrence of each name kept.
pub fn new_unlocks(stored: &[Value], found: &[Unlock]) -> Vec<Value> {
    let mut seen: HashSet<String> = stored.iter().map(upper).collect();
    found
        .iter()
        .filter(|u| seen.insert(u.name.to_uppercase()))
        .map(|u| json!({ "name": u.name.to_uppercase(), "unlockTime": u.unlock_time }))
        .collect()
}

/// resolveUnlockedAchievementCount: real unlocks that are in the catalogue (all of them without one).
pub fn unlocked_count(unlocked: &[Value], catalogue: &[Value]) -> usize {
    let valid: HashSet<String> = catalogue.iter().map(upper).collect();
    unlocked.iter().filter(|u| u["unlockTime"].as_i64().unwrap_or(0) > 0 && (valid.is_empty() || valid.contains(&upper(u)))).count()
}

/// The library, profile and game cards read these counts off the game record.
pub(crate) fn store_counts(store: &Store, key: &str, unlocked: &[Value], catalogue: &[Value]) -> Result<(), String> {
    let count = unlocked_count(unlocked, catalogue);
    update(store, key, |game| {
        // The phone copies its counts from the PC and has no unlocks to count.
        if game.get("mirrored") == Some(&json!(true)) {
            return;
        }
        if !catalogue.is_empty() {
            game.insert("achievementCount".into(), json!(catalogue.len()));
        }
        game.insert("unlockedAchievementCount".into(), json!(count));
    })
    .map(|_| ())
}

/// mergeAchievements: stores new unlocks and refreshes the counts. `publish` also tells
/// the open game page; it is off for the silent startup scan. `popup` announces the new
/// unlocks with a system notification and the achievement card.
pub async fn merge(app: &AppHandle, shop: &str, object_id: &str, found: &[Unlock], publish: bool, popup: bool) -> Result<usize, String> {
    let key = game_key(shop, object_id);
    let fresh = {
        let store = app.state::<Store>();
        new_unlocks(&unlocked(&store, &key), found)
    };
    if fresh.is_empty() {
        return Ok(0);
    }
    let catalogue = catalogue(app, shop, object_id, false).await;
    let store = app.state::<Store>();
    let mut all = unlocked(&store, &key);
    // Another merge may have stored the same unlocks during the catalogue fetch.
    let fresh = new_unlocks(&all, found);
    if fresh.is_empty() {
        return Ok(0);
    }
    let previously_unlocked = all.len();
    all.extend(fresh.iter().cloned());
    store.put(UNLOCKED, &key, &Value::Array(all.clone()))?;
    store_counts(&store, &key, &all, &catalogue)?;
    eprintln!("[achievements] {key}: {} new", fresh.len());
    let preferences = preferences(&store);
    if publish {
        let list = user_achievements(&catalogue, &all, &preferences);
        app.emit(&format!("on-update-achievements-{object_id}-{shop}"), [list]).map_err(|e| e.to_string())?;
        if crate::screenshots::enabled(&preferences) {
            capture_souvenir(app, &store.get("games", &key)?, &fresh[0], &catalogue);
        }
    }
    // Every unlock gets its own pop-up (icon, title, description), the startup scan's too.
    if popup && achievement_popup::enabled(&preferences) {
        let infos = achievement_popup::notification_infos(&fresh, previously_unlocked, &catalogue);
        let game = store.get("games", &key)?;
        achievement_popup::show_toast(app, &game, &infos);
        if achievement_popup::custom_enabled(&preferences) {
            achievement_popup::show_achievements(app, &achievement_popup::position(&preferences), infos);
        }
    }
    Ok(fresh.len())
}

/// captureAchievementSouvenirs: a capture of the game's window for this batch, off the caller's path.
fn capture_souvenir(app: &AppHandle, game: &Value, first: &Value, catalogue: &[Value]) {
    if !game.is_object() {
        return;
    }
    let name = catalogue.iter().find(|a| upper(a) == upper(first)).and_then(|a| a["displayName"].as_str()).or(first["name"].as_str()).unwrap_or_default().to_string();
    let (app, game) = (app.clone(), game.clone());
    tauri::async_runtime::spawn_blocking(move || match crate::screenshots::capture(&app, &game, &name) {
        Ok(path) => eprintln!("[achievements] souvenir saved to {}", path.display()),
        Err(error) => eprintln!("[achievements] no souvenir for {}: {error}", game["title"].as_str().unwrap_or_default()),
    });
}

/// The game page's list: catalogue entries marked unlocked, newest unlock first,
/// then locked ones with hidden ones last (getUnlockedAchievements).
pub fn user_achievements(catalogue: &[Value], unlocked: &[Value], preferences: &Value) -> Value {
    let show_hidden = preferences["showHiddenAchievementsDescription"].as_bool().unwrap_or(false);
    let times: HashMap<String, i64> = unlocked.iter().map(|u| (upper(u), u["unlockTime"].as_i64().unwrap_or(0))).collect();
    let mut list: Vec<Value> = catalogue
        .iter()
        .map(|achievement| {
            let mut a = achievement.clone();
            match times.get(&upper(achievement)) {
                Some(time) => {
                    a["unlocked"] = json!(true);
                    a["unlockTime"] = json!(time);
                    a["imageUrl"] = Value::Null;
                }
                None => {
                    a["unlocked"] = json!(false);
                    a["unlockTime"] = Value::Null;
                    if a["icongray"].as_str().is_some_and(|g| g.ends_with('/')) {
                        a["icongray"] = a["icon"].clone();
                    }
                    if a["hidden"].as_bool().unwrap_or(false) && !show_hidden {
                        if let Some(map) = a.as_object_mut() {
                            // Kept apart so only a page that asks first can show it.
                            if let Some(text) = map.remove("description").filter(|d| d.as_str().is_some_and(|d| !d.is_empty())) {
                                map.insert("hiddenDescription".into(), text);
                            }
                        }
                    }
                }
            }
            a
        })
        .collect();
    list.sort_by(|a, b| {
        let (au, bu) = (a["unlocked"].as_bool().unwrap_or(false), b["unlocked"].as_bool().unwrap_or(false));
        bu.cmp(&au).then_with(|| {
            if au {
                b["unlockTime"].as_i64().cmp(&a["unlockTime"].as_i64())
            } else {
                a["hidden"].as_bool().unwrap_or(false).cmp(&b["hidden"].as_bool().unwrap_or(false))
            }
        })
    });
    Value::Array(list)
}

/// Where emulators write: inside each Wine prefix on Linux, else the Windows folders.
fn roots(app: &AppHandle, prefixes: &[PathBuf]) -> Vec<Roots> {
    if prefixes.is_empty() {
        return vec![Roots::from_env(app.path().document_dir().unwrap_or_default())];
    }
    prefixes.iter().map(|p| Roots::in_prefix(p)).collect()
}

/// A watched game's every install: their exes, and on Linux their Wine prefixes.
#[derive(Debug, PartialEq)]
struct Group {
    /// The Steam appid emulators file the achievements under; None means nothing to watch.
    app_id: Option<String>,
    exes: Vec<String>,
    prefixes: Vec<PathBuf>,
}

/// Steam games, and custom games tied to a Steam appid, still in the library:
/// (shop, objectId, every install).
fn watched_games(store: &Store) -> Vec<(String, String, Group)> {
    let live = live_games(store);
    let winners = group_winners(&live);
    let prefs = preferences(store);
    live.iter()
        .filter(|(key, g)| {
            // A custom copy grouped under a Steam record is already watched through that record.
            g["shop"] == "steam" || (g["shop"] == "custom" && !winners.get(key).is_some_and(|w| w.starts_with("steam:")))
        })
        .filter_map(|(key, g)| {
            let group = group(&live, &winners, key, &prefs);
            group.app_id.is_some().then(|| Some((g["shop"].as_str()?.to_string(), g["objectId"].as_str()?.to_string(), group))).flatten()
        })
        .collect()
}

fn live_games(store: &Store) -> Vec<(String, Value)> {
    store.entries("games").unwrap_or_default().into_iter().filter(|(_, g)| !g["isDeleted"].as_bool().unwrap_or(false)).collect()
}

/// The exe of `key` and of every copy grouped with it; a copy played instead of the Steam
/// record writes its achievement files next to its own exe.
fn group(live: &[(String, Value)], winners: &HashMap<String, String>, key: &str, prefs: &Value) -> Group {
    let group = winners.get(key);
    let own = live.iter().filter(|(k, _)| k == key);
    let others = live.iter().filter(|(k, _)| k != key && group.is_some() && winners.get(k) == group);
    let members: Vec<&(String, Value)> = own.chain(others).collect();
    let app_id = live.iter().find(|(k, _)| k == key).and_then(|(_, g)| {
        if g["shop"] == "steam" {
            g["objectId"].as_str().map(str::to_string)
        } else {
            chosen_steam_app_id(g)
        }
    });
    let exes = members.iter().filter_map(|(_, g)| g["executablePath"].as_str().map(str::to_string)).collect();
    let mut prefixes: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "linux") {
        // Each copy runs in its own prefix (Steam's compatdata or Chimaera's), so its emulator saves land there.
        for (k, g) in &members {
            let prefix = crate::proton::prefix_for(g, prefs, k);
            if !prefixes.contains(&prefix) {
                prefixes.push(prefix);
            }
        }
    }
    Group { app_id, exes, prefixes }
}

fn group_for(store: &Store, key: &str) -> Group {
    let live = live_games(store);
    group(&live, &group_winners(&live), key, &preferences(store))
}

fn mtime(path: &PathBuf) -> Option<SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

impl AchievementWatcher {
    fn files_for(&self, roots: &[Roots], steam: Option<&std::path::Path>, object_id: &str, exes: &[String]) -> Vec<AchievementFile> {
        if let Some((at, files)) = lock(&self.files).get(object_id) {
            if at.elapsed() < DISCOVERY_TTL {
                return files.clone();
            }
        }
        let files = achievement_files::game_files(roots, object_id, exes, steam);
        lock(&self.files).insert(object_id.to_string(), (Instant::now(), files.clone()));
        files
    }

    /// Files whose modification time moved since last look; a file seen for the first time counts.
    fn changed(&self, files: &[AchievementFile]) -> Vec<AchievementFile> {
        let mut mtimes = lock(&self.mtimes);
        files
            .iter()
            .filter(|f| {
                let now = mtime(&f.path);
                let before = mtimes.insert(f.path.clone(), now);
                now.is_some() && before != Some(now)
            })
            .cloned()
            .collect()
    }
}

/// The unlocks in `files` as (Steam client cache, every other source). The first list can
/// hold years of history, so only its fresh unlocks are announced (`split_at`).
fn parse_all(files: &[AchievementFile]) -> (Vec<Unlock>, Vec<Unlock>) {
    let (steam, other): (Vec<&AchievementFile>, Vec<&AchievementFile>) = files.iter().partition(|f| f.cracker == achievement_files::Cracker::Steam);
    let parse = |list: Vec<&AchievementFile>| list.into_iter().flat_map(achievement_files::parse_file).collect();
    (parse(steam), parse(other))
}

/// Splits unlocks into (before `since`, from `since` on), in milliseconds.
fn split_at(unlocks: Vec<Unlock>, since: i64) -> (Vec<Unlock>, Vec<Unlock>) {
    unlocks.into_iter().partition(|u| u.unlock_time < since)
}

/// Reads every game's files once without notifications (preSearchAchievements), then
/// every 2 s merges the files that changed.
pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Err(err) = recount_all(&app.state::<Store>()) {
            eprintln!("[achievements] recount failed: {err}");
        }
        // Network work; kept off the watcher's loop so file scans start right away.
        let backfill_app = app.clone();
        tauri::async_runtime::spawn(async move { backfill_catalogues(&backfill_app).await });
        // No game or emulator writes achievement files on a phone. Looking for them cost a folder
        // lookup on Android's main thread per game every 2 s, in the background too.
        if cfg!(mobile) {
            return;
        }
        let mut first = true;
        // Steam stores unlock times in whole seconds.
        let started = now_ms() as i64 / 1000 * 1000;
        loop {
            let (games, steam) = {
                let store = app.state::<Store>();
                let steam = steam_client(&store);
                (watched_games(&store), steam)
            };
            let scan_app = app.clone();
            // File discovery and parsing are blocking disk work.
            let found = tauri::async_runtime::spawn_blocking(move || {
                let watcher = scan_app.state::<AchievementWatcher>();
                games
                    .into_iter()
                    .filter_map(|(shop, id, group)| {
                        let roots = roots(&scan_app, &group.prefixes);
                        let app_id = group.app_id.as_deref().unwrap_or(&id);
                        let changed = watcher.changed(&watcher.files_for(&roots, steam.as_deref(), app_id, &group.exes));
                        (!changed.is_empty()).then(|| (shop, id, parse_all(&changed)))
                    })
                    .collect::<Vec<_>>()
            })
            .await
            .unwrap_or_default();
            let trophy_app = app.clone();
            let trophies = tauri::async_runtime::spawn_blocking(move || crate::rpcs3_trophies::changed(&trophy_app.state::<Store>())).await.unwrap_or_default();
            let trophies = trophies.into_iter().map(|(shop, id, unlocks)| (shop, id, (unlocks, Vec::new())));
            // An RPCS3 file holds years of history too, so it is split like the Steam client's.
            for (shop, id, (steam_unlocks, other_unlocks)) in found.into_iter().chain(trophies) {
                let (history, earned_now) = split_at(steam_unlocks, started);
                for (unlocks, popup) in [(history, false), (earned_now, true)] {
                    if let Err(error) = merge(&app, &shop, &id, &unlocks, !first, popup).await {
                        eprintln!("[achievements] merge {shop}:{id} failed: {error}");
                    }
                }
                // Unlocks earned while Chimaera was closed pop up one by one too.
                if let Err(error) = merge(&app, &shop, &id, &other_unlocks, !first, true).await {
                    eprintln!("[achievements] merge {shop}:{id} failed: {error}");
                }
            }
            // Bloodborne's engine appends to trophies.log as trophies unlock; merge drops the known ones.
            let trophy_app = app.clone();
            if let Some(unlocks) = tauri::async_runtime::spawn_blocking(move || crate::bundled_games::trophy_unlocks(&trophy_app)).await.ok().flatten() {
                // The first read of an existing log is a baseline: no burst of old pop-ups.
                let baseline = first && unlocked(&app.state::<Store>(), &game_key("custom", "bloodborne")).is_empty();
                if let Err(error) = merge(&app, "custom", "bloodborne", &unlocks, !first, !baseline).await {
                    eprintln!("[achievements] merge Bloodborne trophies failed: {error}");
                }
            }
            first = false;
            tokio::time::sleep(INTERVAL).await;
        }
    });
}

/// `getUnlockedAchievements`: reads the game's files once per session, then answers with a fresh catalogue.
pub async fn get_unlocked_achievements(app: &AppHandle, object_id: &str, shop: &str) -> Result<Value, String> {
    let key = game_key(shop, object_id);
    let group = group_for(&app.state::<Store>(), &key);
    let first_look = group.app_id.is_some() && lock(&app.state::<AchievementWatcher>().synced).insert(key.clone());
    if let Some(id) = group.app_id.clone().filter(|_| first_look) {
        let scan_app = app.clone();
        let (steam_unlocks, other_unlocks) = tauri::async_runtime::spawn_blocking(move || {
            let store = scan_app.state::<Store>();
            let steam = steam_client(&store);
            parse_all(&achievement_files::game_files(&roots(&scan_app, &group.prefixes), &id, &group.exes, steam.as_deref()))
        })
        .await
        .map_err(|e| e.to_string())?;
        merge(app, shop, object_id, &steam_unlocks, true, false).await?;
        merge(app, shop, object_id, &other_unlocks, true, true).await?;
    }
    let catalogue = catalogue(app, shop, object_id, true).await;
    let store = app.state::<Store>();
    let all = unlocked(&store, &key);
    if !catalogue.is_empty() {
        store_counts(&store, &key, &all, &catalogue)?;
    }
    Ok(user_achievements(&catalogue, &all, &preferences(&store)))
}

/// The profile's per-game list (LocalApi `gameAchievements`), from what is cached.
pub fn profile_game_achievements(store: &Store, shop: &str, object_id: &str) -> Value {
    let key = game_key(shop, object_id);
    let times: HashMap<String, i64> = unlocked(store, &key).iter().map(|u| (upper(u), u["unlockTime"].as_i64().unwrap_or(0))).collect();
    let catalogue = store.get(CATALOGUE, &key).ok().and_then(|c| c["achievements"].as_array().cloned()).unwrap_or_default();
    Value::Array(
        catalogue
            .into_iter()
            .map(|mut a| {
                let time = times.get(&upper(&a)).copied();
                a["unlocked"] = json!(time.is_some());
                a["unlockTime"] = json!(time);
                a["imageUrl"] = Value::Null;
                a
            })
            .collect(),
    )
}

/// `resetGameAchievements`: deletes the game's emulator achievement files (never the Steam
/// client's cache), forgets the stored unlocks and tells the open game page, like Electron.
pub async fn reset(app: &AppHandle, shop: &str, object_id: &str) -> Result<(), String> {
    let key = game_key(shop, object_id);
    let game = app.state::<Store>().get("games", &key)?;
    if game.is_null() {
        return Ok(());
    }
    // Every grouped copy: their unlocks merge into this record, so leftovers would come back.
    let group = group_for(&app.state::<Store>(), &key);
    let app_id = group.app_id.as_deref().unwrap_or(object_id);
    // A LaunchBox id is also some other game's Steam appid, whose files must stay.
    let files = if shop == "launchbox" { Vec::new() } else { achievement_files::game_files(&roots(app, &group.prefixes), app_id, &group.exes, None) };
    crate::rpcs3_trophies::reset(&app.state::<Store>(), &game);
    let watcher = app.state::<AchievementWatcher>();
    {
        let mut mtimes = lock(&watcher.mtimes);
        for file in &files {
            eprintln!("[achievements] deleting {}", file.path.display());
            let _ = std::fs::remove_file(&file.path);
            mtimes.remove(&file.path);
        }
    }
    lock(&watcher.files).remove(app_id);
    lock(&watcher.synced).remove(&key);
    let store = app.state::<Store>();
    store.del(UNLOCKED, &key)?;
    update(&store, &key, |game| {
        game.insert("unlockedAchievementCount".into(), json!(0));
    })?;
    let list = get_unlocked_achievements(app, object_id, shop).await?;
    app.emit(&format!("on-update-achievements-{object_id}-{shop}"), [list]).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(name: &str, t: i64) -> Unlock {
        Unlock { name: name.into(), unlock_time: t }
    }

    #[test]
    fn recount_heals_doubled_unlocks() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:1", &json!({ "achievementCount": 3, "unlockedAchievementCount": 4 })).unwrap();
        store.put(CATALOGUE, "steam:1", &json!({ "achievements": [{ "name": "A" }, { "name": "B" }, { "name": "C" }] })).unwrap();
        let doubled = json!([{ "name": "A", "unlockTime": 1 }, { "name": "B", "unlockTime": 2 }, { "name": "A", "unlockTime": 1 }, { "name": "b", "unlockTime": 2 }]);
        store.put(UNLOCKED, "steam:1", &doubled).unwrap();
        assert_eq!(unlocked(&store, "steam:1").len(), 2);
        recount_all(&store).unwrap();
        let game = store.get("games", "steam:1").unwrap();
        assert_eq!((game["unlockedAchievementCount"].as_i64(), game["achievementCount"].as_i64()), (Some(2), Some(3)));
    }

    #[test]
    fn recount_keeps_counts_copied_from_the_pc() {
        let store = Store::memory().unwrap();
        let game = json!({ "mirrored": true, "achievementCount": 3, "unlockedAchievementCount": 2 });
        store.put("games", "steam:3", &game).unwrap();
        store_counts(&store, "steam:3", &[], &[json!({ "name": "A" })]).unwrap();
        assert_eq!(store.get("games", "steam:3").unwrap(), game);
    }

    #[test]
    fn recount_covers_games_with_a_catalogue_but_no_unlocks() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:2", &json!({ "title": "G" })).unwrap();
        store.put(CATALOGUE, "steam:2", &json!({ "achievements": [{ "name": "A" }, { "name": "B" }] })).unwrap();
        recount_all(&store).unwrap();
        let game = store.get("games", "steam:2").unwrap();
        assert_eq!((game["unlockedAchievementCount"].as_i64(), game["achievementCount"].as_i64()), (Some(0), Some(2)));
    }

    #[test]
    fn backfill_skips_custom_deleted_and_already_fetched() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:1", &json!({ "shop": "steam", "objectId": "1" })).unwrap();
        store.put("games", "steam:2", &json!({ "shop": "steam", "objectId": "2" })).unwrap();
        store.put("games", "steam:3", &json!({ "shop": "steam", "objectId": "3", "isDeleted": true })).unwrap();
        store.put("games", "custom:4", &json!({ "shop": "custom", "objectId": "4" })).unwrap();
        store.put(CATALOGUE, "steam:2", &json!({ "achievements": [] })).unwrap();
        assert_eq!(missing_catalogues(&store), vec![("steam".to_string(), "1".to_string())]);
    }

    #[test]
    fn keeps_only_unseen_names_uppercased() {
        let stored = vec![json!({ "name": "ACH_A", "unlockTime": 1 })];
        let fresh = new_unlocks(&stored, &[u("ach_a", 5), u("ach_b", 2), u("ACH_B", 9)]);
        assert_eq!(fresh, vec![json!({ "name": "ACH_B", "unlockTime": 2 })]);
    }

    fn names(unlocks: &[Unlock]) -> Vec<&str> {
        unlocks.iter().map(|u| u.name.as_str()).collect()
    }

    #[test]
    fn parse_all_splits_steam_client_files() {
        let dir = std::env::temp_dir().join(format!("chimaera-split-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let cache = dir.join("860510.json");
        std::fs::write(&cache, r#"[["achievements", { "data": { "vecHighlight": [{ "strID": "S1", "bAchieved": true, "rtUnlocked": 3 }] } }]]"#).unwrap();
        let goldberg = dir.join("achievements.json");
        std::fs::write(&goldberg, r#"{ "G1": { "earned": true, "earned_time": 5 } }"#).unwrap();
        let files = [
            AchievementFile { cracker: achievement_files::Cracker::Steam, path: cache },
            AchievementFile { cracker: achievement_files::Cracker::Goldberg, path: goldberg },
        ];
        let (steam, other) = parse_all(&files);
        assert_eq!(names(&steam), ["S1"]);
        assert_eq!(names(&other), ["G1"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn watches_every_install_of_a_grouped_game() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:860510", &json!({ "shop": "steam", "objectId": "860510", "title": "LN2", "executablePath": r"C:\Steam\ln2.exe" })).unwrap();
        let art = "https://shared.steamstatic.com/store_item_assets/steam/apps/860510/library_600x900_2x.jpg";
        let gog = json!({ "shop": "custom", "objectId": "gog-1", "launcher": "gog", "iconUrl": art, "title": "LN2", "executablePath": r"C:\GOG\ln2.exe" });
        store.put("games", "custom:gog-1", &gog).unwrap();
        // Playing the GOG copy leaves the Steam record's exe alone, so its folder is scanned too.
        let watched = watched_games(&store);
        assert_eq!(watched.len(), 1);
        assert_eq!(watched[0].2.exes, [r"C:\Steam\ln2.exe", r"C:\GOG\ln2.exe"]);
    }

    #[test]
    fn watches_a_custom_game_by_its_chosen_steam_app_id() {
        let store = Store::memory().unwrap();
        store.put("games", "custom:mine", &json!({ "shop": "custom", "objectId": "mine", "title": "Mine", "steamAppId": "620", "executablePath": "/g/p2.exe" })).unwrap();
        store.put("games", "custom:other", &json!({ "shop": "custom", "objectId": "other", "title": "Other" })).unwrap();
        let watched = watched_games(&store);
        assert_eq!(watched.len(), 1);
        assert_eq!((watched[0].0.as_str(), watched[0].1.as_str(), watched[0].2.app_id.as_deref()), ("custom", "mine", Some("620")));

        // Once the Steam record is in the library, the copy is watched through it instead.
        store.put("games", "steam:620", &json!({ "shop": "steam", "objectId": "620", "title": "Portal 2" })).unwrap();
        let watched = watched_games(&store);
        assert_eq!(watched.len(), 1);
        assert_eq!(watched[0].1, "620");
        assert_eq!(watched[0].2.exes, ["/g/p2.exe"]);
    }

    #[test]
    fn linux_watches_each_copys_prefix() {
        if !cfg!(target_os = "linux") {
            return;
        }
        let store = Store::memory().unwrap();
        store.put("games", "steam:860510", &json!({ "shop": "steam", "objectId": "860510", "title": "LN2", "executablePath": "/lib/steamapps/common/LN2/ln2.exe" })).unwrap();
        let art = "https://shared.steamstatic.com/store_item_assets/steam/apps/860510/library_600x900_2x.jpg";
        let gog = json!({ "shop": "custom", "objectId": "gog-1", "launcher": "gog", "iconUrl": art, "title": "LN2", "executablePath": "/games/LN2/ln2.exe", "winePrefixPath": "/pfx/ln2" });
        store.put("games", "custom:gog-1", &gog).unwrap();
        let watched = watched_games(&store);
        assert_eq!(watched[0].2.prefixes, [PathBuf::from("/lib/steamapps/compatdata/860510/pfx"), PathBuf::from("/pfx/ln2")]);
    }

    #[test]
    fn same_unlock_from_both_sources_is_new_once() {
        // The watcher merges the Steam list first, so a crack file repeating it adds nothing (and shows no second pop-up).
        let from_steam = new_unlocks(&[], &[u("ACH_A", 3)]);
        assert_eq!(from_steam.len(), 1);
        assert!(new_unlocks(&from_steam, &[u("ach_a", 4)]).is_empty());
    }

    #[test]
    fn only_steam_unlocks_earned_while_running_are_announced() {
        let (history, now) = split_at(vec![u("OLD", 1_000), u("NO_TIME", 0), u("NEW", 5_000)], 5_000);
        assert_eq!((names(&history), names(&now)), (vec!["OLD", "NO_TIME"], vec!["NEW"]));
    }

    #[test]
    fn counts_only_real_catalogue_unlocks() {
        let unlocked = vec![json!({ "name": "A", "unlockTime": 1 }), json!({ "name": "GONE", "unlockTime": 1 }), json!({ "name": "B", "unlockTime": 0 })];
        let catalogue = vec![json!({ "name": "a" }), json!({ "name": "b" })];
        assert_eq!(unlocked_count(&unlocked, &catalogue), 1);
        assert_eq!(unlocked_count(&unlocked, &[]), 2);
    }

    #[test]
    fn orders_like_the_game_page() {
        let catalogue = vec![
            json!({ "name": "hidden", "hidden": true, "description": "secret", "icon": "i", "icongray": "https://x/" }),
            json!({ "name": "old", "hidden": false }),
            json!({ "name": "new", "hidden": false }),
            json!({ "name": "locked", "hidden": false, "description": "d" }),
        ];
        let unlocked = vec![json!({ "name": "OLD", "unlockTime": 1 }), json!({ "name": "NEW", "unlockTime": 2 })];
        let list = user_achievements(&catalogue, &unlocked, &Value::Null);
        let names: Vec<&str> = list.as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["new", "old", "locked", "hidden"]);
        assert!(list[3].get("description").is_none());
        assert_eq!(list[3]["hiddenDescription"], "secret");
        assert_eq!(list[3]["icongray"], "i");
        assert_eq!(list[2]["description"], "d");
    }
}
