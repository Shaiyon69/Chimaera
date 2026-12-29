//! Whether the user is looking at the running game. On Wayland the overlay and the HUD sit on a
//! layer that shows on every workspace, so without this they follow the user out of the game.
//! While a game runs, the event stream of niri or umbriel tells which window is in front.
// shortcut: niri and umbriel only. Other Wayland desktops keep showing them everywhere; add their event
// streams when someone runs one.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const UMBRIEL_EVENTS: &[u8] = b"{\"cmd\":\"subscribe\",\"events\":[\"windows\",\"workspaces\",\"overview\"]}\n";

/// None while the desktop does not tell.
static DESKTOP: Mutex<Option<Desktop>> = Mutex::new(None);
static STREAM: Mutex<Option<UnixStream>> = Mutex::new(None);
/// Counts starts and stops, so a thread that ends late leaves the next one's state alone.
static RUN: AtomicU64 = AtomicU64::new(0);
/// A game that quit is gone from the running games well before this.
const GONE: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Desktop {
    focused_workspace: Option<String>,
    /// The window in front on each workspace. It stays while the overlay holds the keyboard,
    /// when no window is focused.
    active_windows: HashMap<String, Option<String>>,
    windows: HashMap<String, Value>,
    /// The game's window was found once. Until then nothing can be said about it.
    found_game: bool,
    /// Since when none of the open windows is the game's.
    gone_since: Option<Instant>,
    /// Zoomed out to all workspaces: the game is only a picture among others.
    overview: bool,
}

/// niri counts its windows and workspaces, umbriel names them.
fn id(value: &Value) -> Option<String> {
    value.as_u64().map(|id| id.to_string()).or_else(|| value.as_str().filter(|id| !id.is_empty()).map(str::to_string))
}

/// An event of umbriel's stream in niri's words. It always sends the whole list.
fn from_umbriel(event: &Value) -> Value {
    let data = &event["data"];
    match event["event"].as_str() {
        Some("workspaces") => {
            let workspace = |w: &Value| json!({ "id": w["id"], "is_focused": w["focused"], "active_window_id": w["focused_window"] });
            json!({ "WorkspacesChanged": { "workspaces": data.as_array().into_iter().flatten().map(workspace).collect::<Value>() } })
        }
        Some("windows") => json!({ "WindowsChanged": { "windows": data } }),
        Some("overview") => json!({ "OverviewOpenedOrClosed": { "is_open": data["open"] } }),
        _ => Value::Null,
    }
}

/// Titles change all the time and say nothing.
fn same_program(a: &Value, b: &Value) -> bool {
    a["app_id"] == b["app_id"] && a["pid"] == b["pid"]
}

impl Desktop {
    fn in_front(&self) -> Option<&String> {
        self.active_windows.get(self.focused_workspace.as_ref()?)?.as_ref()
    }

    /// Takes one event of the stream; true when the answer of `in_game` may have changed.
    fn apply(&mut self, event: &Value) -> bool {
        let before = (self.in_front().cloned(), self.overview);
        let mut new_window = false;
        if let Some(workspaces) = event["WorkspacesChanged"]["workspaces"].as_array() {
            self.focused_workspace = workspaces.iter().find(|w| w["is_focused"] == true).and_then(|w| id(&w["id"]));
            self.active_windows = workspaces.iter().filter_map(|w| Some((id(&w["id"])?, id(&w["active_window_id"])))).collect();
        } else if let Some(activated) = event.get("WorkspaceActivated").filter(|a| a["focused"] == true) {
            self.focused_workspace = id(&activated["id"]);
        } else if let Some(changed) = event.get("WorkspaceActiveWindowChanged") {
            if let Some(workspace) = id(&changed["workspace_id"]) {
                self.active_windows.insert(workspace, id(&changed["active_window_id"]));
            }
        } else if let Some(windows) = event["WindowsChanged"]["windows"].as_array() {
            let windows: HashMap<_, _> = windows.iter().filter_map(|w| Some((id(&w["id"])?, w.clone()))).collect();
            new_window = windows.iter().any(|(id, window)| self.windows.get(id).is_none_or(|old| !same_program(old, window)));
            self.windows = windows;
        } else if let Some(window) = event["WindowOpenedOrChanged"].get("window") {
            if let Some(id) = id(&window["id"]) {
                new_window = self.windows.insert(id, window.clone()).is_none_or(|old| !same_program(&old, window));
            }
        } else if let Some(id) = id(&event["WindowClosed"]["id"]) {
            self.windows.remove(&id);
        } else if let Some(open) = event["OverviewOpenedOrClosed"]["is_open"].as_bool() {
            self.overview = open;
        }
        new_window || (self.in_front().cloned(), self.overview) != before
    }

