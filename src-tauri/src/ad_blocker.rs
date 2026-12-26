//! Ad and tracker blocking for the overlay's browser, with uBlock Origin's own lists and scriptlets.
//!
//! They are GPL, so Chimaera ships none of them: they are downloaded the first time the browser is
//! used, kept in the data folder, and refreshed daily. Brave's `adblock` crate reads them. On Linux
//! WebKit blocks the requests itself from a compiled filter; on Windows WebView2 asks for each one.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use adblock::lists::{FilterSet, ParseOptions, RuleTypes};
use adblock::request::Request;
use adblock::resources::{MimeType, PermissionMask, Resource, ResourceType};
use adblock::Engine;
use base64::Engine as _;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::data_location::DataDir;

/// File name, address, and whether it may use the scriptlets uBlock Origin keeps for its own lists.
const LISTS: [(&str, &str, bool); 8] = [
    ("filters.txt", "https://ublockorigin.github.io/uAssetsCDN/filters/filters.min.txt", true),
    ("quick-fixes.txt", "https://ublockorigin.github.io/uAssetsCDN/filters/quick-fixes.min.txt", true),
    ("unbreak.txt", "https://ublockorigin.github.io/uAssetsCDN/filters/unbreak.min.txt", true),
    ("privacy.txt", "https://ublockorigin.github.io/uAssetsCDN/filters/privacy.min.txt", true),
    ("badware.txt", "https://ublockorigin.github.io/uAssetsCDN/filters/badware.min.txt", true),
    ("easylist.txt", "https://ublockorigin.github.io/uAssetsCDN/thirdparties/easylist.txt", false),
    ("easyprivacy.txt", "https://ublockorigin.github.io/uAssetsCDN/thirdparties/easyprivacy.txt", false),
    ("url-tracking.txt", "https://filters.adtidy.org/extension/ublock/filters/17.txt", false),
];
const REFRESH: Duration = Duration::from_secs(24 * 60 * 60);

/// Scriptlets run inside every page, so they come from one fixed release and are checked.
const SCRIPTLETS_URL: &str = "https://codeload.github.com/gorhill/uBlock/tar.gz/refs/tags/1.78.2";
const SCRIPTLETS_FILE: &str = "scriptlets-1.78.2.js";
const SCRIPTLETS_SHA256: &str = "8a08f9fcaccc54040497489b3edfdfc75bfa11086cd6862c8811cb0f3b82df7b";
const TRUSTED: u8 = 1;

static CURRENT: Mutex<Option<Arc<Blocker>>> = Mutex::new(None);
static BUILDING: Mutex<()> = Mutex::new(());

pub struct Blocker {
    engine: Engine,
    /// Hides what the lists hide on every site. Runs before the scripts from `page_script`.
    pub everywhere: String,
    #[cfg(target_os = "linux")]
    filter: linux::Filter,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().chimaera_data_dir().map(|dir| dir.join("ad-blocker")).map_err(|e| e.to_string())
}

/// The usual campaign parameters, which the lists leave in.
/// shortcut: the crate skips the lists' exceptions for parameters, so the few sites that need one
/// only work with the shield off; handle `@@` rules here if more turn up.
const CAMPAIGNS: &str = "$removeparam=utm_source\n$removeparam=utm_medium\n$removeparam=utm_campaign\n\
    $removeparam=utm_term\n$removeparam=utm_content\n$removeparam=utm_id\n";

/// Gets it ready ahead of the browser, for users who have opened the browser before.
pub fn prepare(app: &AppHandle) {
    if lock(&CURRENT).is_none() && folder(app).is_ok_and(|dir| dir.exists()) {
        let app = app.clone();
        std::thread::spawn(move || ready(&app));
    }
}

