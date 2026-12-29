//! Screenshots of games, kept on disk only: souvenirs, taken when an achievement unlocks, and
//! manual ones, taken with a hotkey (`hotkey.rs`) or `chimaera --screenshot`. Ported from src/main/services/screenshot.ts and
//! achievement-screenshot-path.ts.
// shortcut: no Hydra upload or sync (no Hydra sign-in in this build); the sync channels report idle.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use image::RgbaImage;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::store::Store;

const QUALITY: u8 = 80;
const MAX_HEIGHT: u32 = 1080;
const MAX_STORED: usize = 50;
/// Paths this app captured, so pruning never touches the user's own files in a custom folder.
const KIND: &str = "souvenirScreenshots";
/// Tells the running app to take a screenshot, for desktops where the user binds the key themselves.
pub const ARG: &str = "--screenshot";
/// One capture at a time: on Linux each one borrows the clipboard.
static BUSY: Mutex<()> = Mutex::new(());
/// Held while a manual screenshot is taken and saved.
static MANUAL: Mutex<()> = Mutex::new(());

/// `getScreenshotsPath`: the `achievementScreenshotsPath` preference, else `Screenshots` in the app data.
pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let preferences = app.state::<Store>().get("", "userPreferences")?;
    match preferences["achievementScreenshotsPath"].as_str().filter(|p| !p.trim().is_empty()) {
        Some(path) => Ok(PathBuf::from(path)),
        None => crate::save_backups::data_dir(app, "Screenshots"),
    }
}

/// The compositor action that starts Chimaera with `arg`, ready to paste into a key bind.
/// It names the running program, as an AppImage is not on PATH.
pub fn bind_action(arg: &str) -> Result<String, String> {
    let exe = crate::shortcuts::launcher_exe(std::env::var("APPIMAGE").ok()).map_err(|e| e.to_string())?;
    if std::env::var_os("UMBRIEL_SOCKET").is_some() {
        return Ok(umbriel_action(&exe, arg));
    }
    // JSON and KDL escape quotes and backslashes the same way.
    Ok(format!("spawn {} {};", json!(exe), json!(arg)))
}

/// umbriel gives the action to a shell, inside a TOML string, which escapes like JSON.
fn umbriel_action(exe: &str, arg: &str) -> String {
    let plain = exe.chars().all(|c| c.is_alphanumeric() || "/._-+".contains(c));
    let exe = if plain { exe.to_string() } else { crate::umu_launch::shell_quote(exe) };
    format!("{{ action = {}, repeat = false }}", json!(format!("spawn {exe} {arg}")))
}

/// `isAchievementSouvenirsEnabled`: on by default except on Linux.
pub fn enabled(preferences: &Value) -> bool {
    preferences["enableAchievementSouvenirs"].as_bool().unwrap_or(!cfg!(target_os = "linux"))
}

/// The idle answers of the Electron sync channels when nobody is signed in.
pub fn idle_status() -> Value {
    json!({ "pendingCount": 0, "failedCount": 0, "errorCodes": [] })
}

fn strip_trailing_dots_and_spaces(value: &str) -> &str {
    value.trim_end_matches(['.', ' '])
}

/// sanitizePathSegment: drops control characters, replaces the ones Windows forbids, caps at 120.
fn sanitize(value: &str) -> String {
    let cleaned: String = value.chars().filter(|c| *c as u32 > 31).map(|c| if "<>:\"/\\|?*".contains(c) { '_' } else { c }).collect();
    let capped: String = strip_trailing_dots_and_spaces(&cleaned).chars().take(120).collect();
    let trimmed = capped.trim();
    if trimmed.is_empty() { "unknown".into() } else { trimmed.to_string() }
}

