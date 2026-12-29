//! `openGame` / `closeGame` and the game-launcher window: the Windows path of
//! src/main/helpers/launch-game.ts, events/library/close-game.ts and
//! WindowManager.createGameLauncherWindow.

#[cfg(mobile)]
use crate::mobile_shim::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::games::{game_key, with_executable_path};
use crate::data_location::DataDir;
use crate::store::Store;

const LAUNCH_DELAY_MS: u64 = 2_000;
pub const LAUNCHER_LABEL: &str = "game-launcher";

/// Latest status per game and group ("compatibility" / "achievements"), as game-launcher-status.ts keeps them.
#[derive(Default)]
pub struct LauncherStatuses(Mutex<HashMap<String, Vec<(String, Value)>>>, Mutex<std::collections::HashSet<String>>);

impl LauncherStatuses {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Vec<(String, Value)>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get(&self, key: &str) -> Value {
        Value::Array(self.lock().get(key).map(|s| s.iter().map(|(_, p)| p.clone()).collect()).unwrap_or_default())
    }

    pub fn clear(&self, key: &str) {
        self.lock().remove(key);
        self.detected().remove(key);
    }

    fn detected(&self) -> std::sync::MutexGuard<'_, std::collections::HashSet<String>> {
        self.1.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// wasGameLauncherGameDetected: stays true after the game closes, until the next launch.
    pub fn was_detected(&self, key: &str) -> bool {
        self.detected().contains(key)
    }

    pub fn send(&self, app: &AppHandle, key: &str, status: &str) {
        self.send_detail(app, key, status, None);
    }

    pub fn send_detail(&self, app: &AppHandle, key: &str, status: &str, detail: Option<&str>) {
        if status == "game_started" {
            self.detected().insert(key.to_string());
        }
        let group = if matches!(status, "preparing_compatibility_layer" | "compatibility_layer_ready" | "compatibility_layer_failed" | "game_started") {
            "compatibility"
        } else {
            "achievements"
        };
        let payload = json!({ "gameKey": key, "status": status, "detail": detail });
        let mut all = self.lock();
        let statuses = all.entry(key.to_string()).or_default();
        statuses.retain(|(g, _)| g != group);
        statuses.push((group.to_string(), payload.clone()));
        drop(all);
        let _ = app.emit_to(LAUNCHER_LABEL, "game-launcher-status", [payload]);
    }
}

/// parseExecutablePath: a Windows shortcut stands for its target.
pub fn parse_executable_path(path: &str) -> String {
    #[cfg(windows)]
    if path.to_lowercase().ends_with(".lnk") {
        // lnk's link_target panics on malformed LinkInfo; a bad shortcut keeps its own path.
        let target = std::panic::catch_unwind(|| lnk::ShellLink::open(path, encoding_rs::WINDOWS_1252).ok()?.link_target());
        if let Ok(Some(target)) = target {
            return target;
        }
    }
    path.to_string()
}