/// The blocker, made first if needed. None when its lists could not be downloaded.
/// Blocks for seconds the first time; never call it on the main thread.
pub fn ready(app: &AppHandle) -> Option<Arc<Blocker>> {
    if let Some(blocker) = lock(&CURRENT).clone() {
        return Some(blocker);
    }
    let _building = lock(&BUILDING);
    if let Some(blocker) = lock(&CURRENT).clone() {
        return Some(blocker);
    }
    let made = folder(app).and_then(|dir| {
        if LISTS.iter().any(|(file, ..)| !dir.join(file).exists()) {
            download_lists(&dir)?;
        }
        make(app, &dir)
    });
    match made {
        Ok(blocker) => {
            *lock(&CURRENT) = Some(blocker.clone());
            Some(blocker)
        }
        Err(error) => {
            eprintln!("[ad-blocker] not ready: {error}");
            None
        }
    }
}

/// Gets newer lists in the background. The next page window uses them.
pub fn refresh(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let _building = lock(&BUILDING);
        let Ok(dir) = folder(&app) else { return };
        let old = |file: &str| {
            let changed = std::fs::metadata(dir.join(file)).and_then(|data| data.modified());
            changed.is_ok_and(|time| time.elapsed().is_ok_and(|age| age > REFRESH))
        };
        if !LISTS.iter().any(|(file, ..)| old(file)) {
            return;
        }
        match download_lists(&dir).and_then(|_| make(&app, &dir)) {
            Ok(blocker) => *lock(&CURRENT) = Some(blocker),
            Err(error) => eprintln!("[ad-blocker] could not refresh: {error}"),
        }
    });
}

async fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(60)).build().map_err(|e| e.to_string())?;
    let response = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    response.bytes().await.map(|bytes| bytes.to_vec()).map_err(|e| e.to_string())
}

/// Writes it whole or not at all.
fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let part = path.with_extension("part");
    std::fs::write(&part, bytes).and_then(|_| std::fs::rename(&part, path)).map_err(|e| e.to_string())
}

fn download_lists(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let downloads = LISTS.map(|(_, url, _)| tauri::async_runtime::spawn(fetch(url)));
    for ((file, ..), download) in LISTS.iter().zip(downloads) {
        let bytes = tauri::async_runtime::block_on(download).map_err(|e| e.to_string())??;
        // A login page of some Wi-Fi answers too.
        if !matches!(bytes.first(), Some(b'!' | b'[')) {
            return Err(format!("{file} is not a filter list"));
        }
        write(&dir.join(file), &bytes)?;
    }
    Ok(())
}

/// uBlock Origin's scriptlet sources, one after another.
fn scriptlet_sources(dir: &Path) -> Result<String, String> {
    let path = dir.join(SCRIPTLETS_FILE);
    let is_right = |text: &str| hex(&Sha256::digest(text)) == SCRIPTLETS_SHA256;
    if let Some(text) = std::fs::read_to_string(&path).ok().filter(|text| is_right(text)) {
        return Ok(text);
    }
    let archive = tauri::async_runtime::block_on(fetch(SCRIPTLETS_URL))?;
    let text = unpack_scriptlets(&archive).map_err(|e| e.to_string())?;
    if !is_right(&text) {
        return Err(format!("the scriptlets changed: {}", hex(&Sha256::digest(&text))));
    }
    write(&path, text.as_bytes())?;
    Ok(text)
}