fn stable_suffix(value: &str) -> String {
    Sha256::digest(value.as_bytes()).iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// resolveAchievementScreenshotPath.
pub fn path_for(root: &Path, game_title: &str, achievement_name: &str, game_id: &str, achievement_id: &str) -> PathBuf {
    root.join(format!("{}-{}", sanitize(game_title), stable_suffix(game_id)))
        .join(format!("{}-{}.jpeg", sanitize(achievement_name), stable_suffix(achievement_id)))
}

/// fitScreenshotTo1080p.
fn fit(width: u32, height: u32) -> (u32, u32) {
    if height <= MAX_HEIGHT {
        return (width, height);
    }
    ((width as f64 * MAX_HEIGHT as f64 / height as f64).round() as u32, MAX_HEIGHT)
}

/// isNearlyUniformScreenshot || isMostlyBlackScreenshot, on a 32x32 sample.
fn is_blank(image: &RgbaImage) -> bool {
    let sample = image::imageops::thumbnail(image, 32, 32);
    let pixels: Vec<[u8; 3]> = sample.pixels().map(|p| [p[0], p[1], p[2]]).collect();
    if pixels.is_empty() {
        return true;
    }
    let uniform = (0..3).all(|c| {
        let (min, max) = pixels.iter().fold((255u8, 0u8), |(lo, hi), p| (lo.min(p[c]), hi.max(p[c])));
        max - min <= 8
    });
    let near_black = pixels.iter().filter(|p| p.iter().all(|v| *v <= 16)).count() as f64 / pixels.len() as f64;
    let average = pixels.iter().flat_map(|p| p.iter()).map(|v| *v as f64).sum::<f64>() / (pixels.len() * 3) as f64;
    uniform || (near_black >= 0.98 && average <= 8.0)
}

/// One flat colour, which is what a failed capture gives. Unlike `is_blank` it accepts a dark scene:
/// the user chose to take that one.
fn is_flat(image: &RgbaImage) -> bool {
    let mut pixels = image.pixels().map(|p| [p[0], p[1], p[2]]);
    let first = pixels.next();
    pixels.all(|p| Some(p) == first)
}

fn save_jpeg(image: &RgbaImage, path: &Path) -> Result<(), String> {
    let (width, height) = fit(image.width(), image.height());
    let rgb = image::DynamicImage::ImageRgba8(image::imageops::resize(image, width, height, image::imageops::FilterType::Triangle)).to_rgb8();
    std::fs::create_dir_all(path.parent().unwrap_or(Path::new("."))).map_err(|e| e.to_string())?;
    let file = std::fs::File::create(path).map_err(|e| e.to_string())?;
    image::codecs::jpeg::JpegEncoder::new_with_quality(std::io::BufWriter::new(file), QUALITY).encode_image(&rgb).map_err(|e| e.to_string())
}

/// The game's window: one owned by a process running the game's executable or tracking paths.
/// The focused one wins, then the largest. None when there is no such window.
#[cfg(windows)]
fn grab_game_window(_games: &[Value], pids: &HashSet<u32>, only_focused: bool) -> Result<Option<RgbaImage>, String> {
    if pids.is_empty() {
        return Ok(None);
    }
    let window = xcap::Window::all()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|w| w.pid().is_ok_and(|pid| pids.contains(&pid)) && !w.is_minimized().unwrap_or(true))
        .filter(|w| w.width().unwrap_or(0) > 0 && w.height().unwrap_or(0) > 0)
        .filter(|w| !only_focused || w.is_focused().unwrap_or(false))
        .max_by_key(|w| (w.is_focused().unwrap_or(false), w.width().unwrap_or(0) as u64 * w.height().unwrap_or(0) as u64));
    window.map(|w| w.capture_image().map_err(|e| e.to_string())).transpose()
}

/// The app ids the game's window can have: Proton names windows `steam_app_<id>`, wine after the exe.
#[cfg(any(target_os = "linux", test))]
fn window_app_ids(game: &Value) -> Vec<String> {
    let steam_id = game["steamAppId"].as_str().or(game["objectId"].as_str().filter(|_| game["shop"] == "steam"));
    let exe = game["executablePath"].as_str().and_then(|exe| exe.rsplit(['/', '\\']).next()).filter(|name| !name.is_empty());
    steam_id.map(|id| format!("steam_app_{id}")).into_iter().chain(exe.map(str::to_lowercase)).collect()
}

/// Whether niri's window is the game's. X11 windows can all report one pid (xwayland-satellite
/// or Steam), so the app id counts too.
#[cfg(any(target_os = "linux", test))]
fn owns_window(window: &Value, pids: &HashSet<u32>, app_ids: &[String]) -> bool {
    window["pid"].as_u64().is_some_and(|pid| pids.contains(&(pid as u32)))
        || window["app_id"].as_str().is_some_and(|id| app_ids.contains(&id.to_lowercase()))
}

