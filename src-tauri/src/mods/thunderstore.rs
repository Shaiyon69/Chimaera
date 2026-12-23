//! Thunderstore: the ecosystem schema (which games, where mods go) and each community's package index.

use flate2::read::GzDecoder;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, SystemTime};

pub const USER_AGENT: &str = concat!("Chimaera/", env!("CARGO_PKG_VERSION"), " mod manager (Shaiyon ecosystem)");
const SCHEMA_URL: &str = "https://thunderstore.io/api/experimental/schema/dev/latest/";
const SCHEMA_TTL: Duration = Duration::from_secs(24 * 3600);
const INDEX_TTL: Duration = Duration::from_secs(3600);

/// One client, so requests reuse the HTTPS connection instead of a new handshake each.
pub fn client() -> Result<reqwest::Client, String> {
    static CLIENT: LazyLock<Result<reqwest::Client, String>> =
        LazyLock::new(|| reqwest::Client::builder().user_agent(USER_AGENT).timeout(Duration::from_secs(300)).build().map_err(|e| e.to_string()));
    CLIENT.clone()
}

/// Where a game's mod files go, from one schema `installRules` entry.
#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub route: String,
    pub extensions: Vec<String>,
    /// `trackingMethod: "subdir"`: each package gets its own folder under the route.
    pub subdir: bool,
    pub default: bool,
}

/// A game Thunderstore can mod, matched by Steam app ID or, for other shops, by title.
#[derive(Clone, Debug, PartialEq)]
pub struct Game {
    pub community: String,
    pub name: String,
    pub package_index: String,
    pub rules: Vec<Rule>,
    /// (`owner-name`, root folder) of every BepInEx loader package; its root folder becomes the profile root.
    pub loaders: Vec<(String, String)>,
}

impl Game {
    pub fn loader_root(&self, package: &str) -> Option<&str> {
        self.loaders.iter().find(|(id, _)| id.eq_ignore_ascii_case(package)).map(|(_, root)| root.as_str())
    }
}

/// One playable r2modman entry of the schema, with the community it belongs to.
type SchemaGame<'a> = (&'a str, &'a Value);

/// Phase 1 only handles BepInEx games, and dedicated servers are not games.
fn playable(schema: &Value) -> impl Iterator<Item = SchemaGame<'_>> {
    let games = schema["games"].as_object().into_iter().flatten();
    games
        .flat_map(|(label, game)| game["r2modman"].as_array().into_iter().flatten().map(move |r2| (label.as_str(), r2)))
        .filter(|(_, r2)| r2["packageLoader"] == "bepinex" && r2["gameInstanceType"] != "server")
}

/// The schema game for this Steam app.
pub fn find_game(schema: &Value, steam_id: &str) -> Option<Game> {
    let found = playable(schema).find(|(_, r2)| r2["distributions"].as_array().into_iter().flatten().any(|d| d["platform"] == "steam" && d["identifier"] == steam_id))?;
    to_game(schema, found)
}

/// Normalized game name to schema game, for copies from other shops, which have no Steam app ID.
pub fn title_index(schema: &Value) -> HashMap<String, SchemaGame<'_>> {
    playable(schema).filter_map(|g| Some((super::nexus::normalize(g.1["meta"]["displayName"].as_str()?), g))).collect()
}

/// `find_game` for a copy without a Steam app ID, by title.
pub fn find_by_title(schema: &Value, index: &HashMap<String, SchemaGame<'_>>, title: &str) -> Option<Game> {
    to_game(schema, super::nexus::match_indexed(index, title)?)
}

