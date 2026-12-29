//! Tauri shell for Chimaera. The React renderer and the Electron preload run
//! unchanged (src/tauri/electron-shim.ts); every preload IPC call arrives at the
//! single `ipc` command and is routed by channel name in `ipc.rs`.

mod achievement_files;
mod achievement_popup;
mod achievements;
#[cfg(desktop)]
mod hud;
#[cfg(desktop)]
mod keep_awake;
#[cfg(target_os = "linux")]
mod layer_shell;
#[cfg(target_os = "linux")]
mod linux_share;
#[cfg(target_os = "linux")]
mod call_path;
#[cfg(desktop)]
mod overlay;
#[cfg(desktop)]
mod ad_blocker;
#[cfg(desktop)]
mod overlay_browser;
#[cfg(desktop)]
mod pinned_screen;
mod artwork;
mod big_picture;
mod data_location;
mod bundled_games;
mod classics_import;
mod classics_launch;
mod common_redist;
mod companion;
mod debrid;
mod decky;
mod download_sources;
mod downloads;
mod dxvk;
mod electron_import;
mod emulation_backups;
mod emulator_install;
mod emulators;
mod extraction;
mod file_saves;
mod file_system;
mod game_installer;
#[cfg(target_os = "linux")]
mod game_focus;
mod games;
mod genres;
mod epic;
mod gog;
mod google_drive;
mod graphics_scan;
mod hosters;
mod http_download;
#[cfg(windows)]
mod hotkey;
mod hydra_api;
mod hydra_backup;
mod i18n;
mod image_cache;
mod installer;
mod ipc;
mod launch;
mod launcher_import;
#[cfg(test)]
mod live_games;
mod library;
mod library_restore;
mod memcard_saves;
mod memory_card;
mod chat;
mod messapp_keys;
mod secrets;
mod profile;
mod save_backups;
mod scan;
mod screenshots;
mod local_files;
mod misc;
mod mods;
mod notifications;
mod optiscaler;
mod pc_specs;
mod prices;
mod processed_image;
mod proton;
mod umu_launch;
mod umu_monitor;
mod umu_updater;
mod remote;
mod retro_achievements;
mod retroarch;
mod rich_presence;
mod rom_scan;
mod rpcs3_root;
mod rpcs3_trophies;
mod shop_details;
mod shortcuts;
mod steam;
mod steam_catalogue;
mod steam_news;
mod steam_shortcuts;
mod store;
mod themes;
mod torrent;
mod torrenting;
mod trackers;
mod transfer;
#[cfg(mobile)]
mod mobile_shim;
#[cfg(target_os = "android")]
mod phone_web;
#[cfg(desktop)]
mod tray;
mod updater;
mod watcher;
#[cfg(target_os = "linux")]
mod wayland_capture;
mod webview_memory;

#[cfg(mobile)]
use crate::mobile_shim::*;
use serde_json::{json, Value};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use crate::data_location::DataDir;

/// Node's `process.platform` name for this OS, which the renderer branches on.
fn node_platform() -> &'static str {
    if cfg!(windows) {
        "win32"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        std::env::consts::OS
    }
}

/// WebKitGTK ships with calls switched off.
#[cfg(target_os = "linux")]
pub(crate) fn allow_calls(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        if let Some(settings) = webview.inner().settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_webrtc(true);
        }
    })
}

/// What the preload reads from `process` at load time. Only these variables,
/// never the whole environment: the webview loads remote content.
pub(crate) fn process_script() -> String {
    let env: serde_json::Map<String, Value> = ["PORTABLE_EXECUTABLE_FILE", "XDG_SESSION_TYPE", "WAYLAND_DISPLAY"]
        .iter()
        .filter_map(|key| std::env::var(key).ok().map(|value| (key.to_string(), json!(value))))
        .collect();
    format!(
        "window.__CHIMAERA_PROCESS__ = {};",
        json!({ "platform": node_platform(), "env": env })
    )
}

/// The overlay's browser shows any site: none may read the user's pictures through our schemes.
#[cfg(desktop)]
fn is_outside(webview: &str) -> bool {
    webview == overlay_browser::LABEL
}
#[cfg(mobile)]
fn is_outside(_: &str) -> bool {
    false
}