/// The game's window in `niri msg -j windows`. The focused one wins, then the largest.
#[cfg(any(target_os = "linux", test))]
fn pick_window<'a>(windows: &'a Value, pids: &HashSet<u32>, app_ids: &[String], only_focused: bool) -> Option<&'a Value> {
    let area = |w: &Value| w["layout"]["window_size"].as_array().map_or(0, |s| s.iter().filter_map(Value::as_u64).product::<u64>());
    windows
        .as_array()?
        .iter()
        .filter(|w| owns_window(w, pids, app_ids))
        .filter(|w| !only_focused || w["is_focused"] == true)
        .max_by_key(|w| (w["is_focused"].as_bool().unwrap_or(false), area(w)))
        .map(|w| &w["id"])
}

/// `umbriel windows --json` in niri's words. Its own `focused` is true once on every workspace.
#[cfg(any(target_os = "linux", test))]
fn from_umbriel(windows: &Value) -> Value {
    let window = |w: &Value| json!({ "id": w["id"], "pid": w["pid"], "app_id": w["app_id"], "is_focused": w["active"], "layout": { "window_size": [w["w"], w["h"]] } });
    windows.as_array().into_iter().flatten().map(window).collect()
}

/// The kind of clipboard content to put back after a capture: plain text, else the first real type.
#[cfg(any(target_os = "linux", test))]
fn clipboard_type(types: &str) -> Option<&str> {
    let real = || types.lines().filter(|t| t.contains('/'));
    real().find(|t| t.starts_with("text/plain")).or_else(|| real().next())
}

/// What the user had copied. niri puts every screenshot on the clipboard, so a capture restores it.
// shortcut: one content type, through wl-clipboard; without that tool the picture stays on the
// clipboard. Use a data-control crate when rich copies must survive a capture.
#[cfg(target_os = "linux")]
struct Clipboard {
    mime: String,
    data: Vec<u8>,
    sensitive: bool,
}

#[cfg(target_os = "linux")]
impl Clipboard {
    fn paste(args: &[&str]) -> Option<Vec<u8>> {
        let mut command = std::process::Command::new("wl-paste");
        let output = crate::proton::use_host_env(&mut command).args(args).stdin(std::process::Stdio::null()).output().ok()?;
        output.status.success().then_some(output.stdout)
    }

    fn types() -> Option<String> {
        String::from_utf8(Self::paste(&["--list-types"])?).ok()
    }

    fn save() -> Option<Self> {
        let types = Self::types()?;
        let mime = clipboard_type(&types)?.to_string();
        let data = Self::paste(&["--no-newline", "--type", &mime])?;
        // Password managers mark their copies so that clipboard histories skip them.
        Some(Self { mime, data, sensitive: types.contains("x-kde-passwordManagerHint") })
    }

    fn restore(self) {
        use std::io::Write;
        use std::process::{Command, Stdio};
        // niri sets the clipboard on its own time. Anything but its picture is a newer copy: keep that.
        let replaced = (0..10).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            Self::types().is_some_and(|types| types.trim() == "image/png")
        });
        if !replaced {
            return;
        }
        let mut command = Command::new("wl-copy");
        crate::proton::use_host_env(&mut command).args(["--type", &self.mime]);
        if self.sensitive {
            command.arg("--sensitive");
        }
        // wl-copy stays in the background to serve pastes, so it must not hold our pipes.
        let Ok(mut child) = command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(&self.data);
        }
        let _ = child.wait();
    }
}

/// Runs a compositor's own command line tool and gives back what it prints.
#[cfg(target_os = "linux")]
fn ask(program: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut command = std::process::Command::new(program);
    let output = crate::proton::use_host_env(&mut command).args(args).stdin(std::process::Stdio::null()).output().map_err(|e| format!("{program}: {e}"))?;
    if output.status.success() { Ok(output.stdout) } else { Err(format!("{program}: {}", String::from_utf8_lossy(&output.stderr).trim())) }
}

