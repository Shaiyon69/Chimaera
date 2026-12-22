//! A game's latest Steam announcements and patch notes, from Steam's public news API.

use serde_json::{json, Value};

use crate::library::now_ms;
use crate::prices::{client, is_app_id, is_fresh};
use crate::store::Store;

const NEWS_URL: &str = "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/";
const TTL_MS: u64 = 60 * 60 * 1000;
const KIND: &str = "steamNews";
const COUNT: &str = "6";
/// Steam cuts the text here and drops most of its formatting.
const SUMMARY_LENGTH: &str = "320";

/// Plain text: drops `[b]` / `<b>` tags, `{STEAM_CLAN_IMAGE}/...` pictures and extra spaces.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut close = None;
    for c in text.chars() {
        match close {
            Some(end) if c == end => {
                close = None;
                out.push(' ');
            }
            Some(_) => {}
            None => match c {
                '[' => close = Some(']'),
                '<' => close = Some('>'),
                _ => out.push(c),
            },
        }
    }
    out.split_whitespace().filter(|word| !word.contains("{STEAM_CLAN_") && !word.starts_with("https://")).collect::<Vec<_>>().join(" ")
}

fn parse(payload: &Value) -> Vec<Value> {
    payload["appnews"]["newsitems"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let url = item["url"].as_str().filter(|u| u.starts_with("https://"))?;
            let title = item["title"].as_str().filter(|t| !t.trim().is_empty())?;
            Some(json!({
                "id": item["gid"],
                "title": title,
                "url": url,
                "publishedAt": item["date"].as_u64()? * 1000,
                "summary": plain(item["contents"].as_str().unwrap_or_default()),
                "isPatchNotes": item["tags"].as_array().is_some_and(|tags| tags.iter().any(|t| t == "patchnotes")),
            }))
        })
        .collect()
}

/// Newest first. Kept for an hour; an older copy stands in when Steam does not answer.
pub async fn get(store: &Store, app_id: &str) -> Result<Value, String> {
    if !is_app_id(app_id) {
        return Err("not a Steam app id".into());
    }
    let cached = store.get(KIND, app_id)?;
    if is_fresh(&cached, now_ms(), TTL_MS) {
        return Ok(cached["items"].clone());
    }
    let query = [("appid", app_id), ("count", COUNT), ("maxlength", SUMMARY_LENGTH), ("feeds", "steam_community_announcements")];
    let answer = async {
        let response = client().get(NEWS_URL).query(&query).send().await?.error_for_status()?;
        response.json::<Value>().await
    };
    match answer.await {
        Ok(payload) => {
            let items = json!(parse(&payload));
            store.put(KIND, app_id, &json!({ "fetchedAt": now_ms(), "items": items }))?;
            Ok(items)
        }
        Err(_) if cached["items"].is_array() => Ok(cached["items"].clone()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_news_and_strips_formatting() {
        let payload = json!({ "appnews": { "newsitems": [
            { "gid": "1", "title": "Patch 2", "url": "https://s/1", "date": 10, "contents": "[b]Fixed[/b]  a <i>bug</i> {STEAM_CLAN_IMAGE}/1/a.png", "tags": ["patchnotes"] },
            { "gid": "2", "title": "Sale", "url": "https://s/2", "date": 9, "contents": "" },
            { "gid": "3", "title": "Bad link", "url": "javascript:1", "date": 8 },
        ] } });
        let items = parse(&payload);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["summary"], "Fixed a bug");
        assert_eq!(items[0]["publishedAt"], 10_000);
        assert_eq!((&items[0]["isPatchNotes"], &items[1]["isPatchNotes"]), (&json!(true), &json!(false)));
    }
}