fn unpack_scriptlets(archive: &[u8]) -> std::io::Result<String> {
    use std::io::Read;
    let mut sources = BTreeMap::new();
    for entry in tar::Archive::new(flate2::read::GzDecoder::new(archive)).entries()? {
        let mut entry = entry?;
        let path = entry.path()?.to_string_lossy().into_owned();
        let wanted = path.contains("/src/js/resources/")
            || ["arglist-parser", "jsonpath", "urlskip"].iter().any(|name| path.ends_with(&format!("/src/js/{name}.js")));
        if wanted && path.ends_with(".js") {
            let mut text = String::new();
            entry.read_to_string(&mut text)?;
            sources.insert(path, text);
        }
    }
    Ok(sources.into_values().collect())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn make(_app: &AppHandle, dir: &Path) -> Result<Arc<Blocker>, String> {
    let mut lists = Vec::new();
    for (file, _, trusted) in LISTS {
        let text = std::fs::read_to_string(dir.join(file)).map_err(|e| format!("{file}: {e}"))?;
        lists.push((preprocess(&text), trusted));
    }
    lists.push((CAMPAIGNS.into(), false));
    let scriptlets = scriptlet_sources(dir).map(|text| to_resources(&text)).unwrap_or_else(|error| {
        eprintln!("[ad-blocker] no scriptlets: {error}");
        Vec::new()
    });
    let blocker = Blocker {
        engine: engine(&lists, scriptlets),
        everywhere: everywhere(&lists),
        #[cfg(target_os = "linux")]
        filter: linux::filter(_app, dir, &lists)?,
    };
    // Reading the lists takes many times the memory of the result, and a game may need it.
    #[cfg(target_os = "linux")]
    unsafe {
        malloc_trim(0);
    }
    Ok(Arc::new(blocker))
}

#[cfg(target_os = "linux")]
extern "C" {
    fn malloc_trim(pad: usize) -> std::ffi::c_int;
}

fn filter_set(lists: &[(String, bool)], rule_types: RuleTypes, debug: bool) -> FilterSet {
    let mut set = FilterSet::new(debug);
    for (text, trusted) in lists {
        let permissions = PermissionMask::from_bits(if *trusted { TRUSTED } else { 0 });
        set.add_filter_list(text.clone(), ParseOptions { rule_types, permissions, ..Default::default() });
    }
    set
}

fn engine(lists: &[(String, bool)], scriptlets: Vec<Resource>) -> Engine {
    let mut engine = Engine::new_with_filter_set(filter_set(lists, RuleTypes::All, false));
    engine.use_resources(scriptlets);
    engine
}

/// Drops comments and the `!#if` parts meant for other browsers, which the crate does not read.
fn preprocess(list: &str) -> String {
    let mut inside: Vec<bool> = Vec::new();
    let mut kept = String::with_capacity(list.len());
    for line in list.lines() {
        if let Some(condition) = line.strip_prefix("!#if ") {
            inside.push(holds(condition));
        } else if line.starts_with("!#else") {
            if let Some(last) = inside.last_mut() {
                *last = !*last;
            }
        } else if line.starts_with("!#endif") {
            inside.pop();
        } else if !line.starts_with('!') && inside.iter().all(|on| *on) {
            kept.push_str(line);
            kept.push('\n');
        }
    }
    kept
}

/// shortcut: reads `a || b && !c` without inner brackets, which is all the lists use today.
fn holds(condition: &str) -> bool {
    let engine = if cfg!(windows) { "env_chromium" } else { "env_safari" };
    let is_on = |name: &str| ["ext_ublock", "cap_user_stylesheet", "true", engine].contains(&name);
    condition.trim().trim_matches(['(', ')']).split("||").any(|any| {
        any.split("&&").map(str::trim).all(|name| match name.strip_prefix('!') {
            Some(name) => !is_on(name),
            None => is_on(name),
        })
    })
}

/// uBlock Origin's scriptlet modules, as text, in the form the crate wants: each top-level function
/// or class on its own, with the names of the ones it needs.
fn to_resources(sources: &str) -> Vec<Resource> {
    static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:async )?(?:function|class) (\w+)").unwrap());
    static DETAILS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?ms)^(?:registerScriptlet\((\w+), |builtinScriptlets\.push\()(\{.*?^\})\);").unwrap());
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bname: '([^']+)'").unwrap());
    static FUNCTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bfn: (\w+)").unwrap());
    static ALIASES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)\baliases: \[(.*?)\]").unwrap());
    static NEEDS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)\bdependencies: \[(.*?)\]").unwrap());

    let mut code: HashMap<&str, String> = HashMap::new();
    let mut open: Option<&str> = None;
    for line in sources.lines() {
        let line = line.strip_prefix("export ").unwrap_or(line);
        if open.is_none() {
            open = HEAD.captures(line).and_then(|found| found.get(1)).map(|name| name.as_str());
        }
        let Some(name) = open else { continue };
        let text = code.entry(name).or_default();
        text.push_str(line);
        text.push('\n');
        if line.starts_with('}') {
            open = None;
        }
    }

    let first = |regex: &Regex, text: &str| regex.captures(text).map(|found| found[1].to_string());
    let items = |regex: &Regex, text: &str| -> Vec<String> {
        let list = first(regex, text).unwrap_or_default();
        list.split(',').map(|item| item.trim().trim_matches('\'').to_string()).filter(|item| !item.is_empty()).collect()
    };
    let found: Vec<(String, String, String)> = DETAILS
        .captures_iter(sources)
        .filter_map(|details| {
            let text = details[2].to_string();
            let function = details.get(1).map(|name| name.as_str().to_string()).or_else(|| first(&FUNCTION, &text))?;
            Some((first(&NAME, &text)?, function, text))
        })
        .collect();
    let names: HashMap<&str, &str> = found.iter().map(|(name, function, _)| (function.as_str(), name.as_str())).collect();

    let resources = found.iter().filter_map(|(name, function, details)| {
        let content = code.get(function.as_str())?;
        let needs = items(&NEEDS, details).into_iter().map(|need| names.get(need.as_str()).map_or(need, |name| name.to_string()));
        Some(Resource {
            name: name.clone(),
            aliases: items(&ALIASES, details),
            kind: ResourceType::Mime(if name.ends_with(".fn") { MimeType::FnJavascript } else { MimeType::ApplicationJavascript }),
            content: base64::engine::general_purpose::STANDARD.encode(content),
            dependencies: needs.collect(),
            permission: PermissionMask::from_bits(if details.contains("requiresTrust: true") { TRUSTED } else { 0 }),
        })
    });
    resources.collect()
}

