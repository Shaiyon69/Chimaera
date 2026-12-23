//! The store listing, from Steam's own search: results in Steam's order plus the tag and genre lists
//! the filters use. Classics (retro games) are not on Steam and stay on the Hydra API.

use std::collections::HashMap;
use std::io::Read;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use regex::Regex;
use serde_json::{json, Map, Value};

use crate::library::decode_entities;
use crate::{pc_specs, prices};
use crate::shop_details::steam_language;
use crate::store::Store;

const SEARCH_URL: &str = "https://store.steampowered.com/search/results/";
const TAGS_URL: &str = "https://store.steampowered.com/tagdata/populartags/";
/// Steam answers at most 100 rows a page.
const MAX_TAKE: u64 = 100;
/// Steam's genres, which are also tags. The filter and the cards use the English names.
const GENRES: &[(&str, u64)] = &[
    ("Action", 19), ("Adventure", 21), ("Casual", 597), ("Early Access", 493), ("Free to Play", 113), ("Indie", 492),
    ("Massively Multiplayer", 128), ("Racing", 699), ("RPG", 122), ("Simulation", 599), ("Sports", 701), ("Strategy", 9),
];
const GENRES_PER_GAME: usize = 3;
const SEARCH_TTL: Duration = Duration::from_secs(10 * 60);
const SEARCH_CACHE_MAX: usize = 200;

static ROW_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)<a\s[^>]*?data-ds-appid="(\d+)"[^>]*>.*?</a>"#).unwrap());
static TAG_IDS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"data-ds-tagids="\[([\d,]*)\]""#).unwrap());
static TITLE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?s)<span class="title">(.*?)</span>"#).unwrap());
static REVIEWS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d+)% of the ([\d,]+) user reviews").unwrap());
/// Steam's own bar for "Overwhelmingly Positive".
const ACCLAIMED_PERCENT: u64 = 95;
const ACCLAIMED_REVIEWS: u64 = 500;

#[derive(Clone, Debug, PartialEq)]
struct Row {
    app_id: String,
    title: String,
    tags: Vec<u64>,
    acclaimed: bool,
}

/// The search asks for English, so the review summary always reads the same.
fn is_acclaimed(row: &str) -> bool {
    REVIEWS_RE.captures(row).is_some_and(|c| {
        let number = |i: usize| c[i].replace(',', "").parse::<u64>().unwrap_or(0);
        number(1) >= ACCLAIMED_PERCENT && number(2) >= ACCLAIMED_REVIEWS
    })
}

