//! The overlay's web browser: a window of its own, laid over the overlay's browser panel, because
//! most sites refuse to load in a frame. The panel draws the buttons and sends `Command`s.
//!
//! It shows pages from anywhere, so it must stay powerless: its label is in no capability file,
//! Tauri refuses the app's commands to outside pages, and lib.rs refuses it the local file schemes.

use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::data_location::DataDir;

pub const LABEL: &str = "overlay-browser";
const DATA_DIR: &str = "overlay-webview";
/// The page can't reach the app, so Escape asks for an address that `on_navigation` recognizes.
const CLOSE_SCHEME: &str = "chimaera-close-overlay";
/// One command at a time: a second "open" must find the window the first is still making.
static BUSY: Mutex<()> = Mutex::new(());

/// How far each side is from the overlay's, in CSS pixels.
#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Inset {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Command {
    /// A new window stays hidden until the first `Place`.
    Open { url: String },
    /// Shows it too.
    Place { inset: Inset },
    /// Something in the overlay lies over the page.
    Hide,
    Back,
    Forward,
    Reload,
    /// The overlay was pressed, so typing goes there again.
    Blur,
    Close,
}

fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// Building a window blocks, so call this off the async threads.
pub fn run(app: &AppHandle, command: Command) -> Result<(), String> {
    let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
    let window = app.get_webview_window(LABEL);
    let done = match (command, window) {
        (Command::Open { url }, window) => {
            let url = Url::parse(&url).ok().filter(is_web).ok_or("not a web address")?;
            match window {
                Some(window) => window.navigate(url),
                None => create(app, url),
            }
        }
        (_, None) => Ok(()),
        (Command::Place { inset }, Some(window)) => place(app, &window, inset),
        (Command::Hide, Some(window)) => window.hide(),
        (Command::Back, Some(window)) => window.eval("history.back()"),
        (Command::Forward, Some(window)) => window.eval("history.forward()"),
        (Command::Reload, Some(window)) => window.reload(),
        (Command::Blur, Some(_)) => take_keyboard(app, crate::overlay::LABEL),
        (Command::Close, Some(window)) => {
            crate::webview_memory::destroy(&window);
            take_keyboard(app, crate::overlay::LABEL)
        }
    };
    done.map_err(|e| e.to_string())
}

/// With the overlay, however that closed.
pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        crate::webview_memory::destroy(&window);
    }
}

fn create(app: &AppHandle, url: Url) -> tauri::Result<()> {
    let Some(overlay) = app.get_webview_window(crate::overlay::LABEL) else { return Ok(()) };
    let (closer, opener) = (app.clone(), app.clone());
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("Chimaera browser")
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .data_directory(app.path().chimaera_data_dir()?.join(DATA_DIR))
        .initialization_script(format!(
            "addEventListener('keydown', (e) => {{ if (e.key === 'Escape' && !e.defaultPrevented) location.href = '{CLOSE_SCHEME}:' }})"
        ))
        .on_navigation(move |url| {
            if url.scheme() == CLOSE_SCHEME {
                let app = closer.clone();
                // Not from inside the page's own event.
                std::thread::spawn(move || crate::overlay::close(&app));
            }
            is_web(url) || matches!(url.scheme(), "about" | "blob" | "data")
        })
        // One page at a time: a link for a new tab opens here.
        .on_new_window(move |url, _| {
            if let Some(window) = opener.get_webview_window(LABEL).filter(|_| is_web(&url)) {
                std::thread::spawn(move || window.navigate(url));
            }
            NewWindowResponse::Deny
        })
        .on_download(|_, _| false)
        .on_page_load(|window, page| {
            let loading = page.event() == PageLoadEvent::Started;
            let _ = window.app_handle().emit("on-overlay-browser", json!({ "url": page.url().as_str(), "loading": loading }));
        });
    // Windows keeps an owned window above its owner.
    #[cfg(windows)]
    let builder = builder.parent(&overlay)?;
    let window = builder.build()?;
    #[cfg(target_os = "linux")]
    {
        let (target, app) = (window.clone(), app.clone());
        window.run_on_main_thread(move || {
            use gtk::prelude::*;
            let Ok(gtk_window) = target.gtk_window() else { return };
            crate::layer_shell::init_browser(&gtk_window);
            // The overlay holds the keyboard until the page is pressed.
            let _ = target.with_webview(move |webview| {
                webview.inner().connect_button_press_event(move |_, _| {
                    let _ = take_keyboard(&app, LABEL);
                    gtk::glib::Propagation::Proceed
                });
            });
        })?;
    }
    let _ = (&overlay, &window);
    take_keyboard(app, LABEL)
}

