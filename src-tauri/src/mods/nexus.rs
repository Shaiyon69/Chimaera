//! Nexus Mods: the personal API key, the public GraphQL API (games, search, files, requirements)
//! and the v1 REST calls that need the key. Spec: `.scratch/nexus-mods/spec.md`.

#[cfg(mobile)]
use crate::mobile_shim::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

const GRAPHQL: &str = "https://api.nexusmods.com/v2/graphql";
const V1: &str = "https://api.nexusmods.com/v1";
const KEYRING_SERVICE: &str = "chimaera";
const KEYRING_ACCOUNT: &str = "nexus-api-key";
const GAMES_TTL: Duration = Duration::from_secs(24 * 3600);

/// Last daily allowance Nexus reported; -1 until a keyed call answers.
static DAILY_REMAINING: AtomicI64 = AtomicI64::new(-1);

/// One client, so requests reuse the HTTPS connection instead of a new handshake each.
fn client() -> Result<reqwest::Client, String> {
    static CLIENT: std::sync::LazyLock<Result<reqwest::Client, String>> =
        std::sync::LazyLock::new(|| reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string()));
    CLIENT.clone()
}

/// Nexus asks every app to name itself on each request.
fn app_headers(request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    request.header("Application-Name", "Chimaera").header("Application-Version", env!("CARGO_PKG_VERSION"))
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).map_err(|e| e.to_string())
}

/// The saved key, or None when there is none or the keyring is unreachable.
pub fn api_key() -> Option<String> {
    entry().ok()?.get_password().ok().filter(|k| !k.trim().is_empty())
}

/// A keyed REST call; refused once Nexus reports the daily allowance is used up.
pub async fn v1_get(path: &str, key: &str) -> Result<Value, String> {
    if DAILY_REMAINING.load(Ordering::Relaxed) == 0 {
        return Err("Nexus daily API limit reached; try again tomorrow".into());
    }
    let response = app_headers(client()?.get(format!("{V1}{path}")).header("apikey", key)).send().await.map_err(|e| e.to_string())?;
    if let Some(left) = response.headers().get("x-rl-daily-remaining").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()) {
        DAILY_REMAINING.store(left, Ordering::Relaxed);
    }
    match response.status().as_u16() {
        401 => Err("Nexus rejected the API key".into()),
        429 => Err("Nexus API limit reached; try again later".into()),
        _ => response.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string()),
    }
}

fn account_of(user: &Value) -> Value {
    json!({
        "name": user["name"],
        "userId": user["user_id"],
        "isPremium": user["is_premium"].as_bool().unwrap_or(false),
        "dailyRemaining": DAILY_REMAINING.load(Ordering::Relaxed),
    })
}

/// `getNexusAccount`: null without a key.
pub async fn account() -> Result<Value, String> {
    let Some(key) = api_key() else { return Ok(Value::Null) };
    Ok(account_of(&v1_get("/users/validate.json", &key).await?))
}

/// `setNexusApiKey`: checked against Nexus before it is saved.
pub async fn set_api_key(key: &str) -> Result<Value, String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("That does not look like a Nexus API key".into());
    }
    let user = v1_get("/users/validate.json", key).await?;
    entry()?.set_password(key).map_err(|e| format!("Could not save the key in the system keyring: {e}"))?;
    Ok(account_of(&user))
}

/// `clearNexusApiKey`.
pub fn clear_api_key() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Public GraphQL; no key needed for games, mods, files and requirements.
pub async fn graphql(query: &str, variables: Value) -> Result<Value, String> {
    let body: Value = app_headers(client()?.post(GRAPHQL))
        .json(&json!({"query": query, "variables": variables}))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    if let Some(error) = body["errors"].get(0) {
        return Err(format!("Nexus: {}", error["message"].as_str().unwrap_or("query failed")));
    }
    Ok(body["data"].clone())
}