fn strings(value: &Value) -> impl Iterator<Item = &str> {
    value.as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// A `CatalogueSearchPayload` as Steam search parameters. `category1=998` keeps games only.
fn search_params(payload: &Value, take: u64, skip: u64, region: &str) -> Vec<(&'static str, String)> {
    let mut params = vec![
        ("query", String::new()),
        ("start", skip.to_string()),
        ("count", take.to_string()),
        ("infinite", "1".into()),
        ("category1", "998".into()),
        ("cc", region.into()),
        ("l", "english".into()),
    ];
    let title = payload["title"].as_str().unwrap_or_default().trim();
    if !title.is_empty() {
        params.push(("term", title.into()));
    }
    // Steam sorts each of these one way only; anything else is its default order, popularity.
    // A list keeps Steam's own order until another sort is picked, but New Releases only has one by date.
    let list = payload["list"].as_str().unwrap_or_default();
    match list {
        "specials" => params.push(("specials", "1".into())),
        "topSellers" => params.push(("filter", "topsellers".into())),
        "newReleases" => params.push(("filter", "popularnew".into())),
        "comingSoon" => params.push(("filter", "popularcomingsoon".into())),
        _ => {}
    }
    match payload["sortBy"].as_str() {
        Some("releaseDate") => params.push(("sort_by", "Released_DESC".into())),
        Some("reviewScore") => params.push(("sort_by", "Reviews_DESC".into())),
        Some("alphabetical") => params.push(("sort_by", "Name_ASC".into())),
        _ if list == "newReleases" => params.push(("sort_by", "Released_DESC".into())),
        _ => {}
    }
    let genres = strings(&payload["genres"]).filter_map(|name| GENRES.iter().find(|(n, _)| *n == name)).map(|(_, id)| *id);
    let tags: Vec<String> = payload["tags"].as_array().into_iter().flatten().filter_map(Value::as_u64).chain(genres).map(|id| id.to_string()).collect();
    if !tags.is_empty() {
        params.push(("tags", tags.join(",")));
    }
    // Steam takes one developer and one publisher.
    for (name, list) in [("developer", &payload["developers"]), ("publisher", &payload["publishers"])] {
        if let Some(value) = strings(list).next() {
            params.push((name, value.into()));
        }
    }
    let deck: Vec<&str> = strings(&payload["deckCompatibility"]).filter_map(|c| match c { "verified" => Some("3"), "playable" => Some("2"), _ => None }).collect();
    if !deck.is_empty() {
        params.push(("deck_compatibility", deck.join(",")));
    }
    params
}

/// Rows of `results_html`. Steam lists a few unnamed placeholder apps first when sorted by name; they are dropped.
fn parse_rows(html: &str) -> Vec<Row> {
    ROW_RE
        .captures_iter(html)
        .filter_map(|row| {
            let title = decode_entities(TITLE_RE.captures(&row[0])?[1].trim()).trim().to_string();
            if title.is_empty() {
                return None;
            }
            let tags = TAG_IDS_RE.captures(&row[0]).map(|c| c[1].split(',').filter_map(|id| id.parse().ok()).collect()).unwrap_or_default();
            Some(Row { app_id: row[1].to_string(), title, tags, acclaimed: is_acclaimed(&row[0]) })
        })
        .collect()
}

/// A row and its price entry as a `CatalogueSearchResult`.
fn edge(row: &Row, details: &Value) -> Value {
    let genres: Vec<&str> = row.tags.iter().filter_map(|id| GENRES.iter().find(|(_, g)| g == id)).map(|(name, _)| *name).take(GENRES_PER_GAME).collect();
    let names = |value: &Value| if value.is_array() { value.clone() } else { json!([]) };
    json!({
        "id": format!("steam:{}", row.app_id),
        "objectId": row.app_id,
        "title": row.title,
        "shop": "steam",
        "genres": genres,
        "releaseYear": null,
        "libraryImageUrl": details["headerImage"],
        "developers": names(&details["developers"]),
        "publishers": names(&details["publishers"]),
        "downloadSources": [],
        "acclaimed": row.acclaimed,
    })
}

/// Search pages shrink from 120 KB to 10 KB as gzip, and Steam sometimes sends it unasked. reqwest's own gzip feature stays off: it would
/// also touch game downloads.
fn decode_body(bytes: &[u8]) -> Result<Value, String> {
    if !bytes.starts_with(&[0x1f, 0x8b]) {
        return serde_json::from_slice(bytes).map_err(|e| e.to_string());
    }
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(bytes).read_to_end(&mut plain).map_err(|e| e.to_string())?;
    serde_json::from_slice(&plain).map_err(|e| e.to_string())
}

async fn fetch(url: &str, params: &[(&str, String)]) -> Result<Value, String> {
    let response = prices::client().get(url).header("Accept-Encoding", "gzip").query(params).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("steam catalogue: http {}", response.status().as_u16()));
    }
    decode_body(&response.bytes().await.map_err(|e| e.to_string())?)
}

/// Recent search pages by their Steam parameters, so going back to a filter answers at once.
#[derive(Default)]
struct SearchCache(HashMap<String, (Instant, Vec<Row>, u64)>);

impl SearchCache {
    fn get(&self, key: &str, now: Instant) -> Option<(Vec<Row>, u64)> {
        self.0.get(key).filter(|(at, ..)| now.duration_since(*at) < SEARCH_TTL).map(|(_, rows, count)| (rows.clone(), *count))
    }

    fn put(&mut self, key: String, rows: Vec<Row>, count: u64, now: Instant) {
        if self.0.len() >= SEARCH_CACHE_MAX {
            self.0.retain(|_, (at, ..)| now.duration_since(*at) < SEARCH_TTL);
            if self.0.len() >= SEARCH_CACHE_MAX {
                self.0.clear();
            }
        }
        self.0.insert(key, (now, rows, count));
    }
}

