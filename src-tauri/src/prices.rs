//! Steam prices, the featured store rows, the wishlist and the discount checker
//! (`.scratch/store-prices`). Prices come from Steam's own store API; SteamDB is never scraped.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use crate::games::game_key;
use crate::library::now_ms;
use crate::store::Store;

const ITEMS_URL: &str = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/";
const FEATURED_URL: &str = "https://store.steampowered.com/api/featuredcategories";
const ASSET_BASE: &str = "https://shared.akamai.steamstatic.com/store_item_assets/";
/// GetItems answered 200 ids in one call (checked 2026-12-21); 100 keeps the URL short.
const BATCH: usize = 100;
const PRICE_TTL_MS: u64 = 6 * 60 * 60 * 1000;
/// Without a price: a game may go on sale any moment, so ask again soon.
const NO_PRICE_TTL_MS: u64 = 30 * 60 * 1000;
const FEATURED_TTL_MS: u64 = 60 * 60 * 1000;
pub const CHECK_EVERY_MS: u64 = 6 * 60 * 60 * 1000;
/// More discounts than this in one check become one summary toast (each still gets an in-app entry).
const TOAST_LIMIT: usize = 3;
/// GetItems `type`: 0 is a game. Hardware (10), soundtracks and the rest stay out of the featured rows.
const KIND_GAME: u64 = 0;

const PRICES: &str = "gamePrices";
const FEATURED: &str = "featuredCategories";
const WISHLIST: &str = "wishlist";
const NOTIFIED: &str = "discountNotified";
const CHECKED_AT: &str = "discountCheckAt";

/// One client for every Steam store call: a kept-open connection saves the TLS handshake.
pub fn client() -> &'static reqwest::Client {
    static CLIENT: std::sync::LazyLock<reqwest::Client> =
        std::sync::LazyLock::new(|| reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().unwrap_or_default());
    &CLIENT
}

fn is_app_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 10 && id.bytes().all(|b| b.is_ascii_digit())
}

fn country(value: &Value) -> Option<String> {
    value.as_str().filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_alphabetic())).map(str::to_ascii_uppercase)
}

/// The store region: the `priceRegion` setting, then the linked Steam account's country, then US.
pub fn region(store: &Store) -> String {
    let account = store.get("", "steamAccount").unwrap_or(Value::Null);
    let preferences = store.get("", "userPreferences").unwrap_or(Value::Null);
    country(&preferences["priceRegion"]).or_else(|| country(&account["countryCode"])).unwrap_or_else(|| "US".into())
}

// ---- Prices ----

