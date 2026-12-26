//! The overlay's web browser: a window of its own, laid over the overlay's browser panel, because
//! most sites refuse to load in a frame. The panel draws the buttons and sends `Command`s.
//!
//! It shows pages from anywhere, so it must stay powerless: its label is in no capability file,
//! Tauri refuses the app's commands to outside pages, and lib.rs refuses it the local file schemes.
//!
//! It is private: cookies, logins and history live in memory and end with the window. Ads and
//! trackers are blocked (ad_blocker.rs) unless the user turns the shield off for this window.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::ad_blocker;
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
/// The user's choice for this window; the next one blocks again.
static SHIELD: AtomicBool = AtomicBool::new(true);
/// Whether this window really blocks: the lists may be missing.
static BLOCKING: AtomicBool = AtomicBool::new(false);
/// Runs first in every page and frame. WebRTC tells sites the local address, past a VPN too.
/// WebKit has a switch for it, WebView2 has none.
const PRIVACY_SCRIPT: &str = "for (const [name, value] of [['globalPrivacyControl', true], ['doNotTrack', '1']]) \
    try { Object.defineProperty(Navigator.prototype, name, { get: () => value, configurable: true, enumerable: true }) } catch {} \
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) delete window[name];";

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
    /// The page from the last time, if any. It is remembered here, never on disk.
    Resume,
    /// Blocks ads and trackers or not, in a new window: `Place` it again.
    Shield { on: bool },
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

