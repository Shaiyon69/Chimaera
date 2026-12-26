//! The overlay's web browser: a window of its own, laid over the overlay's browser panel, because
//! most sites refuse to load in a frame. The panel draws the buttons and sends `Command`s.
//!
//! It shows pages from anywhere, so it must stay powerless: its label is in no capability file,
//! Tauri refuses the app's commands to outside pages, and lib.rs refuses it the local file schemes.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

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
/// How long a page waits for the overlay to open again. It can hold hundreds of MB the game may need.
const KEEP: Duration = Duration::from_secs(10 * 60);
/// Since when the page waits, hidden. None while the overlay shows it, and when there is no page.
static PARKED: Mutex<Option<Instant>> = Mutex::new(None);
/// The address the panel was told last, which is the one it opens again.
static TOLD: Mutex<String> = Mutex::new(String::new());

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

fn parked() -> MutexGuard<'static, Option<Instant>> {
    PARKED.lock().unwrap_or_else(PoisonError::into_inner)
}

fn tell(app: &AppHandle, url: &str, loading: bool) {
    *TOLD.lock().unwrap_or_else(PoisonError::into_inner) = url.to_string();
    let _ = app.emit("on-overlay-browser", json!({ "url": url, "loading": loading }));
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
            let waited = parked().take().is_some();
            if let Some(window) = window.as_ref().filter(|_| waited) {
                set_muted(window, false);
            }
            let same = url.as_str() == TOLD.lock().unwrap_or_else(PoisonError::into_inner).as_str();
            match window {
                // Still there from the last time the overlay was open, so it does not load again.
                Some(window) if waited && same => {
                    let now = window.url().map_or(url.to_string(), |url| url.to_string());
                    tell(app, &now, false);
                    take_keyboard(app, LABEL)
                }
                Some(window) => window.navigate(url),
                None => create(app, url),
            }
        }
        (_, None) => Ok(()),
        // Sent just before the overlay closed.
        (Command::Place { .. }, _) if parked().is_some() => Ok(()),
        (Command::Place { inset }, Some(window)) => crate::overlay::place_browser(true, |away| place(app, &window, inset, !away)),
        (Command::Hide, Some(window)) => crate::overlay::place_browser(false, |_| window.hide()),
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

/// The overlay closed: the page waits, hidden and silent, so it is there at once the next time.
pub fn park(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    // Windows ends an owned window with its owner, and without a game the overlay can't open again.
    if cfg!(windows) || app.state::<crate::watcher::Sessions>().is_empty() {
        return close(app);
    }
    let since = Instant::now();
    *parked() = Some(since);
    let _ = window.eval("document.querySelectorAll('video, audio').forEach((media) => media.pause())");
    set_muted(&window, true);
    let _ = window.hide();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(KEEP);
        let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
        let expired = *parked() == Some(since);
        if expired {
            close(&app);
        }
    });
}

/// For players inside frames, which a script of the page can't pause.
fn set_muted(_window: &WebviewWindow, _muted: bool) {
    #[cfg(target_os = "linux")]
    let _ = _window.with_webview(move |webview| webkit2gtk::WebViewExt::set_is_muted(&webview.inner(), _muted));
}

pub fn close(app: &AppHandle) {
    *parked() = None;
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
            tell(window.app_handle(), page.url().as_str(), loading);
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

fn place(app: &AppHandle, window: &WebviewWindow, inset: Inset, show: bool) -> tauri::Result<()> {
    let (app, target) = (app.clone(), window.clone());
    window.run_on_main_thread(move || {
        #[cfg(target_os = "linux")]
        let on_layer = target.gtk_window().is_ok_and(|window| crate::layer_shell::set_inset(&window, inset));
        #[cfg(not(target_os = "linux"))]
        let on_layer = false;
        let placed = if on_layer { Ok(()) } else { place_on_overlay(&app, &target, inset) };
        // Showing it again would take the keyboard at every step of a move.
        let shown = if !show || target.is_visible().unwrap_or(false) { Ok(()) } else { target.show() };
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