#[tauri::command]
async fn ipc(app: tauri::AppHandle, window: tauri::WebviewWindow, channel: String, args: Vec<Value>) -> Result<Value, String> {
    let answer = ipc::dispatch(&app, &window, &channel, &args).await;
    // The renderer's log is lost on Android; this reaches logcat. The arguments hold the token and text, so never those.
    if let (true, Err(e)) = (channel.starts_with("chat"), &answer) {
        eprintln!("[Chat] {channel} failed: {e}");
    }
    answer
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Tauri's reqwest needs a process-wide rustls provider on Android; Err means one is already set.
    #[cfg(target_os = "android")]
    let _ = rustls::crypto::ring::default_provider().install_default();
    chat::install();
    let builder = tauri::Builder::default();
    // First plugin, so a second launch exits before anything else starts; its
    // arguments (a chimaera:// link from a shortcut) go to the running app.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| shortcuts::handle_second_instance(app, &args)));
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_chat_push::init()).plugin(tauri_plugin_screen_share::init()).plugin(tauri_plugin_fs::init());
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![ipc])
        .register_asynchronous_uri_scheme_protocol("local", |ctx, request, responder| {
            if is_outside(ctx.webview_label()) {
                return responder.respond(image_cache::status(tauri::http::StatusCode::FORBIDDEN));
            }
            let path = request.uri().path().to_string();
            // Off the webview thread: a large hero image would stall the UI.
            std::thread::spawn(move || responder.respond(local_files::handle(&path)));
        })
        .register_asynchronous_uri_scheme_protocol("companion", |ctx, request, responder| {
            if is_outside(ctx.webview_label()) {
                return responder.respond(image_cache::status(tauri::http::StatusCode::FORBIDDEN));
            }
            let root = ctx.app_handle().path().resource_dir().map(|dir| dir.join("companions"));
            if let Some(target) = companion::proxy_target(request.uri().path(), request.uri().query()) {
                // Pictures shipped with the companion skip the network entirely.
                if target.image {
                    if let Some(response) = root.as_deref().ok().and_then(|r| companion::bundled(r, request.uri().path())) {
                        responder.respond(response);
                        return;
                    }
                }
                let app_data = ctx.app_handle().path().chimaera_data_dir().ok();
                let images = app_data.as_deref().map(image_cache::cache_dir);
                tauri::async_runtime::spawn(async move {
                    let response = if target.image {
                        companion::proxy_image(images, &target).await
                    } else {
                        companion::proxy(app_data, &target).await
                    };
                    responder.respond(response);
                });
                return;
            }
            let path = request.uri().path().to_string();
            // Off the webview thread: the wasm bundle is a few MB.
            std::thread::spawn(move || {
                responder.respond(match root {
                    Ok(root) => companion::handle(&root, &path),
                    Err(_) => image_cache::status(tauri::http::StatusCode::INTERNAL_SERVER_ERROR),
                })
            });
        })
        .register_asynchronous_uri_scheme_protocol("cached-image", |ctx, request, responder| {
            if is_outside(ctx.webview_label()) {
                return responder.respond(image_cache::status(tauri::http::StatusCode::FORBIDDEN));
            }
            let dir = ctx.app_handle().path().chimaera_data_dir().map(|dir| image_cache::cache_dir(&dir));
            let uri = request.uri().clone();
            tauri::async_runtime::spawn(async move {
                let response = match dir {
                    Ok(dir) => image_cache::handle(&dir, uri.path(), uri.query()).await,
                    Err(_) => image_cache::status(tauri::http::StatusCode::INTERNAL_SERVER_ERROR),
                };
                responder.respond(response);
            });
        })
        .setup(|app| {
            // The screenshot or overlay key with no app running: there is no game to use it on, so do not open.
            #[cfg(desktop)]
            if std::env::args().any(|arg| arg == screenshots::ARG || arg == overlay::ARG) {
                std::process::exit(0);
            }
            let data_dir = app.path().chimaera_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            // The app's own private folder, never a user-chosen data location.
            #[cfg(target_os = "android")]
            secrets::init(&app.path().app_data_dir()?);
            let image_dir = image_cache::cache_dir(&data_dir);
            std::thread::spawn(move || image_cache::prune(&image_dir));
            let store = store::Store::open(&data_dir.join("chimaera.db"))?;
            let user_data = electron_import::electron_user_data(&app.path().config_dir()?);
            http_download::adopt_electron_ranges(&user_data.join("DownloadRanges"), &data_dir.join("DownloadRanges"));
            let scratch = app.path().app_cache_dir()?.join("electron-import");
            match electron_import::run_once(&store, &user_data, &scratch) {
                Ok(Some(result)) => eprintln!("[import] Electron data: {result}"),
                Ok(None) => {}
                // Not fatal: the app starts empty and the import retries next launch.
                Err(error) => eprintln!("[import] Electron data import failed: {error}"),
            }
            // After the import, so imported launcher games get their Steam record on the first run too.
            match games::backfill_steam_records(&store) {
                Ok(0) => {}
                Ok(count) => eprintln!("[library] added {count} steam records for launcher games"),
                Err(error) => eprintln!("[library] steam backfill failed: {error}"),
            }
            if let Err(error) = bundled_games::seed(&store) {
                eprintln!("[bundled] seeding bundled games failed: {error}");
            }
            // Android 3.0.x wrote its packed game art here; it is fetched online now.
            #[cfg(mobile)]
            if let Ok(dir) = app.path().app_data_dir() {
                let _ = std::fs::remove_dir_all(dir.join("bundled-art"));
            }
            // Linux: rewrite the autostart entry each start, so it follows a moved AppImage and
            // exists for users who turned the setting on before Linux support.
            if cfg!(target_os = "linux") {
                let prefs = store.get("", "userPreferences").unwrap_or_default();
                if prefs["runAtStartup"].as_bool().unwrap_or(false) {
                    if let Err(error) = misc::auto_launch(&serde_json::json!({ "enabled": true, "minimized": prefs["startMinimized"].as_bool().unwrap_or(false) })) {
                        eprintln!("[autostart] refreshing the entry failed: {error}");
                    }
                }
            }
            app.manage(store);
            app.manage(rich_presence::RichPresence::spawn());
            app.manage(ipc::AppSession(uuid::Uuid::new_v4().to_string()));
            app.manage(launch::LauncherStatuses::default());
            app.manage(watcher::Sessions::default());
            // No game runs on a phone, so there is nothing to watch for.
            if cfg!(desktop) {
                watcher::spawn(app.handle().clone());
            }
            app.manage(achievements::AchievementWatcher::default());
            app.manage(achievement_popup::Popup::default());
            #[cfg(desktop)]
            app.manage(hud::Hud::default());
            achievements::spawn(app.handle().clone());
            app.manage(downloads::Downloads::default());
            downloads::spawn(app.handle().clone());
            prices::spawn_checker(app.handle().clone());
            #[cfg(desktop)]
            keep_awake::spawn(app.handle().clone());
            app.manage(steam::SteamSync::default());
            app.manage(gog::GogSync::default());
            app.manage(epic::EpicSync::default());
            app.manage(classics_import::ClassicsImports::default());
            app.manage(classics_launch::EmulatorPids::default());
            app.manage(retroarch::RetroArchImports::default());
            // Same size and chrome as WindowManager.createMainWindow: the renderer
            // draws its own title bar and window buttons.
            let args: Vec<String> = std::env::args().collect();
            let launch_big_picture = big_picture::should_launch_in(&app.state::<store::Store>(), &args);
            #[cfg(desktop)]
            if let Err(error) = tray::create(app.handle()) {
                eprintln!("[tray] unavailable: {error}");
            }
            // Started with the computer and asked to stay out of the way.
            let start_hidden = args.iter().any(|a| a == misc::HIDDEN_ARG);
            #[cfg(desktop)]
            let start_in_tray = start_hidden && tray::is_shown(app.handle());
            #[cfg(mobile)]
            let start_in_tray = false;
            let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("tauri.html".into()))
                .title("Chimaera")
                .visible(!launch_big_picture && !start_in_tray)
                .inner_size(1200.0, 860.0)
                .min_inner_size(1024.0, 600.0)
                .decorations(false)
                .background_color(tauri::webview::Color(0, 0, 0, 0xff))
                .initialization_script(&process_script())
                // Tauri's file-drop handler swallows HTML5 drag events on Windows (Mods list reordering).
                .disable_drag_drop_handler()
                // Voice messages. Android still asks the user; WebKitGTK would refuse without this.
                // Calls add the camera and the screen, which the user still picks in the system's own window.
                .on_permission_request(|_, kind| match kind {
                    tauri::webview::PermissionKind::Microphone
                    | tauri::webview::PermissionKind::Camera
                    | tauri::webview::PermissionKind::DisplayCapture => tauri::webview::PermissionResponse::Allow,
                    _ => tauri::webview::PermissionResponse::Default,
                })
                // A reload ends the call, so nothing would stop its screen share.
                .on_page_load(|_, page| {
                    #[cfg(target_os = "linux")]
                    if page.event() == tauri::webview::PageLoadEvent::Started {
                        std::thread::spawn(linux_share::stop_any);
                    }
                    let _ = page;
                })
                .build()?;
            #[cfg(target_os = "linux")]
            allow_calls(&main)?;
            main.on_window_event({
                    let app = app.handle().clone();
                    // Minimize, restore and hide all land here as Resized/Focused.
                    move |event| {
                        if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)) {
                            webview_memory::refresh(&app);
                        }
                        // The call went with its page, and must not stay on the screen.
                        #[cfg(desktop)]
                        if matches!(event, tauri::WindowEvent::Destroyed) {
                            hud::set_call(&app, serde_json::Value::Null);
                            #[cfg(target_os = "linux")]
                            std::thread::spawn(linux_share::stop_any);
                        }
                        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                            #[cfg(desktop)]
                            if tray::hides_on_close(&app) {
                                if let Some(main) = app.get_webview_window("main") {
                                    api.prevent_close();
                                    let _ = main.hide();
                                    webview_memory::refresh(&app);
                                }
                            }
                        }
                    }
                });
            if launch_big_picture {
                big_picture::open(app.handle())?;
            }
            #[cfg(windows)]
            if let Err(error) = app.handle().plugin(tauri_plugin_global_shortcut::Builder::new().build()) {
                eprintln!("[hotkey] unavailable: {error}");
            }
            // No tray to bring it back from: keep it on the taskbar.
            if start_hidden && !start_in_tray {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.minimize();
                }
            }
            if cfg!(windows) {
                let handle = app.handle().clone();
                let app = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = common_redist::download(&app).await {
                        eprintln!("[common-redist] download failed: {error}");
                    }
                });
                let app = handle;
                tauri::async_runtime::spawn(async move { optiscaler::auto_update(&app).await });
            }
            if cfg!(target_os = "linux") {
                // As upstream at startup; returns at once when a system umu-run is installed.
                if let Ok(dir) = app.path().chimaera_data_dir() {
                    tauri::async_runtime::spawn(umu_updater::check_for_updates(dir));
                }
            }
            if cfg!(all(target_os = "android", not(debug_assertions))) {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = updater::notice_apk(&app).await {
                        eprintln!("[updater] update check failed: {error}");
                    }
                });
            }
            {
                // After the window is up, so the renderer hears the sync progress.
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    steam::start_on_launch(&app);
                    gog::start_on_launch(&app);
                    epic::start_on_launch(&app);
                });
            }
            if let Some((shop, object_id)) = shortcuts::deep_link_arg(&args).and_then(shortcuts::run_target) {
                let app = app.handle().clone();
                tauri::async_runtime::spawn(async move { shortcuts::run_game(&app, &shop, &object_id).await });
            }
            if let Some(link) = mods::nxm_handler::link_arg(&args) {
                tauri::async_runtime::spawn(mods::install_nxm(app.handle().clone(), link.to_string()));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Chimaera")
        .run(|_, event| {
            // Close the libtorrent session cleanly so resume data and the port are released.
            if let tauri::RunEvent::Exit = event {
                tauri::async_runtime::block_on(torrent::shutdown());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_only_the_platform_and_allowed_env() {
        let script = process_script();
        assert!(script.starts_with("window.__CHIMAERA_PROCESS__ = {"));
        assert!(script.contains(&format!("\"platform\":\"{}\"", node_platform())));
        assert!(!script.contains("PATH"));
    }
}