/// Asks the compositor for the game's window. None when there is no such window.
// shortcut: niri and umbriel only. Wayland does not tell which process owns a window, so another
// desktop needs its own window list here; add it when someone runs one.
#[cfg(target_os = "linux")]
fn grab_game_window(games: &[Value], pids: &HashSet<u32>, only_focused: bool) -> Result<Option<RgbaImage>, String> {
    let app_ids: Vec<String> = games.iter().flat_map(window_app_ids).collect();
    if std::env::var_os("UMBRIEL_SOCKET").is_some() {
        let windows = from_umbriel(&serde_json::from_slice(&ask("umbriel", &["windows", "--json"])?).map_err(|e| e.to_string())?);
        let window = pick_window(&windows, pids, &app_ids, only_focused).and_then(Value::as_str);
        return window.map(crate::wayland_capture::window).transpose();
    }
    if std::env::var_os("NIRI_SOCKET").is_none() {
        return Err("screenshots on Linux need the niri or umbriel compositor".into());
    }
    let windows: Value = serde_json::from_slice(&ask("niri", &["msg", "-j", "windows"])?).map_err(|e| e.to_string())?;
    let Some(window) = pick_window(&windows, pids, &app_ids, only_focused) else { return Ok(None) };
    let file = std::env::temp_dir().join(format!("chimaera-souvenir-{}.png", uuid::Uuid::new_v4()));
    let copied = Clipboard::save();
    ask("niri", &["msg", "action", "screenshot-window", "--id", &window.to_string(), "--path", &file.to_string_lossy()])?;
    // niri writes the file after it answers, so try until the picture is whole.
    let mut image = Err("niri did not write the screenshot".to_string());
    for _ in 0..50 {
        std::thread::sleep(std::time::Duration::from_millis(100));
        image = image::open(&file).map(|i| i.to_rgba8()).map_err(|e| e.to_string());
        if image.is_ok() {
            break;
        }
    }
    let _ = std::fs::remove_file(&file);
    if let Some(copied) = copied {
        copied.restore();
    }
    image.map(Some)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn grab_game_window(_games: &[Value], _pids: &HashSet<u32>, _only_focused: bool) -> Result<Option<RgbaImage>, String> {
    Err("screenshots are not ported to this system".into())
}

const BLANK: &str = "the captured frame is blank";

/// Writes a picture into the game's folder.
fn save(app: &AppHandle, game: &Value, name: &str, image: &RgbaImage) -> Result<PathBuf, String> {
    let game_id = crate::games::game_key(game["shop"].as_str().unwrap_or_default(), game["objectId"].as_str().unwrap_or_default());
    let path = path_for(&dir(app)?, game["title"].as_str().unwrap_or_default(), name, &game_id, &uuid::Uuid::new_v4().to_string());
    save_jpeg(image, &path)?;
    Ok(path)
}

/// captureGameScreenshot for the first new unlock of `game`, then keeps the newest 50 captures.
pub fn capture(app: &AppHandle, game: &Value, achievement_name: &str) -> Result<PathBuf, String> {
    let image = {
        let _one_at_a_time = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        let games = std::slice::from_ref(game);
        grab_game_window(games, &crate::watcher::game_pids(games, None), false)?.ok_or("the game has no visible window")?
    };
    if is_blank(&image) {
        return Err(BLANK.into());
    }
    let path = save(app, game, achievement_name, &image)?;
    let store = app.state::<Store>();
    store.put(KIND, &path.to_string_lossy(), &json!({ "capturedAt": crate::library::now_ms() }))?;
    prune(&store)?;
    Ok(path)
}

/// Takes a screenshot of the running game the user is looking at, and tells them how it went.
pub fn capture_focused(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // A second press while the first is still being saved asks for the same picture.
        let Ok(_one_press) = MANUAL.try_lock() else { return };
        let text = |key: &str| crate::i18n::t(&app.state::<Store>(), "notifications", key, &[]);
        match focused_game(&app).and_then(|found| found.map(|(game, image)| save_manual(&app, &game, &image).map(|_| game)).transpose()) {
            Ok(Some(game)) => {
                let art = crate::notifications::game_art(&app.state::<Store>(), &game);
                crate::notifications::game_toast(&app, &text("screenshot_saved"), game["title"].as_str().unwrap_or_default(), art.as_deref());
            }
            Ok(None) => crate::notifications::toast(&app, &text("screenshot_failed"), &text("screenshot_no_game")),
            Err(error) => {
                eprintln!("[screenshots] capture failed: {error}");
                crate::notifications::toast(&app, &text("screenshot_failed"), &error);
            }
        }
    });
}