/// `text` as it can stand in a script.
fn quoted(text: &str) -> String {
    json!(text).to_string()
}

/// A style sheet made by script, because a page's own rules (CSP) can't refuse that one.
/// One rule per selector: a selector the browser can't read then loses only itself.
fn everywhere(lists: &[(String, bool)]) -> String {
    let lines = || lists.iter().flat_map(|(text, _)| text.lines());
    let kept: HashSet<&str> = lines().filter_map(|line| line.strip_prefix("#@#")).collect();
    let hidden: HashSet<&str> = lines()
        .filter_map(|line| line.strip_prefix("##"))
        .filter(|selector| !selector.starts_with(['+', '^']) && !selector.contains(['{', '}']) && !kept.contains(selector))
        .collect();
    let mut css = String::new();
    for selector in hidden {
        css.push_str(selector);
        css.push_str("{display:none!important}\n");
    }
    format!("try{{const s=new CSSStyleSheet;s.replaceSync({});document.adoptedStyleSheets=[s]}}catch{{}}", quoted(&css))
}

/// A filter with an action as a CSS rule. None for the ones that need more than CSS.
/// shortcut: filters that search text (`:has-text`) are skipped; port uBlock Origin's procedural
/// engine if a site needs them.
fn as_rule(filter: &str) -> Option<String> {
    let filter: Value = serde_json::from_str(filter).ok()?;
    let mut selector = String::new();
    for step in filter["selector"].as_array()? {
        if step["type"] != "css-selector" {
            return None;
        }
        selector.push_str(step["arg"].as_str()?);
    }
    let style = match filter["action"]["type"].as_str() {
        None | Some("remove") => "display:none!important",
        Some("style") => filter["action"]["arg"].as_str()?,
        Some(_) => return None,
    };
    Some(format!("{selector}{{{style}}}"))
}

