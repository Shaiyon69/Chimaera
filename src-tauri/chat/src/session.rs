//! Who a Supabase access token belongs to, and the client every Supabase call goes through.

use crate::outside;

pub(crate) const MESSAPP_URL: &str = "https://boxhdygkyopixoejztuk.supabase.co";
pub(crate) const MESSAPP_PUBLISHABLE_KEY: &str = "sb_publishable_DAB7bLq6qy7r9bdWu8empA_ED55mzMa";

/// One client for every Supabase call, so chat requests reuse the open TLS connection.
pub(crate) fn supabase_http() -> &'static reqwest::Client {
    static HTTP: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    HTTP.get_or_init(reqwest::Client::new)
}

/// The renderer is untrusted, so the user id comes from Supabase, never from the caller.
pub async fn verify_session(access_token: &str) -> Result<String, String> {
    if access_token.is_empty() {
        return Err("Missing access token".into());
    }
    // Each chat call verifies; a round trip apiece made reactions and chat opens slow.
    if let Some(user) = VERIFIED.lock().unwrap().as_ref().filter(|v| v.0 == access_token && !due(v.2, outside::now_ms())).map(|v| v.1.clone()) {
        return Ok(user);
    }
    let user = fetch_user(access_token).await?.ok_or("Supabase refused the session")?;
    *VERIFIED.lock().unwrap() = Some((access_token.to_string(), user.clone(), outside::now_ms()));
    Ok(user)
}

/// `verify_session`, but a token it already vouched for is answered at once and checked again
/// behind the answer. For reading what this device already holds, never for a write or a key.
pub(crate) async fn recent_session(access_token: &str) -> Result<String, String> {
    let known = VERIFIED.lock().unwrap().as_ref().filter(|v| v.0 == access_token).map(|v| (v.1.clone(), due(v.2, outside::now_ms())));
    let Some((user, due)) = known else { return verify_session(access_token).await };
    if due {
        let token = access_token.to_string();
        outside::spawn(Box::pin(async move {
            // No answer says nothing about the token: offline, chats still open from this device.
            if let Ok(checked) = fetch_user(&token).await {
                rechecked(&mut VERIFIED.lock().unwrap(), &token, checked);
            }
        }));
    }
    Ok(user)
}

/// (token, user id, when in milliseconds since the epoch)
type Verified = Option<(String, String, i64)>;

/// Only touches the entry it checked: a sign-out or a deleted account may have cleared it since.
fn rechecked(verified: &mut Verified, token: &str, user: Option<String>) {
    if verified.as_ref().is_some_and(|v| v.0 == token) {
        *verified = user.map(|user| (token.to_string(), user, outside::now_ms()));
    }
}

/// The last token Supabase vouched for. A new token verifies again.
static VERIFIED: std::sync::Mutex<Verified> = std::sync::Mutex::new(None);
/// Short, so a token revoked by signing out elsewhere stops working here soon after.
const VERIFIED_FOR_MS: i64 = 300_000;

/// A clock set back since the check says nothing about its age, so that is due too.
fn due(checked_at: i64, now: i64) -> bool {
    !(0..VERIFIED_FOR_MS).contains(&(now - checked_at))
}

/// Drops the verified token of a deleted account, so a late chat call can't open new storage for it.
pub(crate) fn forget() {
    *VERIFIED.lock().unwrap() = None;
}

/// The token's user; None when Supabase refuses the token, an error when it gave no answer.
async fn fetch_user(access_token: &str) -> Result<Option<String>, String> {
    let response = supabase_http()
        .get(format!("{MESSAPP_URL}/auth/v1/user"))
        .bearer_auth(access_token)
        .header("apikey", MESSAPP_PUBLISHABLE_KEY)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if refused(response.status()) {
        return Ok(None);
    }
    let user: serde_json::Value = response.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    user["id"].as_str().filter(|id| !id.is_empty()).map(|id| Some(id.to_string())).ok_or_else(|| "Session verification returned no user id".into())
}

fn refused(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 401 | 403)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_refusal_ends_a_session() {
        let status = |code| reqwest::StatusCode::from_u16(code).unwrap();
        assert!(refused(status(401)) && refused(status(403)));
        assert!(!refused(status(200)) && !refused(status(429)) && !refused(status(503)));
    }

    #[test]
    fn a_recheck_never_brings_back_a_forgotten_session() {
        let entry = || Some(("t1".to_string(), "u1".to_string(), 0));
        let mut verified = entry();
        rechecked(&mut verified, "t1", Some("u1".into()));
        assert_eq!(verified.as_ref().map(|v| v.1.as_str()), Some("u1"));
        rechecked(&mut verified, "older", None);
        assert!(verified.is_some());
        rechecked(&mut verified, "t1", None);
        assert!(verified.is_none());
        rechecked(&mut verified, "t1", Some("u1".into()));
        assert!(verified.is_none());
    }

    #[test]
    fn a_session_is_checked_again_after_five_minutes_or_a_clock_change() {
        let checked = 1_700_000_000_000;
        assert!(!due(checked, checked) && !due(checked, checked + 299_999));
        assert!(due(checked, checked + 300_000));
        assert!(due(checked, checked - 1));
    }
}
