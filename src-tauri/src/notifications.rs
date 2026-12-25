//! Local notifications (the in-app list) and OS toasts. Ported from
//! src/main/services/notifications/local-notifications.ts and index.ts.

use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::data_location::DataDir;
use crate::image_cache;
use crate::library::iso_now;
use crate::store::Store;

const KIND: &str = "localNotifications";

/// LocalNotificationManager.createNotification: stores it and tells the main window.
pub fn create(app: &AppHandle, kind: &str, title: &str, description: &str, picture_url: Option<&str>, url: Option<&str>) -> Result<Value, String> {
    let notification = new_notification(kind, title, description, picture_url, url);
    app.state::<Store>().put(KIND, notification["id"].as_str().unwrap_or_default(), &notification)?;
    let _ = app.emit_to("main", "on-local-notification-created", [&notification]);
    Ok(notification)
}

fn new_notification(kind: &str, title: &str, description: &str, picture_url: Option<&str>, url: Option<&str>) -> Value {
    let id: String = (0..16).map(|_| char::from_digit(fastrand::u32(0..16), 16).unwrap()).collect();
    json!({
        "id": id, "type": kind, "title": title, "description": description,
        "pictureUrl": picture_url, "url": url, "isRead": false, "createdAt": iso_now(),
    })
}

/// Newest first.
pub fn list(store: &Store) -> Result<Value, String> {
    let mut all: Vec<Value> = store.entries(KIND)?.into_iter().map(|(_, n)| n).collect();
    // ISO timestamps from one clock sort as strings.
    all.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
    Ok(Value::Array(all))
}

pub fn unread_count(store: &Store) -> Result<usize, String> {
    Ok(store.entries(KIND)?.iter().filter(|(_, n)| !n["isRead"].as_bool().unwrap_or(false)).count())
}

pub fn set_read(store: &Store, id: &str, read: bool) -> Result<(), String> {
    let mut notification = store.get(KIND, id)?;
    if notification.is_object() {
        notification["isRead"] = json!(read);
        store.put(KIND, id, &notification)?;
    }
    Ok(())
}

pub fn mark_all_read(store: &Store) -> Result<(), String> {
    for (id, n) in store.entries(KIND)? {
        if !n["isRead"].as_bool().unwrap_or(false) {
            set_read(store, &id, true)?;
        }
    }
    Ok(())
}

pub fn delete(store: &Store, id: &str) -> Result<(), String> {
    store.del(KIND, id)
}

pub fn clear_all(store: &Store) -> Result<(), String> {
    store.clear(KIND)
}

/// An OS toast. Failures are logged, never raised: a toast is never worth failing the caller.
pub fn toast(app: &AppHandle, title: &str, body: &str) {
    if let Err(error) = app.notification().builder().title(title).body(body).show() {
        eprintln!("[notifications] toast failed: {error}");
    }
}

/// A chat message's toast, with the sender's picture in place of the app's icon.
pub async fn chat_toast(app: &AppHandle, title: &str, body: &str, picture: Option<&str>, is_call: bool) {
    #[cfg(desktop)]
    if crate::hud::note(app, title, body, picture, is_call) {
        return;
    }
    #[cfg(mobile)]
    let _ = is_call;
    picture_toast(app, title, body, picture, true).await;
}

/// A toast about a game, with its art in place of the app's icon.
pub fn game_toast(app: &AppHandle, title: &str, body: &str, picture: Option<&str>) {
    let (app, title, body, picture) = (app.clone(), title.to_string(), body.to_string(), picture.map(str::to_string));
    tauri::async_runtime::spawn(async move { picture_toast(&app, &title, &body, picture.as_deref(), false).await });
}

/// The picture that stands for a game: the user's own cover, then the store's, then the icon.
pub fn game_art(store: &Store, game: &Value) -> Option<String> {
    let key = crate::games::game_key(game["shop"].as_str()?, game["objectId"].as_str()?);
    let assets = crate::library::composed_assets_for(store, &key).unwrap_or_default();
    let choices = [&game["customCoverImageUrl"], &assets["libraryImageUrl"], &assets["coverImageUrl"], &game["coverImageUrl"], &game["customIconUrl"], &assets["iconUrl"], &game["iconUrl"]];
    let art = choices.into_iter().find_map(|url| url.as_str().filter(|url| !url.is_empty()));
    art.map(str::to_string)
}

async fn picture_toast(app: &AppHandle, title: &str, body: &str, picture: Option<&str>, circle: bool) {
    // Android takes only the app's own drawables; its chat pictures go through the push plugin.
    let picture = picture.filter(|_| cfg!(not(target_os = "android")));
    let icon = match (picture, app.path().chimaera_data_dir()) {
        // A slow picture must not hold the message back.
        (Some(url), Ok(dir)) => tokio::time::timeout(Duration::from_secs(4), image_cache::toast_icon(&image_cache::cache_dir(&dir), url, circle)).await.ok().flatten(),
        _ => None,
    };
    let Some(icon) = icon else { return toast(app, title, body) };
    // The plugin drops the icon on Windows.
    #[cfg(windows)]
    let shown = {
        use tauri_winrt_notification::{IconCrop, Toast};
        // Windows only knows the installed app's ID.
        let id = if tauri::is_dev() { Toast::POWERSHELL_APP_ID } else { &app.config().identifier };
        Toast::new(id).title(title).text1(body).icon(&icon, if circle { IconCrop::Circular } else { IconCrop::Square }, "").show()
    };
    #[cfg(not(windows))]
    let shown = app.notification().builder().title(title).body(body).icon(icon.to_string_lossy()).show();
    if let Err(error) = shown {
        eprintln!("[notifications] picture toast failed: {error}");
    }
}

