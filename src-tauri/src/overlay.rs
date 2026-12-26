//! The in-game overlay: a see-through window over the whole screen with the time, the running game
//! with its achievements, the call I am in and recent chats. It is only drawn above the game; nothing goes into the game's process.
//! Windows opens it with a hotkey (hotkey.rs). On Linux the user binds `chimaera --overlay`.

use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "overlay";
/// Tells the running app to open or close the overlay.
pub const ARG: &str = "--overlay";
/// One key press at a time, so a quick second one closes the window the first is still making.
static BUSY: Mutex<()> = Mutex::new(());
static PLACE: Mutex<Place> = Mutex::new(Place { ready: false, away: false, browser: false });

struct Place {
    /// The page can be used.
    ready: bool,
    /// The user left the game for another window, so the overlay waits, hidden.
    away: bool,
    /// The browser panel's window has to come back with the overlay.
    browser: bool,
}

fn place() -> MutexGuard<'static, Place> {
    PLACE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Opens the overlay while a game runs, or closes the open one.
// shortcut: the page loads on every opening, so nothing stays in memory during a game; keep the
// window hidden instead if opening is too slow.
pub fn toggle(app: &AppHandle) {
    let app = app.clone();
    // Making a window from the event loop's own thread can hang on Windows.
    std::thread::spawn(move || {
        let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
        if app.get_webview_window(LABEL).is_some() {
            if !place().away {
                close(&app);
            }
            return;
        }
        // On Linux the desktop holds the key all the time, not only during a game (hotkey.rs).
        if !in_game(&app) {
            return;
        }
        *place() = Place { ready: false, away: false, browser: false };
        crate::ad_blocker::prepare(&app);
        if let Err(error) = create(&app) {
            eprintln!("[overlay] could not open: {error}");
        }
        // It shows the call and the notes itself.
        crate::hud::refresh(&app);
    });
}

/// Whether the user is in a running game, not in another window beside it.
pub fn in_game(app: &AppHandle) -> bool {
    #[cfg(target_os = "linux")]
    return crate::game_focus::in_game(app);
    // Elsewhere the windows belong to one desktop and stay there.
    #[cfg(not(target_os = "linux"))]
    !app.state::<crate::watcher::Sessions>().is_empty()
}

/// Hides the open overlay when the user leaves the game, and brings it back with the game.
#[cfg(target_os = "linux")]
pub fn follow_game(app: &AppHandle, in_game: bool) {
    let mut place = place();
    let Some(window) = app.get_webview_window(LABEL).filter(|_| place.away == in_game) else { return };
    place.away = !in_game;
    if !place.ready {
        return;
    }
    let browser = app.get_webview_window(crate::overlay_browser::LABEL);
    let done = if in_game {
        // The browser last: the newer window is drawn on top.
        let shown = window.show().and_then(|_| window.set_focus());
        shown.and_then(|_| browser.filter(|_| place.browser).map_or(Ok(()), |browser| browser.show()))
    } else {
        place.browser = browser.as_ref().is_some_and(|browser| browser.is_visible().unwrap_or(false));
        window.hide().and_then(|_| browser.map_or(Ok(()), |browser| browser.hide()))
    };
    if let Err(error) = done {
        eprintln!("[overlay] could not follow the game: {error}");
    }
}

/// Runs `act`, which gets whether the overlay waits hidden. The browser must not show then; it
/// comes back with the overlay if `shown`.
pub fn place_browser<T>(shown: bool, act: impl FnOnce(bool) -> T) -> T {
    let mut place = place();
    if place.away {
        place.browser = shown;
    }
    act(place.away)
}

pub fn is_open(app: &AppHandle) -> bool {
    app.get_webview_window(LABEL).is_some()
}

/// Hidden until the page is ready: it covers the screen and takes the keyboard, and only the page
/// can give them back.
fn create(app: &AppHandle) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("tauri.html#/overlay".into()))
        .title("Chimaera overlay")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .initialization_script(crate::process_script())
        .build()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            crate::overlay_browser::park(&handle);
            crate::hud::stop_watching(&handle, LABEL);
            crate::hud::refresh(&handle);
        }
    });
    #[cfg(target_os = "linux")]
    {
        crate::allow_calls(&window)?;
        let target = window.clone();
        window.run_on_main_thread(move || {
            let on_layer = target.gtk_window().is_ok_and(|window| crate::layer_shell::init_fullscreen(&window));
            if !on_layer {
                let _ = target.set_fullscreen(true);
            }
        })?;
    }
    #[cfg(not(target_os = "linux"))]
    window.set_fullscreen(true)?;
    Ok(())
}

/// `overlayReady`: the page can be used, and closed.
pub fn show(app: &AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(LABEL) else { return Ok(()) };
    let mut place = place();
    place.ready = true;
    if place.away {
        return Ok(());
    }
    window.show().and_then(|_| window.set_focus()).map_err(|e| e.to_string())
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        crate::webview_memory::destroy(&window);
    }
}
