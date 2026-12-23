//! Commands from the user's phone, passed on by the renderer from their private `device:` topic.
//! A command only names a game of this library; paths and launch options come from the store.

use crate::games::game_key;
use crate::store::Store;
use crate::{bundled_games, classics_launch, launch, steam, watcher};
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// The watcher needs a while to see a started game; a second tap in that time must not start another.
const LAUNCH_COOLDOWN: Duration = Duration::from_secs(20);
/// How long a launch may take to fail before the phone hears it started; the phone waits 15 s.
const LAUNCH_ANSWER: Duration = Duration::from_secs(5);
static LAST_LAUNCH: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Debug, PartialEq)]
enum Plan {
    Launch,
    Classics,
    Bundled,
    SteamInstall,
}

/// What to do for a command, or the error code the phone shows.
fn plan(prefs: &Value, game: &Value, action: &str, shop: &str, object_id: &str) -> Result<Plan, &'static str> {
    if prefs["allowRemoteControl"] != Value::Bool(true) {
        return Err("disabled");
    }
    if !game.is_object() || game["isDeleted"] == Value::Bool(true) {
        return Err("not_found");
    }
    let exe = game["executablePath"].as_str().unwrap_or_default();
    let has_exe = !exe.is_empty() && Path::new(exe).exists();
    match action {
        "launch" if shop == "launchbox" => Ok(Plan::Classics),
        "launch" if shop == "custom" && bundled_games::is_bundled(object_id) => Ok(Plan::Bundled),
        "launch" if has_exe || game["externalLaunch"].is_object() => Ok(Plan::Launch),
        "launch" => Err("not_installed"),
        "install" if shop == "steam" && steam::is_app_id(object_id) => Ok(Plan::SteamInstall),
        _ => Err("failed"),
    }
}

/// Takes the launch slot unless another launch took it within the cooldown.
fn claim_launch(last: &mut Option<Instant>, now: Instant) -> bool {
    if last.is_some_and(|at| now.duration_since(at) < LAUNCH_COOLDOWN) {
        return false;
    }
    *last = Some(now);
    true
}

/// Gives the slot back after a failed launch, so the next tap may try again.
fn free_launch() {
    *LAST_LAUNCH.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

/// runRemoteCommand: null once the command has started, else an error code.
pub async fn run(app: &AppHandle, action: &str, shop: &str, object_id: &str) -> Result<Value, String> {
    let store = app.state::<Store>();
    let game = store.get("games", &game_key(shop, object_id))?;
    let plan = match plan(&store.get("", "userPreferences")?, &game, action, shop, object_id) {
        Ok(plan) => plan,
        Err(code) => return Ok(code.into()),
    };
    if plan != Plan::SteamInstall {
        let running = !app.state::<watcher::Sessions>().is_empty();
        if running || !claim_launch(&mut LAST_LAUNCH.lock().unwrap_or_else(|e| e.into_inner()), Instant::now()) {
            return Ok("busy".into());
        }
    }
    let started = match plan {
        Plan::SteamInstall => steam::install_on_steam(app, object_id),
        Plan::Bundled => bundled_games::play(app, object_id).map(|_| ()),
        Plan::Classics => classics_launch::open(app, shop, object_id, None, false).await,
        Plan::Launch => {
            // Awaited only briefly: a first Proton launch may download its runner for minutes.
            let (app, shop, object_id) = (app.clone(), shop.to_string(), object_id.to_string());
            let launch = tauri::async_runtime::spawn(async move {
                let exe = game["executablePath"].as_str().unwrap_or_default();
                let started = launch::open_game(&app, &shop, &object_id, exe, game["launchOptions"].as_str()).await.map(|_| ());
                if let Err(error) = &started {
                    eprintln!("[remote] launch failed: {error}");
                    free_launch();
                }
                started
            });
            match tokio::time::timeout(LAUNCH_ANSWER, launch).await {
                Ok(done) => done.map_err(|e| e.to_string()).and_then(|started| started),
                Err(_) => Ok(()),
            }
        }
    };
    Ok(match started {
        Ok(()) => Value::Null,
        Err(error) => {
            eprintln!("[remote] {action} failed: {error}");
            free_launch();
            "failed".into()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_runs_known_games_when_allowed() {
        let on = json!({ "allowRemoteControl": true });
        let exe = std::env::current_exe().unwrap();
        let installed = json!({ "executablePath": exe });
        for prefs in [json!(null), json!({}), json!({ "allowRemoteControl": false }), json!({ "allowRemoteControl": "true" })] {
            assert_eq!(plan(&prefs, &installed, "launch", "steam", "10"), Err("disabled"));
        }
        assert_eq!(plan(&on, &installed, "launch", "steam", "10"), Ok(Plan::Launch));
        assert_eq!(plan(&on, &Value::Null, "launch", "steam", "10"), Err("not_found"));
        assert_eq!(plan(&on, &json!({ "isDeleted": true }), "launch", "steam", "10"), Err("not_found"));
        assert_eq!(plan(&on, &json!({ "executablePath": "/gone/game" }), "launch", "steam", "10"), Err("not_installed"));
        assert_eq!(plan(&on, &json!({ "externalLaunch": {} }), "launch", "steam", "10"), Ok(Plan::Launch));
        assert_eq!(plan(&on, &json!({}), "launch", "launchbox", "10"), Ok(Plan::Classics));
        assert_eq!(plan(&on, &json!({}), "install", "steam", "10"), Ok(Plan::SteamInstall));
        assert_eq!(plan(&on, &json!({}), "install", "steam", "1/../x"), Err("failed"));
        assert_eq!(plan(&on, &json!({}), "install", "custom", "10"), Err("failed"));
        assert_eq!(plan(&on, &installed, "delete", "steam", "10"), Err("failed"));
    }

    #[test]
    fn a_second_tap_does_not_launch_twice() {
        let (mut last, now) = (None, Instant::now());
        assert!(claim_launch(&mut last, now));
        assert!(!claim_launch(&mut last, now + Duration::from_secs(5)));
        assert!(claim_launch(&mut last, now + LAUNCH_COOLDOWN));
    }
}
