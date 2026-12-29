//! Process watcher and playtime: the Windows path of src/main/services/process-watcher.ts.
//! Every 2 s it matches running exes against each game's executable and tracking paths.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

use crate::games::update;
use crate::launch::{close_launcher_window, is_batch_file, LauncherStatuses};
use crate::library::{group_winners, iso_now, now_ms, rank_better};
use crate::store::Store;

const INTERVAL: Duration = Duration::from_secs(2);

/// Runs the next tick now instead of at the end of `INTERVAL`.
static WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();

pub struct Session {
    first: Instant,
    last: Instant,
    started_at_ms: u64,
}

/// Running games by store key.
#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Session>>);

impl Sessions {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Session>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn contains(&self, key: &str) -> bool {
        self.lock().contains_key(key)
    }

    pub fn is_empty(&self) -> bool {
        self.lock().is_empty()
    }

    /// getGamesRunning.
    pub fn running(&self) -> Value {
        let now = Instant::now();
        Value::Array(
            self.lock()
                .iter()
                .map(|(id, s)| json!({ "id": id, "sessionDurationInMillis": now.duration_since(s.first).as_millis() as u64 }))
                .collect(),
        )
    }
}

/// Windows paths are case-insensitive and may mix separators.
pub(crate) fn path_key(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

/// Whether `game` is running, given the lowercased exe paths of all processes.
pub fn game_matches(game: &Value, running: &HashSet<String>) -> bool {
    let Some(exe) = game["executablePath"].as_str().filter(|e| !e.is_empty()) else { return false };
    let tracking: Vec<&str> = game["trackingExecutablePaths"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|p| !p.is_empty()).collect();
    if is_batch_file(exe) && tracking.is_empty() {
        // A .bat exits or hands off, so with no exe to follow, watch its folder.
        let exe = path_key(exe);
        let Some((dir, _)) = exe.rsplit_once('\\') else { return false };
        let prefix = format!("{}\\", dir.trim_end_matches('\\'));
        return running.iter().any(|p| p.starts_with(&prefix));
    }
    let follows_script_folder = !is_shell_script(exe) || tracking.is_empty();
    let mut paths = tracking;
    if !is_batch_file(exe) {
        paths.push(exe);
    }
    paths.iter().any(|p| running.contains(&path_key(p)))
        || linux_game_folder(exe).filter(|_| follows_script_folder).is_some_and(|folder| running.iter().any(|r| in_folder(r.strip_prefix(CWD).unwrap_or(r), &folder)))
}

/// Patches the current record, so a rename or path change made mid-session survives the tick.
fn add_playtime(store: &Store, key: &str, delta: Duration) -> Result<(), String> {
    update(store, key, |game| {
        let total = game.get("playTimeInMilliseconds").and_then(Value::as_f64).unwrap_or(0.0) + delta.as_millis() as f64;
        game.insert("playTimeInMilliseconds".into(), json!(total));
        game.insert("lastTimePlayed".into(), json!(iso_now()));
    })
    .map(|_| ())
}

/// Ends a session: adds the last stretch of playtime and records the session, like onCloseGame.
pub fn close_session(store: &Store, key: &str, session: Session, now: Instant) -> Result<(), String> {
    add_playtime(store, key, now.duration_since(session.last))?;
    let duration = now.duration_since(session.first).as_millis() as u64;
    if duration > 0 {
        let record = json!({ "gameKey": key, "startedAt": session.started_at_ms, "endedAt": session.started_at_ms + duration, "durationMs": duration });
        // Millisecond keys sort after the imported zero-padded row ids.
        store.put("playSessions", &format!("{:013}", session.started_at_ms), &record)?;
    }
    Ok(())
}

pub(crate) fn running_exes(system: &mut sysinfo::System) -> HashSet<String> {
    // Always, not OnlyIfNotSet: sysinfo keys processes by PID only, and Windows recycles PIDs
    // within the 2 s tick, so a cached exe makes an unrelated process look like a game.
    // Without tasks: Linux lists every thread as a process, five times the work for the same keys.
    let kind = sysinfo::ProcessRefreshKind::nothing().without_tasks().with_exe(sysinfo::UpdateKind::Always);
    let kind = if cfg!(windows) { kind } else { kind.with_cwd(sysinfo::UpdateKind::Always).with_cmd(sysinfo::UpdateKind::Always) };
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, kind);
    system.processes().values().flat_map(process_keys).collect()
}

