//! What shows over a running game without opening the overlay: who is in my call, a call that
//! rings, and new chat messages. A small click-through window at the left edge, clear of the
//! corners the achievement pop-up uses. It exists only while it has something to show, so it costs
//! a game nothing the rest of the time.
//!
//! The call itself lives in the main window's page. That page publishes what to show
//! (`publishCall`) and takes the overlay's buttons (`sendCallCommand`).

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::overlay_browser::Inset;
use crate::store::Store;

const LABEL: &str = "hud";
const WIDTH: f64 = 320.0;
const HEIGHT: f64 = 480.0;
const NOTE_TIME: Duration = Duration::from_secs(7);
/// For a note whose window still has to load: a game can keep the CPU busy. It gets NOTE_TIME
/// again once the page is there.
const LOAD_TIME: Duration = Duration::from_secs(20);
const MAX_NOTES: usize = 3;
/// One window change at a time.
static BUSY: Mutex<()> = Mutex::new(());

struct Note {
    id: u64,
    view: Value,
    until: Instant,
}

/// A friend's shared screen that stays over the game when the overlay closes.
#[derive(Clone, Serialize, Deserialize)]
pub struct Pin {
    key: String,
    pub inset: Inset,
}

#[derive(Default)]
struct State {
    /// `CallView` of call-view-core.ts, or null.
    call: Value,
    /// Lasts as long as the call, so a screen shared again comes back.
    pin: Option<Pin>,
    notes: Vec<Note>,
    sequence: u64,
    /// The page of the open window can show notes.
    ready: bool,
}

impl State {
    fn view(&self) -> Value {
        json!({ "call": self.call, "notes": self.notes.iter().map(|note| &note.view).collect::<Vec<_>>(), "pin": self.pin })
    }

    fn is_empty(&self) -> bool {
        self.call.is_null() && self.notes.is_empty()
    }

    fn set_call(&mut self, call: Value) {
        if call["active"].is_null() {
            self.pin = None;
        }
        self.call = call;
    }

    /// What to keep over the game, when a friend shares a screen now.
    fn pinned(&self) -> Option<&Pin> {
        self.pin.as_ref().filter(|_| self.call["active"]["screens"].as_array().is_some_and(|screens| !screens.is_empty()))
    }

    fn add_note(&mut self, title: &str, body: &str, picture: Option<&str>, until: Instant) -> u64 {
        self.sequence += 1;
        let id = self.sequence;
        self.notes.push(Note { id, view: json!({ "id": id, "title": title, "body": body, "picture": picture }), until });
        if self.notes.len() > MAX_NOTES {
            self.notes.remove(0);
        }
        id
    }

    /// Whether the note was due and is gone now.
    fn expire(&mut self, id: u64, now: Instant) -> bool {
        let before = self.notes.len();
        self.notes.retain(|note| note.id != id || note.until > now);
        self.notes.len() != before
    }
}

#[derive(Default)]
pub struct Hud(Mutex<State>);

fn state(hud: &Hud) -> MutexGuard<'_, State> {
    hud.0.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The user is in a game, wants this, and it can be drawn above the game.
fn can_show(app: &AppHandle) -> bool {
    if !crate::overlay::in_game(app) {
        return false;
    }
    let preferences = app.state::<Store>().get("", "userPreferences").unwrap_or_default();
    preferences["overlayHud"].as_bool() != Some(false) && drawn_above(app)
}

/// Only the overlay layer is above a fullscreen game on Wayland; elsewhere this would be a stray
/// window in the way.
#[cfg(target_os = "linux")]
fn drawn_above(app: &AppHandle) -> bool {
    static LAYER: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *LAYER.get_or_init(|| {
        let (answer, wait) = std::sync::mpsc::channel();
        let _ = app.run_on_main_thread(move || {
            let _ = answer.send(crate::layer_shell::supported());
        });
        wait.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
    })
}

/// Nothing is drawn above a game in exclusive fullscreen.
#[cfg(windows)]
fn drawn_above(_: &AppHandle) -> bool {
    use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
    // SAFETY: takes no pointers and only reads the session's state.
    unsafe { SHQueryUserNotificationState() }.map_or(true, |state| state != QUNS_RUNNING_D3D_FULL_SCREEN)
}

#[cfg(not(any(target_os = "linux", windows)))]
fn drawn_above(_: &AppHandle) -> bool {
    true
}

/// `getHud`.
pub fn view(app: &AppHandle) -> Value {
    let mut view = state(&app.state::<Hud>()).view();
    view["canPin"] = drawn_above(app).into();
    view
}

fn changed(app: &AppHandle) {
    let _ = app.emit("on-hud-changed", [view(app)]);
    refresh(app);
}

/// `publishCall`: the call I am in and the one that rings, or null.
pub fn set_call(app: &AppHandle, call: Value) {
    state(&app.state::<Hud>()).set_call(call);
    changed(app);
}

/// `pinScreen`.
pub fn set_pin(app: &AppHandle, pin: Option<Pin>) {
    state(&app.state::<Hud>()).pin = pin;
    changed(app);
}

pub fn pin(app: &AppHandle) -> Option<Pin> {
    state(&app.state::<Hud>()).pinned().cloned()
}

/// The main window's page sends a friend's screen to this window, which is gone and can't say so.
pub fn stop_watching(app: &AppHandle, label: &str) {
    let _ = app.emit_to("main", "on-call-command", [json!({ "type": "unwatch", "window": label })]);
}