fn told() -> String {
    TOLD.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

fn tell(app: &AppHandle, url: &str, loading: bool) {
    *TOLD.lock().unwrap_or_else(PoisonError::into_inner) = url.to_string();
    let blocking = BLOCKING.load(Ordering::Relaxed);
    let _ = app.emit("on-overlay-browser", json!({ "url": url, "loading": loading, "blocking": blocking }));
}

fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

/// Building a window blocks, so call this off the async threads.
pub fn run(app: &AppHandle, command: Command) -> Result<(), String> {
    let _busy = BUSY.lock().unwrap_or_else(PoisonError::into_inner);
    let window = app.get_webview_window(LABEL);
    let command = match command {
        Command::Resume if told().is_empty() => return Ok(()),
        Command::Resume => Command::Open { url: told() },
        command => command,
    };
    let done = match (command, window) {
        (Command::Resume, _) => Ok(()),
        (Command::Shield { on }, window) => {
            SHIELD.store(on, Ordering::Relaxed);
            let Some(window) = window else { return Ok(()) };
            let url = window.url().ok().filter(is_web).or_else(|| Url::parse(&told()).ok());
            crate::webview_memory::destroy(&window);
            // Its name is free once the main thread is done with it.
            for _ in 0..200 {
                if app.get_webview_window(LABEL).is_none() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            url.map_or(Ok(()), |url| create(app, url))
        }
        (Command::Open { url }, window) => {
            let url = Url::parse(&url).ok().filter(is_web).ok_or("not a web address")?;
            let waited = parked().take().is_some();
            if let Some(window) = window.as_ref().filter(|_| waited) {
                set_muted(window, false);
            }
            let same = url.as_str() == told();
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
            SHIELD.store(true, Ordering::Relaxed);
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
    SHIELD.store(true, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window(LABEL) {
        crate::webview_memory::destroy(&window);
    }
}

/// Opens `url` once the window is ready to block for it, so it starts without a page.
fn create(app: &AppHandle, url: Url) -> tauri::Result<()> {
    let blocker = if SHIELD.load(Ordering::Relaxed) { ad_blocker::ready(app) } else { None };
    BLOCKING.store(blocker.is_some(), Ordering::Relaxed);
    // The panel shows the address and the shield while the page is on its way.
    let url = blocker.as_ref().and_then(|blocker| blocker.without_tracking(&url)).unwrap_or(url);
    tell(app, url.as_str(), true);
    let Some(overlay) = app.get_webview_window(crate::overlay::LABEL) else { return Ok(()) };
    let (closer, opener) = (app.clone(), app.clone());
    let (page_blocker, popup_blocker, load_blocker) = (blocker.clone(), blocker.clone(), blocker.clone());
    let (sites, cleaned) = (Mutex::new(HashSet::new()), Mutex::new(None));
    // Tauri loads nothing for this address, so Back never leads to it.
    let start = WebviewUrl::External(Url::parse("about:blank").expect("a fixed address"));
    let mut builder = WebviewWindowBuilder::new(app, LABEL, start)
        .title("Chimaera browser")
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .incognito(true)
        .initialization_script_for_all_frames(PRIVACY_SCRIPT)
        // Windows still wants a folder for its own files.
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
            if let (Some(blocker), Some(window)) = (&page_blocker, closer.get_webview_window(LABEL)) {
                blocker.before_page(&window, url, &sites);
            }
            is_web(url) || matches!(url.scheme(), "about" | "blob" | "data")
        })
        // One page at a time: a link for a new tab opens here.
        .on_new_window(move |url, _| {
            let is_ad = popup_blocker.as_ref().is_some_and(|blocker| blocker.is_ad_window(&url, &told()));
            if let Some(window) = opener.get_webview_window(LABEL).filter(|_| is_web(&url) && !is_ad) {
                std::thread::spawn(move || window.navigate(url));
            }
            NewWindowResponse::Deny
        })
        .on_download(|_, _| false)
        .on_page_load(move |window, page| {
            let loading = page.event() == PageLoadEvent::Started;
            if !is_web(page.url()) {
                return;
            }
            // A site that puts them back wins the second time, or it would load forever.
            let clean = load_blocker.as_ref().filter(|_| loading).and_then(|blocker| blocker.without_tracking(page.url()));
            if let Some(clean) = clean {
                let mut last = cleaned.lock().unwrap_or_else(PoisonError::into_inner);
                if last.as_ref() != Some(&clean) {
                    *last = Some(clean.clone());
                    std::thread::spawn(move || window.navigate(clean));
                    return;
                }
            }
            tell(window.app_handle(), page.url().as_str(), loading);
        });
    if let Some(blocker) = &blocker {
        builder = builder.initialization_script(blocker.everywhere.clone());
    }
    // Windows keeps an owned window above its owner.
    #[cfg(windows)]
    let builder = builder.parent(&overlay)?;
    let window = builder.build()?;
    ad_blocker::protect(&window, blocker)?;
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
    window.navigate(url)?;
    let _ = &overlay;
    ad_blocker::refresh(app);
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
        assert!(matches!(serde_json::from_value(json!({ "type": "shield", "on": false })), Ok(Command::Shield { on: false })));
    }

    #[test]
    fn opens_only_web_pages() {
        for (url, web) in [("https://a.b/", true), ("http://a.b/", true), ("file:///etc/passwd", false), ("local:/x.png", false), ("tauri://localhost/", false)] {
            assert_eq!(is_web(&Url::parse(url).unwrap()), web, "{url}");
        }
    }

    /// Real pages in the real browser window, hidden. It downloads the lists the first time.
    /// `XDG_DATA_HOME=<scratch folder> cargo test --lib live_overlay_browser -- --ignored --nocapture`
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "needs a desktop and the internet"]
    fn live_overlay_browser() {
        use std::sync::mpsc::sync_channel;
        use tauri::Listener;

        fn ask(app: &AppHandle, script: &str) -> String {
            let (answer, answered) = sync_channel(1);
            let window = app.get_webview_window(LABEL).expect("the browser is open");
            window.eval_with_callback(script, move |value| drop(answer.try_send(value))).unwrap();
            answered.recv_timeout(Duration::from_secs(10)).unwrap_or_default()
        }
        fn visit(app: &AppHandle, command: Command) {
            let (loaded, is_loaded) = sync_channel(8);
            let listener = app.listen("on-overlay-browser", move |event| {
                if event.payload().contains("\"loading\":false") {
                    let _ = loaded.try_send(());
                }
            });
            run(app, command).unwrap();
            println!("loaded: {}", is_loaded.recv_timeout(Duration::from_secs(40)).is_ok());
            app.unlisten(listener);
            std::thread::sleep(Duration::from_secs(3));
        }
        let open = |url: &str| Command::Open { url: url.into() };

        let mut context = tauri::generate_context!();
        context.config_mut().identifier = "chimaera-live-test".into();
        context.config_mut().app.windows.clear();
        let app = tauri::Builder::default().any_thread().manage(crate::watcher::Sessions::default()).build(context).unwrap();
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let app = &handle;
            let blank = WebviewUrl::External(Url::parse("about:blank").unwrap());
            WebviewWindowBuilder::new(app, crate::overlay::LABEL, blank).visible(false).build().unwrap();
            // Whether each address answers from inside a page.
            let probe = "window.found = {}; for (const url of ['https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://www.google-analytics.com/analytics.js', \
                'https://connect.facebook.net/en_US/fbevents.js', 'https://code.jquery.com/jquery-3.7.1.min.js']) \
                { const s = document.createElement('script'); s.src = url; s.onload = () => found[url] = 'loaded'; s.onerror = () => found[url] = 'blocked'; document.head.append(s) }";
            let facts = "({ url: location.href, history: history.length, gpc: navigator.globalPrivacyControl, rtc: typeof RTCPeerConnection, \
                rules: document.adoptedStyleSheets.map((s) => s.cssRules.length), found: window.found })";
            let tube = "({ url: location.href, title: document.title, ads: Object.entries(window.ytInitialPlayerResponse ?? { none: 1 }).filter(([k, v]) => v && /ad(Placements|Slots)|playerAds|none/.test(k)).map(([k]) => k), \
                playing: document.querySelector('.ad-showing') ? 'ad' : document.querySelector('video')?.readyState, \
                rules: document.adoptedStyleSheets.map((s) => s.cssRules.length) })";
            for on in [true, false] {
                let started = Instant::now();
                run(app, Command::Shield { on }).unwrap();
                visit(app, open("https://example.com/?a=1&utm_source=x&fbclid=y"));
                println!("shield {on}: opened in {:?}", started.elapsed());
                ask(app, probe);
                std::thread::sleep(Duration::from_secs(4));
                println!("{}", ask(app, facts));
                visit(app, open("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
                println!("{}", ask(app, tube));
            }
            app.exit(0);
        });
        app.run(|_, _| {});
    }
}