/// Not recorded in the store like a souvenir, so pruning never deletes a picture the user chose to take.
fn save_manual(app: &AppHandle, game: &Value, image: &RgbaImage) -> Result<PathBuf, String> {
    if is_flat(image) {
        return Err(BLANK.into());
    }
    save(app, game, &chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string(), image)
}

fn focused_game(app: &AppHandle) -> Result<Option<(Value, RgbaImage)>, String> {
    // An achievement souvenir may be using the clipboard: wait for it instead of losing the press.
    let _one_at_a_time = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    for program in running_programs(app)? {
        if let Some(image) = grab_game_window(&program.games, &program.pids, true)? {
            return Ok(Some((app.state::<Store>().get("games", &program.key)?, image)));
        }
    }
    Ok(None)
}

/// What a running game's windows are known by.
pub struct Program {
    key: String,
    games: Vec<Value>,
    pids: HashSet<u32>,
}

#[cfg(target_os = "linux")]
impl Program {
    pub fn owns(&self, window: &Value) -> bool {
        owns_window(window, &self.pids, &self.games.iter().flat_map(window_app_ids).collect::<Vec<_>>())
    }
}

pub fn running_programs(app: &AppHandle) -> Result<Vec<Program>, String> {
    let running = app.state::<crate::watcher::Sessions>().running();
    let all = app.state::<Store>().entries("games")?;
    let keys = running.as_array().into_iter().flatten().filter_map(|session| session["id"].as_str());
    let program = |key: &str| {
        let mut games = crate::watcher::session_games(&all, key);
        games.extend(crate::bundled_games::session_binaries(app, key).into_iter().map(|exe| json!({ "executablePath": exe })));
        // A classic has no program of its own: its emulator's window is the game.
        let emulator = app.state::<crate::classics_launch::EmulatorPids>().pid(key);
        let pids = crate::watcher::game_pids(&games, emulator);
        Program { key: key.to_string(), games, pids }
    };
    Ok(keys.map(program).collect())
}

/// cleanupOldScreenshots, over the captures this app recorded.
fn prune(store: &Store) -> Result<(), String> {
    let mut all = store.entries(KIND)?;
    all.sort_by_key(|(_, v)| std::cmp::Reverse(v["capturedAt"].as_i64().unwrap_or(0)));
    for (path, _) in all.into_iter().skip(MAX_STORED) {
        if std::fs::remove_file(&path).is_ok() || !Path::new(&path).exists() {
            store.del(KIND, &path)?;
            if let Some(parent) = Path::new(&path).parent() {
                // Only succeeds when the game's folder is now empty.
                let _ = std::fs::remove_dir(parent);
            }
        }
    }
    Ok(())
}

fn is_picture(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["jpg", "jpeg", "png", "webp"].contains(&e.to_ascii_lowercase().as_str()))
}

fn pictures_in(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file())).map(|e| e.path()).filter(|p| is_picture(p)).collect()
}

/// This app's captures of a game. The folder is found by its id suffix, as the title can change.
fn captures_of(root: &Path, game_id: &str) -> Vec<PathBuf> {
    let suffix = format!("-{}", stable_suffix(game_id));
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()) && e.file_name().to_string_lossy().ends_with(&suffix))
        .flat_map(|e| pictures_in(&e.path()))
        .collect()
}

/// The screenshots Steam took of an app, for every account on this computer.
fn steam_captures(steam: &Path, app_id: &str) -> Vec<PathBuf> {
    // The id comes from the renderer and becomes a folder name.
    if app_id.is_empty() || !app_id.bytes().all(|b| b.is_ascii_digit()) {
        return Vec::new();
    }
    crate::steam_shortcuts::user_ids(steam)
        .iter()
        .flat_map(|user| pictures_in(&steam.join("userdata").join(user).join("760/remote").join(app_id).join("screenshots")))
        .collect()
}