static GAMES: std::sync::Mutex<Option<Vec<Value>>> = std::sync::Mutex::new(None);
static GAMES_REFRESHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Nexus games with mods, refreshed daily. A stale copy answers at once and is refreshed in the
/// background: the full list is ~75 pages, too slow to wait on when opening the Mods page.
pub async fn games(cache_dir: &Path) -> Result<Vec<Value>, String> {
    let file = cache_dir.join("games.json");
    let memory = GAMES.lock().unwrap().clone();
    let cached = memory.or_else(|| {
        let list: Vec<Value> = serde_json::from_slice(&std::fs::read(&file).ok()?).ok()?;
        *GAMES.lock().unwrap() = Some(list.clone());
        Some(list)
    });
    let Some(list) = cached else { return refresh_games(cache_dir).await };
    let fresh = std::fs::metadata(&file).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age < GAMES_TTL));
    if !fresh && !GAMES_REFRESHING.swap(true, Ordering::SeqCst) {
        let dir = cache_dir.to_path_buf();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = refresh_games(&dir).await {
                eprintln!("[mods] Nexus games refresh failed, using the cached copy: {error}");
            }
            GAMES_REFRESHING.store(false, Ordering::SeqCst);
        });
    }
    Ok(list)
}

async fn refresh_games(cache_dir: &Path) -> Result<Vec<Value>, String> {
    let list = fetch_games().await?;
    let _ = std::fs::create_dir_all(cache_dir);
    let _ = std::fs::write(cache_dir.join("games.json"), serde_json::to_string(&list).unwrap_or_default());
    *GAMES.lock().unwrap() = Some(list.clone());
    Ok(list)
}

const GAMES_QUERY: &str = "query($count:Int,$offset:Int){ games(count:$count, offset:$offset){ totalCount nodes{ id domainName name modCount } } }";
/// Nexus serves at most 80 games per page (checked 2026-12-02).
const GAMES_PAGE: u64 = 80;

async fn games_page(offset: u64) -> Result<Value, String> {
    let data = graphql(GAMES_QUERY, json!({"count": GAMES_PAGE, "offset": offset})).await?;
    Ok(data["games"].clone())
}

/// About 75 pages, fetched 8 at a time; only games with mods are kept.
async fn fetch_games() -> Result<Vec<Value>, String> {
    let first = games_page(0).await?;
    let total = first["totalCount"].as_u64().unwrap_or(0);
    let mut pages = vec![first];
    let offsets: Vec<u64> = (1..total.div_ceil(GAMES_PAGE)).map(|i| i * GAMES_PAGE).collect();
    for batch in offsets.chunks(8) {
        let tasks: Vec<_> = batch.iter().map(|&o| tauri::async_runtime::spawn(games_page(o))).collect();
        for task in tasks {
            pages.push(task.await.map_err(|e| e.to_string())??);
        }
    }
    Ok(pages
        .iter()
        .flat_map(|p| p["nodes"].as_array().cloned().unwrap_or_default())
        .filter(|g| g["modCount"].as_u64().unwrap_or(0) > 0)
        .collect())
}

/// Domain names come from the renderer and go into queries and URLs.
pub fn valid_domain(domain: &str) -> bool {
    (1..=64).contains(&domain.len()) && domain.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}


fn page_url(domain: &str, mod_id: u64) -> String {
    format!("https://www.nexusmods.com/{domain}/mods/{mod_id}")
}

/// Panel ids for Nexus mods are `nexus-<modId>`, so they pass the Thunderstore id check too.
/// Extra files of one mod add a suffix (`nexus-<modId>-f<fileId>`, imports `nexus-<modId>-2`).
pub fn mod_id_of(id: &str) -> Option<u64> {
    id.strip_prefix("nexus-")?.split('-').next()?.parse().ok()
}

/// A Nexus mod in the panel's `ModSearchResult` shape, so the Thunderstore UI shows it unchanged.
fn panel_result(domain: &str, m: &Value) -> Value {
    let mod_id = m["modId"].as_u64().unwrap_or(0);
    json!({
        "fullName": format!("nexus-{mod_id}"),
        "owner": m["author"].as_str().or(m["uploader"]["name"].as_str()).unwrap_or_default(),
        "name": m["name"],
        "url": page_url(domain, mod_id),
        "version": m["version"].as_str().unwrap_or_default(),
        "description": m["summary"].as_str().unwrap_or_default(),
        "icon": m["thumbnailUrl"].as_str().or(m["pictureUrl"].as_str()).unwrap_or_default(),
        "downloads": m["downloads"].as_u64().unwrap_or(0),
        "rating": m["endorsements"].as_u64().unwrap_or(0),
        "categories": m["modCategory"]["name"].as_str().map_or(vec![], |c| vec![c]),
        "dependencies": [],
        "updated": m["updatedAt"],
        "created": m["createdAt"],
        "fileSize": Value::Null,
        "deprecated": false,
        "installed": false,
    })
}

