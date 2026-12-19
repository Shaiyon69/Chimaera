//! Tray icon: recent games, open and quit. Closing the window hides Chimaera here, unless the
//! user asked it to quit instead.

use std::sync::Mutex;

use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::i18n::t;
use crate::shortcuts;
use crate::store::Store;

const ID: &str = "main";
const GAME_PREFIX: &str = "game:";
const MAX_GAMES: usize = 6;
const MAX_TITLE: usize = 18;

/// The menu's games as shown, so it is rebuilt only when they change.
#[derive(Default)]
pub struct Shown(Mutex<Vec<(String, String)>>);

/// The (key, title) of the games played last, newest first.
fn recent_games(games: &[(String, Value)]) -> Vec<(String, String)> {
    let mut played: Vec<(&str, &String, &str)> = games
        .iter()
        .filter(|(_, g)| !g["isDeleted"].as_bool().unwrap_or(false))
        // Classics start through their emulator and have no executable of their own.
        .filter(|(_, g)| g["shop"] == "launchbox" || g["executablePath"].as_str().is_some_and(|p| !p.is_empty()))
        .filter_map(|(key, g)| Some((g["lastTimePlayed"].as_str().filter(|t| !t.is_empty())?, key, g["title"].as_str()?)))
        .collect();
    played.sort_by(|a, b| b.0.cmp(a.0));
    played.into_iter().take(MAX_GAMES).map(|(_, key, title)| (key.clone(), label(title))).collect()
}

fn label(title: &str) -> String {
    let short: String = title.chars().take(MAX_TITLE).collect();
    let short = if title.chars().count() > MAX_TITLE { format!("{}…", short.trim_end()) } else { short };
    // A single & marks the keyboard shortcut letter in native menus.
    short.replace('&', "&&")
}

fn menu(app: &AppHandle, games: &[(String, String)]) -> tauri::Result<Menu<tauri::Wry>> {
    let store = app.state::<Store>();
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(app, "open", t(&store, "system_tray", "open", &[]), true, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    for (key, title) in games {
        menu.append(&MenuItem::with_id(app, format!("{GAME_PREFIX}{key}"), title, true, None::<&str>)?)?;
    }
    if !games.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&MenuItem::with_id(app, "quit", t(&store, "system_tray", "quit", &[]), true, None::<&str>)?)?;
    Ok(menu)
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => shortcuts::focus_main(app),
        "quit" => app.exit(0),
        _ => {
            let Some((shop, object_id)) = id.strip_prefix(GAME_PREFIX).and_then(|key| key.split_once(':')) else { return };
            let (app, shop, object_id) = (app.clone(), shop.to_string(), object_id.to_string());
            tauri::async_runtime::spawn(async move { shortcuts::run_game(&app, &shop, &object_id).await });
        }
    }
}

pub fn create(app: &AppHandle) -> Result<(), String> {
    if !platform::library_installed() {
        return Err("libayatana-appindicator3 is not installed".into());
    }
    let games = recent_games(&app.state::<Store>().entries("games")?);
    let menu = menu(app, &games).map_err(|e| e.to_string())?;
    TrayIconBuilder::with_id(ID)
        .icon(tauri::include_image!("../resources/tray-icon.png"))
        .tooltip("Chimaera")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                shortcuts::focus_main(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    app.manage(Shown(Mutex::new(games)));
    Ok(())
}

/// Follows the library; called on every watcher tick.
pub fn refresh(app: &AppHandle, games: &[(String, Value)]) {
    let (Some(tray), Some(shown)) = (app.tray_by_id(ID), app.try_state::<Shown>()) else { return };
    let games = recent_games(games);
    let mut shown = shown.0.lock().unwrap_or_else(|e| e.into_inner());
    if *shown == games {
        return;
    }
    match menu(app, &games).and_then(|menu| tray.set_menu(Some(menu))) {
        Ok(()) => *shown = games,
        Err(error) => eprintln!("[tray] updating the menu failed: {error}"),
    }
}

/// True when the desktop shows the icon, so a hidden window can be brought back.
pub fn is_shown(app: &AppHandle) -> bool {
    app.tray_by_id(ID).is_some() && platform::has_tray()
}

/// Whether closing the window should keep Chimaera running in the tray.
pub fn hides_on_close(app: &AppHandle) -> bool {
    let quits = app.state::<Store>().get("", "userPreferences").is_ok_and(|p| p["preferQuitInsteadOfHiding"].as_bool() == Some(true));
    !quits && is_shown(app)
}

#[cfg(target_os = "linux")]
mod platform {
    use gtk::gio::{bus_get_sync, BusType, Cancellable, DBusCallFlags};
    use gtk::glib::ToVariant;

    /// The tray crate panics when neither library is there.
    pub fn library_installed() -> bool {
        // SAFETY: the same libraries the tray crate loads next; their initializers only register types.
        ["libayatana-appindicator3.so.1", "libappindicator3.so.1"].iter().any(|name| unsafe { libloading::Library::new(name) }.is_ok())
    }

    /// Some desktops (GNOME without its extension) have no tray at all.
    pub fn has_tray() -> bool {
        let Ok(bus) = bus_get_sync(BusType::Session, Cancellable::NONE) else { return false };
        let args = ("org.kde.StatusNotifierWatcher",).to_variant();
        let name = "org.freedesktop.DBus";
        bus.call_sync(Some(name), "/org/freedesktop/DBus", name, "NameHasOwner", Some(&args), None, DBusCallFlags::NONE, 1000, Cancellable::NONE)
            .ok()
            .and_then(|reply| reply.get::<(bool,)>())
            .is_some_and(|(owned,)| owned)
    }
}

#[cfg(not(target_os = "linux"))]
mod platform {
    pub fn library_installed() -> bool {
        true
    }

    pub fn has_tray() -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn recent_games_are_startable_and_newest_first() {
        let game = |title: &str, played: Value| json!({ "shop": "steam", "title": title, "executablePath": "/g/a", "lastTimePlayed": played });
        let mut games = vec![
            ("steam:1".to_string(), game("Old", json!("2026-01-01T00:00:00.000Z"))),
            ("steam:2".to_string(), game("A very long & winding title", json!("2026-03-01T00:00:00.000Z"))),
            ("steam:3".to_string(), game("Never played", Value::Null)),
            ("steam:4".to_string(), json!({ "shop": "steam", "title": "Not installed", "executablePath": null, "lastTimePlayed": "2026-04-01T00:00:00.000Z" })),
            ("launchbox:5".to_string(), json!({ "shop": "launchbox", "title": "Classic", "lastTimePlayed": "2026-02-01T00:00:00.000Z" })),
        ];
        let keys = |games: &[(String, Value)]| recent_games(games).into_iter().map(|(key, _)| key).collect::<Vec<_>>();
        assert_eq!(keys(&games), ["steam:2", "launchbox:5", "steam:1"]);
        assert_eq!(recent_games(&games)[0].1, "A very long && wind…");
        games[1].1["isDeleted"] = json!(true);
        assert_eq!(keys(&games), ["launchbox:5", "steam:1"]);
    }
}