/// The path keys one process stands for in the running set.
fn process_keys(process: &sysinfo::Process) -> Vec<String> {
    let mut keys: Vec<String> = process.exe().map(|exe| path_key(&exe.to_string_lossy())).into_iter().collect();
    // Wine/Proton games run as the wine binary, so their working folder and argv[0] show the game.
    if !cfg!(windows) && counts_by_folder(&process.name().to_string_lossy(), process.exe()) {
        keys.extend(process.cwd().map(|cwd| format!("{CWD}{}", path_key(&cwd.to_string_lossy()))));
        keys.extend(process.cmd().first().and_then(|arg| wine_exe_key(&arg.to_string_lossy())));
    }
    keys
}

/// The processes that count as one of `games` running, plus `launched` and everything it started:
/// a Flatpak or a wrapper script opens the emulator's window from a child process.
pub fn game_pids(games: &[Value], launched: Option<u32>) -> HashSet<u32> {
    let mut system = sysinfo::System::new();
    running_exes(&mut system);
    let matches = |p: &sysinfo::Process| {
        let keys = process_keys(p).into_iter().collect();
        games.iter().any(|game| game_matches(game, &keys))
    };
    let mut pids: HashSet<u32> = system.processes().iter().filter(|(_, p)| p.thread_kind().is_none() && matches(p)).map(|(pid, _)| pid.as_u32()).collect();
    if let Some(root) = launched {
        let parents = system.processes().iter().filter_map(|(pid, p)| Some((pid.as_u32(), p.parent()?.as_u32()))).collect();
        pids.extend(with_descendants(root, &parents));
    }
    pids
}

fn with_descendants(root: u32, parents: &HashMap<u32, u32>) -> HashSet<u32> {
    let mut found = HashSet::from([root]);
    loop {
        let children: Vec<u32> = parents.iter().filter(|(pid, parent)| found.contains(parent) && !found.contains(pid)).map(|(pid, _)| *pid).collect();
        if children.is_empty() {
            return found;
        }
        found.extend(children);
    }
}

/// The records a session under `key` can stand for. The session goes to the winner of a group of
/// copies, so the copy that really runs can be another record.
pub fn session_games(games: &[(String, Value)], key: &str) -> Vec<Value> {
    let live: Vec<(String, Value)> = games.iter().filter(|(_, g)| !g["isDeleted"].as_bool().unwrap_or(false)).cloned().collect();
    let winners = group_winners(&live);
    live.into_iter().filter(|(k, _)| k == key || winners.get(k).is_some_and(|winner| winner == key)).map(|(_, game)| game).collect()
}

/// `session_games`, with the engine behind a bundled game's session.
pub fn session_programs(app: &AppHandle, games: &[(String, Value)], key: &str) -> Vec<Value> {
    let mut programs = session_games(games, key);
    programs.extend(crate::bundled_games::session_binaries(app, key).into_iter().map(|exe| json!({ "executablePath": exe })));
    programs
}

/// hasLinuxCompatibilityProcessMatch: only a Windows program under wine stands for the game by its
/// folder. umu-run, pressure-vessel, Proton's steam.exe shim and shells also sit in the game folder
/// while Proton sets up, sometimes for minutes, and must not count as the game running.
pub(crate) fn counts_by_folder(name: &str, exe: Option<&std::path::Path>) -> bool {
    let name = name.to_lowercase();
    exe.is_some_and(|e| e.to_string_lossy().to_lowercase().contains("wine")) && !matches!(name.as_str(), "" | "steam.exe" | "wineserver")
}

/// Path key of the Windows program wine runs, from its argv[0]. Wine maps Z: to the Linux root;
/// other drives live inside the prefix. VODKA needs this: it works from its data folder.
fn wine_exe_key(arg: &str) -> Option<String> {
    path_key(arg).strip_prefix("z:").filter(|path| path.starts_with('\\')).map(str::to_string)
}

fn is_shell_script(exe: &str) -> bool {
    exe.to_lowercase().ends_with(".sh")
}

/// Marks a process's working folder in the running set; exe entries never start with it.
const CWD: &str = "cwd:";

