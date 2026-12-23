//! Self-update through tauri-plugin-updater: port of `UpdateManager` and the autoupdater
//! events. The plugin refuses any package the pubkey in tauri.conf.json did not sign.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::store::Store;
use crate::umu_updater::compare_versions;

/// The downloaded package, kept until the user restarts to install it.
static PENDING: Mutex<Option<(Update, Vec<u8>)>> = Mutex::new(None);
static CHECKING: AtomicBool = AtomicBool::new(false);

/// The site's release list. latest.json only covers the PC builds, and an APK can come later.
const RELEASES: &str = "https://shaiyon69.github.io/Skibidevs/data/releases.json";
const DOWNLOAD_PAGE: &str = "https://shaiyon69.github.io/Skibidevs/apptic/?app=chimaera";

/// Auto-install where the updater can replace the app: the NSIS build on Windows and the
/// AppImage on Linux (the runtime sets APPIMAGE). Anything else stays opt-in.
pub fn auto_install_enabled(installable: bool, preferences: &Value) -> bool {
    installable || preferences["enableAutoInstall"].as_bool() == Some(true)
}

/// checkForUpdates: answers whether updates install automatically, then checks in the background.
pub fn check(app: &AppHandle) -> Value {
    let preferences = app.state::<Store>().get("", "userPreferences").unwrap_or(Value::Null);
    let auto = auto_install_enabled(cfg!(windows) || std::env::var_os("APPIMAGE").is_some(), &preferences);
    // Like Electron's app.isPackaged: a dev build never updates itself.
    if !cfg!(debug_assertions) && !CHECKING.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = run(&app, auto).await {
                eprintln!("[updater] update check failed: {error}");
            }
            CHECKING.store(false, Ordering::SeqCst);
        });
    }
    json!(auto)
}

/// Android cannot replace the app by itself: tells the user once per version where to get it.
pub async fn notice_apk(app: &AppHandle) -> Result<(), String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
    let response = client.get(RELEASES).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    let releases: Value = response.json().await.map_err(|e| e.to_string())?;
    let Some(version) = newer_apk(&releases, &app.package_info().version.to_string()) else {
        return Ok(());
    };
    let store = app.state::<Store>();
    if store.get("", "noticedUpdate")? == json!(version) {
        return Ok(());
    }
    let title = crate::i18n::t(&store, "notifications", "new_update_available", &[("version", &version)]);
    let body = crate::i18n::t(&store, "notifications", "download_update", &[]);
    crate::notifications::create(app, "UPDATE_AVAILABLE", &title, &body, None, Some(DOWNLOAD_PAGE))?;
    store.put("", "noticedUpdate", &json!(version))?;
    crate::notifications::toast(app, &title, &body);
    Ok(())
}

/// The newest release with an APK, when it is newer than `current`.
fn newer_apk(releases: &Value, current: &str) -> Option<String> {
    releases["releases"]["Shaiyon69/Skibidevs:chimaera-"]
        .as_array()?
        .iter()
        .filter(|r| r["assets"].as_array().is_some_and(|assets| assets.iter().any(|a| a["name"].as_str().is_some_and(|n| n.ends_with(".apk")))))
        .filter_map(|r| r["tag"].as_str()?.strip_prefix('v'))
        .max_by(|a, b| compare_versions(a, b))
        .filter(|v| compare_versions(v, current).is_gt())
        .map(str::to_string)
}

async fn run(app: &AppHandle, auto: bool) -> Result<(), String> {
    if PENDING.lock().unwrap().is_some() {
        emit_ready(app);
        return Ok(());
    }
    let Some(update) = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let _ = app.emit("autoUpdaterEvent", [json!({ "type": "update-available", "info": { "version": update.version } })]);
    if !auto {
        return Ok(());
    }
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    let version = update.version.clone();
    *PENDING.lock().unwrap() = Some((update, bytes));
    emit_ready(app);
    notify(app, &version);
    Ok(())
}

fn emit_ready(app: &AppHandle) {
    let _ = app.emit("autoUpdaterEvent", [json!({ "type": "update-downloaded" })]);
}

/// publishNotificationUpdateReadyToInstall: a toast and the in-app entry, once per download.
// shortcut: the toast is not clickable (the notification plugin has no desktop click action); the in-app banner restarts instead.
fn notify(app: &AppHandle, version: &str) {
    let store = app.state::<Store>();
    let title = crate::i18n::t(&store, "notifications", "new_update_available", &[("version", version)]);
    let body = crate::i18n::t(&store, "notifications", "restart_to_install_update", &[]);
    crate::notifications::toast(app, &title, &body);
    if let Err(error) = crate::notifications::create(app, "UPDATE_AVAILABLE", &title, &body, None, None) {
        eprintln!("[updater] could not store the update notification: {error}");
    }
}

/// restartAndInstallUpdate: no-op without a downloaded update, like Electron in dev.
/// Windows: the plugin starts the NSIS installer and exits; it relaunches the app.
pub fn restart_and_install(app: &AppHandle) -> Result<Value, String> {
    let Some((update, bytes)) = PENDING.lock().unwrap().take() else {
        return Ok(Value::Null);
    };
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notices_only_a_newer_release_that_has_an_apk() {
        let release = |tag: &str, file: &str| json!({ "tag": tag, "assets": [{ "name": file }] });
        let list = json!({ "releases": { "Shaiyon69/Skibidevs:chimaera-": [
            release("v3.2.0", "chimaera-3.2.0-setup.exe"),
            release("v3.0.9", "chimaera-3.0.9.apk"),
            release("v3.0.10", "chimaera-3.0.10.apk"),
        ] } });
        assert_eq!(newer_apk(&list, "3.0.0").as_deref(), Some("3.0.10"));
        assert_eq!(newer_apk(&list, "3.0.10"), None);
        assert_eq!(newer_apk(&list, "3.1.0"), None);
        assert_eq!(newer_apk(&json!({}), "3.0.0"), None);
    }

    /// Reads the real site: `cargo test live_release_list -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_release_list_offers_an_apk() {
        let list: Value = reqwest::get(RELEASES).await.unwrap().json().await.unwrap();
        assert!(newer_apk(&list, "2.9.0").is_some());
    }

    #[test]
    fn auto_install_follows_platform_and_preference() {
        assert!(auto_install_enabled(true, &Value::Null));
        assert!(!auto_install_enabled(false, &Value::Null));
        assert!(!auto_install_enabled(false, &json!({ "enableAutoInstall": false })));
        assert!(auto_install_enabled(false, &json!({ "enableAutoInstall": true })));
    }
}