async fn search_page(params: &[(&'static str, String)]) -> Result<(Vec<Row>, u64), String> {
    static CACHE: LazyLock<Mutex<SearchCache>> = LazyLock::new(Mutex::default);
    let cache = || CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let key = format!("{params:?}");
    if let Some(page) = cache().get(&key, Instant::now()) {
        return Ok(page);
    }
    let found = fetch(SEARCH_URL, params).await?;
    let rows = parse_rows(found["results_html"].as_str().ok_or("steam catalogue: no results in the answer")?);
    let count = found["total_count"].as_u64().unwrap_or(0);
    // An empty page can be a Steam hiccup; ask again next time.
    if !rows.is_empty() {
        cache().put(key, rows.clone(), count, Instant::now());
    }
    Ok((rows, count))
}

/// `searchSteamCatalogue`: one page of results and the total count. With `pcSpecs`, the games this PC
/// cannot run are taken out of the page; `count` stays Steam's own, so the page numbers still work.
/// App ids of one Steam store list (`specials`, `topSellers`, ...), games only, in Steam's order.
pub async fn list_ids(list: &str, take: u64, region: &str) -> Result<Vec<String>, String> {
    let (rows, _) = search_page(&search_params(&json!({ "list": list }), take, 0, region)).await?;
    Ok(rows.into_iter().take(take as usize).map(|row| row.app_id).collect())
}

pub async fn search(store: &Store, payload: &Value) -> Result<Value, String> {
    let take = payload["take"].as_u64().unwrap_or(MAX_TAKE).clamp(1, MAX_TAKE);
    let skip = payload["skip"].as_u64().unwrap_or(0);
    let (mut rows, count) = search_page(&search_params(payload, take, skip, &prices::region(store))).await?;
    // Steam answers at least 25 rows, however few were asked for.
    rows.truncate(take as usize);
    let mut pc = Value::Null;
    if let Some(level) = payload["pcSpecs"].as_str() {
        let specs = pc_specs::detect().await;
        let ids: Vec<String> = rows.iter().map(|row| row.app_id.clone()).collect();
        let known = pc_specs::requirements(store, &ids).await?;
        pc = specs.summary();
        pc["unchecked"] = json!(ids.iter().filter(|id| !known.contains_key(*id)).count());
        rows.retain(|row| known.get(&row.app_id).is_some_and(|needs| specs.runs(needs, level)));
    }
    let ids: Vec<String> = rows.iter().map(|row| row.app_id.clone()).collect();
    let details = prices::prices(store, &ids).await?;
    let edges: Vec<Value> = rows.iter().map(|row| edge(row, &details[&row.app_id])).collect();
    Ok(json!({ "edges": edges, "count": count, "pc": pc }))
}

fn tag_lists(payload: &Value) -> Value {
    let tags: Vec<(&str, u64)> = payload.as_array().into_iter().flatten().filter_map(|t| Some((t["name"].as_str()?, t["tagid"].as_u64()?))).collect();
    let genres: Vec<&str> = GENRES.iter().map(|(english, id)| tags.iter().find(|(_, tag)| tag == id).map_or(*english, |(name, _)| *name)).collect();
    let by_name: Map<String, Value> = tags.iter().map(|(name, id)| (name.to_string(), json!(id))).collect();
    json!({ "tags": by_name, "genres": genres })
}

/// `getSteamCatalogueTags`: tag names to ids, and the genres in a fixed order, in one language.
pub async fn tags(language: &str) -> Result<Value, String> {
    let steam = steam_language(language);
    let mut lists = tag_lists(&fetch(&format!("{TAGS_URL}{steam}"), &[]).await?);
    if steam == "english" {
        lists["genres"] = GENRES.iter().map(|(name, _)| *name).collect();
    }
    Ok(lists)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn param(params: &[(&'static str, String)], name: &str) -> Option<String> {
        params.iter().find(|(n, _)| *n == name).map(|(_, v)| v.clone())
    }

    #[test]
    fn payload_becomes_steam_parameters() {
        let payload = json!({
            "title": " half life ", "sortBy": "releaseDate", "tags": [1663], "genres": ["Action", "Nope"],
            "developers": ["Valve", "Other"], "publishers": [], "deckCompatibility": ["verified", "playable", "unknown"],
        });
        let params = search_params(&payload, 48, 96, "PH");
        assert_eq!(param(&params, "term").as_deref(), Some("half life"));
        assert_eq!(param(&params, "sort_by").as_deref(), Some("Released_DESC"));
        assert_eq!(param(&params, "tags").as_deref(), Some("1663,19"));
        assert_eq!(param(&params, "developer").as_deref(), Some("Valve"));
        assert_eq!(param(&params, "publisher"), None);
        assert_eq!(param(&params, "deck_compatibility").as_deref(), Some("3,2"));
        assert_eq!(param(&params, "start").as_deref(), Some("96"));
        assert_eq!(param(&params, "cc").as_deref(), Some("PH"));

        let plain = search_params(&json!({ "title": "", "sortBy": "popularity" }), 48, 0, "US");
        assert!(["term", "sort_by", "tags", "developer", "deck_compatibility"].iter().all(|name| param(&plain, name).is_none()));
    }

    #[test]
    fn lists_become_steam_filters() {
        let of = |list: &str, sort: &str| search_params(&json!({ "list": list, "sortBy": sort }), 48, 0, "US");
        assert_eq!(param(&of("specials", "popularity"), "specials").as_deref(), Some("1"));
        assert_eq!(param(&of("topSellers", "popularity"), "filter").as_deref(), Some("topsellers"));
        assert_eq!(param(&of("topSellers", "popularity"), "sort_by"), None);
        assert_eq!(param(&of("newReleases", "popularity"), "sort_by").as_deref(), Some("Released_DESC"));
        assert_eq!(param(&of("newReleases", "reviewScore"), "sort_by").as_deref(), Some("Reviews_DESC"));
        assert_eq!(param(&of("comingSoon", "popularity"), "filter").as_deref(), Some("popularcomingsoon"));
    }

    #[test]
    fn rows_become_results() {
        let html = r#"
            <a href="https://store.steampowered.com/app/70/" data-ds-appid="70" data-ds-tagids="[1663,19,21,9,122]" class="search_result_row">
              <div><span class="title">Tom &amp; Jerry&#39;s</span></div></a>
            <a href="x" data-ds-appid="71" data-ds-tagids="[19]"><span class="title"> </span></a>
            <a href="y" data-ds-bundleid="5"><span class="title">Bundle</span></a>
            <a href="z" data-ds-appid="72"><span class="title">No tags</span></a>"#;
        let rows = parse_rows(html);
        assert_eq!(rows.iter().map(|r| r.app_id.as_str()).collect::<Vec<_>>(), ["70", "72"], "blank titles and bundles are dropped");
        assert_eq!(rows[0].title, "Tom & Jerry's");

        let result = edge(&rows[0], &json!({ "headerImage": "h.jpg", "developers": ["Valve"] }));
        assert_eq!(result["id"], "steam:70");
        assert_eq!(result["genres"], json!(["Action", "Adventure", "Strategy"]));
        assert_eq!(result["developers"], json!(["Valve"]));
        assert_eq!(result["publishers"], json!([]), "an entry cached before publishers existed");
        assert_eq!(edge(&rows[1], &Value::Null)["libraryImageUrl"], Value::Null);
    }

    #[test]
    fn acclaimed_needs_both_score_and_reviews() {
        let row = |text: &str| is_acclaimed(&format!("data-tooltip-html=\"X&lt;br&gt;{text} user reviews for this game are positive.\""));
        assert!(row("96% of the 456,975"));
        assert!(row("95% of the 500"));
        assert!(!row("94% of the 441,361"));
        assert!(!row("100% of the 499"));
        assert!(!is_acclaimed("no reviews yet"));
    }

    #[test]
    fn genres_keep_their_order_and_fall_back_to_english() {
        let lists = tag_lists(&json!([{ "tagid": 21, "name": "Abenteuer" }, { "tagid": 1663, "name": "FPS" }]));
        assert_eq!(lists["tags"]["FPS"], 1663);
        assert_eq!(lists["genres"][0], "Action");
        assert_eq!(lists["genres"][1], "Abenteuer");
        assert_eq!(lists["genres"].as_array().unwrap().len(), GENRES.len());
    }

    #[test]
    fn search_cache_expires_and_stays_small() {
        let mut cache = SearchCache::default();
        let now = Instant::now();
        let row = Row { app_id: "70".into(), title: "Half-Life".into(), tags: vec![], acclaimed: false };
        cache.put("a".into(), vec![row.clone()], 9, now);
        assert_eq!(cache.get("a", now), Some((vec![row], 9)));
        assert_eq!(cache.get("b", now), None);
        assert_eq!(cache.get("a", now + SEARCH_TTL), None);
        for i in 0..SEARCH_CACHE_MAX * 2 {
            cache.put(i.to_string(), vec![], 0, now);
        }
        assert!(cache.0.len() <= SEARCH_CACHE_MAX);
    }

    #[test]
    fn reads_gzip_nobody_asked_for() {
        use std::io::Write;
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(br#"{"total_count":2}"#).unwrap();
        assert_eq!(decode_body(&gz.finish().unwrap()).unwrap()["total_count"], 2);
        assert_eq!(decode_body(br#"{"total_count":3}"#).unwrap()["total_count"], 3);
    }

    /// Asks the live store: `cargo test steam_catalogue -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn live_search() {
        let dir = std::env::temp_dir().join(format!("chimaera-catalogue-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("t.db")).unwrap();
        for sort in ["popularity", "releaseDate", "reviewScore", "alphabetical"] {
            let page = search(&store, &json!({ "sortBy": sort, "take": 5, "skip": 0 })).await.unwrap();
            println!("{sort}: {} of {}", page["edges"], page["count"]);
            assert_eq!(page["edges"].as_array().unwrap().len(), 5);
            let started = Instant::now();
            search(&store, &json!({ "sortBy": sort, "take": 5, "skip": 0 })).await.unwrap();
            println!("again: {:?}", started.elapsed());
        }
        for list in ["specials", "topSellers", "newReleases", "comingSoon"] {
            let page = search(&store, &json!({ "list": list, "pcSpecs": "recommended", "take": 10, "skip": 0 })).await.unwrap();
            let titles: Vec<&Value> = page["edges"].as_array().unwrap().iter().map(|e| &e["title"]).collect();
            println!("{list}: {titles:?} of {} on {}", page["count"], page["pc"]);
            assert_eq!(page["pc"]["unchecked"], 0);
        }
        println!("{}", tags("de").await.unwrap()["genres"]);
    }
}