fn to_game(schema: &Value, (label, r2): SchemaGame<'_>) -> Option<Game> {
    let loaders = schema["modloaderPackages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|l| l["loader"] == "bepinex")
        .filter_map(|l| Some((l["packageId"].as_str()?.to_string(), l["rootFolder"].as_str()?.to_string())))
        .collect();
    let rules = r2["installRules"]
        .as_array()?
        .iter()
        .filter_map(|r| {
            Some(Rule {
                route: r["route"].as_str()?.to_string(),
                extensions: r["defaultFileExtensions"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_lowercase).collect(),
                subdir: r["trackingMethod"] == "subdir",
                default: r["isDefaultLocation"].as_bool().unwrap_or(false),
            })
        })
        .collect();
    Some(Game {
        community: label.to_string(),
        name: r2["meta"]["displayName"].as_str().or(schema["games"][label]["meta"]["displayName"].as_str()).unwrap_or(label).to_string(),
        package_index: r2["packageIndex"].as_str()?.to_string(),
        rules,
        loaders,
    })
}

fn is_fresh(path: &Path, ttl: Duration) -> bool {
    std::fs::metadata(path).and_then(|m| m.modified()).ok().and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age < ttl)
}

static SCHEMA: LazyLock<Mutex<Option<Arc<Value>>>> = LazyLock::new(Default::default);

static SCHEMA_REFRESHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The cached schema, refreshed daily. A stale copy answers at once and is refreshed in the
/// background, so the Mods page never waits on Thunderstore once it has a copy.
/// Kept in memory, so game pages and the Mods page do not re-parse 1 MB each time.
pub async fn schema(cache_dir: &Path) -> Result<Arc<Value>, String> {
    let file = cache_dir.join("schema.json");
    let memory = SCHEMA.lock().unwrap().clone();
    let cached = memory.or_else(|| {
        let schema = Arc::new(serde_json::from_slice::<Value>(&std::fs::read(&file).ok()?).ok()?);
        *SCHEMA.lock().unwrap() = Some(schema.clone());
        Some(schema)
    });
    let Some(schema) = cached else { return fetch_schema(cache_dir).await };
    if !is_fresh(&file, SCHEMA_TTL) && !SCHEMA_REFRESHING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        let dir = cache_dir.to_path_buf();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = fetch_schema(&dir).await {
                eprintln!("[mods] schema refresh failed, using the cached copy: {error}");
            }
            SCHEMA_REFRESHING.store(false, std::sync::atomic::Ordering::SeqCst);
        });
    }
    Ok(schema)
}

async fn fetch_schema(cache_dir: &Path) -> Result<Arc<Value>, String> {
    let value = fetch_json(SCHEMA_URL).await.map_err(|e| format!("Thunderstore schema: {e}"))?;
    std::fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    std::fs::write(cache_dir.join("schema.json"), value.to_string()).map_err(|e| e.to_string())?;
    let schema = Arc::new(value);
    *SCHEMA.lock().unwrap() = Some(schema.clone());
    Ok(schema)
}

async fn fetch_bytes(url: &str) -> Result<bytes::Bytes, String> {
    let response = client()?.get(url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("{url}: HTTP {}", response.status()));
    }
    response.bytes().await.map_err(|e| e.to_string())
}

async fn fetch_json(url: &str) -> Result<Value, String> {
    let body = fetch_bytes(url).await?;
    parse_maybe_gzip(&body)
}

fn parse_maybe_gzip(body: &[u8]) -> Result<Value, String> {
    if body.starts_with(&[0x1f, 0x8b]) {
        let mut text = String::new();
        GzDecoder::new(body).read_to_string(&mut text).map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    } else {
        serde_json::from_slice(body).map_err(|e| e.to_string())
    }
}

/// One package from the listing, cut down to what the Mods tab uses. `versions[0]` is the newest.
pub fn slim(package: &Value) -> Option<Value> {
    let latest = package["versions"].as_array()?.first()?;
    let downloads: u64 = package["versions"].as_array()?.iter().filter_map(|v| v["downloads"].as_u64()).sum();
    Some(json!({
        "fullName": package["full_name"],
        "owner": package["owner"],
        "name": package["name"],
        "url": package["package_url"],
        "categories": package["categories"],
        "rating": package["rating_score"],
        "deprecated": package["is_deprecated"],
        "nsfw": package["has_nsfw_content"],
        "updated": package["date_updated"],
        "created": package["date_created"],
        "version": latest["version_number"],
        "description": latest["description"],
        "icon": latest["icon"],
        "dependencies": latest["dependencies"],
        "fileSize": latest["file_size"],
        "downloads": downloads,
    }))
}