fn cents(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

/// The option Steam sells the game with. A game sold only inside a package (Half-Life 2: Deathmatch)
/// has no best option, so its cheapest package stands in, as on its store page.
fn purchase_option(item: &Value) -> &Value {
    if item["best_purchase_option"].is_object() {
        return &item["best_purchase_option"];
    }
    item["purchase_options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|o| o["package_group"] == "default" && cents(&o["final_price_in_cents"]).is_some())
        .min_by_key(|o| cents(&o["final_price_in_cents"]))
        .unwrap_or(&Value::Null)
}

/// One GetItems store item as a price entry: title, kind, art, makers, and `price` (null when free or unsold).
fn item_entry(item: &Value) -> Option<(String, Value)> {
    let app_id = item["appid"].as_u64().filter(|id| *id > 0)?.to_string();
    let asset = |name: &str| {
        let (format, file) = item["assets"]["asset_url_format"].as_str().zip(item["assets"][name].as_str())?;
        Some(format!("{ASSET_BASE}{}", format.replace("${FILENAME}", file)))
    };
    let info = &item["basic_info"];
    let names = |field: &str| -> Vec<Value> { info[field].as_array().into_iter().flatten().map(|n| n["name"].clone()).filter(Value::is_string).collect() };
    let option = purchase_option(item);
    let price = match (cents(&option["original_price_in_cents"]), cents(&option["final_price_in_cents"])) {
        (initial, Some(final_cents)) => {
            let ends = option["active_discounts"].as_array().into_iter().flatten().filter_map(|d| d["discount_end_date"].as_u64()).max();
            json!({
                "initial": initial.unwrap_or(final_cents),
                "final": final_cents,
                "discountPercent": option["discount_pct"].as_u64().unwrap_or(0),
                "formattedInitial": option["formatted_original_price"].as_str().or(option["formatted_final_price"].as_str()),
                "formattedFinal": option["formatted_final_price"],
                "saleEndsAt": ends.map(|s| s * 1000),
            })
        }
        _ => Value::Null,
    };
    let entry = json!({
        "objectId": app_id,
        "title": item["name"],
        "kind": item["type"].as_u64().unwrap_or(KIND_GAME),
        "isFree": item["is_free"].as_bool().unwrap_or(false),
        "isComingSoon": item["is_coming_soon"].as_bool().unwrap_or(false),
        "headerImage": asset("header"),
        "heroImage": asset("library_hero"),
        "description": info["short_description"],
        "developers": names("developers"),
        "publishers": names("publishers"),
        "price": price,
    });
    Some((app_id, entry))
}

pub fn parse_items(payload: &Value) -> Vec<(String, Value)> {
    payload["response"]["store_items"].as_array().into_iter().flatten().filter_map(item_entry).collect()
}

fn is_fresh(entry: &Value, now: u64, ttl: u64) -> bool {
    entry["fetchedAt"].as_u64().is_some_and(|at| now.saturating_sub(at) < ttl)
}

fn price_ttl(entry: &Value) -> u64 {
    if entry["price"].is_null() && entry["isFree"] != true { NO_PRICE_TTL_MS } else { PRICE_TTL_MS }
}

async fn fetch_items(ids: &[String], region: &str) -> Result<Vec<(String, Value)>, String> {
    let input = json!({
        "ids": ids.iter().filter_map(|id| id.parse::<u64>().ok()).map(|appid| json!({ "appid": appid })).collect::<Vec<_>>(),
        "context": { "language": "english", "country_code": region },
        "data_request": { "include_assets": true, "include_all_purchase_options": true, "include_basic_info": true },
    });
    let response = client().get(ITEMS_URL).query(&[("input_json", input.to_string())]).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("steam store items: http {}", response.status().as_u16()));
    }
    Ok(parse_items(&response.json().await.map_err(|e| e.to_string())?))
}

/// `getGamePrices`: object id to price entry, from a 6 h cache keyed by region.
/// A failed fetch answers what the cache holds, stale or not.
pub async fn prices(store: &Store, object_ids: &[String]) -> Result<Value, String> {
    let region = region(store);
    let now = now_ms();
    let mut out = Map::new();
    let mut missing = Vec::new();
    for id in object_ids.iter().filter(|id| is_app_id(id)) {
        if out.contains_key(id) || missing.contains(id) {
            continue;
        }
        let cached = store.get(PRICES, &format!("{id}:{region}"))?;
        if is_fresh(&cached, now, price_ttl(&cached)) {
            out.insert(id.clone(), cached);
        } else {
            if cached.is_object() {
                out.insert(id.clone(), cached);
            }
            missing.push(id.clone());
        }
    }
    for batch in missing.chunks(BATCH) {
        let mut fetched = fetch_items(batch, &region).await;
        if fetched.is_err() {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            fetched = fetch_items(batch, &region).await;
        }
        match fetched {
            Ok(items) => {
                let found: HashMap<String, Value> = items.into_iter().collect();
                for id in batch {
                    // Unknown or delisted ids are cached too, so they are not asked for again for a while.
                    let mut entry = found.get(id).cloned().unwrap_or_else(|| json!({ "objectId": id, "price": null, "unavailable": true }));
                    entry["fetchedAt"] = json!(now);
                    entry["region"] = json!(region);
                    store.put(PRICES, &format!("{id}:{region}"), &entry)?;
                    out.insert(id.clone(), entry);
                }
            }
            Err(error) => eprintln!("[prices] {error}"),
        }
    }
    Ok(Value::Object(out))
}

// ---- Featured rows ----

const CATEGORIES: &[(&str, &str)] = &[("specials", "specials"), ("top_sellers", "topSellers"), ("new_releases", "newReleases"), ("coming_soon", "comingSoon")];

/// featuredcategories: each row's app ids in Steam's order, without repeats.
pub fn parse_featured(payload: &Value) -> Vec<(&'static str, Vec<String>)> {
    CATEGORIES
        .iter()
        .map(|(steam, ours)| {
            let mut seen = HashSet::new();
            let ids = payload[*steam]["items"].as_array().into_iter().flatten().filter_map(|i| i["id"].as_u64()).map(|id| id.to_string()).filter(|id| seen.insert(id.clone())).collect();
            (*ours, ids)
        })
        .collect()
}

