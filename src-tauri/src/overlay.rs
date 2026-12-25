//! The in-game overlay: a see-through window over the whole screen with the time, the running game
//! with its achievements, the call I am in and recent chats. It is only drawn above the game; nothing goes into the game's process.
//! Windows opens it with a hotkey (hotkey.rs). On Linux the user binds `chimaera --overlay`.

use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "overlay";
/// Tells the running app to open or close the overlay.
pub const ARG: &str = "--overlay";
/// One key press at a time, so a quick second one closes the window the first is still making.
static BUSY: Mutex<()> = Mutex::new(());

/// Opens the overlay, or closes the open one.
// shortcut: the page loads on every opening, so nothing stays in memory during a game; keep the
// window hidden instead if opening is too slow.
pub fn toggle(app: &AppHandle) {
    let app = app.clone();
    // Making a window from the event loop's own thread can hang on Windows.
    std::thread::spawn(move || {
        let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
        if app.get_webview_window(LABEL).is_some() {
            return close(&app);
        }
        if let Err(error) = create(&app) {
            eprintln!("[overlay] could not open: {error}");
        }
        // It shows the call and the notes itself.
        crate::hud::refresh(&app);
    });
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
            crate::overlay_browser::close(&handle);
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
    window.show().and_then(|_| window.set_focus()).map_err(|e| e.to_string())
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        crate::webview_memory::destroy(&window);
    }
}