/// Linux has no process for a game saved as a Windows .exe (Steam runs the native build or
/// Proton runs wine), and a .sh hands off to another program, so a process inside its folder counts. The folder is resolved because
/// Steam paths often go through the ~/.steam symlink. None on Windows or for native exes outside Steam,
/// whose own process is the match.
pub fn linux_game_folder(exe: &str) -> Option<String> {
    if cfg!(windows) || !(exe.to_lowercase().ends_with(".exe") || is_batch_file(exe) || is_shell_script(exe) || steam_install_root(exe).is_some()) {
        return None;
    }
    let dir = steam_install_root(exe).or_else(|| std::path::Path::new(exe).parent().filter(|d| d.components().count() > 2).map(|d| d.to_path_buf()))?;
    // A game kept right in the home folder would claim every program under it.
    if std::env::home_dir().is_some_and(|home| home.starts_with(&dir)) {
        return None;
    }
    let dir = std::fs::canonicalize(&dir).unwrap_or(dir);
    Some(path_key(&dir.to_string_lossy()))
}

/// `<library>/steamapps/common/<Game>` for an exe Steam installed. Steam's native build can run
/// from anywhere in it (tModLoader's saved exe is LaunchUtils/busybox64.exe, but it runs as dotnet/dotnet).
fn steam_install_root(exe: &str) -> Option<std::path::PathBuf> {
    let at = exe.find("/steamapps/common/")? + "/steamapps/common/".len();
    let game = exe[at..].split('/').next().filter(|g| !g.is_empty())?;
    exe[at + game.len()..].contains('/').then(|| std::path::PathBuf::from(&exe[..at + game.len()]))
}