/// `getFeaturedCategories`: Specials, Top Sellers, New Releases and Coming Soon as price entries,
/// games only, cached for 1 h per region.
pub async fn featured(store: &Store) -> Result<Value, String> {
    let region = region(store);
    let cached = store.get(FEATURED, &region)?;
    let rows = if is_fresh(&cached, now_ms(), FEATURED_TTL_MS) {
        cached["rows"].clone()
    } else {
        let fetched = async {
            let response = client().get(FEATURED_URL).query(&[("cc", region.as_str()), ("l", "english")]).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
            let rows = parse_featured(&response.json().await.map_err(|e| e.to_string())?);
            // Never cached: a rate-limited answer can be valid JSON with nothing in it.
            if rows.iter().all(|(_, ids)| ids.is_empty()) {
                return Err("steam featured: no rows".to_string());
            }
            Ok(rows)
        }
        .await;
        match fetched {
            Ok(rows) => {
                let rows: Map<String, Value> = rows.into_iter().map(|(name, ids)| (name.to_string(), json!(ids))).collect();
                store.put(FEATURED, &region, &json!({ "rows": rows, "fetchedAt": now_ms() }))?;
                Value::Object(rows)
            }
            Err(error) if cached.is_object() => {
                eprintln!("[prices] featured: {error}");
                cached["rows"].clone()
            }
            Err(error) => return Err(error),
        }
    };
    let all: Vec<String> = rows.as_object().into_iter().flatten().flat_map(|(_, ids)| ids.as_array().cloned().unwrap_or_default()).filter_map(|id| id.as_str().map(str::to_string)).collect();
    let entries = prices(store, &all).await?;
    let out: Map<String, Value> = CATEGORIES
        .iter()
        .map(|(_, name)| {
            let games = rows[*name].as_array().into_iter().flatten().filter_map(|id| entries.get(id.as_str()?)).filter(|e| e["kind"].as_u64() == Some(KIND_GAME) && e["title"].is_string()).cloned().collect();
            (name.to_string(), Value::Array(games))
        })
        .collect();
    Ok(Value::Object(out))
}

// ---- Wishlist ----

pub fn wishlist(store: &Store) -> Result<Value, String> {
    let mut all: Vec<Value> = store.entries(WISHLIST)?.into_iter().map(|(_, w)| w).collect();
    all.sort_by(|a, b| b["addedAt"].as_u64().cmp(&a["addedAt"].as_u64()));
    Ok(Value::Array(all))
}

pub fn add_to_wishlist(store: &Store, shop: &str, object_id: &str, title: Option<&str>) -> Result<(), String> {
    if shop.is_empty() || object_id.is_empty() {
        return Err("wishlist: shop and objectId are required".into());
    }
    let key = game_key(shop, object_id);
    if store.get(WISHLIST, &key)?.is_object() {
        return Ok(());
    }
    store.put(WISHLIST, &key, &json!({ "shop": shop, "objectId": object_id, "title": title, "source": "chimaera", "addedAt": now_ms() }))
}

// shortcut: removing a Steam-imported entry only removes it here; the next Steam sync brings it back
// while it stays on the Steam wishlist. Upgrade with IWishlistService/RemoveFromWishlist if that bothers users.
pub fn remove_from_wishlist(store: &Store, shop: &str, object_id: &str) -> Result<(), String> {
    store.del(WISHLIST, &game_key(shop, object_id))
}

/// IWishlistService/GetWishlist: (app id, date added in seconds).
pub fn parse_steam_wishlist(payload: &Value) -> Vec<(String, u64)> {
    payload["response"]["items"].as_array().into_iter().flatten().filter_map(|i| Some((i["appid"].as_u64()?.to_string(), i["date_added"].as_u64().unwrap_or(0)))).collect()
}

/// Replaces the Steam-imported rows with the Steam wishlist; Chimaera rows are never touched.
pub fn merge_steam_wishlist(store: &Store, items: &[(String, u64)]) -> Result<(), String> {
    let keep: HashSet<String> = items.iter().map(|(id, _)| game_key("steam", id)).collect();
    for (key, row) in store.entries(WISHLIST)? {
        if row["source"] == "steam" && !keep.contains(&key) {
            store.del(WISHLIST, &key)?;
        }
    }
    for (id, added) in items {
        let key = game_key("steam", id);
        let existing = store.get(WISHLIST, &key)?;
        if existing.is_object() {
            continue;
        }
        store.put(WISHLIST, &key, &json!({ "shop": "steam", "objectId": id, "title": null, "source": "steam", "addedAt": added * 1000 }))?;
    }
    Ok(())
}