fn place(app: &AppHandle, window: &WebviewWindow, inset: Inset) -> tauri::Result<()> {
    let (app, target) = (app.clone(), window.clone());
    window.run_on_main_thread(move || {
        #[cfg(target_os = "linux")]
        let on_layer = target.gtk_window().is_ok_and(|window| crate::layer_shell::set_inset(&window, inset));
        #[cfg(not(target_os = "linux"))]
        let on_layer = false;
        let placed = if on_layer { Ok(()) } else { place_on_overlay(&app, &target, inset) };
        // Showing it again would take the keyboard at every step of a move.
        let shown = if target.is_visible().unwrap_or(false) { Ok(()) } else { target.show() };
        if let Err(error) = placed.and(shown) {
            eprintln!("[overlay] could not place the browser: {error}");
        }
    })
}

/// Where windows place themselves: Windows and X11.
fn place_on_overlay(app: &AppHandle, window: &WebviewWindow, inset: Inset) -> tauri::Result<()> {
    let Some(overlay) = app.get_webview_window(crate::overlay::LABEL) else { return Ok(()) };
    place_inside(window, inset, overlay.scale_factor()?, overlay.inner_position()?, overlay.inner_size()?)
}

/// Inside the area at `origin` with this size, in real pixels.
pub fn place_inside(
    window: &WebviewWindow,
    inset: Inset,
    scale: f64,
    origin: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> tauri::Result<()> {
    let pixels = |css: i32| (f64::from(css) * scale).round() as i32;
    let side = |whole: u32, a: i32, b: i32| whole.saturating_sub((pixels(a) + pixels(b)).max(0) as u32).max(1);
    window.set_position(tauri::PhysicalPosition::new(origin.x + pixels(inset.left), origin.y + pixels(inset.top)))?;
    window.set_size(tauri::PhysicalSize::new(side(size.width, inset.left, inset.right), side(size.height, inset.top, inset.bottom)))
}

/// Typing goes to the window with this label.
fn take_keyboard(app: &AppHandle, label: &'static str) -> tauri::Result<()> {
    let app = app.clone();
    app.clone().run_on_main_thread(move || {
        #[cfg(target_os = "linux")]
        for other in [LABEL, crate::overlay::LABEL] {
            if let Some(window) = app.get_webview_window(other).and_then(|window| window.gtk_window().ok()) {
                crate::layer_shell::set_keyboard(&window, other == label);
            }
        }
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_focus();
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_panels_commands() {
        let place = json!({ "type": "place", "inset": { "left": 1, "top": 2, "right": 3, "bottom": 4 } });
        assert!(matches!(serde_json::from_value(place), Ok(Command::Place { inset: Inset { bottom: 4, .. } })));
        assert!(matches!(serde_json::from_value(json!({ "type": "open", "url": "https://a.b/" })), Ok(Command::Open { .. })));
        assert!(matches!(serde_json::from_value(json!({ "type": "blur" })), Ok(Command::Blur)));
    }

    #[test]
    fn opens_only_web_pages() {
        for (url, web) in [("https://a.b/", true), ("http://a.b/", true), ("file:///etc/passwd", false), ("local:/x.png", false), ("tauri://localhost/", false)] {
            assert_eq!(is_web(&Url::parse(url).unwrap()), web, "{url}");
        }
    }
}