const MOD_FIELDS: &str = "modId name summary version author thumbnailUrl pictureUrl endorsements downloads updatedAt createdAt modCategory{ name }";

/// `searchMods` for a Nexus game, with the panel's options `{query, sort, offset, limit}`.
pub async fn search(domain: &str, options: &Value) -> Result<Value, String> {
    if !valid_domain(domain) {
        return Err("bad game domain".into());
    }
    let text = options["query"].as_str().map(str::trim).filter(|t| !t.is_empty());
    // Panel sorts mapped onto Nexus's ModsSort fields. Nexus's own relevance ranks poorly (a search
    // for "tweakxl" did not put TweakXL in the top 3), so relevance means most endorsed among matches.
    let sort = match options["sort"].as_str().unwrap_or("relevance") {
        "downloads" => "downloads",
        "updated" => "updatedAt",
        "created" => "createdAt",
        "name" => "name",
        _ => "endorsements",
    };
    let direction = if sort == "name" { "ASC" } else { "DESC" };
    let mut filter = json!({"gameDomainName": [{"value": domain}]});
    if let Some(text) = text {
        filter["name"] = json!([{"value": text, "op": "WILDCARD"}]);
    }
    let count = options["limit"].as_u64().unwrap_or(20).clamp(1, 50);
    let offset = options["offset"].as_u64().unwrap_or(0);
    let query = format!("query($f:ModsFilter,$s:[ModsSort!],$c:Int,$o:Int){{ mods(filter:$f, sort:$s, count:$c, offset:$o){{ totalCount nodes{{ {MOD_FIELDS} }} }} }}");
    let data = graphql(&query, json!({"f": filter, "s": [{sort: {"direction": direction}}], "c": count, "o": offset})).await?;
    let results: Vec<Value> = data["mods"]["nodes"].as_array().into_iter().flatten().map(|m| panel_result(domain, m)).collect();
    Ok(json!({"results": results, "total": data["mods"]["totalCount"], "categories": []}))
}

/// `getModDetails` for a Nexus mod: the panel's `ModDetails` shape, description as safe HTML,
/// and the Nexus mods it needs as dependencies.
pub async fn details(game_id: u64, domain: &str, mod_id: u64) -> Result<Value, String> {
    let query = format!("query($g:ID!,$m:ID!){{ mod(gameId:$g, modId:$m){{ {MOD_FIELDS} description uploader{{ name }} }} }}");
    let data = graphql(&query, json!({"g": game_id, "m": mod_id})).await?;
    let m = &data["mod"];
    if m.is_null() {
        return Err("Not on Nexus Mods".into());
    }
    let mut result = panel_result(domain, m);
    let needs = requirements(game_id, mod_id).await.unwrap_or_else(|e| {
        eprintln!("[mods] Nexus requirements for {mod_id}: {e}");
        Value::Array(vec![])
    });
    result["dependencies"] = needs.as_array().into_iter().flatten().filter_map(|r| r["modName"].as_str().map(str::to_string)).collect::<Vec<_>>().into();
    result["readme"] = m["description"].as_str().map_or(Value::Null, |d| Value::String(bbcode_to_safe_html(d)));
    result["installedVersion"] = Value::Null;
    Ok(result)
}

/// Thumbnail URL per mod id, for mods installed without one (imported from the Nexus app).
pub async fn thumbnails(domain: &str, mod_ids: &[u64]) -> Result<HashMap<u64, String>, String> {
    // Pages default to 20 nodes; ask for the whole chunk.
    let query = "query($ids:[CompositeDomainWithIdInput!]!){ legacyModsByDomain(ids:$ids, count:50){ nodes{ modId thumbnailUrl pictureUrl } } }";
    let mut found = HashMap::new();
    for chunk in mod_ids.chunks(50) {
        let ids: Vec<Value> = chunk.iter().map(|id| json!({"gameDomain": domain, "modId": id})).collect();
        let data = graphql(query, json!({"ids": ids})).await?;
        for m in data["legacyModsByDomain"]["nodes"].as_array().into_iter().flatten() {
            if let (Some(id), Some(url)) = (m["modId"].as_u64(), m["thumbnailUrl"].as_str().or(m["pictureUrl"].as_str())) {
                found.insert(id, url.to_string());
            }
        }
    }
    Ok(found)
}