// ---- Discount notifications ----

/// A sale notifies once: when it is new, when it ends at a different time (a new sale), or when it deepens.
pub fn should_notify(previous: &Value, price: &Value) -> bool {
    let discount = price["discountPercent"].as_u64().unwrap_or(0);
    if discount == 0 {
        return false;
    }
    previous.is_null() || previous["saleEndsAt"] != price["saleEndsAt"] || discount > previous["discountPercent"].as_u64().unwrap_or(0)
}

/// Cached prices can outlive their sale.
fn on_sale(price: &Value, now: u64) -> bool {
    price["discountPercent"].as_u64().unwrap_or(0) > 0 && price["saleEndsAt"].as_u64().is_none_or(|ends| ends > now)
}

fn preference_on(store: &Store, name: &str) -> bool {
    store.get("", "userPreferences").ok().and_then(|p| p[name].as_bool()).unwrap_or(true)
}

/// The Steam app ids to watch: the wishlist and/or owned (library) games, per the two settings.
fn watched(store: &Store) -> Result<Vec<String>, String> {
    let mut ids = Vec::new();
    if preference_on(store, "wishlistDiscountNotificationsEnabled") {
        ids.extend(store.entries(WISHLIST)?.into_iter().filter(|(_, w)| w["shop"] == "steam").filter_map(|(_, w)| w["objectId"].as_str().map(str::to_string)));
    }
    if preference_on(store, "ownedDiscountNotificationsEnabled") {
        ids.extend(
            store.entries("games")?.into_iter().map(|(_, g)| g).filter(|g| g["shop"] == "steam" && !g["isDeleted"].as_bool().unwrap_or(false)).filter_map(|g| g["objectId"].as_str().map(str::to_string)),
        );
    }
    let mut seen = HashSet::new();
    ids.retain(|id| seen.insert(id.clone()));
    Ok(ids)
}

async fn check_discounts(app: &AppHandle) -> Result<(), String> {
    let store = app.state::<Store>();
    let ids = watched(&store)?;
    let entries = prices(&store, &ids).await?;
    let mut fresh = Vec::new();
    for id in &ids {
        let Some(entry) = entries.get(id) else { continue };
        // Steam left it out of its answer, which says nothing about the sale.
        if entry["unavailable"] == true {
            continue;
        }
        let previous = store.get(NOTIFIED, id)?;
        if !on_sale(&entry["price"], now_ms()) {
            // The sale is over: the next one notifies again.
            if previous.is_object() {
                store.del(NOTIFIED, id)?;
            }
        } else if should_notify(&previous, &entry["price"]) {
            store.put(NOTIFIED, id, &json!({ "discountPercent": entry["price"]["discountPercent"], "saleEndsAt": entry["price"]["saleEndsAt"] }))?;
            fresh.push(entry.clone());
        }
    }
    let toast_each = fresh.len() <= TOAST_LIMIT;
    for entry in &fresh {
        let id = entry["objectId"].as_str().unwrap_or_default();
        let title = entry["title"].as_str().map(str::to_string).or_else(|| store.get("games", &game_key("steam", id)).ok()?["title"].as_str().map(str::to_string)).unwrap_or_else(|| id.to_string());
        let discount = entry["price"]["discountPercent"].as_u64().unwrap_or(0).to_string();
        let price = entry["price"]["formattedFinal"].as_str().unwrap_or_default();
        let heading = crate::i18n::t(&store, "notifications", "game_discounted", &[("title", &title)]);
        let body = crate::i18n::t(&store, "notifications", "game_discounted_body", &[("discount", &discount), ("price", price)]);
        if toast_each {
            crate::notifications::toast(app, &heading, &body);
        }
        if let Err(error) = crate::notifications::create(app, "GAME_DISCOUNTED", &heading, &body, entry["headerImage"].as_str(), Some(&format!("/game/steam/{id}"))) {
            eprintln!("[prices] could not store the discount notification: {error}");
        }
    }
    if !toast_each {
        let count = fresh.len().to_string();
        let heading = crate::i18n::t(&store, "notifications", "games_discounted", &[("count", &count)]);
        let body = crate::i18n::t(&store, "notifications", "games_discounted_body", &[]);
        crate::notifications::toast(app, &heading, &body);
    }
    // `prices` answers stale or partial data when Steam is unreachable; that check is not done.
    if any_stale(&ids, &entries, now_ms()) {
        return Err("some prices could not be refreshed".into());
    }
    store.put("", CHECKED_AT, &json!(now_ms()))
}