pub type Index = Arc<Vec<Value>>;
static INDEXES: LazyLock<Mutex<HashMap<String, Index>>> = LazyLock::new(Default::default);
/// Calls for one community share its download; another game's download never holds them up.
static INDEX_FETCH: LazyLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(Default::default);
/// The overview and the search open together; one parses the disk cache, the other waits for it.
static INDEX_PARSE: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(Default::default);
/// Communities with a background refresh running, so one stale page open starts only one.
static REFRESHING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

fn index_file(cache_dir: &Path, game: &Game) -> std::path::PathBuf {
    cache_dir.join(format!("{}.json", game.community))
}

/// What is already here, at any age, without the network: memory first, then the disk cache.
pub async fn cached_index(cache_dir: &Path, game: &Game) -> Option<Index> {
    if let Some(index) = INDEXES.lock().unwrap().get(&game.community) {
        return Some(index.clone());
    }
    let _parsing = INDEX_PARSE.lock().await;
    if let Some(index) = INDEXES.lock().unwrap().get(&game.community) {
        return Some(index.clone());
    }
    let file = index_file(cache_dir, game);
    if !file.exists() {
        return None;
    }
    // Parsing ~20 MB of JSON is CPU work; keep it off the async workers.
    let packages = tauri::async_runtime::spawn_blocking(move || read_index(&file)).await.ok()?.ok()?;
    let index = Arc::new(packages);
    INDEXES.lock().unwrap().insert(game.community.clone(), index.clone());
    Some(index)
}

async fn refresh(cache_dir: &Path, game: &Game) -> Result<Index, String> {
    let packages = fetch_index(&game.package_index).await?;
    let file = index_file(cache_dir, game);
    let text = Value::Array(packages.clone()).to_string();
    std::fs::create_dir_all(cache_dir).map_err(|e| e.to_string())?;
    let part = file.with_extension("json.part");
    std::fs::write(&part, text).map_err(|e| e.to_string())?;
    std::fs::rename(&part, &file).map_err(|e| e.to_string())?;
    let index = Arc::new(packages);
    INDEXES.lock().unwrap().insert(game.community.clone(), index.clone());
    Ok(index)
}

/// Every package in a community. A cached copy answers at once; when it is over an hour old a
/// background download replaces it for the next call. `force` waits for a fresh copy (updates).
pub async fn index(cache_dir: &Path, game: &Game, force: bool) -> Result<Index, String> {
    let slot = INDEX_FETCH.lock().unwrap().entry(game.community.clone()).or_default().clone();
    let _fetching = slot.lock().await;
    if !force {
        if let Some(index) = cached_index(cache_dir, game).await {
            if !is_fresh(&index_file(cache_dir, game), INDEX_TTL) && REFRESHING.lock().unwrap().insert(game.community.clone()) {
                let (dir, game) = (cache_dir.to_path_buf(), game.clone());
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = refresh(&dir, &game).await {
                        eprintln!("[mods] {} background index refresh failed: {error}", game.community);
                    }
                    REFRESHING.lock().unwrap().remove(&game.community);
                });
            }
            return Ok(index);
        }
    }
    match refresh(cache_dir, game).await {
        Ok(index) => Ok(index),
        Err(error) => match cached_index(cache_dir, game).await {
            Some(index) => {
                eprintln!("[mods] {} index refresh failed, using the cached copy: {error}", game.community);
                Ok(index)
            }
            None => Err(format!("Thunderstore index: {error}")),
        },
    }
}

fn read_index(file: &Path) -> Result<Vec<Value>, String> {
    let text = std::fs::read_to_string(file).map_err(|e| e.to_string())?;
    match serde_json::from_str(&text).map_err(|e| e.to_string())? {
        Value::Array(list) => Ok(list),
        _ => Err("bad index cache".into()),
    }
}