/// string-argv: whitespace-separated, quotes group words and are dropped around a whole token.
pub fn split_args(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    for c in input.chars() {
        match quote {
            Some(q) if c == q => {
                quote = None;
                current.push(c);
            }
            None if c == '"' || c == '\'' => {
                quote = Some(c);
                current.push(c);
            }
            None if c.is_whitespace() => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            _ => current.push(c),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens.iter().map(|t| unquote(t)).collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct LaunchCommand {
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

fn is_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `"v"` or `'v'` -> `v`, as a shell does for `NAME="v"`.
fn unquote(value: &str) -> String {
    let quoted = value.len() >= 2 && (value.starts_with('"') && value.ends_with('"') || value.starts_with('\'') && value.ends_with('\''));
    if quoted { value[1..value.len() - 1].to_string() } else { value.to_string() }
}

/// resolveLaunchCommand without wrappers (gamemode / mangohud are Linux-only).
pub fn resolve_launch_command(base: &str, launch_options: Option<&str>) -> LaunchCommand {
    let tokens = split_args(launch_options.unwrap_or_default());
    let plain = |args| LaunchCommand { command: base.to_string(), args, env: Vec::new() };
    if !tokens.iter().any(|t| t == "%command%") {
        return plain(tokens);
    }
    let expanded: Vec<String> = tokens.into_iter().map(|t| if t == "%command%" { base.to_string() } else { t }).collect();
    let env_count = expanded.iter().take_while(|t| t.find('=').is_some_and(|i| i > 0 && is_env_name(&t[..i]))).count();
    let env = expanded[..env_count].iter().map(|t| t.split_once('=').map(|(k, v)| (k.to_string(), unquote(v))).unwrap()).collect();
    let rest = &expanded[env_count..];
    match rest.split_first() {
        Some((command, args)) => LaunchCommand { command: command.clone(), args: args.to_vec(), env },
        None => LaunchCommand { env, ..plain(Vec::new()) },
    }
}

fn is_windows_binary(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".exe") || is_batch_file(&lower)
}

/// Steam starts its own games with the Proton build the user picked for them.
fn steam_run_url(shop: &str, object_id: &str) -> Option<String> {
    (shop == "steam" && !object_id.is_empty() && object_id.bytes().all(|b| b.is_ascii_digit())).then(|| format!("steam://rungameid/{object_id}"))
}

const STEAM_START_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

// Not both names everywhere: under Proton every game has a `steam.exe` helper.
const STEAM_EXE: &str = if cfg!(windows) { "steam.exe" } else if cfg!(target_os = "macos") { "steam_osx" } else { "steam" };

fn steam_running() -> bool {
    let mut system = sysinfo::System::new();
    crate::watcher::running_exes(&mut system).iter().any(|exe| matches!(exe.rsplit(['/', '\\']).next(), Some(STEAM_EXE)))
}

/// True once Steam logged its first painted window after `from`, the log's length before the start.
/// Steam rotates the log now and then, so a shorter file is read whole.
fn steam_window_painted(log: &[u8], from: usize) -> bool {
    const PAINTED: &[u8] = b"STARTUP main window painted";
    log.get(from..).unwrap_or(log).windows(PAINTED.len()).any(|w| w == PAINTED)
}

/// Steam asks some games' "which version?" question in its window. Asked while Steam still starts,
/// the question can get lost: the launch then hangs and later ones are ignored. So a closed Steam is
/// started first, and gets the game once its window is up.
pub(crate) fn start_steam_first(open: impl Fn(&str) -> Result<(), String>) -> Result<(), String> {
    // A second Play during the wait must not reach Steam early.
    static STARTING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = STARTING.lock().unwrap_or_else(|e| e.into_inner());
    if steam_running() {
        return Ok(());
    }
    let Some(log) = crate::steam_shortcuts::steam_path().map(|s| s.join("logs/console_log.txt")) else { return Ok(()) };
    let from = std::fs::metadata(&log).map_or(0, |m| m.len() as usize);
    open("steam://open/main")?;
    let started = std::time::Instant::now();
    // shortcut: a Steam that needs longer (a big client update) gets the game anyway, as before.
    while started.elapsed() < STEAM_START_WAIT {
        std::thread::sleep(std::time::Duration::from_millis(500));
        if std::fs::read(&log).is_ok_and(|text| steam_window_painted(&text, from)) {
            std::thread::sleep(std::time::Duration::from_secs(2));
            break;
        }
    }
    Ok(())
}

async fn open_in_steam(app: &AppHandle, url: String) -> Result<(), String> {
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        let open = |url: &str| crate::proton::open_url(&app, url);
        start_steam_first(open)?;
        open(&url)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Runs the resolved command under Wine, keeping its env and arguments.
fn wine_command(launch: LaunchCommand) -> LaunchCommand {
    LaunchCommand { command: "wine".into(), args: std::iter::once(launch.command).chain(launch.args).collect(), env: launch.env }
}

pub fn is_batch_file(command: &str) -> bool {
    let lower = command.to_lowercase();
    lower.ends_with(".bat") || lower.ends_with(".cmd")
}

/// buildWindowsBatchCommand: every part quoted, inner quotes doubled.
pub fn batch_command_line(command: &str, args: &[String]) -> String {
    std::iter::once(command).chain(args.iter().map(String::as_str)).map(|v| format!("\"{}\"", v.replace('"', "\"\""))).collect::<Vec<_>>().join(" ")
}

pub(crate) fn spawn_detached(launch: &LaunchCommand, cwd: &Path) -> std::io::Result<()> {
    let mut command = if cfg!(windows) && is_batch_file(&launch.command) {
        let mut cmd = std::process::Command::new("cmd.exe");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // What Node's spawn(..., { shell: true }) runs.
            cmd.raw_arg(format!("/d /s /c \"{}\"", batch_command_line(&launch.command, &launch.args)));
        }
        cmd
    } else {
        let mut cmd = std::process::Command::new(&launch.command);
        cmd.args(&launch.args);
        cmd
    };
    crate::proton::use_host_env(&mut command).current_dir(cwd).envs(launch.env.iter().cloned()).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    let mut child = command.spawn()?;
    // Reaped on its own thread so a finished launch never stays defunct.
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// `launchExternal`: a launcher URI, or a launcher client exe with its arguments.
async fn launch_external(app: &AppHandle, launch: &Value) -> Result<(), String> {
    match launch["kind"].as_str() {
        Some("uri") if launch["uri"].as_str().is_some_and(|u| u.starts_with("steam://")) => open_in_steam(app, launch["uri"].as_str().unwrap_or_default().to_string()).await,
        Some("uri") => crate::proton::open_url(app, launch["uri"].as_str().unwrap_or_default()),
        Some("exe") => {
            let command = launch["path"].as_str().unwrap_or_default().to_string();
            let args = launch["args"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default();
            let cwd = Path::new(&command).parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new(".")).to_path_buf();
            spawn_detached(&LaunchCommand { command, args, env: vec![] }, &cwd).map_err(|e| e.to_string())
        }
        other => Err(format!("unknown external launch kind {other:?}")),
    }
}

/// The record after launching `exe` for it. The exe is saved only when the record has none
/// that still exists: playing another copy of a grouped game keeps this record's own install.
/// `lastLaunchedAt` tells the playtime watcher which of several records sharing an exe ran it.
pub fn record_launch(game: Value, exe: &str, launch_options: Option<&str>, own_exe_exists: bool) -> Value {
    let mut game = if own_exe_exists { game } else { with_executable_path(game, Some(exe)) };
    game["launchOptions"] = json!(launch_options);
    game["lastLaunchedAt"] = json!(crate::library::iso_now());
    game
}

/// `openGame`.
pub async fn open_game(app: &AppHandle, shop: &str, object_id: &str, executable_path: &str, launch_options: Option<&str>) -> Result<Value, String> {
    // Bundled games start through their own package, not a picked exe.
    if shop == "custom" && crate::bundled_games::is_bundled(object_id) {
        return crate::bundled_games::play(app, object_id);
    }
    let store = app.state::<Store>();
    let key = game_key(shop, object_id);
    let parsed = parse_executable_path(executable_path);
    // Imported launcher games start through their own launcher; the watcher still tracks playtime.
    if let Some(launch) = store.get("games", &key)?.get("externalLaunch").filter(|l| l.is_object()) {
        match launch_external(app, launch).await {
            Ok(()) => return Ok(Value::Null),
            Err(error) => eprintln!("[launch] external launch failed for {key}, falling back to the executable: {error}"),
        }
    }
    if executable_path.is_empty() || !Path::new(executable_path).exists() || !Path::new(&parsed).exists() {
        app.emit("on-game-executable-not-found", [shop, object_id]).map_err(|e| e.to_string())?;
        return Ok(Value::Null);
    }
    let game = store.get("games", &key)?;
    if !game.is_null() {
        let own_exists = game["executablePath"].as_str().is_some_and(|own| !own.is_empty() && Path::new(&parse_executable_path(own)).exists());
        store.put("games", &key, &record_launch(game, &parsed, launch_options, own_exists))?;
    }

    app.state::<LauncherStatuses>().clear(&key);
    open_launcher_window(app, shop, object_id)?;
    crate::common_redist::preflight(app).await;
    tokio::time::sleep(std::time::Duration::from_millis(LAUNCH_DELAY_MS)).await;

    let mut launch = resolve_launch_command(&parsed, launch_options);
    // On Windows `-modded` turns the shell open below into a direct spawn; Cyberpunk needs no elevation.
    crate::mods::cyberpunk::add_launch_needs(&mut launch, Path::new(&parsed));
    crate::mods::deploy::add_launch_needs(&mut launch, Path::new(&parsed));
    let cwd = Path::new(&parsed).parent().unwrap_or(Path::new("."));
    // Native Steam builds need Steam's runtime too. A mod loader's .sh or the user's own launch options still run directly.
    if !cfg!(windows) && !is_windows_binary(&parsed) && !parsed.to_lowercase().ends_with(".sh") && launch.args.is_empty() && launch.env.is_empty() && crate::proton::is_steam_install(&parsed) {
        if let Some(url) = steam_run_url(shop, object_id) {
            return open_in_steam(app, url).await.map(|_| Value::Null);
        }
    }
    if !cfg!(windows) && is_windows_binary(&parsed) {
        // Opening an .exe on Linux hands it to the desktop's default app (a browser downloads it).
        let steam_url = steam_run_url(shop, object_id).filter(|_| crate::proton::is_steam_install(&parsed));
        let data_dir = app.path().chimaera_data_dir().map_err(|e| e.to_string())?;
        let mut umu = crate::umu_updater::umu_program(&data_dir);
        if umu.is_none() && steam_url.is_none() {
            // Upstream always has its bundled umu-run; Chimaera fetches one first, so wait for it here.
            app.state::<LauncherStatuses>().send_detail(app, &key, "preparing_compatibility_layer", Some("Downloading umu-launcher"));
            crate::umu_updater::check_for_updates(data_dir.clone()).await;
            umu = crate::umu_updater::umu_program(&data_dir);
        } else {
            // As upstream: each launch also checks for a newer managed umu-run, in the background.
            tauri::async_runtime::spawn(crate::umu_updater::check_for_updates(data_dir));
        }
        let result = match steam_url {
            Some(url) => open_in_steam(app, url).await,
            None if umu.is_some() => match proton_launch(app, &store, &key, umu.as_deref().unwrap_or_default(), steam_run_url(shop, object_id).map(|_| object_id), &parsed, launch.clone(), cwd).await {
                Ok(()) => Ok(()),
                Err(umu_error) => wine_fallback(app, &store, &key, launch, cwd, umu_error),
            },
            None => wine_fallback(app, &store, &key, launch, cwd, "umu-run is not installed".into()),
        };
        if let Err(error) = result {
            eprintln!("[launch] failed to launch {key}: {error}");
        }
        return Ok(Value::Null);
    }
    if launch.command == parsed && launch.args.is_empty() && launch.env.is_empty() {
        // Linux: xdg-open shows a .sh in a text editor, so run it; what cannot run still opens below.
        if !cfg!(windows) && spawn_detached(&launch, cwd).is_ok() {
            return Ok(Value::Null);
        }
        // shell.openPath: lets Windows pick the handler and UAC prompt, as Electron did.
        app.opener().open_path(&parsed, None::<&str>).map_err(|e| e.to_string())?;
    } else if let Err(error) = spawn_detached(&launch, cwd) {
        eprintln!("[launch] failed to launch {key}: {error}");
    }
    Ok(Value::Null)
}

/// Runs a Windows game through umu-run with the game's Proton and its own prefix.
async fn proton_launch(app: &AppHandle, store: &Store, key: &str, umu: &[String], steam_id: Option<&str>, exe: &str, launch: LaunchCommand, cwd: &Path) -> Result<(), String> {
    let game = store.get("games", key)?;
    let prefs = store.get("", "userPreferences")?;
    let proton = crate::proton::resolve(&game, &prefs, &crate::proton::installed_versions());
    app.state::<LauncherStatuses>().send(app, key, "preparing_compatibility_layer");
    let prefix = crate::proton::prefix_for(&game, &prefs, key);
    std::fs::create_dir_all(&prefix).map_err(|e| format!("cannot create prefix {}: {e}", prefix.display()))?;
    // Only when the game is not running: a second Play must not kill the one already open.
    if game["winePrefixPath"].as_str().is_none_or(str::is_empty) && !app.state::<crate::watcher::Sessions>().contains(key) {
        let stale = prefix.clone();
        let _ = tokio::task::spawn_blocking(move || crate::proton::kill_stale_prefix_processes(&stale)).await;
    }
    // The global switch in Settings > Compatibility or the game's own switch turns each tool on, as upstream does.
    let on = |k: &str| game[k].as_bool().unwrap_or(false) || prefs[k].as_bool().unwrap_or(false);
    let gamemode = on("autoRunGamemode") && crate::proton::on_path("gamemoderun");
    let mangohud = on("autoRunMangohud") && crate::proton::on_path("mangohud");
    let command = crate::proton::umu_command(umu, launch, exe, proton.as_deref(), &prefix, steam_id, gamemode, mangohud);
    let logs = app.path().chimaera_data_dir().map_err(|e| e.to_string())?.join("logs");
    let log = crate::umu_launch::log_path(&logs, key);
    let pending = crate::umu_launch::launch(&command, cwd, &log, crate::umu_launch::QUICK_EXIT, umu_hooks(app, key)).map_err(|e| format!("failed to spawn umu-run ({}): {e}", command.command))?;
    // The watcher sends game_started once it sees the game, as upstream's process watcher does.
    match tokio::task::spawn_blocking(move || pending.wait()).await.map_err(|e| e.to_string())? {
        Ok(_) => Ok(()),
        // A launcher stub that exits 0 with a clean log already started the game; wine must not start it twice.
        Err(early) if early.code == Some(0) && early.failure.is_none() => Ok(()),
        Err(early) => Err(early.to_string()),
    }
}

/// launchWindowsBinaryOnLinux: when umu-run fails, plain Wine in the same prefix gets a try.
fn wine_fallback(app: &AppHandle, store: &Store, key: &str, launch: LaunchCommand, cwd: &Path, umu_error: String) -> Result<(), String> {
    eprintln!("[launch] umu-run failed for {key}, falling back to wine: {umu_error}");
    let statuses = app.state::<LauncherStatuses>();
    let prefix = crate::proton::prefix_for(&store.get("games", key)?, &store.get("", "userPreferences")?, key);
    let mut command = wine_command(launch);
    command.env.insert(0, ("WINEPREFIX".into(), prefix.to_string_lossy().into_owned()));
    match spawn_detached(&command, cwd) {
        Ok(()) => {
            statuses.send(app, key, "compatibility_layer_ready");
            Ok(())
        }
        Err(e) => {
            statuses.send_detail(app, key, "compatibility_layer_failed", Some(&umu_error));
            Err(format!("{umu_error}; wine: {e}"))
        }
    }
}

/// createUmuStatusReporter: umu-run progress and failures reach the launcher window.
fn umu_hooks(app: &AppHandle, key: &str) -> crate::umu_launch::Hooks {
    use crate::umu_launch::UmuStatus;
    let (status_app, status_key) = (app.clone(), key.to_string());
    let (detect_app, detect_key) = (app.clone(), key.to_string());
    crate::umu_launch::Hooks {
        on_status: Box::new(move |status| {
            let statuses = status_app.state::<LauncherStatuses>();
            match status {
                UmuStatus::Progress(detail) => statuses.send_detail(&status_app, &status_key, "preparing_compatibility_layer", detail.as_deref()),
                UmuStatus::Failed(message) => statuses.send_detail(&status_app, &status_key, "compatibility_layer_failed", Some(&message)),
                UmuStatus::Ready => statuses.send(&status_app, &status_key, "compatibility_layer_ready"),
            }
        }),
        game_detected: Box::new(move || detect_app.state::<LauncherStatuses>().was_detected(&detect_key)),
        on_exit: Box::new(|_| {}),
    }
}

/// `closeGame`: ends every process the watcher counts as this game's session.
pub fn close_game(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    let key = game_key(shop, object_id);
    let all = app.state::<Store>().entries("games")?;
    if let Some(emulator) = app.state::<crate::classics_launch::EmulatorPids>().pid(&key) {
        ask_to_quit(emulator);
    }
    close_games(&crate::watcher::session_programs(app, &all, &key));
    crate::watcher::follow_close(app, key);
    Ok(Value::Null)
}

pub(crate) fn close_games(games: &[Value]) {
    let games: Vec<Value> = games.iter().filter(|game| can_close(game)).cloned().collect();
    each_process(&crate::watcher::game_pids(&games, None), |process| process.kill());
}

/// A batch file with no exe to track counts everything in its folder as the game. That is only
/// safe to kill where the folder is known not to be a shared one.
fn can_close(game: &Value) -> bool {
    let tracks = game["trackingExecutablePaths"].as_array().is_some_and(|paths| paths.iter().any(|p| p.as_str().is_some_and(|p| !p.is_empty())));
    let exe = game["executablePath"].as_str().unwrap_or_default();
    tracks || !is_batch_file(exe) || crate::watcher::linux_game_folder(exe).is_some()
}

/// Emulators write their saves on the way out, so they are asked to quit, never killed.
#[cfg(unix)]
fn ask_to_quit(emulator: u32) {
    each_process(&crate::watcher::game_pids(&[], Some(emulator)), |process| process.kill_with(sysinfo::Signal::Term).unwrap_or(false));
}

#[cfg(windows)]
fn ask_to_quit(emulator: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // Without /F, taskkill closes the windows as their X button does.
    if let Err(error) = std::process::Command::new("taskkill").args(["/PID", &emulator.to_string(), "/T"]).creation_flags(CREATE_NO_WINDOW).status() {
        eprintln!("[launch] could not close the emulator: {error}");
    }
}

fn each_process(pids: &std::collections::HashSet<u32>, end: impl Fn(&sysinfo::Process) -> bool) {
    let pids: Vec<sysinfo::Pid> = pids.iter().map(|pid| sysinfo::Pid::from_u32(*pid)).collect();
    let mut system = sysinfo::System::new();
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::Some(&pids), true, sysinfo::ProcessRefreshKind::nothing());
    for process in pids.iter().filter_map(|pid| system.process(*pid)) {
        if !end(process) {
            eprintln!("[launch] could not end pid {}", process.pid());
        }
    }
}

/// The "launching game" splash: hidden until its page calls showGameLauncherWindow.
pub fn open_launcher_window(app: &AppHandle, shop: &str, object_id: &str) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(LAUNCHER_LABEL) {
        crate::webview_memory::destroy(&existing);
    }
    let query = url::form_urlencoded::Serializer::new(String::new()).append_pair("shop", shop).append_pair("objectId", object_id).finish();
    let mut builder = WebviewWindowBuilder::new(app, LAUNCHER_LABEL, WebviewUrl::App(format!("tauri.html#/game-launcher?{query}").into()));
    // Tiling compositors (niri, Hyprland, Sway) float a child window at its own size instead of tiling it.
    if cfg!(target_os = "linux") {
        if let Some(main) = app.get_webview_window("main") {
            builder = builder.parent(&main).map_err(|e| e.to_string())?;
        }
    }
    builder
        .title("Chimaera")
        .inner_size(320.0, 340.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .center()
        .visible(false)
        .background_color(tauri::webview::Color(0x0c, 0x0c, 0x0c, 0xff))
        .initialization_script(crate::process_script())
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn close_launcher_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LAUNCHER_LABEL) {
        crate::webview_memory::destroy(&window);
    }
}

/// `getImageDataUrl`: a remote cover as a data: URL, so the launcher can read its pixels for the
/// accent colour without a tainted canvas. Null for non-http(s) URLs or a failed fetch.
pub async fn image_data_url(url: &str) -> Value {
    use base64::Engine;
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Value::Null;
    }
    let Ok(response) = reqwest::get(url).await else { return Value::Null };
    if !response.status().is_success() {
        return Value::Null;
    }
    let content_type = response.headers().get("content-type").and_then(|v| v.to_str().ok()).and_then(|v| v.split(';').next()).map(str::trim).map(String::from);
    let Ok(bytes) = response.bytes().await else { return Value::Null };
    let extension = url::Url::parse(url).ok().and_then(|u| u.path().rsplit_once('.').map(|(_, e)| e.to_lowercase())).unwrap_or_default();
    let by_extension = match extension.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => "image/png",
    };
    let mime = content_type.filter(|t| t.starts_with("image/")).unwrap_or_else(|| by_extension.into());
    json!(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for a game: `sleep`, run from `program` under the name and folder a game would have.
    #[cfg(target_os = "linux")]
    fn stand_in(program: &Path, arg0: &str, cwd: &Path) -> std::process::Child {
        use std::os::unix::process::CommandExt;
        for dir in [program.parent().unwrap(), cwd] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::copy("/usr/bin/sleep", program).unwrap();
        std::process::Command::new(program).arg0(arg0).arg("30").current_dir(cwd).spawn().unwrap()
    }

    #[cfg(target_os = "linux")]
    fn ended(child: &mut std::process::Child) -> bool {
        let ended = (0..20).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(25));
            child.try_wait().unwrap().is_some()
        });
        let _ = child.kill();
        let _ = child.wait();
        ended
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn closing_ends_what_the_watcher_counts_as_the_game() {
        let root = std::env::temp_dir().join(format!("chimaera-close-{}", uuid::Uuid::new_v4()));
        let game_dir = root.join("game");
        // A wine game that works from a folder outside its own, so only argv[0] names it.
        let mut wine = stand_in(&root.join("wine/sleep"), &format!("Z:{}", game_dir.join("v1/game.exe").to_string_lossy().replace('/', "\\")), &root.join("data"));
        // The user's own terminal, open in the game's folder.
        let mut terminal = stand_in(&root.join("bin/term"), "term", &game_dir);
        std::thread::sleep(std::time::Duration::from_millis(100));
        let game = json!({ "executablePath": game_dir.join("play.sh") });
        close_games(&[game]);
        let (wine, terminal) = (ended(&mut wine), ended(&mut terminal));
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!((wine, terminal), (true, false), "(game closed, terminal closed)");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_emulator_is_asked_to_quit_and_can_still_save() {
        let saved = std::env::temp_dir().join(format!("chimaera-save-{}", uuid::Uuid::new_v4()));
        let script = format!("trap 'echo saved > {}; exit' TERM; sleep 30 & wait", saved.display());
        let mut emulator = std::process::Command::new("sh").args(["-c", &script]).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(150));
        ask_to_quit(emulator.id());
        assert!(ended(&mut emulator));
        std::fs::remove_file(&saved).expect("the emulator had no chance to save");
    }

    #[test]
    fn closing_never_claims_a_shared_folder() {
        let home = std::env::home_dir().unwrap();
        assert!(!can_close(&json!({ "executablePath": home.join("play.bat") })));
        assert!(can_close(&json!({ "executablePath": home.join("play.bat"), "trackingExecutablePaths": ["/g/a.exe"] })));
        assert!(can_close(&json!({ "executablePath": "/g/a.exe" })));
    }

    #[test]
    fn linux_launch_routes() {
        assert!(is_windows_binary("/g/Terraria.EXE") && is_windows_binary("/g/run.bat") && !is_windows_binary("/g/terraria.sh"));
        assert_eq!(steam_run_url("steam", "105600").as_deref(), Some("steam://rungameid/105600"));
        assert_eq!(steam_run_url("steam", "1/../x"), None);
        assert_eq!(steam_run_url("custom", "105600"), None);
        let wine = wine_command(LaunchCommand { command: "/g/a.exe".into(), args: vec!["-x".into()], env: vec![("A".into(), "1".into())] });
        assert_eq!((wine.command.as_str(), wine.args), ("wine", vec!["/g/a.exe".to_string(), "-x".to_string()]));
    }

    #[test]
    fn waits_for_the_window_of_this_steam_start() {
        let old = b"[..] STARTUP main window painted at +5277ms after launch\n";
        assert!(!steam_window_painted(old, old.len()));
        assert!(steam_window_painted(&[&old[..], b"Console Log Start\n", &old[..]].concat(), old.len()));
        // Rotated: the new file is shorter than the old one was.
        assert!(steam_window_painted(old, 9000));
        assert!(!steam_window_painted(b"Console Log Start\n", 9000));
    }

    #[test]
    fn launching_another_copy_keeps_the_records_own_exe() {
        let game = json!({ "executablePath": r"C:\Steam\ln2.exe" });
        let after = record_launch(game, r"C:\GOG\ln2.exe", Some("-x"), true);
        assert_eq!(after["executablePath"], r"C:\Steam\ln2.exe");
        assert_eq!(after["launchOptions"], "-x");
        assert!(after["lastLaunchedAt"].is_string());
    }

    #[test]
    fn launching_saves_the_exe_when_the_record_has_none_or_it_is_gone() {
        assert_eq!(record_launch(json!({}), r"C:\GOG\ln2.exe", None, false)["executablePath"], r"C:\GOG\ln2.exe");
        let moved = json!({ "executablePath": r"C:\Old\ln2.exe" });
        assert_eq!(record_launch(moved, r"C:\GOG\ln2.exe", None, false)["executablePath"], r"C:\GOG\ln2.exe");
    }

    #[test]
    fn splits_like_string_argv() {
        assert_eq!(split_args(r#"-w  "two words" --x="a b" 'q'"#), ["-w", "two words", r#"--x="a b""#, "q"]);
        assert!(split_args("").is_empty());
    }

    #[test]
    fn resolves_launch_commands() {
        let cmd = |c: &str, a: &[&str], e: &[(&str, &str)]| LaunchCommand {
            command: c.into(),
            args: a.iter().map(|s| s.to_string()).collect(),
            env: e.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        };
        assert_eq!(resolve_launch_command("g.exe", None), cmd("g.exe", &[], &[]));
        assert_eq!(resolve_launch_command("g.exe", Some("-dx12 -w")), cmd("g.exe", &["-dx12", "-w"], &[]));
        assert_eq!(resolve_launch_command("g.exe", Some("A=1 B_2=x %command% -q")), cmd("g.exe", &["-q"], &[("A", "1"), ("B_2", "x")]));
        assert_eq!(resolve_launch_command("g.exe", Some("run.exe %command%")), cmd("run.exe", &["g.exe"], &[]));
        assert_eq!(resolve_launch_command("g.exe", Some("A=1 %command%")), cmd("g.exe", &[], &[("A", "1")]));
        // Steam's shell drops quotes around an env value; Proton saw `"dwmapi` otherwise.
        assert_eq!(resolve_launch_command("g.exe", Some(r#"W="dwmapi=n,b" Q='a b' %command%"#)), cmd("g.exe", &[], &[("W", "dwmapi=n,b"), ("Q", "a b")]));
    }

    #[test]
    fn quotes_batch_commands() {
        assert!(is_batch_file("C:\\x\\Start.CMD"));
        assert_eq!(batch_command_line("C:\\a b\\s.bat", &["say \"hi\"".into()]), r#""C:\a b\s.bat" "say ""hi""""#);
    }
}