/// Shows a chat notification over the game; false when it has to be a normal one. A ringing call
/// (`is_call`) already shows for as long as it rings, so it needs no note.
pub fn note(app: &AppHandle, title: &str, body: &str, picture: Option<&str>, is_call: bool) -> bool {
    if !can_show(app) {
        return false;
    }
    if is_call {
        return true;
    }
    {
        let hud = app.state::<Hud>();
        let mut state = state(&hud);
        // The open overlay shows the notes itself.
        let time = if state.ready || crate::overlay::is_open(app) { NOTE_TIME } else { LOAD_TIME };
        let id = state.add_note(title, body, picture, Instant::now() + time);
        expire_after(app, id, time);
    }
    changed(app);
    true
}

fn expire_after(app: &AppHandle, id: u64, time: Duration) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(time).await;
        let gone = state(&app.state::<Hud>()).expire(id, Instant::now());
        if gone {
            changed(&app);
        }
    });
}

fn wanted(app: &AppHandle) -> bool {
    !state(&app.state::<Hud>()).is_empty() && !crate::overlay::is_open(app) && can_show(app)
}

/// Also without a game: the user pinned it, and would not know why it stayed away.
fn pin_wanted(app: &AppHandle) -> bool {
    let away = || !app.state::<crate::watcher::Sessions>().is_empty() && !crate::overlay::in_game(app);
    pin(app).is_some() && !crate::overlay::is_open(app) && drawn_above(app) && !away()
}

/// Opens or closes the windows to match what there is to show. Call when a game starts or ends,
/// and when the overlay opens or closes.
pub fn refresh(app: &AppHandle) {
    let app = app.clone();
    // Making a window from the event loop's own thread can hang on Windows.
    std::thread::spawn(move || {
        let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
        settle(&app, LABEL, wanted, create);
        settle(&app, crate::pinned_screen::LABEL, pin_wanted, crate::pinned_screen::create);
    });
}

fn settle(app: &AppHandle, label: &str, wanted: fn(&AppHandle) -> bool, create: fn(&AppHandle) -> tauri::Result<()>) {
    // Again after a change, because what is wanted may have changed meanwhile.
    for _ in 0..3 {
        match (wanted(app), app.get_webview_window(label)) {
            (true, None) => {
                if let Err(error) = create(app) {
                    return eprintln!("[{label}] could not open: {error}");
                }
            }
            (false, Some(window)) => {
                if label == LABEL {
                    state(&app.state::<Hud>()).ready = false;
                }
                crate::webview_memory::destroy(&window);
                for _ in 0..100 {
                    if app.get_webview_window(label).is_none() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
            _ => return,
        }
    }
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("tauri.html#/hud".into()))
        .title("Chimaera in-game")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .initialization_script(crate::process_script())
        .build()?;
    #[cfg(target_os = "linux")]
    {
        let target = window.clone();
        window.run_on_main_thread(move || {
            if let Ok(window) = target.gtk_window() {
                crate::layer_shell::init_hud(&window, (WIDTH as i32, HEIGHT as i32));
            }
        })?;
    }
    #[cfg(not(target_os = "linux"))]
    if let Some(monitor) = app.primary_monitor()? {
        let (origin, size) = (monitor.position(), monitor.size());
        let height = (HEIGHT * monitor.scale_factor()).round() as i32;
        window.set_position(tauri::PhysicalPosition::new(origin.x, origin.y + (size.height as i32 - height) / 2))?;
    }
    Ok(())
}

/// `hudReady`: the page is there, so its window can show.
pub fn show(app: &AppHandle, label: &str) -> Result<(), String> {
    if ![LABEL, crate::pinned_screen::LABEL].contains(&label) {
        return Err("not a window over the game".into());
    }
    let Some(window) = app.get_webview_window(label) else { return Ok(()) };
    window.show().map_err(|e| e.to_string())?;
    // Only after show: tao (Linux) aborts the app when the window has no GDK window yet.
    window.set_ignore_cursor_events(true).map_err(|e| e.to_string())?;
    if label != LABEL {
        return Ok(());
    }
    let hud = app.state::<Hud>();
    let mut state = state(&hud);
    state.ready = true;
    for note in &mut state.notes {
        note.until = Instant::now() + NOTE_TIME;
        expire_after(app, note.id, NOTE_TIME);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_notes_and_drops_them_when_due() {
        let now = Instant::now();
        let mut state = State::default();
        let ids: Vec<u64> = (0..4).map(|n| state.add_note(&format!("note {n}"), "", None, now + NOTE_TIME)).collect();
        let titles: Vec<_> = state.view()["notes"].as_array().unwrap().iter().map(|n| n["title"].as_str().unwrap().to_string()).collect();
        assert_eq!(titles, ["note 1", "note 2", "note 3"]);

        // A timer from before its time was extended leaves it alone.
        assert!(!state.expire(ids[1], now));
        for id in &ids[1..] {
            assert!(state.expire(*id, now + NOTE_TIME));
        }
        assert!(state.is_empty());

        state.call = json!({ "ring": null });
        assert!(!state.is_empty());
    }

    #[test]
    fn a_pinned_screen_waits_for_a_share_and_ends_with_the_call() {
        let share = json!({ "active": { "screens": [{ "key": "k", "name": "Ana" }] } });
        let mut state = State::default();
        state.set_call(share.clone());
        assert!(state.pinned().is_none());
        state.pin = serde_json::from_value(json!({ "key": "k", "inset": { "left": 1, "top": 2, "right": 3, "bottom": 4 } })).unwrap();
        assert!(state.pinned().is_some());
        assert_eq!(state.view()["pin"]["inset"]["bottom"], 4);

        state.set_call(json!({ "active": { "screens": [] } }));
        assert!(state.pinned().is_none());
        state.set_call(share.clone());
        assert!(state.pinned().is_some());
        state.set_call(Value::Null);
        state.set_call(share);
        assert!(state.pinned().is_none());
    }
}