/// The listing index is a list of gzipped chunk URLs; each chunk is a JSON array of packages.
/// Chunks download in parallel, in order kept.
async fn fetch_index(url: &str) -> Result<Vec<Value>, String> {
    let chunks = fetch_json(url).await?;
    let urls: Vec<String> = chunks.as_array().ok_or("index is not a list")?.iter().map(|c| c.as_str().map(str::to_string).ok_or("bad chunk url")).collect::<Result<_, _>>()?;
    let tasks: Vec<_> = urls
        .into_iter()
        .map(|chunk_url| {
            tauri::async_runtime::spawn(async move {
                let body = fetch_bytes(&chunk_url).await?;
                // Gunzip + parse + slim is CPU work.
                tauri::async_runtime::spawn_blocking(move || parse_maybe_gzip(&body).map(|list| list.as_array().into_iter().flatten().filter_map(slim).collect::<Vec<_>>()))
                    .await
                    .map_err(|e| e.to_string())?
            })
        })
        .collect();
    let mut packages = Vec::new();
    for task in tasks {
        packages.extend(task.await.map_err(|e| e.to_string())??);
    }
    Ok(packages)
}

/// Splits `owner-name-1.2.3` into (`owner-name`, `1.2.3`).
pub fn split_version(full: &str) -> Option<(&str, &str)> {
    let (id, version) = full.rsplit_once('-')?;
    (version.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) && id.contains('-')).then_some((id, version))
}

/// Numeric version order: 1.10.0 > 1.9.3.
pub fn version_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let parts = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    parts(a).cmp(&parts(b))
}

/// What the Mods page asks for: text, order, category filter, and a page size.
#[derive(Default)]
pub struct Query {
    pub text: String,
    /// "relevance" (default), "downloads", "rating", "updated", "created" or "name".
    pub sort: String,
    /// Only packages in every one of these categories.
    pub categories: Vec<String>,
    pub deprecated: bool,
    /// Results to skip: the Mods page loads the next page as you scroll.
    pub offset: usize,
    pub limit: usize,
}

impl Query {
    pub fn from_value(value: &Value) -> Query {
        Query {
            text: value["query"].as_str().unwrap_or_default().to_string(),
            sort: value["sort"].as_str().unwrap_or("relevance").to_string(),
            categories: value["categories"].as_array().into_iter().flatten().filter_map(|c| c.as_str().map(str::to_string)).collect(),
            deprecated: value["deprecated"].as_bool().unwrap_or(false),
            offset: value["offset"].as_u64().unwrap_or(0) as usize,
            limit: value["limit"].as_u64().map_or(60, |l| l.clamp(1, 1000) as usize),
        }
    }
}

pub struct SearchResult<'a> {
    pub hits: Vec<&'a Value>,
    /// Matches before the page-size cut.
    pub total: usize,
    /// Category name and how many text matches carry it, most common first.
    pub categories: Vec<(String, usize)>,
}

fn categories_of(p: &Value) -> impl Iterator<Item = &str> {
    p["categories"].as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// Search, filter and sort the index. NSFW packages are always left out; deprecated ones unless asked.
/// Relevance puts name matches first, then most downloaded.
pub fn search<'a>(packages: impl IntoIterator<Item = &'a Value>, query: &Query) -> SearchResult<'a> {
    let terms: Vec<String> = query.text.split_whitespace().map(str::to_lowercase).collect();
    let matched: Vec<(u8, &Value)> = packages
        .into_iter()
        .filter(|p| p["nsfw"] != true && (query.deprecated || p["deprecated"] != true))
        .filter_map(|p| {
            let name = p["name"].as_str().unwrap_or_default().to_lowercase().replace('_', " ");
            let owner = p["owner"].as_str().unwrap_or_default().to_lowercase();
            let description = p["description"].as_str().unwrap_or_default().to_lowercase();
            let haystack = format!("{name} {owner} {description}");
            if !terms.iter().all(|t| haystack.contains(t.as_str())) {
                return None;
            }
            let tier = if terms.is_empty() || terms.iter().all(|t| name.contains(t.as_str())) { 0 } else { 1 };
            Some((tier, p))
        })
        .collect();
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for (_, p) in &matched {
        for c in categories_of(p) {
            *counts.entry(c).or_default() += 1;
        }
    }
    let mut categories: Vec<(String, usize)> = counts.into_iter().map(|(c, n)| (c.to_string(), n)).collect();
    categories.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));

    let mut hits: Vec<(u8, &Value)> = matched.into_iter().filter(|(_, p)| query.categories.iter().all(|want| categories_of(p).any(|c| c == want))).collect();
    let num = |p: &Value, k: &str| p[k].as_i64().unwrap_or(0);
    let text = |p: &'a Value, k: &str| p[k].as_str().unwrap_or_default().to_string();
    match query.sort.as_str() {
        "downloads" => hits.sort_by_key(|(_, p)| std::cmp::Reverse(num(p, "downloads"))),
        "rating" => hits.sort_by_key(|(_, p)| std::cmp::Reverse((num(p, "rating"), num(p, "downloads")))),
        // ISO 8601 dates sort as text.
        "updated" => hits.sort_by_key(|(_, p)| std::cmp::Reverse(text(p, "updated"))),
        "created" => hits.sort_by_key(|(_, p)| std::cmp::Reverse(text(p, "created"))),
        "name" => hits.sort_by_key(|(_, p)| text(p, "name").to_lowercase()),
        _ => hits.sort_by_key(|(tier, p)| (*tier, std::cmp::Reverse(num(p, "downloads")))),
    }
    let total = hits.len();
    SearchResult { hits: hits.into_iter().skip(query.offset).take(query.limit.max(1)).map(|(_, p)| p).collect(), total, categories }
}

