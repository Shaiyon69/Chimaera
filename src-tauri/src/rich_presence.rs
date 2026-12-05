//! Discord Rich Presence over Discord's local IPC socket (Discord, flatpak Discord, Vesktop/arRPC).
//! The renderer decides what to show; this module owns the socket on one worker thread.

use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use discord_rich_presence::activity::{Activity, ActivityType, Assets, StatusDisplayType, Timestamps};
use discord_rich_presence::{DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use serde_json::Value;

/// The shared "Chimaera" Discord app (not a secret); a user may set their own id in Settings.
const DEFAULT_APP_ID: &str = "1578614871237591152";
/// Discord may start after Chimaera, or restart: resend the activity (reconnecting if needed) this often.
const RETRY: Duration = Duration::from_secs(15);
/// Discord's limit for details, state and image texts.
const MAX_TEXT: usize = 128;
/// Discord's limit for an image key or external image URL.
const MAX_IMAGE: usize = 256;

#[derive(Deserialize, Default, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Wanted {
    app_id: String,
    details: Option<String>,
    state: Option<String>,
    large_image: Option<String>,
    large_text: Option<String>,
    small_image: Option<String>,
    small_text: Option<String>,
    /// Epoch ms the session started; Discord shows the time elapsed since.
    started_at: Option<i64>,
}

/// Untrusted renderer input: Discord rejects the whole activity on one bad field, so fix or drop each.
fn sanitize(mut wanted: Wanted) -> Option<Wanted> {
    let app_id = Some(wanted.app_id.trim()).filter(|id| !id.is_empty()).unwrap_or(DEFAULT_APP_ID);
    if !(17..=20).contains(&app_id.len()) || !app_id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    wanted.app_id = app_id.to_string();
    // Discord needs 2 to 128 characters; shorter lines are dropped, longer ones cut.
    let text = |value: Option<String>| {
        value.map(|v| v.trim().chars().take(MAX_TEXT).collect::<String>()).filter(|v| v.chars().count() >= 2)
    };
    // Discord downloads external images itself, so only https; asset keys have no scheme.
    let image = |value: Option<String>| {
        value.map(|v| v.trim().to_string()).filter(|v| v.len() <= MAX_IMAGE && (v.starts_with("https://") || (!v.is_empty() && !v.contains(':'))))
    };
    wanted.details = text(wanted.details);
    wanted.state = text(wanted.state);
    wanted.large_text = text(wanted.large_text);
    wanted.small_text = text(wanted.small_text);
    wanted.large_image = image(wanted.large_image);
    wanted.small_image = image(wanted.small_image);
    wanted.started_at = wanted.started_at.filter(|&ms| ms > 0);
    Some(wanted)
}

fn activity(wanted: &Wanted) -> Activity<'_> {
    let mut activity = Activity::new().activity_type(ActivityType::Playing);
    if let Some(details) = &wanted.details {
        // The member list then reads "Playing <game>" instead of "Playing Chimaera".
        activity = activity.details(details.as_str()).status_display_type(StatusDisplayType::Details);
    }
    if let Some(state) = &wanted.state {
        activity = activity.state(state.as_str());
    }
    let mut assets = Assets::new();
    if let Some(v) = &wanted.large_image {
        assets = assets.large_image(v.as_str());
    }
    if let Some(v) = &wanted.large_text {
        assets = assets.large_text(v.as_str());
    }
    if let Some(v) = &wanted.small_image {
        assets = assets.small_image(v.as_str());
    }
    if let Some(v) = &wanted.small_text {
        assets = assets.small_text(v.as_str());
    }
    activity = activity.assets(assets);
    if let Some(start) = wanted.started_at {
        activity = activity.timestamps(Timestamps::new().start(start));
    }
    activity
}

/// Handle to the worker; `set` never blocks on Discord.
pub struct RichPresence(Sender<Option<Wanted>>);

impl RichPresence {
    pub fn spawn() -> Self {
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("rich-presence".into())
            .spawn(move || worker(rx))
            .expect("spawn the rich presence thread");
        Self(tx)
    }

    /// `null` (or an invalid app id) clears the activity.
    pub fn set(&self, payload: &Value) -> Result<(), String> {
        let wanted = if payload.is_null() {
            None
        } else {
            sanitize(serde_json::from_value(payload.clone()).map_err(|e| e.to_string())?)
        };
        self.0.send(wanted).map_err(|e| e.to_string())
    }
}