impl Blocker {
    /// What the lists do on this page's site only. None when that is nothing.
    pub fn page_script(&self, url: &Url) -> Option<String> {
        let host = url.host_str()?;
        let page = self.engine.url_cosmetic_resources(url.as_str());
        let hide = page.hide_selectors.iter().map(|selector| format!("{selector}{{display:none!important}}"));
        let css: Vec<String> = hide.chain(page.procedural_actions.iter().filter_map(|filter| as_rule(filter))).collect();
        if css.is_empty() && page.injected_script.is_empty() && page.exceptions.is_empty() && !page.generichide {
            return None;
        }
        // Only the top page has the sheet from `everywhere`, as its first.
        let undo = if page.generichide {
            "d.adoptedStyleSheets=[]".to_string()
        } else {
            let kept: Vec<&String> = page.exceptions.iter().collect();
            format!(
                "const k=new Set({}),e=k.size&&d.adoptedStyleSheets[0];if(e)for(let i=e.cssRules.length;i--;)if(k.has(e.cssRules[i].selectorText))e.deleteRule(i)",
                json!(kept)
            )
        };
        Some(format!(
            "(()=>{{if(location.hostname!=={host})return;const d=document;\
             try{{if(self===top){{{undo}}}}}catch{{}}\
             try{{const s=new CSSStyleSheet;s.replaceSync({css});d.adoptedStyleSheets=[...d.adoptedStyleSheets,s]}}catch{{}}\
             const scriptletGlobals={{}};\n{scriptlets}\n}})();",
            host = quoted(host),
            css = quoted(&css.join("\n")),
            scriptlets = page.injected_script,
        ))
    }

    fn check(&self, url: &str, page: &str, kind: &str) -> Option<adblock::blocker::BlockerResult> {
        Some(self.engine.check_network_request(&Request::new(url, page, kind, "GET").ok()?))
    }

    /// Whether a page at `page` may not open this address in a new window.
    pub fn is_ad_window(&self, url: &Url, page: &str) -> bool {
        self.check(url.as_str(), page, "popup").is_some_and(|found| found.should_block())
    }

    /// The address without its tracking parameters. None when it has none.
    pub fn without_tracking(&self, url: &Url) -> Option<Url> {
        let clean = self.check(url.as_str(), url.as_str(), "document")?.rewritten_url?;
        Url::parse(&clean).ok().filter(|clean| clean != url)
    }

    /// Before a page or frame loads: adds what its site needs. `done` has the sites already added.
    pub fn before_page(&self, window: &WebviewWindow, url: &Url, done: &Mutex<HashSet<String>>) {
        let Some(host) = url.host_str() else { return };
        // shortcut: they stay until the window closes, and only their own site runs them; remove
        // old ones if browsing many sites in one go gets slow.
        if !lock(done).insert(host.to_string()) {
            return;
        }
        if let Some(script) = self.page_script(url) {
            add_script(window, script);
        }
    }
}

#[cfg(target_os = "linux")]
fn add_script(window: &WebviewWindow, script: String) {
    use webkit2gtk::{UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebViewExt};
    let _ = window.with_webview(move |webview| {
        let script = UserScript::new(&script, UserContentInjectedFrames::AllFrames, UserScriptInjectionTime::Start, &[], &[]);
        if let Some(manager) = webview.inner().user_content_manager() {
            manager.add_script(&script);
        }
    });
}

#[cfg(windows)]
fn add_script(window: &WebviewWindow, script: String) {
    use windows::core::HSTRING;
    let _ = window.with_webview(move |webview| unsafe {
        let _ = webview.controller().CoreWebView2().and_then(|core| core.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(script), None));
    });
}

#[cfg(target_os = "macos")]
fn add_script(_: &WebviewWindow, _: String) {}

/// The private session's settings, and the request blocking if there is a blocker.
/// Call it before the first page loads.
#[cfg(target_os = "linux")]
pub fn protect(window: &WebviewWindow, blocker: Option<Arc<Blocker>>) -> tauri::Result<()> {
    use webkit2gtk::{CookieAcceptPolicy, CookieManagerExt, SettingsExt, WebViewExt, WebsiteDataManagerExt};
    window.with_webview(move |webview| {
        let view = webview.inner();
        if let Some(data) = view.website_data_manager() {
            data.set_itp_enabled(true);
            if let Some(cookies) = data.cookie_manager() {
                cookies.set_accept_policy(CookieAcceptPolicy::NoThirdParty);
            }
        }
        if let Some(settings) = view.settings() {
            settings.set_enable_webrtc(false);
            settings.set_enable_hyperlink_auditing(false);
            settings.set_enable_dns_prefetching(false);
        }
        if let (Some(blocker), Some(manager)) = (blocker, view.user_content_manager()) {
            blocker.filter.add_to(&manager);
        }
    })
}