/// The Nexus mods this one needs, `{modId, modName, gameId}`.
pub async fn requirements(game_id: u64, mod_id: u64) -> Result<Value, String> {
    let query = "query($g:ID!,$m:ID!){ mod(gameId:$g, modId:$m){ modRequirements{ nexusRequirements{ nodes{ modId modName gameId notes } } } } }";
    let data = graphql(query, json!({"g": game_id, "m": mod_id})).await?;
    Ok(data["mod"]["modRequirements"]["nexusRequirements"]["nodes"].as_array().cloned().map_or(Value::Array(vec![]), Value::Array))
}

/// Requirements of many mods, cached a day in `cache_file` (`{modId: {at, needs}}`), 8 requests at a time.
pub async fn requirements_cached(cache_file: &Path, game_id: u64, mod_ids: &[u64]) -> HashMap<u64, Vec<Value>> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let mut cache: serde_json::Map<String, Value> = std::fs::read_to_string(cache_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let stale: Vec<u64> = mod_ids.iter().copied().filter(|id| cache.get(&id.to_string()).and_then(|c| c["at"].as_u64()).is_none_or(|at| now.saturating_sub(at) > GAMES_TTL.as_secs())).collect();
    for batch in stale.chunks(8) {
        let tasks: Vec<_> = batch.iter().map(|&m| (m, tauri::async_runtime::spawn(requirements(game_id, m)))).collect();
        for (m, task) in tasks {
            match task.await {
                Ok(Ok(needs)) => {
                    cache.insert(m.to_string(), json!({"at": now, "needs": needs}));
                }
                Ok(Err(e)) => eprintln!("[mods] Nexus requirements for {m}: {e}"),
                Err(e) => eprintln!("[mods] Nexus requirements for {m}: {e}"),
            }
        }
    }
    if !stale.is_empty() {
        let _ = std::fs::write(cache_file, Value::Object(cache.clone()).to_string());
    }
    mod_ids.iter().map(|&m| (m, cache.get(&m.to_string()).and_then(|c| c["needs"].as_array().cloned()).unwrap_or_default())).collect()
}

/// Lowercase letters and digits only, `&` as "and"; marks like ™ drop out.
pub fn normalize(name: &str) -> String {
    name.to_lowercase().replace('&', "and").chars().filter(|c| c.is_alphanumeric()).collect()
}

/// Edition suffixes stores add to a title. Only tried after an exact match fails, because some
/// Nexus games are separate editions (Skyrim Special Edition).
const SUFFIXES: [&str; 12] = [
    "gameoftheyearedition",
    "goty",
    "gotyedition",
    "definitiveedition",
    "completeedition",
    "ultimateedition",
    "deluxeedition",
    "enhancededition",
    "specialedition",
    "anniversaryedition",
    "directorscut",
    "remastered",
];

/// `Sea of Stars: Sunset Edition` -> `Sea of Stars`: the last word before "Edition" goes too,
/// with the separator in front of it.
fn without_edition(title: &str) -> Option<&str> {
    let cut = title.len().checked_sub(" edition".len())?;
    let rest = title.get(..cut).filter(|_| title[cut..].eq_ignore_ascii_case(" edition"))?;
    let start = rest.trim_end().rfind(char::is_whitespace)?;
    Some(rest[..start].trim_end_matches([' ', ':', '-', '–']).trim()).filter(|t| !t.is_empty())
}

/// The Nexus game for a library title. Tries, in order: the title, the title without a trailing
/// "… Edition", and the subtitle after a colon (`The Elder Scrolls V: Skyrim Special Edition`);
/// each as is, then without an edition suffix. The part before a colon is never tried: that
/// would make `Half-Life 2: Deathmatch` match Half-Life 2.
pub fn match_game<'a>(games: &'a [Value], title: &str) -> Option<&'a Value> {
    match_indexed(&name_index(games), title)
}