    /// `is_game` tells whether a window belongs to a running game.
    fn in_game(&mut self, is_game: impl Fn(&Value) -> bool, now: Instant) -> bool {
        if self.windows.values().any(&is_game) {
            self.found_game = true;
            self.gone_since = None;
        } else if self.found_game && now.duration_since(*self.gone_since.get_or_insert(now)) >= GONE {
            // It still runs, so that was only its launcher's window.
            self.found_game = false;
        }
        !self.overview && (!self.found_game || self.in_front().and_then(|id| self.windows.get(id)).is_some_and(is_game))
    }
}

fn desktop() -> MutexGuard<'static, Option<Desktop>> {
    DESKTOP.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A game runs and is in front. Only the first half where the desktop does not tell.
pub fn in_game(app: &AppHandle) -> bool {
    if app.state::<crate::watcher::Sessions>().is_empty() {
        return false;
    }
    if desktop().is_none() {
        return true;
    }
    // Looks through the running processes, so not under the lock.
    let programs = crate::screenshots::running_programs(app).unwrap_or_default();
    desktop().as_mut().is_none_or(|desktop| desktop.in_game(|window| programs.iter().any(|program| program.owns(window)), Instant::now()))
}

/// Call when the first game starts.
pub fn start(app: &AppHandle) {
    let umbriel = std::env::var_os("UMBRIEL_SOCKET");
    let is_umbriel = umbriel.is_some();
    let Some(path) = umbriel.or_else(|| std::env::var_os("NIRI_SOCKET")) else { return };
    let app = app.clone();
    let run = RUN.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        if let Err(error) = follow(&app, &path, is_umbriel, run) {
            eprintln!("[game-focus] {error}");
        }
        let mut desktop = desktop();
        if is_current(run) {
            *desktop = None;
        }
    });
}

fn is_current(run: u64) -> bool {
    RUN.load(Ordering::SeqCst) == run
}

/// Call when the last game ended.
pub fn stop() {
    RUN.fetch_add(1, Ordering::SeqCst);
    *desktop() = None;
    if let Some(stream) = STREAM.lock().unwrap_or_else(PoisonError::into_inner).take() {
        let _ = stream.shutdown(std::net::Shutdown::Both);
    }
}