/// Not tried on a Windows machine yet: compiled only.
#[cfg(windows)]
pub fn protect(window: &WebviewWindow, blocker: Option<Arc<Blocker>>) -> tauri::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
    use windows::core::{w, Interface, PWSTR};
    window.with_webview(move |webview| unsafe {
        let protect = || -> windows::core::Result<()> {
            let core = webview.controller().CoreWebView2()?;
            let profile = core.cast::<ICoreWebView2_13>().and_then(|core| core.Profile()).and_then(|p| p.cast::<ICoreWebView2Profile3>());
            if let Ok(profile) = profile {
                profile.SetPreferredTrackingPreventionLevel(COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_STRICT)?;
            }
            let Some(blocker) = blocker else { return Ok(()) };
            // The older call leaves out frames from other sites and workers.
            match core.cast::<ICoreWebView2_22>() {
                Ok(core) => core.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    w!("*"),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?,
                Err(_) => core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
            }
            let environment = webview.environment();
            let handler = WebResourceRequestedEventHandler::create(Box::new(move |core, args| {
                let (Some(core), Some(args)) = (core, args) else { return Ok(()) };
                let (mut url, mut page) = (PWSTR::null(), PWSTR::null());
                args.Request()?.Uri(&mut url)?;
                core.Source(&mut page)?;
                let (url, page) = (take_pwstr(url), take_pwstr(page));
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
                args.ResourceContext(&mut context)?;
                let kind = match context {
                    // The page itself, or a frame: WebView2 does not say which.
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT if url == page => return Ok(()),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => "subdocument",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_STYLESHEET => "stylesheet",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => "image",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA => "media",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FONT => "font",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => "script",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST | COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH => "xhr",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING => "ping",
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_WEBSOCKET => "websocket",
                    _ => "other",
                };
                if blocker.check(&url, &page, kind).is_some_and(|found| found.should_block()) {
                    args.SetResponse(&environment.CreateWebResourceResponse(None, 403, w!("Blocked"), w!(""))?)?;
                }
                Ok(())
            }));
            core.add_WebResourceRequested(&handler, &mut 0)
        };
        if let Err(error) = protect() {
            eprintln!("[ad-blocker] could not protect the browser: {error}");
        }
    })
}

#[cfg(target_os = "macos")]
pub fn protect(_: &WebviewWindow, _: Option<Arc<Blocker>>) -> tauri::Result<()> {
    Ok(())
}

/// WebKit's compiled filter. The safe bindings leave its store out.
#[cfg(target_os = "linux")]
mod linux {
    use std::ffi::{CStr, CString};
    use std::path::Path;
    use std::ptr::null_mut;
    use std::sync::mpsc::{sync_channel, SyncSender};
    use std::time::Duration;

    use adblock::lists::RuleTypes;
    use gtk::glib::translate::ToGlibPtr;
    use gtk::{gio, glib};
    use sha2::{Digest, Sha256};
    use tauri::AppHandle;
    use webkit2gtk::ffi;

    const ID: &CStr = c"network";

    /// Never freed: a view may still use it, and it is a file mapped into memory.
    /// shortcut: a refresh leaves the old one behind, once a day at most.
    pub struct Filter(*mut ffi::WebKitUserContentFilter);
    // WebKit counts its users atomically, and only the main thread uses it otherwise.
    unsafe impl Send for Filter {}
    unsafe impl Sync for Filter {}

    impl Filter {
        #[cfg(test)]
        pub fn none() -> Self {
            Self(null_mut())
        }

        /// Main thread only, which `UserContentManager` already asks for.
        pub fn add_to(&self, manager: &webkit2gtk::UserContentManager) {
            unsafe { ffi::webkit_user_content_manager_add_filter(manager.to_glib_none().0, self.0) }
        }
    }

    type Answer = Result<Filter, String>;