fn any_stale(ids: &[String], entries: &Value, now: u64) -> bool {
    ids.iter().any(|id| is_app_id(id) && !is_fresh(&entries[id.as_str()], now, PRICE_TTL_MS))
}

/// How long until the next check: none at startup when the last one is over 6 h old.
pub fn next_check_in(last: Option<u64>, now: u64) -> u64 {
    last.map_or(0, |at| CHECK_EVERY_MS.saturating_sub(now.saturating_sub(at)))
}

/// Checks watched games for discounts at startup when due, then every 6 h while the app runs.
pub fn spawn_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let last = app.state::<Store>().get("", CHECKED_AT).ok().and_then(|v| v.as_u64());
            tokio::time::sleep(std::time::Duration::from_millis(next_check_in(last, now_ms()))).await;
            if let Err(error) = check_discounts(&app).await {
                eprintln!("[prices] discount check failed: {error}");
                // Try again in an hour rather than spinning.
                let _ = app.state::<Store>().put("", CHECKED_AT, &json!(now_ms().saturating_sub(CHECK_EVERY_MS - 60 * 60 * 1000)));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        let dir = std::env::temp_dir().join(format!("chimaera-prices-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        Store::open(&dir.join("t.db")).unwrap()
    }

    fn fixture(name: &str) -> Value {
        let text = match name {
            "items" => include_str!("fixtures/steam_store_items.json"),
            _ => include_str!("fixtures/steam_featured_categories.json"),
        };
        serde_json::from_str(text).unwrap()
    }

    #[test]
    fn parses_discounted_free_and_unknown_items() {
        let items: HashMap<String, Value> = parse_items(&fixture("items")).into_iter().collect();
        assert_eq!(items.len(), 3, "the unknown id (appid 0) is dropped");
        let cyberpunk = &items["1091500"];
        assert_eq!(cyberpunk["title"], "Cyberpunk 2077");
        assert_eq!(cyberpunk["price"]["initial"], 259900);
        assert_eq!(cyberpunk["price"]["final"], 77970);
        assert_eq!(cyberpunk["price"]["discountPercent"], 70);
        assert_eq!(cyberpunk["price"]["saleEndsAt"], 1799085600u64 * 1000);
        assert!(cyberpunk["headerImage"].as_str().unwrap().starts_with("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1091500/"));
        let dota = &items["570"];
        assert_eq!(dota["isFree"], true);
        assert!(dota["price"].is_null());
    }

    #[test]
    fn featured_rows_keep_order_and_drop_repeats() {
        let rows: HashMap<&str, Vec<String>> = parse_featured(&fixture("featured")).into_iter().collect();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows["specials"], vec!["1245620", "1086940"]);
        // Steam lists the same hardware twice in Top Sellers.
        assert_eq!(rows["topSellers"], vec!["4165890"]);
    }

    #[test]
    fn freshness_and_next_check() {
        assert!(is_fresh(&json!({ "fetchedAt": 1000 }), 1000 + PRICE_TTL_MS - 1, PRICE_TTL_MS));
        assert!(!is_fresh(&json!({ "fetchedAt": 1000 }), 1000 + PRICE_TTL_MS, PRICE_TTL_MS));
        assert!(!is_fresh(&Value::Null, 0, PRICE_TTL_MS));
        assert_eq!(next_check_in(None, 5), 0);
        assert_eq!(next_check_in(Some(0), CHECK_EVERY_MS + 1), 0);
        assert_eq!(next_check_in(Some(1000), 1000 + 60_000), CHECK_EVERY_MS - 60_000);
    }

    #[test]
    fn a_check_with_stale_or_missing_prices_is_not_done() {
        let ids = ["10".to_string(), "custom".to_string()];
        assert!(any_stale(&ids, &json!({}), 0));
        assert!(any_stale(&ids, &json!({ "10": { "fetchedAt": 0 } }), PRICE_TTL_MS));
        assert!(!any_stale(&ids, &json!({ "10": { "fetchedAt": 1000 } }), 1001));
    }

    #[test]
    fn one_notification_per_sale() {
        let sale = json!({ "discountPercent": 50, "saleEndsAt": 10 });
        assert!(should_notify(&Value::Null, &sale));
        assert!(!should_notify(&sale, &sale), "the same sale never repeats");
        assert!(should_notify(&sale, &json!({ "discountPercent": 60, "saleEndsAt": 10 })), "a deeper discount notifies");
        assert!(!should_notify(&sale, &json!({ "discountPercent": 40, "saleEndsAt": 10 })));
        assert!(should_notify(&sale, &json!({ "discountPercent": 50, "saleEndsAt": 20 })), "a new sale notifies");
        assert!(!should_notify(&Value::Null, &json!({ "discountPercent": 0 })));
        assert!(!should_notify(&Value::Null, &Value::Null));
        assert!(on_sale(&sale, 9) && !on_sale(&sale, 10), "an ended sale is over");
        assert!(on_sale(&json!({ "discountPercent": 5, "saleEndsAt": null }), 10));
    }

    #[test]
    fn region_prefers_the_setting() {
        let s = store();
        assert_eq!(region(&s), "US");
        s.put("", "steamAccount", &json!({ "countryCode": "de" })).unwrap();
        assert_eq!(region(&s), "DE");
        s.put("", "userPreferences", &json!({ "priceRegion": "PH" })).unwrap();
        assert_eq!(region(&s), "PH");
        s.put("", "userPreferences", &json!({ "priceRegion": "nope" })).unwrap();
        assert_eq!(region(&s), "DE", "a malformed setting falls back");
    }

    #[test]
    fn package_only_games_use_the_cheapest_package() {
        let option = |cents: &str, group: &str| json!({ "final_price_in_cents": cents, "formatted_final_price": cents, "package_group": group });
        let item = json!({ "appid": 320, "purchase_options": [option("900", "default"), option("500", "default"), option("100", "sharkcards")] });
        assert_eq!(item_entry(&item).unwrap().1["price"]["final"], 500);
        assert!(item_entry(&json!({ "appid": 1 })).unwrap().1["price"].is_null());
    }

    #[test]
    fn games_without_a_price_are_asked_for_again_sooner() {
        assert_eq!(price_ttl(&json!({ "price": null, "isFree": false })), NO_PRICE_TTL_MS);
        assert_eq!(price_ttl(&json!({ "price": null, "isFree": true })), PRICE_TTL_MS);
        assert_eq!(price_ttl(&json!({ "price": { "final": 1 } })), PRICE_TTL_MS);
    }

    #[test]
    fn steam_wishlist_merge_keeps_chimaera_rows() {
        let s = store();
        add_to_wishlist(&s, "custom", "gog-1", Some("Little Nightmares II")).unwrap();
        add_to_wishlist(&s, "steam", "10", None).unwrap();
        merge_steam_wishlist(&s, &parse_steam_wishlist(&json!({ "response": { "items": [{ "appid": 20, "date_added": 5 }, { "appid": 30 }] } }))).unwrap();
        merge_steam_wishlist(&s, &[("20".into(), 5)]).unwrap();
        let keys: Vec<String> = s.entries(WISHLIST).unwrap().into_iter().map(|(k, _)| k).collect();
        assert_eq!(keys, vec!["custom:gog-1", "steam:10", "steam:20"], "30 left Steam; Chimaera's 10 stays");
        assert_eq!(s.get(WISHLIST, "steam:20").unwrap()["addedAt"], 5000);
        remove_from_wishlist(&s, "steam", "10").unwrap();
        assert_eq!(wishlist(&s).unwrap().as_array().unwrap().len(), 2);
        assert!(add_to_wishlist(&s, "", "1", None).is_err());
    }

    #[test]
    fn watched_follows_the_settings() {
        let s = store();
        add_to_wishlist(&s, "steam", "10", None).unwrap();
        add_to_wishlist(&s, "custom", "x", None).unwrap();
        s.put("games", "steam:10", &json!({ "shop": "steam", "objectId": "10" })).unwrap();
        s.put("games", "steam:20", &json!({ "shop": "steam", "objectId": "20" })).unwrap();
        s.put("games", "steam:30", &json!({ "shop": "steam", "objectId": "30", "isDeleted": true })).unwrap();
        assert_eq!(watched(&s).unwrap(), vec!["10", "20"]);
        s.put("", "userPreferences", &json!({ "ownedDiscountNotificationsEnabled": false })).unwrap();
        assert_eq!(watched(&s).unwrap(), vec!["10"]);
        s.put("", "userPreferences", &json!({ "ownedDiscountNotificationsEnabled": false, "wishlistDiscountNotificationsEnabled": false })).unwrap();
        assert!(watched(&s).unwrap().is_empty());
    }
}