/// Normalized name to game; the first of a name wins, as in a linear scan. Build it once when
/// matching many titles: normalizing ~6000 names per lookup made the Mods page take ~1 s.
pub fn name_index(games: &[Value]) -> HashMap<String, &Value> {
    let mut index = HashMap::with_capacity(games.len());
    for game in games {
        if let Some(name) = game["name"].as_str() {
            index.entry(normalize(name)).or_insert(game);
        }
    }
    index
}

/// `match_game` against a prebuilt `name_index`.
pub fn match_indexed<T: Copy>(index: &HashMap<String, T>, title: &str) -> Option<T> {
    let by_name = |n: &str| index.get(n).copied();
    let candidates = [Some(title), without_edition(title), title.split_once(':').map(|(_, sub)| sub)];
    candidates.into_iter().flatten().map(normalize).filter(|n| !n.is_empty()).find_map(|n| {
        by_name(&n).or_else(|| SUFFIXES.iter().find_map(|s| n.strip_suffix(s).filter(|t| !t.is_empty()).and_then(by_name)))
    })
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

/// Nexus sends a few entities already encoded; decode them once so escaping does not double them.
fn decode_entities(text: &str) -> String {
    text.replace("&nbsp;", " ").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

fn safe_url(url: &str) -> Option<String> {
    let url = url.trim().trim_matches(['"', '\'']);
    let lower = url.to_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://")).then(|| escape_html(url))
}

/// Nexus descriptions are BBCode with `<br />` line breaks. All raw HTML is escaped; only a fixed set
/// of tags becomes HTML, and links and images keep http(s) URLs only. Unknown tags (size, color,
/// font) are dropped and their text kept.
pub fn bbcode_to_safe_html(source: &str) -> String {
    // Nexus writes a source newline next to each `<br />`; only the `<br />` is a line break,
    // unless the text has no `<br>` at all.
    let has_br = source.contains("<br");
    let text = if has_br { source.replace(['\r', '\n'], "") } else { source.replace('\r', "") };
    let text = text.replace("<br />", "\n").replace("<br/>", "\n").replace("<br>", "\n");
    let text = decode_entities(&text);
    let lower = text.to_lowercase();
    let mut out = String::new();
    let mut plain = String::new();
    // What each open [size] must close with: big sizes become a styled span, small ones nothing.
    let mut sizes: Vec<&str> = Vec::new();
    let mut i = 0;
    let flush = |plain: &mut String, out: &mut String| {
        out.push_str(&escape_html(plain).replace('\n', "<br>"));
        plain.clear();
    };
    while i < text.len() {
        let Some(rel) = text[i..].find('[') else {
            plain.push_str(&text[i..]);
            break;
        };
        plain.push_str(&text[i..i + rel]);
        i += rel;
        let Some(end) = text[i..].find(']').filter(|e| *e <= 300).map(|e| i + e) else {
            plain.push('[');
            i += 1;
            continue;
        };
        let inner = &text[i + 1..end];
        let (closing, body) = inner.strip_prefix('/').map_or((false, inner), |b| (true, b));
        let (name, arg) = body.split_once('=').map_or((body, None), |(n, a)| (n, Some(a)));
        let name = name.trim().to_lowercase();
        // Tags whose content is a URL or id: read up to the closing tag.
        let content_until = |tag: &str| -> Option<(String, usize)> {
            let close = format!("[/{tag}]");
            let at = lower[end + 1..].find(&close)? + end + 1;
            Some((text[end + 1..at].to_string(), at + close.len()))
        };
        let html: Option<String> = match (closing, name.as_str()) {
            (false, "b") => Some("<strong>".into()),
            (true, "b") => Some("</strong>".into()),
            (false, "i") => Some("<em>".into()),
            (true, "i") => Some("</em>".into()),
            (false, "u") => Some("<u>".into()),
            (true, "u") => Some("</u>".into()),
            (false, "s") => Some("<s>".into()),
            (true, "s") => Some("</s>".into()),
            (false, "center") => Some("<div class=\"nexus-center\">".into()),
            (true, "center") => Some("</div>".into()),
            (false, "quote") => Some("<blockquote>".into()),
            (true, "quote") => Some("</blockquote>".into()),
            (false, "code") => Some("<pre><code>".into()),
            (true, "code") => Some("</code></pre>".into()),
            (false, "spoiler") => Some("<details><summary>Spoiler</summary>".into()),
            (true, "spoiler") => Some("</details>".into()),
            (false, "heading") => Some("<h3>".into()),
            (true, "heading") => Some("</h3>".into()),
            (false, "list") => Some(if arg.is_some() { "<ol>" } else { "<ul>" }.into()),
            (true, "list") => Some("</ul>".into()),
            (false, "*") => Some("<li>".into()),
            (false, "line" | "hr") => Some("<hr>".into()),
            (false, "url") => match arg.and_then(safe_url) {
                Some(href) => Some(format!("<a href=\"{href}\">")),
                None => match content_until("url") {
                    Some((inside, next)) => {
                        flush(&mut plain, &mut out);
                        match safe_url(&inside) {
                            Some(href) => out.push_str(&format!("<a href=\"{href}\">{href}</a>")),
                            None => out.push_str(&escape_html(&inside)),
                        }
                        i = next;
                        continue;
                    }
                    None => Some(String::new()),
                },
            },
            (true, "url") => Some("</a>".into()),
            (false, "img") => {
                if let Some((inside, next)) = content_until("img") {
                    flush(&mut plain, &mut out);
                    if let Some(src) = safe_url(&inside) {
                        out.push_str(&format!("<img src=\"{src}\" alt=\"\">"));
                    }
                    i = next;
                    continue;
                }
                Some(String::new())
            }
            (false, "youtube") => {
                if let Some((inside, next)) = content_until("youtube") {
                    flush(&mut plain, &mut out);
                    let id: String = inside.trim().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
                    if !id.is_empty() {
                        out.push_str(&format!("<a href=\"https://www.youtube.com/watch?v={id}\">YouTube video</a>"));
                    }
                    i = next;
                    continue;
                }
                Some(String::new())
            }
            (false, "size") => {
                let level = arg.and_then(|a| a.trim().trim_matches('"').parse::<u8>().ok()).unwrap_or(0);
                sizes.push(if level >= 4 { "</span>" } else { "" });
                Some(if level >= 4 { format!("<span class=\"nexus-size-{}\">", level.min(6)) } else { String::new() })
            }
            (true, "size") => Some(sizes.pop().unwrap_or("").to_string()),
            (_, "color" | "font" | "style" | "align" | "left" | "right" | "justify" | "indent" | "sup" | "sub" | "img=" | "email") => Some(String::new()),
            _ => None,
        };
        match html {
            Some(tag) => {
                flush(&mut plain, &mut out);
                out.push_str(&tag);
            }
            None => plain.push_str(&text[i..=end]),
        }
        i = end + 1;
    }
    flush(&mut plain, &mut out);
    for close in sizes.into_iter().rev() {
        out.push_str(close);
    }
    paragraphs(&out)
}

/// Opening or closing tags that already break the line; breaks next to them are dropped.
const BLOCK_TAGS: [&str; 18] = [
    "<div class=\"nexus-center\">", "</div>", "<h3>", "</h3>", "<hr>", "<ul>", "</ul>", "<ol>", "<li>", "<blockquote>", "</blockquote>",
    "<pre><code>", "</code></pre>", "<details><summary>Spoiler</summary>", "</details>", "<img ", "</ol>", "</li>",
];

/// Blank lines (two or more breaks) become paragraphs; breaks touching a block tag go.
fn paragraphs(html: &str) -> String {
    let mut text = html.replace("<br>", "\n");
    for tag in BLOCK_TAGS {
        let mut cleaned = String::new();
        for (index, part) in text.split(tag).enumerate() {
            if index > 0 {
                cleaned = cleaned.trim_end_matches(['\n', ' ']).to_string();
                cleaned.push_str(tag);
                let rest = part.trim_start_matches(['\n', ' ']);
                // A blank line after a closed block still starts a new paragraph.
                let closes = tag.starts_with("</") || tag == "<hr>";
                if closes && part[..part.len() - rest.len()].contains('\n') {
                    cleaned.push_str("\n\n");
                }
                cleaned.push_str(rest);
            } else {
                cleaned.push_str(part);
            }
        }
        text = cleaned;
    }
    text.split("\n\n")
        .map(|p| p.trim_matches('\n').trim())
        .filter(|p| !p.is_empty())
        .map(|p| format!("<div class=\"nexus-p\">{}</div>", p.replace('\n', "<br>")))
        .collect()
}

/// The id after `mods` in a Nexus page or `nxm://` link.
fn page_mod_id(url: &tauri::Url) -> Option<u64> {
    url.path().split('/').skip_while(|part| *part != "mods").nth(1)?.parse().ok()
}

const BROWSER_LABEL: &str = "nexus-browser";

/// `openNexusPage`: nexusmods.com in Chimaera's own window, with its own cookies so the Nexus login
/// stays. The page gets no Chimaera IPC (the label is not in any capability). "Mod Manager Download"
/// links (`nxm://`) are caught here instead of going to the system.
pub fn open_browser(app: &tauri::AppHandle, url: &str) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    use crate::data_location::DataDir;
    let target: tauri::Url = url.parse().map_err(|_| "bad url".to_string())?;
    if target.scheme() != "https" || !target.host_str().is_some_and(|h| h == "nexusmods.com" || h.ends_with(".nexusmods.com")) {
        return Err("Only nexusmods.com pages open here".into());
    }
    if let Some(window) = app.get_webview_window(BROWSER_LABEL) {
        window.navigate(target).map_err(|e| e.to_string())?;
        let _ = window.unminimize();
        return window.set_focus().map_err(|e| e.to_string());
    }
    let dir = app.path().chimaera_data_dir().map_err(|e| e.to_string())?.join("nexus-webview");
    let handle = app.clone();
    WebviewWindowBuilder::new(app, BROWSER_LABEL, WebviewUrl::External(target))
        .title("Nexus Mods")
        .inner_size(1180.0, 860.0)
        .data_directory(dir)
        .on_navigation(move |next| {
            if next.scheme() == "nxm" {
                eprintln!("[mods] Nexus download link caught: {}", next.path());
                let (app, link) = (handle.clone(), next.clone());
                tauri::async_runtime::spawn(async move {
                    if !super::install_nxm(app.clone(), link.to_string()).await {
                        return;
                    }
                    // Stays open when the user has moved on to another mod meanwhile.
                    if let Some(window) = app.get_webview_window(BROWSER_LABEL) {
                        if window.url().is_ok_and(|page| page_mod_id(&page) == page_mod_id(&link)) {
                            let _ = window.close();
                        }
                    }
                });
                return false;
            }
            matches!(next.scheme(), "https" | "about" | "blob" | "data")
        })
        .build()
        .map(|_| ())
        .map_err(|e| format!("Nexus window: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_games() -> Vec<Value> {
        ["Cyberpunk 2077", "Stardew Valley", "Skyrim Special Edition", "Skyrim", "The Witcher 3", "Baldur's Gate 3", "Ratchet & Clank: Rift Apart", "Sea of Stars", "Spiritfarer", "Faster Than Light", "Half-Life 2"]
            .iter()
            .map(|n| json!({"name": n}))
            .collect()
    }

    #[test]
    fn matches_library_titles_to_nexus_games() {
        let list = sample_games();
        let hit = |t: &str| match_game(&list, t).and_then(|g| g["name"].as_str()).map(str::to_string);
        assert_eq!(hit("Cyberpunk 2077").as_deref(), Some("Cyberpunk 2077"));
        assert_eq!(hit("Stardew Valley™").as_deref(), Some("Stardew Valley"));
        assert_eq!(hit("Baldur’s Gate 3").as_deref(), Some("Baldur's Gate 3"));
        assert_eq!(hit("Ratchet and Clank: Rift Apart").as_deref(), Some("Ratchet & Clank: Rift Apart"));
        assert_eq!(hit("The Witcher 3 - Game of the Year Edition").as_deref(), Some("The Witcher 3"));
        // An edition that is its own Nexus game stays itself.
        assert_eq!(hit("The Elder Scrolls V: Skyrim Special Edition").as_deref(), Some("Skyrim Special Edition"));
        assert_eq!(hit("Sea of Stars: Sunset Edition").as_deref(), Some("Sea of Stars"));
        assert_eq!(hit("Spiritfarer®: Farewell Edition").as_deref(), Some("Spiritfarer"));
        assert_eq!(hit("FTL: Faster Than Light").as_deref(), Some("Faster Than Light"));
        assert_eq!(hit("Half-Life 2: Deathmatch"), None);
        assert_eq!(hit("Edition"), None);
        assert_eq!(hit("Skyrim Special Edition").as_deref(), Some("Skyrim Special Edition"));
        assert_eq!(hit("Some Unknown Game"), None);
        assert_eq!(hit("™"), None);
    }

    #[test]
    fn reads_the_mod_id_of_pages_and_links() {
        let id = |url: &str| page_mod_id(&url.parse().unwrap());
        assert_eq!(id("nxm://moonsweepers/mods/35/files/90?key=a&expires=1"), Some(35));
        assert_eq!(id("https://www.nexusmods.com/moonsweepers/mods/35?tab=files&file_id=90"), Some(35));
        assert_eq!(id("https://www.nexusmods.com/moonsweepers/mods/"), None);
        assert_eq!(id("https://www.nexusmods.com/games/moonsweepers"), None);
    }

    #[test]
    fn turns_bbcode_into_safe_html() {
        let html = bbcode_to_safe_html("[b][color=#f3e500][size=5]TWEAK-XL[/size][/color][/b]\n<br />Hi <script>x</script> &amp; [url=https://a.com/x?a=1&b=2]link[/url] [url]https://b.com[/url] [url=javascript:alert(1)]bad[/url] [img]https://c.com/i.png[/img] [img]javascript:x[/img] [list][*]one[*]two[/list] [unknown]keep[/unknown] [b unclosed");
        // The source newline beside `<br />` is not a second break.
        assert!(html.starts_with("<div class=\"nexus-p\"><strong><span class=\"nexus-size-5\">TWEAK-XL</span></strong><br>Hi &lt;script&gt;x&lt;/script&gt; &amp; "), "{html}");
        assert!(html.contains("<a href=\"https://a.com/x?a=1&amp;b=2\">link</a>"), "{html}");
        assert!(html.contains("<a href=\"https://b.com\">https://b.com</a>"), "{html}");
        assert!(!html.contains("javascript"), "{html}");
        assert!(html.contains("<img src=\"https://c.com/i.png\" alt=\"\">"), "{html}");
        assert!(html.contains("<ul><li>one<li>two</ul>"), "{html}");
        assert!(html.contains("[unknown]keep[/unknown]"), "{html}");
        assert!(html.ends_with("[b unclosed</div>"), "{html}");
        // Breaks next to blocks go; centered text stays centered.
        assert_eq!(bbcode_to_safe_html("[center]\n<br />Title\n<br />[/center]\n<br />\n<br />Body"), "<div class=\"nexus-p\"><div class=\"nexus-center\">Title</div></div><div class=\"nexus-p\">Body</div>");
        assert_eq!(mod_id_of("nexus-4197"), Some(4197));
        assert_eq!(mod_id_of("nexus-4197-f9001"), Some(4197));
        assert_eq!(mod_id_of("owner-name"), None);
    }

    /// Live, public API only (no key): `cargo test --lib mods::nexus -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn live_public_api() {
        let found = search("cyberpunk2077", &json!({"query": "tweakxl", "limit": 3, "sort": "relevance"})).await.unwrap();
        println!("search: {} total, first {}", found["total"], found["results"][0]["name"]);
        assert!(found["results"].as_array().is_some_and(|r| r.iter().any(|m| m["fullName"] == "nexus-4197")));
        let info = details(3333, "cyberpunk2077", 4197).await.unwrap();
        println!("details: deps {}, readme {}", info["dependencies"], info["readme"].as_str().unwrap_or_default().chars().take(900).collect::<String>());
        assert!(info["readme"].as_str().is_some_and(|r| r.contains("<strong>")));
        let needs = requirements(3333, 4197).await.unwrap();
        println!("requirements: {needs}");
        assert!(needs.as_array().is_some_and(|n| n.iter().any(|r| r["modName"] == "RED4ext")));
        let dir = std::env::temp_dir().join(format!("chimaera-nexus-games-{}", uuid::Uuid::new_v4()));
        let started = std::time::Instant::now();
        let list = games(&dir).await.unwrap();
        println!("games with mods: {} in {:?}", list.len(), started.elapsed());
        assert!(match_game(&list, "Cyberpunk 2077").is_some_and(|g| g["domainName"] == "cyberpunk2077"));
        assert!(match_game(&list, "Stardew Valley").is_some_and(|g| g["domainName"] == "stardewvalley"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