    /// Compiling takes seconds, so the result is kept until the lists change.
    pub fn filter(app: &AppHandle, dir: &Path, lists: &[(String, bool)]) -> Answer {
        let mut digest = Sha256::new();
        lists.iter().for_each(|(text, _)| digest.update(text));
        let digest = super::hex(&digest.finalize());
        let stamp = dir.join("compiled.sha256");
        if std::fs::read_to_string(&stamp).is_ok_and(|made| made == digest) {
            // Another version of WebKit may refuse the file: then it is made again.
            if let Ok(filter) = ask(app, dir, None) {
                return Ok(filter);
            }
        }
        let (rules, _) = super::filter_set(lists, RuleTypes::NetworkOnly, true).into_content_blocking().map_err(|_| "no rules")?;
        let source = dir.join("rules.json");
        let file = std::fs::File::create(&source).map_err(|e| e.to_string())?;
        serde_json::to_writer(std::io::BufWriter::new(file), &rules).map_err(|e| e.to_string())?;
        drop(rules);
        let made = ask(app, dir, Some(&source));
        let _ = std::fs::remove_file(&source);
        let filter = made?;
        super::write(&stamp, digest.as_bytes())?;
        Ok(filter)
    }

    /// Loads the compiled filter, or compiles it from `source` first.
    fn ask(app: &AppHandle, dir: &Path, source: Option<&Path>) -> Answer {
        let path = |path: &Path| CString::new(path.as_os_str().as_encoded_bytes()).map_err(|e| e.to_string());
        let store = path(&dir.join("compiled"))?;
        let source = source.map(path).transpose()?;
        let (answer, answered) = sync_channel::<Answer>(1);
        app.run_on_main_thread(move || unsafe {
            let data = Box::into_raw(Box::new(answer)).cast();
            let store = ffi::webkit_user_content_filter_store_new(store.as_ptr());
            match source {
                None => ffi::webkit_user_content_filter_store_load(store, ID.as_ptr(), null_mut(), Some(loaded), data),
                Some(source) => {
                    let file = gio::ffi::g_file_new_for_path(source.as_ptr());
                    ffi::webkit_user_content_filter_store_save_from_file(store, ID.as_ptr(), file, null_mut(), Some(saved), data);
                    glib::gobject_ffi::g_object_unref(file.cast());
                }
            }
            // The running call holds its own reference.
            glib::gobject_ffi::g_object_unref(store.cast());
        })
        .map_err(|e| e.to_string())?;
        answered.recv_timeout(Duration::from_secs(120)).map_err(|e| e.to_string())?
    }

    type Finish = unsafe extern "C" fn(
        *mut ffi::WebKitUserContentFilterStore,
        *mut gio::ffi::GAsyncResult,
        *mut *mut glib::ffi::GError,
    ) -> *mut ffi::WebKitUserContentFilter;

    unsafe fn finish(finish: Finish, store: *mut glib::gobject_ffi::GObject, result: *mut gio::ffi::GAsyncResult, data: glib::ffi::gpointer) {
        let answer = Box::from_raw(data.cast::<SyncSender<Answer>>());
        let mut error = null_mut();
        let filter = finish(store.cast(), result, &mut error);
        let _ = answer.send(if filter.is_null() {
            let message = if error.is_null() { "WebKit gave no filter".into() } else { CStr::from_ptr((*error).message).to_string_lossy().into_owned() };
            glib::ffi::g_clear_error(&mut error);
            Err(message)
        } else {
            Ok(Filter(filter))
        });
    }

    unsafe extern "C" fn loaded(store: *mut glib::gobject_ffi::GObject, result: *mut gio::ffi::GAsyncResult, data: glib::ffi::gpointer) {
        finish(ffi::webkit_user_content_filter_store_load_finish, store, result, data)
    }