pub(crate) fn in_folder(path_key: &str, folder: &str) -> bool {
    path_key.strip_prefix(folder).is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

/// The records that earn this tick's playtime. A running copy of a grouped game is credited
/// to its group's winner, so the grouped tile shows it running. When separate records share
/// one exe, the one launched last (then the best-ranked) gets it, never both.
pub fn credited_keys(games: &[(String, Value)], running: &HashSet<String>) -> HashSet<String> {
    let live: Vec<(String, Value)> = games.iter().filter(|(_, g)| !g["isDeleted"].as_bool().unwrap_or(false)).cloned().collect();
    let winners = group_winners(&live);
    let launched_later = |a: &Value, b: &Value| {
        let at = |g: &Value| g["lastLaunchedAt"].as_str().unwrap_or_default().to_string();
        at(a) > at(b) || (at(a) == at(b) && rank_better(a, b))
    };
    let mut by_exe: HashMap<String, &(String, Value)> = HashMap::new();
    for entry in live.iter().filter(|(_, g)| game_matches(g, running)) {
        let exe = path_key(entry.1["executablePath"].as_str().unwrap_or_default());
        match by_exe.get(&exe) {
            Some(best) if !launched_later(&entry.1, &best.1) => {}
            _ => {
                by_exe.insert(exe, entry);
            }
        }
    }
    by_exe.into_values().map(|(key, _)| winners.get(key).cloned().unwrap_or_else(|| key.clone())).collect()
}

// shortcut: no Steam playtime policy, Hydra sync, achievement watcher or souvenir capture on exit;
// local playtime always counts. Those hook in with Steam (F7) and achievements (F6).
fn tick(app: &AppHandle, running: &HashSet<String>, pids: &HashSet<u32>, was_idle: &mut bool) -> Result<(), String> {
    let store = app.state::<Store>();
    let sessions = app.state::<Sessions>();
    let now = Instant::now();
    #[cfg(windows)]
    let was_playing = !sessions.is_empty();
    let games = store.entries("games")?;
    #[cfg(desktop)]
    crate::tray::refresh(app, &games);
    let mut credited = credited_keys(&games, running);
    // Classics games have no exe of their own: their emulator's PID stands in.
    credited.extend(app.state::<crate::classics_launch::EmulatorPids>().alive(pids));
    credited.extend(crate::bundled_games::running_key(app, running));
    for (key, game) in games {
        if game["isDeleted"].as_bool().unwrap_or(false) {
            continue;
        }
        let matched = credited.contains(&key);
        let mut all = sessions.lock();
        match (matched, all.get_mut(&key)) {
            (true, Some(session)) => {
                let delta = now.duration_since(session.last);
                session.last = now;
                drop(all);
                add_playtime(&store, &key, delta)?;
            }
            (true, None) => {
                all.insert(key.clone(), Session { first: now, last: now, started_at_ms: now_ms() });
                drop(all);
                app.state::<LauncherStatuses>().send(app, &key, "game_started");
                close_launcher_window(app);
                if store.get("", "userPreferences")?["hideToTrayOnGameStart"].as_bool().unwrap_or(false) {
                    if let Some(main) = app.get_webview_window("main") {
                        let _ = main.hide();
                    }
                }
                crate::webview_memory::refresh(app);
            }
            (false, Some(_)) => {
                let session = all.remove(&key).unwrap();
                drop(all);
                close_session(&store, &key, session, now)?;
                crate::webview_memory::refresh(app);
                if game["automaticCloudSync"].as_bool().unwrap_or(false) {
                    let (app, shop, object_id) = (app.clone(), game["shop"].as_str().unwrap_or_default().to_string(), game["objectId"].as_str().unwrap_or_default().to_string());
                    tauri::async_runtime::spawn(async move {
                        if let Err(e) = crate::google_drive::auto_backup(&app, &shop, &object_id).await {
                            eprintln!("[google-drive] auto backup of {shop}:{object_id} failed: {e}");
                        }
                    });
                }
            }
            (false, None) => {}
        }
    }
    // Running sessions carry a live duration, so only the idle case can be deduped.
    let running_games = sessions.running();
    let idle = running_games.as_array().is_some_and(Vec::is_empty);
    if !idle || !*was_idle {
        app.emit("on-games-running", [running_games]).map_err(|e| e.to_string())?;
    }
    #[cfg(desktop)]
    if idle != *was_idle {
        #[cfg(target_os = "linux")]
        if idle { crate::game_focus::stop() } else { crate::game_focus::start(app) }
        if idle {
            crate::overlay::close(app);
            crate::overlay_browser::close(app);
        }
        crate::hud::refresh(app);
    }
    *was_idle = idle;
    #[cfg(windows)]
    match (was_playing, !idle) {
        (false, true) => crate::hotkey::apply(app),
        (true, false) => crate::hotkey::release(app),
        _ => {}
    }
    Ok(())
}

/// After Close: checks every quarter second, for up to 5 s, so the game shows as ended once it is gone.
pub fn follow_close(app: &AppHandle, key: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if !app.state::<Sessions>().contains(&key) {
                return;
            }
            WAKE.notify_one();
        }
    });
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut system = sysinfo::System::new();
        let mut was_idle = false;
        loop {
            let _ = tokio::time::timeout(INTERVAL, WAKE.notified()).await;
            let running = running_exes(&mut system);
            let pids: HashSet<u32> = system.processes().keys().map(|p| p.as_u32()).collect();
            if let Err(error) = tick(&app, &running, &pids, &mut was_idle) {
                eprintln!("[watcher] tick failed: {error}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running(paths: &[&str]) -> HashSet<String> {
        paths.iter().map(|p| path_key(p)).collect()
    }

    fn keys(set: HashSet<String>) -> Vec<String> {
        let mut keys: Vec<String> = set.into_iter().collect();
        keys.sort();
        keys
    }

    fn shared_pair() -> Vec<(String, Value)> {
        vec![
            ("steam:1".into(), json!({ "shop": "steam", "executablePath": r"C:\G\a.exe" })),
            ("custom:gog-1".into(), json!({ "shop": "custom", "executablePath": "c:/g/A.exe" })),
        ]
    }

    #[test]
    fn steam_games_use_their_install_folder() {
        assert_eq!(steam_install_root("/s/steamapps/common/tModLoader/LaunchUtils/busybox64.exe"), Some("/s/steamapps/common/tModLoader".into()));
        assert_eq!(steam_install_root("/s/steamapps/common/Terraria/Terraria.exe"), Some("/s/steamapps/common/Terraria".into()));
        assert_eq!(steam_install_root("/s/steamapps/common/Game.exe"), None);
        if !cfg!(windows) {
            // Steam's StardewValley script hands off to another program in the folder.
            assert!(game_matches(&json!({ "executablePath": "/nowhere/steamapps/common/Stardew Valley/StardewValley" }), &running(&["/nowhere/steamapps/common/Stardew Valley/Stardew Valley"])));
        }
        assert_eq!(steam_install_root("/home/u/Games/RimWorld/RimWorldWin64.exe"), None);
        let folder = linux_game_folder("/nowhere/steamapps/common/tModLoader/LaunchUtils/busybox64.exe").unwrap();
        assert!(game_matches(&json!({ "executablePath": "/nowhere/steamapps/common/tModLoader/LaunchUtils/busybox64.exe" }), &running(&["/nowhere/steamapps/common/tModLoader/dotnet/dotnet"])), "{folder}");
    }

    #[test]
    fn only_wine_programs_count_by_folder() {
        let preloader = Some(std::path::Path::new("/s/Proton - Experimental/files/lib/wine/i386-unix/wine64-preloader"));
        assert!(counts_by_folder("RimWorldWin64.e", preloader));
        assert!(counts_by_folder("UnityCrashHandl", preloader));
        assert!(!counts_by_folder("steam.exe", preloader));
        assert!(!counts_by_folder("umu-run", Some(std::path::Path::new("/usr/bin/python3.14"))));
        assert!(!counts_by_folder("pv-adverb", Some(std::path::Path::new("/usr/lib/pressure-vessel/from-host/libexec/steam-runtime-tools-0/pv-adverb"))));
        assert!(!counts_by_folder("zsh", Some(std::path::Path::new("/usr/bin/zsh"))));
        assert!(!counts_by_folder("x", None));
    }

    #[cfg(not(windows))]
    #[test]
    fn a_script_counts_the_wine_program_in_its_folder() {
        let vodka = HashSet::from([wine_exe_key(r"Z:\nowhere\Games\vodka\v077\vodka.exe").unwrap()]);
        assert!(game_matches(&json!({ "executablePath": "/nowhere/Games/vodka/play-vodka.sh" }), &vodka));
        assert!(!game_matches(&json!({ "executablePath": "/nowhere/Games/other/play.sh" }), &vodka));
        // A tracked exe replaces the folder rule.
        assert!(!game_matches(&json!({ "executablePath": "/nowhere/Games/vodka/play-vodka.sh", "trackingExecutablePaths": ["/nowhere/x"] }), &vodka));
        assert_eq!(wine_exe_key(r"C:\windows\system32\explorer.exe"), None);
        let home = std::env::home_dir().unwrap();
        assert_eq!(linux_game_folder(&home.join("play.sh").to_string_lossy()), None);
        assert_eq!(linux_game_folder(&home.join("game.exe").to_string_lossy()), None);
    }

    #[test]
    fn shared_exe_credits_only_the_steam_record() {
        assert_eq!(keys(credited_keys(&shared_pair(), &running(&[r"C:\G\a.exe"]))), ["steam:1"]);
    }

    #[test]
    fn different_exes_are_both_credited() {
        let games = vec![
            ("steam:1".into(), json!({ "shop": "steam", "executablePath": r"C:\G\a.exe" })),
            ("custom:x".into(), json!({ "shop": "custom", "executablePath": r"C:\H\b.exe" })),
        ];
        assert_eq!(keys(credited_keys(&games, &running(&[r"C:\G\a.exe", r"C:\H\b.exe"]))), ["custom:x", "steam:1"]);
    }

    const LN2_ART: &str = "https://shared.steamstatic.com/store_item_assets/steam/apps/860510/library_600x900_2x.jpg";

    #[test]
    fn running_copy_is_credited_to_its_group_winner() {
        let games = vec![
            ("steam:860510".into(), json!({ "shop": "steam", "objectId": "860510", "title": "LN2", "executablePath": r"C:\Steam\ln2.exe" })),
            ("custom:gog-1".into(), json!({ "shop": "custom", "launcher": "gog", "iconUrl": LN2_ART, "title": "LN2", "executablePath": r"C:\GOG\ln2.exe" })),
        ];
        assert_eq!(keys(credited_keys(&games, &running(&[r"C:\GOG\ln2.exe"]))), ["steam:860510"]);
    }

    #[test]
    fn session_covers_the_copy_that_runs() {
        let games = vec![
            ("steam:860510".into(), json!({ "shop": "steam", "objectId": "860510", "title": "LN2" })),
            ("custom:gog-1".into(), json!({ "shop": "custom", "launcher": "gog", "iconUrl": LN2_ART, "title": "LN2", "executablePath": r"C:\GOG\ln2.exe" })),
            ("custom:x".into(), json!({ "shop": "custom", "title": "Other", "executablePath": r"C:\H\b.exe" })),
        ];
        let covered = session_games(&games, "steam:860510");
        assert_eq!(covered.len(), 2);
        assert!(covered.iter().any(|g| g["executablePath"] == r"C:\GOG\ln2.exe"));
        assert_eq!(session_games(&games, "custom:x").len(), 1);
    }

    #[test]
    fn descendants_follow_every_level_and_survive_a_loop() {
        let parents = HashMap::from([(2, 1), (3, 2), (9, 8), (1, 3)]);
        assert_eq!(with_descendants(1, &parents), HashSet::from([1, 2, 3]));
    }

    #[test]
    fn split_copy_launched_last_gets_the_credit() {
        let games = vec![
            ("steam:860510".into(), json!({ "shop": "steam", "objectId": "860510", "title": "LN2", "executablePath": r"C:\GOG\ln2.exe", "lastLaunchedAt": "2026-10-01T00:00:00.000Z" })),
            (
                "custom:gog-1".into(),
                json!({ "shop": "custom", "launcher": "gog", "iconUrl": LN2_ART, "title": "LN2", "executablePath": r"C:\GOG\ln2.exe", "dedupeExcluded": true, "lastLaunchedAt": "2026-10-31T00:00:00.000Z" }),
            ),
        ];
        assert_eq!(keys(credited_keys(&games, &running(&[r"C:\GOG\ln2.exe"]))), ["custom:gog-1"]);
    }

    #[test]
    fn deleted_records_are_ignored() {
        let mut games = shared_pair();
        games[0].1["isDeleted"] = json!(true);
        assert_eq!(keys(credited_keys(&games, &running(&[r"C:\G\a.exe"]))), ["custom:gog-1"]);
    }

    #[test]
    fn linux_matches_a_process_in_the_game_folder() {
        if cfg!(windows) {
            return;
        }
        let game = json!({ "executablePath": "/nonexistent/steamapps/common/Terraria/Terraria.exe" });
        let folder = path_key("/nonexistent/steamapps/common/Terraria");
        assert!(game_matches(&game, &HashSet::from([format!("{folder}\\terraria.bin.x86_64")])));
        assert!(game_matches(&game, &HashSet::from([format!("{CWD}{folder}")])));
        assert!(!game_matches(&game, &HashSet::from([format!("{CWD}{folder}2")])));
        assert!(!game_matches(&json!({ "executablePath": "/opt/game/run" }), &HashSet::from([format!("{CWD}{}", path_key("/opt/game"))])));
    }

    #[test]
    fn matches_exe_and_tracking_paths_case_insensitively() {
        let game = json!({ "executablePath": "C:\\Games\\Foo\\Foo.exe", "trackingExecutablePaths": ["C:\\Games\\Foo\\bin\\FooGame.exe"] });
        assert!(game_matches(&game, &running(&["c:/games/foo/foo.EXE"])));
        assert!(game_matches(&game, &running(&["C:\\Games\\Foo\\bin\\foogame.exe"])));
        assert!(!game_matches(&game, &running(&["C:\\Games\\Bar\\Foo.exe"])));
        assert!(!game_matches(&json!({}), &running(&["C:\\x.exe"])));
    }

    #[test]
    fn batch_launchers_watch_their_folder() {
        let game = json!({ "executablePath": "C:\\Games\\Foo\\start.bat" });
        assert!(game_matches(&game, &running(&["C:\\Games\\Foo\\sub\\game.exe"])));
        assert!(!game_matches(&game, &running(&["C:\\Games\\Foobar\\game.exe"])));
        let tracked = json!({ "executablePath": "C:\\Games\\Foo\\start.bat", "trackingExecutablePaths": ["C:\\Games\\Foo\\game.exe"] });
        assert!(!game_matches(&tracked, &running(&["C:\\Games\\Foo\\other.exe"])));
        assert!(game_matches(&tracked, &running(&["C:\\Games\\Foo\\game.exe"])));
    }

    #[test]
    fn closing_a_session_adds_playtime_and_records_it() {
        let store = Store::memory().unwrap();
        store.put("games", "steam:1", &json!({ "playTimeInMilliseconds": 1000 })).unwrap();
        let first = Instant::now();
        let session = Session { first, last: first + Duration::from_secs(4), started_at_ms: 1_793_404_800_000 };
        close_session(&store, "steam:1", session, first + Duration::from_secs(5)).unwrap();
        assert_eq!(store.get("games", "steam:1").unwrap()["playTimeInMilliseconds"], 2000.0);
        let record = store.get("playSessions", "1793404800000").unwrap();
        assert_eq!((record["durationMs"].as_u64(), record["endedAt"].as_u64()), (Some(5000), Some(1_793_404_805_000)));
    }

    #[test]
    fn threads_are_not_listed_as_processes() {
        let (stop, wait) = std::sync::mpsc::channel::<()>();
        let thread = std::thread::spawn(move || wait.recv());
        let mut system = sysinfo::System::new();
        running_exes(&mut system);
        assert!(system.process(sysinfo::Pid::from_u32(std::process::id())).is_some());
        assert!(system.processes().values().all(|p| p.thread_kind() != Some(sysinfo::ThreadKind::Userland)));
        drop(stop);
        let _ = thread.join().unwrap();
    }
}
