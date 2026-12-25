//! A friend's shared screen, pinned in the overlay: a click-through window that keeps the picture
//! over the game, at the same place, once the overlay is closed. hud.rs opens and closes it.

use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "pinned-screen";

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let Some(pin) = crate::hud::pin(app) else { return Ok(()) };
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("tauri.html#/pinned-screen".into()))
        .title("Chimaera pinned screen")
        // Not `resizable(false)`: that keeps GTK from going under the default 800x600.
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
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            crate::hud::stop_watching(&handle, LABEL);
        }
    });
    #[cfg(target_os = "linux")]
    {
        crate::allow_calls(&window)?;
        let target = window.clone();
        window.run_on_main_thread(move || {
            if let Ok(window) = target.gtk_window() {
                crate::layer_shell::init_pinned(&window, pin.inset);
            }
        })?;
    }
    #[cfg(not(target_os = "linux"))]
    if let Some(monitor) = app.primary_monitor()? {
        crate::overlay_browser::place_inside(&window, pin.inset, monitor.scale_factor(), *monitor.position(), *monitor.size())?;
    }
    Ok(())
}