    unsafe extern "C" fn saved(store: *mut glib::gobject_ffi::GObject, result: *mut gio::ffi::GAsyncResult, data: glib::ffi::gpointer) {
        finish(ffi::webkit_user_content_filter_store_save_from_file_finish, store, result, data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCES: &str = "\
export function safeSelf() {
    return globalThis;
}
registerScriptlet(safeSelf, {
    name: 'safe-self.fn',
});
class Range {
    constructor() {}
}
registerScriptlet(Range, {
    name: 'range.fn',
});
builtinScriptlets.push({
    name: 'set-it.js',
    aliases: [
        'set.js',
    ],
    fn: setIt,
    dependencies: [
        'safe-self.fn',
    ],
});
function setIt(name) {
    safeSelf()[name] = true;
}
registerScriptlet(trustedSetIt, {
    name: 'trusted-set-it.js',
    requiresTrust: true,
    dependencies: [
        Range,
        safeSelf,
    ],
});
export async function trustedSetIt() {
    new Range();
}
";

    fn blocker(list: &str, trusted: bool) -> (Engine, String) {
        let lists = [(preprocess(list), trusted)];
        (engine(&lists, to_resources(SOURCES)), everywhere(&lists))
    }

    #[test]
    fn keeps_only_the_parts_for_this_browser() {
        let list = "! note\na\n!#if env_firefox\nb\n!#if ext_ublock\nc\n!#endif\n!#else\nd\n!#endif\n!#if (ext_ublock && !env_mobile)\ne\n!#endif\n";
        assert_eq!(preprocess(list), "a\nd\ne\n");
        assert!(holds("env_firefox || ext_ublock"));
        assert!(!holds("false"));
    }

    #[test]
    fn scriptlets_come_with_what_they_need() {
        let (engine, _) = blocker("a.com##+js(set, ads)\na.com##+js(trusted-set-it)", true);
        let script = engine.url_cosmetic_resources("https://a.com/").injected_script;
        for part in ["function safeSelf()", "function setIt(name)", "class Range {", "async function trustedSetIt()"] {
            assert_eq!(script.matches(part).count(), 1, "{part} in {script}");
        }
        let (engine, _) = blocker("a.com##+js(trusted-set-it)", false);
        assert_eq!(engine.url_cosmetic_resources("https://a.com/").injected_script, "");
    }

    #[test]
    fn hides_everywhere_but_where_a_list_says_no() {
        let (_, everywhere) = blocker("##.ad\n##.kept\n#@#.kept\na.com##.only\n##+js(set, x)", true);
        assert!(everywhere.contains(".ad{display"), "{everywhere}");
        assert!(!everywhere.contains("kept") && !everywhere.contains("only") && !everywhere.contains("+js"), "{everywhere}");
    }

    #[test]
    fn filters_with_an_action_become_css_when_css_can_do_it() {
        let rule = |action: Value| as_rule(&json!({ "selector": [{ "type": "css-selector", "arg": ".a" }], "action": action }).to_string());
        assert_eq!(rule(json!({ "type": "style", "arg": "top:0" })).as_deref(), Some(".a{top:0}"));
        assert_eq!(rule(Value::Null).as_deref(), Some(".a{display:none!important}"));
        assert_eq!(rule(json!({ "type": "remove-attr", "arg": "x" })), None);
        assert_eq!(as_rule(&json!({ "selector": [{ "type": "has-text", "arg": "Ad" }] }).to_string()), None);
    }

    #[test]
    fn blocks_trackers_and_cleans_addresses() {
        let engine = blocker(&format!("||ads.com^\n@@||ads.com/ok.js\n||pop.com^$popup\n$removeparam=fbclid\n{CAMPAIGNS}"), false).0;
        let blocker = Blocker {
            engine,
            everywhere: String::new(),
            #[cfg(target_os = "linux")]
            filter: linux::Filter::none(),
        };
        let blocked = |url: &str| blocker.check(url, "https://a.com/", "script").unwrap().should_block();
        assert!(blocked("https://x.ads.com/a.js"));
        assert!(!blocked("https://ads.com/ok.js") && !blocked("https://a.com/a.js"));
        let is_ad_window = |url: &str| blocker.is_ad_window(&Url::parse(url).unwrap(), "https://a.com/");
        assert!(is_ad_window("https://pop.com/") && !is_ad_window("https://a.com/b"));
        let clean = |url: &str| blocker.without_tracking(&Url::parse(url).unwrap()).map(String::from);
        assert_eq!(clean("https://a.com/?a=1&utm_source=x&fbclid=y#z").as_deref(), Some("https://a.com/?a=1#z"));
        assert_eq!(clean("https://a.com/?a=1"), None);
    }
}