/// A package's README for one version, as HTML safe to show in the app: raw HTML in the
/// markdown is shown as text, and links and images keep only http(s) URLs.
pub async fn readme(cache_dir: &Path, full_name: &str, version: &str) -> Result<String, String> {
    let file = cache_dir.join("readme").join(format!("{full_name}-{version}.html"));
    if let Ok(html) = std::fs::read_to_string(&file) {
        return Ok(html);
    }
    let (owner, name) = full_name.split_once('-').ok_or("bad package name")?;
    let url = format!("https://thunderstore.io/api/experimental/package/{owner}/{name}/{version}/readme/");
    let body = fetch_json(&url).await?;
    let html = markdown_to_safe_html(body["markdown"].as_str().unwrap_or_default());
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(&file, &html);
    }
    Ok(html)
}

pub fn markdown_to_safe_html(markdown: &str) -> String {
    use pulldown_cmark::{CowStr, Event, Options, Parser, Tag};
    let safe = |url: CowStr<'_>| -> CowStr<'static> {
        let lower = url.trim().to_lowercase();
        if lower.starts_with("https://") || lower.starts_with("http://") { CowStr::from(url.into_string()) } else { CowStr::from("") }
    };
    let events = Parser::new_ext(markdown, Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS).map(|event| match event {
        Event::Html(raw) | Event::InlineHtml(raw) => Event::Text(raw),
        Event::Start(Tag::Link { link_type, dest_url, title, id }) => Event::Start(Tag::Link { link_type, dest_url: safe(dest_url), title, id }),
        Event::Start(Tag::Image { link_type, dest_url, title, id }) => Event::Start(Tag::Image { link_type, dest_url: safe(dest_url), title, id }),
        other => other,
    });
    let mut html = String::new();
    pulldown_cmark::html::push_html(&mut html, events);
    html
}

/// What to install for `wanted`, dependencies first: (`owner-name`, version) pairs not already installed.
/// A dependency takes the newest listed version; a missing one is reported, not fatal.
/// `loaders` are the game's mod loader packages: when none is installed, the one this community
/// has goes first, since some mods leave it out of their dependencies.
pub fn plan_install(packages: &[Value], wanted: &str, installed: &HashSet<String>, loaders: &[(String, String)]) -> (Vec<(String, String)>, Vec<String>) {
    let by_id: HashMap<String, &Value> = packages.iter().filter_map(|p| Some((p["fullName"].as_str()?.to_lowercase(), p))).collect();
    let (mut order, mut missing, mut seen) = (Vec::new(), Vec::new(), HashSet::new());
    fn visit(id: &str, by_id: &HashMap<String, &Value>, installed: &HashSet<String>, seen: &mut HashSet<String>, order: &mut Vec<(String, String)>, missing: &mut Vec<String>) {
        let key = id.to_lowercase();
        if !seen.insert(key.clone()) || installed.contains(&key) {
            return;
        }
        let Some(package) = by_id.get(&key) else {
            missing.push(id.to_string());
            return;
        };
        for dependency in package["dependencies"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let dep_id = split_version(dependency).map_or(dependency, |(id, _)| id);
            visit(dep_id, by_id, installed, seen, order, missing);
        }
        order.push((package["fullName"].as_str().unwrap_or(id).to_string(), package["version"].as_str().unwrap_or_default().to_string()));
    }
    if !loaders.iter().any(|(id, _)| installed.contains(&id.to_lowercase())) {
        if let Some((loader, _)) = loaders.iter().find(|(id, _)| by_id.contains_key(&id.to_lowercase())) {
            visit(loader, &by_id, installed, &mut seen, &mut order, &mut missing);
        }
    }
    visit(wanted, &by_id, installed, &mut seen, &mut order, &mut missing);
    (order, missing)
}