fn worker(rx: Receiver<Option<Wanted>>) {
    let mut wanted: Option<Wanted> = None;
    let mut client: Option<DiscordIpcClient> = None;
    // Whether Discord shows `wanted`; false means retry on the next timeout.
    let mut applied = true;
    loop {
        match rx.recv_timeout(RETRY) {
            Ok(next) => {
                if next == wanted && applied {
                    continue;
                }
                wanted = next;
            }
            // A restarted Discord forgets the activity and a dead socket only errors on write,
            // so a set activity is resent on every tick; nothing set needs no tick.
            Err(RecvTimeoutError::Timeout) if applied && wanted.is_none() => continue,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        applied = apply(&mut client, wanted.as_ref());
    }
    if let Some(mut c) = client {
        let _ = c.close();
    }
}

/// Sends `wanted` to Discord, connecting (or switching app) first; false if Discord is unreachable.
fn apply(client: &mut Option<DiscordIpcClient>, wanted: Option<&Wanted>) -> bool {
    let Some(wanted) = wanted else {
        // Closing the socket also clears the activity, and frees Discord's slot for our pid.
        if let Some(mut c) = client.take() {
            let _ = c.clear_activity();
            let _ = c.close();
        }
        return true;
    };
    if client.as_ref().is_some_and(|c| c.get_client_id() != wanted.app_id) {
        if let Some(mut c) = client.take() {
            let _ = c.close();
        }
    }
    if client.is_none() {
        let mut c = DiscordIpcClient::new(&wanted.app_id);
        if c.connect().is_err() {
            return false;
        }
        *client = Some(c);
    }
    // Read Discord's reply too, so replies never pile up unread in the socket.
    let sent = client.as_mut().is_some_and(|c| c.set_activity(activity(wanted)).is_ok() && c.recv().is_ok());
    if !sent {
        // Discord closed since the last update; reconnect on the next try.
        *client = None;
    }
    sent
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn wanted(value: Value) -> Option<Wanted> {
        sanitize(serde_json::from_value(value).unwrap())
    }

    #[test]
    fn rejects_a_missing_or_malformed_app_id() {
        assert_eq!(wanted(json!({ "details": "Elden Ring" })).unwrap().app_id, DEFAULT_APP_ID);
        assert!(wanted(json!({ "appId": "not-an-id" })).is_none());
        assert!(wanted(json!({ "appId": "12345" })).is_none());
        assert_eq!(wanted(json!({ "appId": " 123456789012345678 " })).unwrap().app_id, "123456789012345678");
    }

    #[test]
    fn fixes_texts_to_discords_limits() {
        let w = wanted(json!({ "appId": "123456789012345678", "details": "x", "state": "y".repeat(200), "largeText": "  Hi  " })).unwrap();
        assert_eq!(w.details, None);
        assert_eq!(w.state.unwrap().len(), 128);
        assert_eq!(w.large_text.as_deref(), Some("Hi"));
    }

    #[test]
    fn keeps_only_https_images_or_asset_keys() {
        let w = wanted(json!({
            "appId": "123456789012345678",
            "largeImage": "http://example.com/a.png",
            "smallImage": "logo",
        }))
        .unwrap();
        assert_eq!(w.large_image, None);
        assert_eq!(w.small_image.as_deref(), Some("logo"));
        let w = wanted(json!({ "appId": "123456789012345678", "largeImage": "https://cdn.example.com/c.jpg", "smallImage": "file:///etc/x" })).unwrap();
        assert_eq!(w.large_image.as_deref(), Some("https://cdn.example.com/c.jpg"));
        assert_eq!(w.small_image, None);
    }

    #[test]
    fn serializes_an_elapsed_playing_activity() {
        let w = wanted(json!({ "appId": "123456789012345678", "details": "Hades", "state": "3/40 achievements", "startedAt": 1_700_000_000_000i64 })).unwrap();
        let v = serde_json::to_value(activity(&w)).unwrap();
        assert_eq!(v["type"], 0);
        assert_eq!(v["details"], "Hades");
        assert_eq!(v["status_display_type"], 2);
        assert_eq!(v["timestamps"]["start"], 1_700_000_000_000i64);
    }
}