/// Steam names its files by local time (`20261219161018_1.jpg`); a synced copy has a newer file time.
fn steam_time(path: &Path) -> Option<i64> {
    let stamp = path.file_name()?.to_str()?.get(..14)?;
    let time = chrono::NaiveDateTime::parse_from_str(stamp, "%Y%m%d%H%M%S").ok()?;
    Some(time.and_local_timezone(chrono::Local).earliest()?.timestamp_millis())
}

fn file_time(path: &Path) -> i64 {
    let modified = std::fs::metadata(path).and_then(|m| m.modified()).ok();
    modified.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

fn list(root: &Path, steam: Option<&Path>, game_id: &str, steam_app_id: &str) -> Vec<Value> {
    let own = captures_of(root, game_id).into_iter().map(|path| json!({ "path": path, "thumbnailPath": path, "source": "chimaera", "capturedAt": file_time(&path) }));
    let from_steam = steam.map(|steam| steam_captures(steam, steam_app_id)).unwrap_or_default().into_iter().map(|path| {
        let small = path.parent().zip(path.file_name()).map(|(dir, name)| dir.join("thumbnails").join(name)).filter(|p| p.exists());
        json!({ "path": path, "thumbnailPath": small.as_ref().unwrap_or(&path), "source": "steam", "capturedAt": steam_time(&path).unwrap_or_else(|| file_time(&path)) })
    });
    let mut all: Vec<Value> = own.chain(from_steam).collect();
    all.sort_by_key(|s| std::cmp::Reverse(s["capturedAt"].as_i64()));
    all
}

/// `getLocalScreenshotsForGame`: this app's captures and Steam's own, newest first.
pub fn list_for_game(app: &AppHandle, shop: &str, object_id: &str) -> Result<Vec<Value>, String> {
    let game = app.state::<Store>().get("games", &crate::games::game_key(shop, object_id))?;
    let steam_app_id = if shop == "steam" { object_id } else { game["steamAppId"].as_str().unwrap_or_default() };
    Ok(list(&dir(app)?, crate::steam_shortcuts::steam_path().as_deref(), &format!("{shop}:{object_id}"), steam_app_id))
}

/// `getLocalScreenshots`: the screenshots of every game, newest first. Removed games count too,
/// as their pictures are still on disk; hidden games do not.
pub fn list_all(app: &AppHandle) -> Result<Vec<Value>, String> {
    Ok(all_of(&app.state::<Store>().entries("games")?, &dir(app)?, crate::steam_shortcuts::steam_path().as_deref()))
}

fn all_of(games: &[(String, Value)], root: &Path, steam: Option<&Path>) -> Vec<Value> {
    let mut games: Vec<&(String, Value)> = games.iter().filter(|(_, g)| g["isConcealed"] != true).collect();
    // Two games can share a Steam app id, and so its pictures: a game still in the library gets
    // them first, then the Steam record.
    games.sort_by_key(|(_, g)| (g["isDeleted"] == true, g["shop"] != "steam"));
    let mut seen = HashSet::new();
    let mut all = Vec::new();
    for (key, game) in games {
        for mut shot in list(root, steam, key, steam_app_id(game)) {
            if seen.insert(shot["path"].to_string()) {
                shot["shop"] = game["shop"].clone();
                shot["objectId"] = game["objectId"].clone();
                shot["title"] = game["title"].clone();
                all.push(shot);
            }
        }
    }
    all.sort_by_key(|s| std::cmp::Reverse(s["capturedAt"].as_i64()));
    all
}

fn steam_app_id(game: &Value) -> &str {
    let id = if game["shop"] == "steam" { &game["objectId"] } else { &game["steamAppId"] };
    id.as_str().unwrap_or_default()
}

/// `deleteLocalScreenshotForGame`: only a capture this app lists for the game. Steam indexes its own
/// files, so those are deleted in Steam.
pub fn delete_for_game(app: &AppHandle, shop: &str, object_id: &str, path: &str) -> Result<(), String> {
    delete(&app.state::<Store>(), &dir(app)?, &format!("{shop}:{object_id}"), path)
}

fn delete(store: &Store, root: &Path, game_id: &str, path: &str) -> Result<(), String> {
    let file = captures_of(root, game_id).into_iter().find(|p| p == Path::new(path)).ok_or("not a screenshot of this game")?;
    std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    if let Some(parent) = file.parent() {
        // Only succeeds when the game's folder is now empty.
        let _ = std::fs::remove_dir(parent);
    }
    store.del(KIND, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_deletes_only_the_games_own_captures() {
        let base = std::env::temp_dir().join(format!("chimaera-shots-{}", uuid::Uuid::new_v4()));
        let (root, steam) = (base.join("shots"), base.join("steam"));
        let write = |path: &Path| {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        };
        let own = path_for(&root, "Old title", "Win", "steam:42", "a");
        let other = path_for(&root, "Other", "Win", "steam:7", "a");
        let steam_shot = steam.join("userdata/1/760/remote/42/screenshots/20200102030405_1.jpg");
        for path in [&own, &other, &steam_shot, &steam_shot.with_file_name("screenshots.vdf")] {
            write(path);
        }
        write(&steam_shot.parent().unwrap().join("thumbnails/20200102030405_1.jpg"));

        let shots = list(&root, Some(&steam), "steam:42", "42");
        assert_eq!(shots.iter().map(|s| s["source"].as_str().unwrap()).collect::<Vec<_>>(), ["chimaera", "steam"]);
        assert_eq!(shots[0]["path"], json!(own));
        assert!(shots[1]["thumbnailPath"].as_str().unwrap().contains("thumbnails"));
        assert!(shots[1]["capturedAt"].as_i64().unwrap() < 1_580_000_000_000);
        assert!(steam_captures(&steam, "../remote/42").is_empty());

        let game = |shop: &str, id: &str, steam_id: Value| (format!("{shop}:{id}"), json!({ "shop": shop, "objectId": id, "title": id, "steamAppId": steam_id }));
        let games = [game("steam", "42", Value::Null), game("custom", "c", json!("42")), game("steam", "7", Value::Null)];
        let all = all_of(&games, &root, Some(&steam));
        assert_eq!(all.len(), 3);
        assert_eq!(all[2]["title"], "42");
        assert!(all.iter().any(|s| s["path"] == json!(other) && s["objectId"] == "7"));

        // Store order puts custom games first; the Steam record still gets the Steam picture.
        let owner = |games: &[(String, Value)]| all_of(games, &root, Some(&steam)).into_iter().find(|s| s["source"] == "steam").map(|s| s["shop"].clone());
        let mut twins = [game("custom", "c", json!("42")), game("steam", "42", Value::Null)];
        assert_eq!(owner(&twins), Some(json!("steam")));
        twins[1].1["isDeleted"] = json!(true);
        assert_eq!(owner(&twins), Some(json!("custom")));
        twins[0].1["isConcealed"] = json!(true);
        twins[1].1["isConcealed"] = json!(true);
        assert_eq!(owner(&twins), None);

        let store = Store::memory().unwrap();
        for path in [&other, &steam_shot] {
            assert!(delete(&store, &root, "steam:42", &path.to_string_lossy()).is_err());
            assert!(path.exists());
        }
        delete(&store, &root, "steam:42", &own.to_string_lossy()).unwrap();
        assert!(!own.parent().unwrap().exists() && other.exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn paths_match_electron() {
        assert_eq!(sanitize("Dark: Souls?. "), "Dark_ Souls_");
        assert_eq!(sanitize(" \u{1}.. "), "unknown");
        assert_eq!(sanitize(&"a".repeat(200)).len(), 120);
        assert_eq!(stable_suffix("abc"), "ba7816bf8f01");
        let path = path_for(Path::new("S"), "Game", "Win", "g", "a");
        assert_eq!(path.parent().unwrap().file_name().unwrap().to_str().unwrap(), format!("Game-{}", stable_suffix("g")));
        assert!(path.to_string_lossy().ends_with(".jpeg"));
    }

    #[test]
    fn fits_to_1080p_and_spots_blank_frames() {
        assert_eq!(fit(3840, 2160), (1920, 1080));
        assert_eq!(fit(1280, 720), (1280, 720));
        assert!(is_blank(&RgbaImage::from_pixel(64, 64, image::Rgba([3, 3, 3, 255]))));
        let mut frame = RgbaImage::from_pixel(64, 64, image::Rgba([10, 10, 10, 255]));
        for x in 0..32 {
            for y in 0..64 {
                frame.put_pixel(x, y, image::Rgba([200, 120, 40, 255]));
            }
        }
        assert!(!is_blank(&frame));

        let mut dark = RgbaImage::from_pixel(64, 64, image::Rgba([3, 3, 3, 255]));
        assert!(is_flat(&dark));
        dark.put_pixel(5, 5, image::Rgba([9, 3, 3, 255]));
        assert!(is_blank(&dark) && !is_flat(&dark));
    }

    #[test]
    fn picks_the_clipboard_type_to_restore() {
        assert_eq!(clipboard_type("TEXT\ntext/html\ntext/plain;charset=utf-8\n"), Some("text/plain;charset=utf-8"));
        assert_eq!(clipboard_type("SAVE_TARGETS\nimage/png\n"), Some("image/png"));
        assert_eq!(clipboard_type("STRING\n"), None);
    }

    #[test]
    fn picks_the_game_window() {
        let windows = json!([
            { "id": 1, "pid": 10, "app_id": "steam", "is_focused": true, "layout": { "window_size": [900, 900] } },
            { "id": 2, "pid": 10, "app_id": "steam_app_42", "is_focused": false, "layout": { "window_size": [100, 100] } },
            { "id": 3, "pid": 77, "app_id": "native", "is_focused": false, "layout": { "window_size": [800, 600] } },
            { "id": 4, "pid": 77, "app_id": "native", "is_focused": false, "layout": { "window_size": [80, 60] } },
        ]);
        let ids = window_app_ids(&json!({ "shop": "steam", "objectId": "42", "executablePath": "/g/Game.EXE" }));
        assert_eq!(ids, ["steam_app_42", "game.exe"]);
        assert_eq!(pick_window(&windows, &Default::default(), &ids, false), Some(&json!(2)));
        assert_eq!(pick_window(&windows, &[77].into(), &[], false), Some(&json!(3)));
        assert_eq!(pick_window(&windows, &Default::default(), &[], false), None);
        assert_eq!(pick_window(&windows, &[77].into(), &[], true), None);
        assert_eq!(pick_window(&windows, &[10, 77].into(), &[], true), Some(&json!(1)));

        // umbriel: the window in front of another workspace is not the one the user looks at.
        let windows = from_umbriel(&json!([
            { "id": "aa", "app_id": "steam_app_1", "pid": 5, "focused": true, "active": false, "w": 1920, "h": 1080 },
            { "id": "bb", "app_id": "steam_app_1", "pid": 5, "focused": true, "active": true, "w": 800, "h": 600 },
        ]));
        assert_eq!(pick_window(&windows, &[5].into(), &[], false), Some(&json!("bb")));
        assert_eq!(pick_window(&windows, &[5].into(), &[], true), Some(&json!("bb")));
    }

    #[test]
    fn umbriel_action_quotes_only_odd_paths() {
        assert_eq!(umbriel_action("/opt/chimaera.appimage", "--overlay"), r#"{ action = "spawn /opt/chimaera.appimage --overlay", repeat = false }"#);
        assert_eq!(umbriel_action("/my apps/c", "--overlay"), r#"{ action = "spawn '/my apps/c' --overlay", repeat = false }"#);
    }

    /// Grabs a live Explorer window: `cargo test captures_a_live_window -- --ignored`.
    #[test]
    #[ignore]
    #[cfg(windows)]
    fn captures_a_live_window() {
        let games = [json!({ "executablePath": r"C:\Windows\explorer.exe" })];
        let image = grab_game_window(&games, &crate::watcher::game_pids(&games, None), false).unwrap().unwrap();
        assert!(image.width() > 0 && !is_blank(&image));
        let out = std::env::temp_dir().join("chimaera-souvenir-test.jpeg");
        save_jpeg(&image, &out).unwrap();
        eprintln!("saved {}", out.display());
    }

    #[test]
    fn prune_keeps_the_newest() {
        let store = Store::memory().unwrap();
        for i in 0..(MAX_STORED + 2) {
            store.put(KIND, &format!("missing-{i}.jpeg"), &json!({ "capturedAt": i })).unwrap();
        }
        prune(&store).unwrap();
        let kept = store.entries(KIND).unwrap();
        assert_eq!(kept.len(), MAX_STORED);
        assert!(kept.iter().all(|(p, _)| p != "missing-0.jpeg" && p != "missing-1.jpeg"));
    }
}