fn follow(app: &AppHandle, path: &std::ffi::OsStr, is_umbriel: bool, run: u64) -> std::io::Result<()> {
    let mut stream = UnixStream::connect(path)?;
    let request: &[u8] = if is_umbriel { UMBRIEL_EVENTS } else { b"\"EventStream\"\n" };
    stream.write_all(request)?;
    {
        let (mut current, mut desktop) = (STREAM.lock().unwrap_or_else(PoisonError::into_inner), desktop());
        if !is_current(run) {
            return Ok(());
        }
        *current = Some(stream.try_clone()?);
        *desktop = Some(Desktop::default());
    }
    for line in BufReader::new(stream).lines() {
        let Ok(event) = serde_json::from_str::<Value>(&line?) else { continue };
        let event = if is_umbriel { from_umbriel(&event) } else { event };
        let changed = desktop().as_mut().filter(|_| is_current(run)).is_some_and(|desktop| desktop.apply(&event));
        if changed {
            crate::overlay::follow_game(app, in_game(app));
            crate::hud::refresh(app);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_game_in_front_counts() {
        let is_game = |window: &Value| window["app_id"] == "steam_app_1";
        let now = Instant::now();
        let mut desktop = Desktop::default();
        assert!(desktop.in_game(is_game, now), "nothing known yet");

        let workspace = |id: u64, focused: bool, window: u64| json!({ "id": id, "is_focused": focused, "active_window_id": window });
        assert!(desktop.apply(&json!({ "WorkspacesChanged": { "workspaces": [workspace(1, true, 10), workspace(2, false, 20)] } })));
        assert!(desktop.apply(&json!({ "WindowsChanged": { "windows": [{ "id": 10, "app_id": "firefox", "pid": 5 }] } })));
        assert!(desktop.in_game(is_game, now), "the game has no known window yet");

        // It opens on the other workspace, then the user goes there.
        assert!(desktop.apply(&json!({ "WindowOpenedOrChanged": { "window": { "id": 20, "app_id": "steam_app_1", "pid": 6 } } })));
        assert!(!desktop.in_game(is_game, now));
        assert!(desktop.apply(&json!({ "WorkspaceActivated": { "id": 2, "focused": true } })));
        assert!(desktop.in_game(is_game, now));

        // A new title, and a workspace shown on another screen, change nothing.
        assert!(!desktop.apply(&json!({ "WindowOpenedOrChanged": { "window": { "id": 20, "app_id": "steam_app_1", "pid": 6, "title": "Level 2" } } })));
        assert!(!desktop.apply(&json!({ "WorkspaceActivated": { "id": 1, "focused": false } })));

        // Zoomed out over the game's workspace, and back in.
        assert!(desktop.apply(&json!({ "OverviewOpenedOrClosed": { "is_open": true } })));
        assert!(!desktop.in_game(is_game, now));
        assert!(desktop.apply(&json!({ "OverviewOpenedOrClosed": { "is_open": false } })));
        assert!(desktop.in_game(is_game, now));

        // Another window in front on the game's own workspace.
        assert!(desktop.apply(&json!({ "WorkspaceActiveWindowChanged": { "workspace_id": 2, "active_window_id": 10 } })));
        assert!(!desktop.in_game(is_game, now));

        // The game quit: the overlay must not come back over something else.
        desktop.apply(&json!({ "WindowClosed": { "id": 20 } }));
        assert!(!desktop.in_game(is_game, now));
        // It still runs after a while: that was its launcher, and its own window is not known.
        assert!(desktop.in_game(is_game, now + GONE));
    }

    #[test]
    fn umbriel_tells_when_the_user_leaves_the_game() {
        let is_game = |window: &Value| window["app_id"] == "steam_app_1";
        let mut desktop = Desktop::default();
        let mut says = |event: &str, data: Value| {
            let changed = desktop.apply(&from_umbriel(&json!({ "event": event, "data": data })));
            (changed, desktop.in_game(is_game, Instant::now()))
        };
        let windows = |title: &str| json!([{ "id": "aa", "app_id": "steam_app_1", "pid": 6, "title": title }, { "id": "bb", "app_id": "zen", "pid": 5 }]);
        let workspaces = |game: bool| {
            json!([
                { "id": "ws-1", "focused": game, "focused_window": "aa" },
                { "id": "ws-2", "focused": !game, "focused_window": "bb" },
                { "id": "ws-3", "focused": false, "focused_window": "" },
            ])
        };
        says("windows", windows("Level 1"));
        assert_eq!(says("workspaces", workspaces(true)), (true, true));
        assert_eq!(says("windows", windows("Level 2")), (false, true));
        assert_eq!(says("workspaces", workspaces(false)), (true, false));
        assert_eq!(says("workspaces", workspaces(true)), (true, true));
        assert_eq!(says("overview", json!({ "mode": "workspaces", "open": true })), (true, false));
    }

    /// Prints what the running compositor says: `cargo test follows_the_live_desktop -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn follows_the_live_desktop() {
        let mut stream = UnixStream::connect(std::env::var_os("UMBRIEL_SOCKET").unwrap()).unwrap();
        stream.write_all(UMBRIEL_EVENTS).unwrap();
        let mut desktop = Desktop::default();
        for line in BufReader::new(stream).lines().take(3) {
            desktop.apply(&from_umbriel(&serde_json::from_str(&line.unwrap()).unwrap()));
        }
        let front = desktop.in_front().and_then(|id| desktop.windows.get(id)).expect("a window in front");
        assert_eq!(front["active"], true);
    }
}