/// Thunderstore's download URL for one version.
pub fn download_url(full_name: &str, version: &str) -> Option<String> {
    let (owner, name) = full_name.split_once('-')?;
    Some(format!("https://thunderstore.io/package/download/{owner}/{name}/{version}/"))
}

/// Downloads a package zip, keeping it in `cache` for reinstalls.
pub async fn download(cache: &Path, full_name: &str, version: &str) -> Result<std::path::PathBuf, String> {
    let file = cache.join(format!("{full_name}-{version}.zip"));
    if file.exists() {
        return Ok(file);
    }
    let url = download_url(full_name, version).ok_or("bad package name")?;
    let body = fetch_bytes(&url).await?;
    std::fs::create_dir_all(cache).map_err(|e| e.to_string())?;
    let part = file.with_extension("zip.part");
    std::fs::write(&part, &body).map_err(|e| e.to_string())?;
    std::fs::rename(&part, &file).map_err(|e| e.to_string())?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn schema() -> Value {
        json!({
            "games": {
                "valheim": {"r2modman": [{
                    "meta": {"displayName": "Valheim"},
                    "distributions": [{"platform": "steam", "identifier": "892970"}],
                    "packageIndex": "https://x/valheim/",
                    "packageLoader": "bepinex",
                    "gameInstanceType": "game",
                    "installRules": [
                        {"route": "BepInEx/plugins", "defaultFileExtensions": [".dll"], "trackingMethod": "subdir", "isDefaultLocation": true},
                        {"route": "BepInEx/config", "defaultFileExtensions": [], "trackingMethod": "none", "isDefaultLocation": false}
                    ]
                }]},
                "valheim-server": {"r2modman": [{"meta": {"displayName": "Valheim Dedicated Server"}, "distributions": [{"platform": "steam", "identifier": "896660"}], "packageLoader": "bepinex", "gameInstanceType": "server", "packageIndex": "x", "installRules": []}]},
                "melon": {"r2modman": [{"meta": {"displayName": "Melon"}, "distributions": [{"platform": "steam", "identifier": "1"}], "packageLoader": "melonloader", "packageIndex": "x", "installRules": []}]}
            },
            "modloaderPackages": [{"packageId": "denikson-BepInExPack_Valheim", "rootFolder": "BepInExPack_Valheim", "loader": "bepinex"}, {"packageId": "LavaGang-MelonLoader", "rootFolder": "", "loader": "melonloader"}]
        })
    }

    #[test]
    fn finds_bepinex_games_by_steam_id_only() {
        let game = find_game(&schema(), "892970").unwrap();
        assert_eq!((game.community.as_str(), game.name.as_str()), ("valheim", "Valheim"));
        assert_eq!(game.rules.len(), 2);
        assert!(game.rules[0].subdir && game.rules[0].default && !game.rules[1].subdir);
        assert_eq!(game.loader_root("DENIKSON-BepInExPack_Valheim"), Some("BepInExPack_Valheim"));
        assert_eq!(game.loaders.len(), 1);
        assert!(find_game(&schema(), "896660").is_none(), "dedicated servers are not games");
        assert!(find_game(&schema(), "1").is_none(), "other loaders wait for a later phase");
        assert!(find_game(&schema(), "2").is_none());
    }

    #[test]
    fn finds_copies_from_other_shops_by_title() {
        let schema = schema();
        let index = title_index(&schema);
        let find = |title: &str| find_by_title(&schema, &index, title);
        assert_eq!(find("VALHEIM™"), find_game(&schema, "892970"));
        assert!(find("Valheim: Deluxe Edition").is_some());
        for other in ["Valheim Dedicated Server", "Melon", "Valheim 2", ""] {
            assert!(find(other).is_none(), "{other}");
        }
    }

    fn pkg(id: &str, version: &str, deps: &[&str], downloads: u64, description: &str) -> Value {
        let (owner, name) = id.split_once('-').unwrap();
        json!({"fullName": id, "owner": owner, "name": name, "version": version, "dependencies": deps, "downloads": downloads, "description": description})
    }

    #[test]
    fn plans_dependencies_first_and_skips_installed() {
        let packages = vec![
            pkg("denikson-BepInExPack_Valheim", "5.4.2", &[], 1, ""),
            pkg("ValheimModding-Jotunn", "2.1.0", &["denikson-BepInExPack_Valheim-5.4.0"], 1, ""),
            pkg("a-Mod", "1.0.0", &["ValheimModding-Jotunn-2.0.0", "denikson-BepInExPack_Valheim-5.4.0", "gone-Missing-1.0.0"], 1, ""),
        ];
        let (order, missing) = plan_install(&packages, "a-Mod", &HashSet::new(), &[]);
        let ids: Vec<&str> = order.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(ids, ["denikson-BepInExPack_Valheim", "ValheimModding-Jotunn", "a-Mod"]);
        assert_eq!(order[1].1, "2.1.0", "dependencies take the newest version");
        assert_eq!(missing, ["gone-Missing"]);
        let installed: HashSet<String> = ["denikson-bepinexpack_valheim".to_string()].into();
        let (order, _) = plan_install(&packages, "a-Mod", &installed, &[]);
        assert_eq!(order.len(), 2);
    }

    #[test]
    fn adds_the_loader_a_mod_leaves_out() {
        let packages = vec![pkg("denikson-BepInExPack_Valheim", "5.4.2", &[], 1, ""), pkg("a-NoDeps", "1.0.0", &[], 1, "")];
        let loaders = [("BepInEx-BepInExPack".to_string(), "BepInExPack".to_string()), ("denikson-BepInExPack_Valheim".to_string(), "BepInExPack_Valheim".to_string())];
        let (order, missing) = plan_install(&packages, "a-NoDeps", &HashSet::new(), &loaders);
        let ids: Vec<&str> = order.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(ids, ["denikson-BepInExPack_Valheim", "a-NoDeps"]);
        assert!(missing.is_empty(), "loaders from other communities are not reported missing");
        let installed: HashSet<String> = ["denikson-bepinexpack_valheim".to_string()].into();
        assert_eq!(plan_install(&packages, "a-NoDeps", &installed, &loaders).0.len(), 1);
    }

    fn q(text: &str, sort: &str) -> Query {
        Query { text: text.into(), sort: sort.into(), limit: 10, ..Default::default() }
    }

    fn names<'a>(r: &SearchResult<'a>) -> Vec<&'a str> {
        r.hits.iter().map(|p| p["name"].as_str().unwrap()).collect()
    }

    #[test]
    fn search_ranks_name_matches_then_downloads() {
        let mut deprecated = pkg("x-Old_Seasons", "1.0.0", &[], 999, "");
        deprecated["deprecated"] = json!(true);
        let packages = vec![
            pkg("a-Weather", "1.0.0", &[], 500, "adds seasons and rain"),
            pkg("b-Seasons", "1.0.0", &[], 10, ""),
            pkg("c-Plant_Seasons", "1.0.0", &[], 50, ""),
            deprecated,
        ];
        assert_eq!(names(&search(&packages, &q("seasons", ""))), ["Plant_Seasons", "Seasons", "Weather"]);
        assert_eq!(search(&packages, &q("plant seasons", "")).total, 1, "underscores match spaces");
        assert_eq!(names(&search(&packages, &q("", "")))[0], "Weather", "no query: most downloaded first");
        let with_old = Query { deprecated: true, ..q("seasons", "") };
        assert_eq!(search(&packages, &with_old).total, 4);
        let page = Query { limit: 1, ..q("", "") };
        let r = search(&packages, &page);
        assert_eq!((r.hits.len(), r.total), (1, 3));
        let next = Query { offset: 1, limit: 5, ..q("", "") };
        assert_eq!(names(&search(&packages, &next)), ["Plant_Seasons", "Seasons"], "the next page skips what was shown");
    }

    #[test]
    fn search_sorts_and_filters_by_category() {
        let mut a = pkg("a-Alpha", "1.0.0", &[], 5, "");
        a["rating"] = json!(9);
        a["updated"] = json!("2026-01-01T00:00:00Z");
        a["categories"] = json!(["Tweaks", "Client-side"]);
        let mut b = pkg("b-Beta", "1.0.0", &[], 50, "");
        b["rating"] = json!(1);
        b["updated"] = json!("2026-06-01T00:00:00Z");
        b["categories"] = json!(["Tweaks"]);
        let c = pkg("c-Gamma", "1.0.0", &[], 20, "");
        let packages = vec![a, b, c];
        assert_eq!(names(&search(&packages, &q("", "downloads"))), ["Beta", "Gamma", "Alpha"]);
        assert_eq!(names(&search(&packages, &q("", "rating"))), ["Alpha", "Beta", "Gamma"]);
        assert_eq!(names(&search(&packages, &q("", "updated")))[0], "Beta");
        assert_eq!(names(&search(&packages, &q("", "name"))), ["Alpha", "Beta", "Gamma"]);
        let r = search(&packages, &q("", ""));
        assert_eq!(r.categories, [("Tweaks".to_string(), 2), ("Client-side".to_string(), 1)]);
        let filtered = Query { categories: vec!["Tweaks".into(), "Client-side".into()], ..q("", "") };
        assert_eq!(names(&search(&packages, &filtered)), ["Alpha"]);
        let parsed = Query::from_value(&json!({"query": "x", "sort": "rating", "categories": ["Tweaks"], "limit": 5000}));
        assert_eq!((parsed.text.as_str(), parsed.sort.as_str(), parsed.categories.len(), parsed.limit), ("x", "rating", 1, 1000));
    }

    #[test]
    fn readme_html_drops_scripts_and_unsafe_links() {
        let html = markdown_to_safe_html("# Hi\n<script>alert(1)</script>\n\n[ok](https://a.b) [bad](javascript:alert(1)) ![i](file:///etc/passwd)");
        assert!(html.contains("<h1>Hi</h1>"));
        assert!(!html.contains("<script>"), "{html}");
        assert!(html.contains("&lt;script&gt;"));
        assert!(html.contains(r#"href="https://a.b""#));
        assert!(!html.contains("javascript:") && !html.contains("file:"), "{html}");
    }

    #[test]
    fn splits_versions_and_orders_them() {
        assert_eq!(split_version("denikson-BepInExPack_Valheim-5.4.2360"), Some(("denikson-BepInExPack_Valheim", "5.4.2360")));
        assert_eq!(split_version("a-B"), None);
        assert_eq!(version_cmp("1.10.0", "1.9.3"), std::cmp::Ordering::Greater);
        assert_eq!(download_url("shudnal-Seasons", "1.6.6").unwrap(), "https://thunderstore.io/package/download/shudnal/Seasons/1.6.6/");
    }

    #[test]
    fn slims_the_newest_version_and_sums_downloads() {
        let package = json!({"full_name": "a-B", "owner": "a", "name": "B", "versions": [
            {"version_number": "2.0.0", "description": "new", "dependencies": ["c-D-1.0.0"], "downloads": 5},
            {"version_number": "1.0.0", "description": "old", "dependencies": [], "downloads": 7}
        ]});
        let s = slim(&package).unwrap();
        assert_eq!((s["version"].as_str(), s["description"].as_str(), s["downloads"].as_u64()), (Some("2.0.0"), Some("new"), Some(12)));
        let gz = {
            use std::io::Write;
            let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(b"[1]").unwrap();
            e.finish().unwrap()
        };
        assert_eq!(parse_maybe_gzip(&gz).unwrap(), json!([1]));
    }
}