fn preference(store: &Store, name: &str) -> bool {
    store.get("", "userPreferences").ok().and_then(|p| p[name].as_bool()).unwrap_or(false)
}

/// publishNewRepacksNotification.
pub fn new_repacks(app: &AppHandle, count: i64) {
    let store = app.state::<Store>();
    if count < 1 || !preference(&store, "repackUpdatesNotificationsEnabled") {
        return;
    }
    let title = crate::i18n::t(&store, "notifications", "repack_list_updated", &[]);
    let body = crate::i18n::t(&store, "notifications", "repack_count", &[("count", &count.to_string())]);
    toast(app, &title, &body);
}

/// publishDownloadCompleteNotification: a toast when enabled, and always the in-app entry.
pub fn download_complete(app: &AppHandle, game: &Value) {
    let store = app.state::<Store>();
    let title = crate::i18n::t(&store, "notifications", "download_complete", &[]);
    let name = game["title"].as_str().unwrap_or_default();
    let body = crate::i18n::t(&store, "notifications", "game_ready_to_install", &[("title", name)]);
    let art = game_art(&store, game);
    if preference(&store, "downloadNotificationsEnabled") {
        game_toast(app, &title, &body, art.as_deref());
    }
    let url = format!("/game/{}/{}", game["shop"].as_str().unwrap_or_default(), game["objectId"].as_str().unwrap_or_default());
    if let Err(error) = create(app, "DOWNLOAD_COMPLETE", &title, &body, art.as_deref(), Some(&url)) {
        eprintln!("[notifications] could not store the download notification: {error}");
    }
}

/// publishDownloadHaltedNotification: the disk ran out of space.
pub fn download_halted(app: &AppHandle, game: &Value) {
    let store = app.state::<Store>();
    if !preference(&store, "downloadNotificationsEnabled") {
        return;
    }
    let title = crate::i18n::t(&store, "notifications", "download_halted", &[]);
    let name = game["title"].as_str().unwrap_or_default();
    let body = crate::i18n::t(&store, "notifications", "download_halted_no_disk_space", &[("title", name)]);
    game_toast(app, &title, &body, game_art(&store, game).as_deref());
}

/// publishExtractionCompleteNotification: always a toast, plus the in-app entry.
pub fn extraction_complete(app: &AppHandle, game: &Value) {
    let store = app.state::<Store>();
    let title = crate::i18n::t(&store, "notifications", "extraction_complete", &[]);
    let body = crate::i18n::t(&store, "notifications", "game_extracted", &[("title", game["title"].as_str().unwrap_or_default())]);
    let art = game_art(&store, game);
    game_toast(app, &title, &body, art.as_deref());
    let url = format!("/game/{}/{}", game["shop"].as_str().unwrap_or_default(), game["objectId"].as_str().unwrap_or_default());
    if let Err(error) = create(app, "EXTRACTION_COMPLETE", &title, &body, art.as_deref(), Some(&url)) {
        eprintln!("[notifications] could not store the extraction notification: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_art_prefers_the_users_cover_and_skips_blanks() {
        let store = Store::memory().unwrap();
        let mut game = json!({ "shop": "steam", "objectId": "1", "iconUrl": "icon" });
        assert_eq!(game_art(&store, &game).as_deref(), Some("icon"));
        store.put("gameShopAssets", "steam:1", &json!({ "libraryImageUrl": "", "coverImageUrl": "cover" })).unwrap();
        assert_eq!(game_art(&store, &game).as_deref(), Some("cover"));
        game["customCoverImageUrl"] = json!("mine");
        assert_eq!(game_art(&store, &game).as_deref(), Some("mine"));
        assert!(game_art(&store, &Value::Null).is_none());
    }

    #[test]
    fn read_state_listing_and_delete() {
        let store = Store::memory().unwrap();
        let mut old = new_notification("A", "old", "", None, None);
        old["createdAt"] = json!("2026-01-01T00:00:00.000Z");
        let new = new_notification("B", "new", "", None, Some("/x"));
        assert_eq!(new["id"].as_str().unwrap().len(), 16);
        for n in [&old, &new] {
            store.put(KIND, n["id"].as_str().unwrap(), n).unwrap();
        }
        assert_eq!(list(&store).unwrap()[0]["title"], "new");
        assert_eq!(unread_count(&store).unwrap(), 2);
        set_read(&store, old["id"].as_str().unwrap(), true).unwrap();
        assert_eq!(unread_count(&store).unwrap(), 1);
        set_read(&store, "missing", true).unwrap();
        assert!(store.get(KIND, "missing").unwrap().is_null());
        mark_all_read(&store).unwrap();
        assert_eq!(unread_count(&store).unwrap(), 0);
        delete(&store, new["id"].as_str().unwrap()).unwrap();
        assert_eq!(list(&store).unwrap().as_array().unwrap().len(), 1);
        clear_all(&store).unwrap();
        assert_eq!(list(&store).unwrap(), json!([]));
    }
}
