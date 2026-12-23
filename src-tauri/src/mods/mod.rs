//! Mod manager (Phase 1: Thunderstore / BepInEx). Spec: `.scratch/mod-manager/spec.md`.
//!
//! Storage, under `<downloads folder>/Chimaera/mods/`: `cache/` zips, `store/<id>-<version>/`
//! extracted packages, `thunderstore/` schema and index caches, `<community>/<profile>/` profiles.

pub mod cyberpunk;
pub mod deploy;
pub mod fomod;
pub mod gale;
pub mod loose;
pub mod nexus;
pub mod nexus_app;
pub mod nx;
pub mod nxm_handler;
pub mod smapi;
pub mod thunderstore;

use crate::store::Store;
use deploy::Entry;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use tauri::{AppHandle, Manager};
use thunderstore::Game;

/// One mod operation at a time: deploys rewrite the same profile folder.
static LOCK: LazyLock<tokio::sync::Mutex<()>> = LazyLock::new(Default::default);
const DEFAULT_PROFILE: &str = "Default";

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let default = app.path().download_dir().map_err(|e| e.to_string())?;
    Ok(crate::installer::downloads_path(&app.state::<Store>(), &default).join("Chimaera").join("mods"))
}

/// Profile names become folder names, so they are checked at the renderer boundary.
fn valid_profile_name(name: &str) -> bool {
    (1..=40).contains(&name.chars().count()) && !name.starts_with(['.', ' ']) && !name.ends_with(' ') && name.chars().all(|c| c.is_alphanumeric() || " -_()".contains(c))
}

fn valid_package_id(id: &str) -> bool {
    id.contains('-') && !id.starts_with('-') && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

async fn game_for(app: &AppHandle, shop: &str, object_id: &str) -> Result<Option<Game>, String> {
    let root = root(app)?;
    if shop == "steam" {
        if !is_app_id(object_id) {
            return Ok(None);
        }
        return Ok(thunderstore::find_game(&*thunderstore::schema(&root.join("thunderstore")).await?, object_id));
    }
    let record = app.state::<Store>().get("games", &crate::games::game_key(shop, object_id))?;
    let Some(title) = record["title"].as_str() else { return Ok(None) };
    let schema = thunderstore::schema(&root.join("thunderstore")).await?;
    let Some(game) = thunderstore::find_by_title(&schema, &thunderstore::title_index(&schema), title) else { return Ok(None) };
    let nexus_games = nexus::games(&root.join("nexus")).await.unwrap_or_default();
    let on_nexus = nexus::match_game(&nexus_games, title).is_some_and(|n| has_nexus_mods(&root, n));
    Ok((!on_nexus).then_some(game))
}

fn is_app_id(object_id: &str) -> bool {
    !object_id.is_empty() && object_id.bytes().all(|b| b.is_ascii_digit())
}

/// Non-Steam copies of BepInEx games were Nexus games up to 2.9.0. One that already has Nexus mods
/// stays there, so its list and the files in its game folder can still be managed.
fn has_nexus_mods(root: &Path, game: &Value) -> bool {
    let Some(domain) = game["domainName"].as_str().filter(|d| nexus::valid_domain(d)) else { return false };
    let dir = root.join("nexus").join(domain);
    profile_names(&dir, DEFAULT_PROFILE).iter().any(|name| !deploy::read_profile(&dir.join(name)).is_empty())
}

/// Steam games synced without an executable: Steam's own manifest names the folder.
fn steam_install_dir(shop: &str, object_id: &str) -> Option<PathBuf> {
    let steam = (shop == "steam").then(crate::steam_shortcuts::steam_path).flatten()?;
    crate::scan::app_install_dir(&crate::scan::library_folders(&steam), object_id).filter(|d| d.is_dir())
}

fn has_exe(dir: &Path) -> bool {
    std::fs::read_dir(dir).into_iter().flatten().flatten().any(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("exe")))
}

/// The Nexus game for a library game Thunderstore does not cover (phase 1 BepInEx games stay there).
async fn nexus_game_for(app: &AppHandle, shop: &str, object_id: &str) -> Result<Option<Value>, String> {
    if game_for(app, shop, object_id).await?.is_some() {
        return Ok(None);
    }
    let record = app.state::<Store>().get("games", &crate::games::game_key(shop, object_id))?;
    let Some(title) = record["title"].as_str() else { return Ok(None) };
    let games = nexus::games(&root(app)?.join("nexus")).await?;
    Ok(nexus::match_game(&games, title).cloned().filter(|g| g["domainName"].as_str().is_some_and(nexus::valid_domain)))
}

/// A Nexus game's mod folders: profiles under `nexus/<domain>/`, the store under `store/nexus-<domain>/`.
struct NexusCtx {
    root: PathBuf,
    domain: String,
    name: String,
    community_dir: PathBuf,
    profile: String,
    game_dir: Option<PathBuf>,
    game_id: u64,
    /// The Nexus Mods app's database, when that app is installed.
    nexus_app_db: Option<PathBuf>,
}

impl NexusCtx {
    fn profile_dir(&self) -> PathBuf {
        self.community_dir.join(&self.profile)
    }
    fn store(&self) -> PathBuf {
        self.root.join("store").join(format!("nexus-{}", self.domain))
    }
    fn meta_file(&self) -> PathBuf {
        self.community_dir.join("meta.json")
    }
    fn meta(&self) -> Value {
        std::fs::read_to_string(self.meta_file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}))
    }
    fn status(&self) -> &'static str {
        match &self.game_dir {
            None => "none",
            Some(_) if loose::is_deployed(&self.profile_dir()) => "chimaera",
            Some(dir) if loose::has_foreign_mods(&self.domain, dir) => "other",
            Some(_) => "disabled",
        }
    }
}

fn nexus_ctx(app: &AppHandle, shop: &str, object_id: &str, game: &Value) -> Result<NexusCtx, String> {
    let root = root(app)?;
    let domain = game["domainName"].as_str().filter(|d| nexus::valid_domain(d)).ok_or("bad Nexus game")?.to_string();
    let community_dir = root.join("nexus").join(&domain);
    let profile = active_profile(&community_dir);
    let record = app.state::<Store>().get("games", &crate::games::game_key(shop, object_id))?;
    let game_dir = record["executablePath"].as_str().filter(|p| !p.is_empty()).and_then(|exe| Some(game_root(&domain, Path::new(exe).parent()?)));
    let game_dir = game_dir.or_else(|| steam_install_dir(shop, object_id));
    let (data, local) = (app.path().data_dir().map_err(|e| e.to_string())?, app.path().local_data_dir().map_err(|e| e.to_string())?);
    Ok(NexusCtx {
        root,
        domain,
        name: game["name"].as_str().unwrap_or_default().to_string(),
        community_dir,
        profile,
        game_dir,
        game_id: game["id"].as_u64().unwrap_or(0),
        nexus_app_db: nexus_app::db_dir(&data, &local),
    })
}

/// The folder mods are installed relative to. Cyberpunk's exe sits in `bin/x64/`; the others next to the exe.
fn game_root(domain: &str, exe_dir: &Path) -> PathBuf {
    match domain {
        "cyberpunk2077" if exe_dir.ends_with("bin/x64") || exe_dir.ends_with("bin\\x64") => exe_dir.parent().and_then(Path::parent).unwrap_or(exe_dir).to_path_buf(),
        _ => exe_dir.to_path_buf(),
    }
}

fn nexus_overview_of(ctx: &NexusCtx) -> Value {
    let meta = ctx.meta();
    let conflicts = loose::read_conflicts(&ctx.profile_dir());
    let mods: Vec<Value> = deploy::read_profile(&ctx.profile_dir())
        .iter()
        .map(|m| {
            let info = &meta[&m.id];
            json!({
                "id": m.id,
                "version": m.version,
                "enabled": m.enabled,
                "name": info["name"],
                "owner": info["owner"],
                "description": info["description"],
                "icon": info["icon"],
                "url": info["url"],
                "latestVersion": Value::Null,
                "hasUpdate": false,
                "isLoader": false,
                "conflicts": conflicts.get(&m.id).cloned().unwrap_or_default(),
            })
        })
        .collect();
    json!({
        "community": ctx.domain,
        "gameName": ctx.name,
        "profile": ctx.profile,
        "profiles": profile_names(&ctx.community_dir, &ctx.profile),
        "profilePath": ctx.profile_dir().to_string_lossy(),
        "gameFolder": ctx.game_dir.as_ref().map(|d| d.to_string_lossy().into_owned()),
        "status": ctx.status(),
        "mods": mods,
        "galeProfiles": [],
        "indexPending": false,
        "nexusApp": ctx.nexus_app_db.is_some(),
        "smapi": (ctx.domain == "stardewvalley").then(|| {
            let dir = ctx.game_dir.as_deref();
            json!({"installed": dir.is_some_and(smapi::is_installed), "launchLine": dir.and_then(smapi::launch_line)})
        }),
    })
}

fn nexus_overview(app: &AppHandle, shop: &str, object_id: &str, game: &Value) -> Result<Value, String> {
    let ctx = nexus_ctx(app, shop, object_id, game)?;
    if !missing_icons(&ctx).is_empty() {
        tauri::async_runtime::spawn(fill_icons(app.clone(), shop.to_string(), object_id.to_string(), game.clone()));
    }
    Ok(nexus_overview_of(&ctx))
}

/// Mods whose meta has no icon yet (`null`; `""` means Nexus had none), by Nexus mod id.
fn missing_icons(ctx: &NexusCtx) -> Vec<(String, u64)> {
    let meta = ctx.meta();
    deploy::read_profile(&ctx.profile_dir()).into_iter().filter(|m| meta[&m.id].is_object() && meta[&m.id]["icon"].is_null()).filter_map(|m| Some((m.id.clone(), nexus::mod_id_of(&m.id)?))).collect()
}

/// Fetches the missing thumbnails off the overview path, saves them in meta, and tells the page to reload.
async fn fill_icons(app: AppHandle, shop: String, object_id: String, game: Value) {
    let Ok(ctx) = nexus_ctx(&app, &shop, &object_id, &game) else { return };
    let wanted = missing_icons(&ctx);
    let mut ids: Vec<u64> = wanted.iter().map(|(_, id)| *id).collect();
    ids.sort_unstable();
    ids.dedup();
    let found = match nexus::thumbnails(&ctx.domain, &ids).await {
        Ok(found) => found,
        Err(error) => return eprintln!("[mods] Nexus thumbnails: {error}"),
    };
    let _guard = LOCK.lock().await;
    let mut meta = ctx.meta();
    for (id, mod_id) in &wanted {
        if meta[id].is_object() && meta[id]["icon"].is_null() {
            meta[id]["icon"] = found.get(mod_id).cloned().unwrap_or_default().into();
        }
    }
    if std::fs::write(ctx.meta_file(), serde_json::to_string_pretty(&meta).unwrap_or_default()).is_ok() {
        use tauri::Emitter;
        let _ = app.emit("on-mods-changed", [json!({"shop": shop, "objectId": object_id})]);
    }
}

/// Saves the list and, when this profile is applied (or `apply`), puts it in the game folder.
async fn nexus_apply(app: &AppHandle, shop: &str, object_id: &str, ctx: &NexusCtx, mods: &[Entry], apply: bool) -> Result<(), String> {
    deploy::write_profile(&ctx.profile_dir(), mods)?;
    let Some(game_dir) = ctx.game_dir.clone() else { return Ok(()) };
    if !apply && !loose::is_deployed(&ctx.profile_dir()) {
        return Ok(());
    }
    ensure_closed(app, shop, object_id)?;
    let (profile, store, mods) = (ctx.profile_dir(), ctx.store(), mods.to_vec());
    tauri::async_runtime::spawn_blocking(move || loose::deploy(&profile, &store, &game_dir, &mods)).await.map_err(|e| e.to_string())??;
    redmod_sync(app, shop, object_id, ctx).await
}

/// Cyberpunk, after the game folder changed: redeploys the REDmods when their list changed since the
/// last run (kept per game, since the folder is shared by all profiles). Missing REDmod tools are
/// left to the health check.
async fn redmod_sync(app: &AppHandle, shop: &str, object_id: &str, ctx: &NexusCtx) -> Result<(), String> {
    let Some(game_dir) = ctx.game_dir.clone().filter(|_| ctx.domain == "cyberpunk2077") else { return Ok(()) };
    let mods = deploy::read_profile(&ctx.profile_dir());
    let names = cyberpunk::redmods(&ctx.store(), &mods, loose::is_deployed(&ctx.profile_dir()), &game_dir);
    let text = cyberpunk::modlist_text(&names);
    let stamp = cyberpunk::deploy_stamp(&names, &game_dir);
    let last = ctx.community_dir.join("redmod-last.txt");
    if std::fs::read_to_string(&last).ok().as_deref() == Some(stamp.as_str()) {
        return Ok(());
    }
    // redMod rewrites r6/cache/modded, which a running game has open.
    ensure_closed(app, shop, object_id)?;
    if names.is_empty() {
        cyberpunk::clear_output(&game_dir)?;
    } else if game_dir.join(cyberpunk::REDMOD_EXE).is_file() {
        let modlist = ctx.community_dir.join("redmod-modlist.txt");
        std::fs::create_dir_all(&ctx.community_dir).map_err(|e| e.to_string())?;
        std::fs::write(&modlist, &text).map_err(|e| e.to_string())?;
        let log = ctx.community_dir.join("redmod.log");
        let command = redmod_command(app, shop, object_id, &game_dir, &modlist, &log).await?;
        let cwd = game_dir.join(cyberpunk::REDMOD_EXE).parent().unwrap_or(&game_dir).to_path_buf();
        let process_log = if cfg!(windows) { log.clone() } else { ctx.community_dir.join("redmod-proton.log") };
        nexus_progress(app, "REDmod", "redmod", 0.0, None);
        let result = tauri::async_runtime::spawn_blocking(move || cyberpunk::run(&command, &cwd, &process_log, &log)).await.map_err(|e| e.to_string());
        nexus_progress(app, "REDmod", "idle", 1.0, None);
        result??;
    } else {
        return Ok(());
    }
    std::fs::write(&last, &stamp).map_err(|e| e.to_string())
}

/// redMod.exe as is on Windows; elsewhere a batch file running it, through umu-run with the game's
/// Proton, in the game's prefix (Steam's own `compatdata` prefix for a Steam install).
async fn redmod_command(app: &AppHandle, shop: &str, object_id: &str, game_dir: &Path, modlist: &Path, log: &Path) -> Result<crate::launch::LaunchCommand, String> {
    if cfg!(windows) {
        return Ok(cyberpunk::deploy_command(game_dir, modlist));
    }
    let batch = modlist.with_file_name("redmod-deploy.bat");
    std::fs::write(&batch, cyberpunk::deploy_batch(game_dir, modlist, log)).map_err(|e| e.to_string())?;
    let command = crate::launch::LaunchCommand { command: "C:\\windows\\system32\\cmd.exe".into(), args: vec!["/c".into(), cyberpunk::windows_path(&batch)], env: Vec::new() };
    use crate::data_location::DataDir;
    let store = app.state::<Store>();
    let key = crate::games::game_key(shop, object_id);
    let (game, prefs) = (store.get("games", &key)?, store.get("", "userPreferences")?);
    let data_dir = app.path().chimaera_data_dir().map_err(|e| e.to_string())?;
    if crate::umu_updater::umu_program(&data_dir).is_none() {
        crate::umu_updater::check_for_updates(data_dir.clone()).await;
    }
    let umu = crate::umu_updater::umu_program(&data_dir).ok_or("REDmod needs umu-run, which could not be downloaded")?;
    let prefix = crate::proton::prefix_for(&game, &prefs, &key);
    // Steam's prefix stays on Steam's Proton, so redMod does not move it to another version.
    let proton = crate::proton::steam_prefix_proton(&prefix).or_else(|| crate::proton::resolve(&game, &prefs, &crate::proton::installed_versions()));
    let exe = command.command.clone();
    // No GAMEID: the game's protonfixes are for the game, not for redMod.
    Ok(crate::proton::umu_command(&umu, command, &exe, proton.as_deref(), &crate::proton::umu_prefix(&prefix), None, false, false))
}

struct Ctx {
    root: PathBuf,
    game: Game,
    community_dir: PathBuf,
    profile: String,
    /// The game folder (next to the exe) and whether it runs under Proton.
    game_dir: Option<(PathBuf, bool)>,
}

impl Ctx {
    fn profile_dir(&self) -> PathBuf {
        self.community_dir.join(&self.profile)
    }
    fn store(&self) -> PathBuf {
        self.root.join("store")
    }
    fn cache(&self) -> PathBuf {
        self.root.join("cache")
    }
    fn index_cache(&self) -> PathBuf {
        self.root.join("thunderstore")
    }
}

/// The game folder's shim must not change under a running game.
fn ensure_closed(app: &AppHandle, shop: &str, object_id: &str) -> Result<(), String> {
    if app.state::<crate::watcher::Sessions>().contains(&crate::games::game_key(shop, object_id)) {
        return Err("Close the game first".into());
    }
    Ok(())
}

async fn ctx(app: &AppHandle, shop: &str, object_id: &str) -> Result<Ctx, String> {
    let game = game_for(app, shop, object_id).await?.ok_or("Chimaera cannot mod this game yet")?;
    let root = root(app)?;
    let community_dir = root.join(&game.community);
    let profile = active_profile(&community_dir);
    let record = app.state::<Store>().get("games", &crate::games::game_key(shop, object_id))?;
    let game_dir = record["executablePath"].as_str().filter(|p| !p.is_empty()).and_then(|exe| {
        let dir = Path::new(exe).parent()?.to_path_buf();
        Some((dir, !cfg!(windows) && exe.to_lowercase().ends_with(".exe")))
    });
    let game_dir = game_dir.or_else(|| steam_install_dir(shop, object_id).map(|dir| (dir.clone(), !cfg!(windows) && has_exe(&dir))));
    Ok(Ctx { root, game, community_dir, profile, game_dir })
}

fn active_profile(community_dir: &Path) -> String {
    std::fs::read_to_string(community_dir.join("state.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["active"].as_str().map(str::to_string))
        .filter(|name| valid_profile_name(name))
        .unwrap_or_else(|| DEFAULT_PROFILE.into())
}

fn set_active(community_dir: &Path, name: &str) -> Result<(), String> {
    std::fs::create_dir_all(community_dir.join(name)).map_err(|e| e.to_string())?;
    std::fs::write(community_dir.join("state.json"), json!({"active": name}).to_string()).map_err(|e| e.to_string())
}

fn profile_names(community_dir: &Path, active: &str) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(community_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|n| valid_profile_name(n))
        .collect();
    for name in [DEFAULT_PROFILE, active] {
        if !names.iter().any(|n| n == name) {
            names.push(name.to_string());
        }
    }
    names.sort();
    names
}

/// `getModSupport`: null hides the Mods tab.
pub async fn support(app: &AppHandle, shop: &str, object_id: &str) -> Value {
    match game_for(app, shop, object_id).await {
        Ok(Some(game)) => json!({"community": game.community, "name": game.name}),
        Ok(None) => Value::Null,
        Err(error) => {
            eprintln!("[mods] support check failed: {error}");
            Value::Null
        }
    }
}

/// `getModdableGames`: which library games (`{shop, objectId, title}`) have mods. A game Chimaera
/// fully supports on Thunderstore (BepInEx) stays Thunderstore; any other game Nexus lists is Nexus.
/// Either source failing to load only hides its games.
pub async fn moddable(app: &AppHandle, games: &[Value]) -> Result<Value, String> {
    let root = root(app)?;
    let (ts_dir, nexus_dir) = (root.join("thunderstore"), root.join("nexus"));
    let (schema, nexus_games) = tokio::join!(thunderstore::schema(&ts_dir), nexus::games(&nexus_dir));
    let schema = schema.map_err(|e| eprintln!("[mods] Thunderstore schema: {e}")).ok();
    let nexus_games = nexus_games.map_err(|e| eprintln!("[mods] Nexus games: {e}")).unwrap_or_default();
    let nexus_index = nexus::name_index(&nexus_games);
    let titles = schema.as_deref().map(thunderstore::title_index).unwrap_or_default();
    let list: Vec<Value> = games
        .iter()
        .filter_map(|game| {
            let (shop, object_id, title) = (game["shop"].as_str()?, game["objectId"].as_str()?, game["title"].as_str().unwrap_or_default());
            let nexus_game = nexus::match_indexed(&nexus_index, title);
            // The same choice as `game_for`.
            let thunderstore_game = schema.as_deref().and_then(|schema| match shop {
                "steam" => is_app_id(object_id).then(|| thunderstore::find_game(schema, object_id)).flatten(),
                _ => thunderstore::find_by_title(schema, &titles, title).filter(|_| !nexus_game.is_some_and(|n| has_nexus_mods(&root, n))),
            });
            if let Some(g) = thunderstore_game {
                return Some(json!({"shop": shop, "objectId": object_id, "source": "thunderstore", "community": g.community, "name": g.name}));
            }
            let n = nexus_game?;
            Some(json!({"shop": shop, "objectId": object_id, "source": "nexus", "nexus": {"gameId": n["id"], "domainName": n["domainName"], "name": n["name"], "modCount": n["modCount"]}}))
        })
        .collect();
    Ok(Value::Array(list))
}

/// Makes sure the package version is downloaded and extracted in the store.
async fn fetch(ctx: &Ctx, id: &str, version: &str) -> Result<(), String> {
    // Installs run at once and can share a dependency: one download and extract per package.
    static FETCHING: LazyLock<std::sync::Mutex<HashMap<String, std::sync::Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(Default::default);
    let key = format!("{id}-{version}").to_lowercase();
    let slot = FETCHING.lock().unwrap().entry(key.clone()).or_default().clone();
    let _fetching = slot.lock().await;
    let result = fetch_one(ctx, id, version).await;
    FETCHING.lock().unwrap().remove(&key);
    result
}

async fn fetch_one(ctx: &Ctx, id: &str, version: &str) -> Result<(), String> {
    let dest = ctx.store().join(format!("{id}-{version}"));
    if dest.join(".complete").exists() {
        return Ok(());
    }
    let zip = thunderstore::download(&ctx.cache(), id, version).await?;
    tauri::async_runtime::spawn_blocking(move || deploy::extract(&zip, &dest)).await.map_err(|e| e.to_string())?
}

async fn redeploy(ctx: &Ctx, mods: &[Entry]) -> Result<(), String> {
    deploy::write_profile(&ctx.profile_dir(), mods)?;
    let (profile, store, game, mods) = (ctx.profile_dir(), ctx.store(), ctx.game.clone(), mods.to_vec());
    tauri::async_runtime::spawn_blocking(move || deploy::deploy(&profile, &store, &game, &mods)).await.map_err(|e| e.to_string())??;
    // A game already pointed at this profile keeps loading it; nothing else to touch.
    Ok(())
}

/// `getModOverview`: the active profile's mods with update info, profiles, and game folder status.
pub async fn overview(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        // Busy with an install or a deploy: its own refresh lists them after.
        if let Ok(_guard) = LOCK.try_lock() {
            let ctx = nexus_ctx(app, shop, object_id, &game)?;
            let listed = tauri::async_runtime::spawn_blocking(move || list_placed_mods(&ctx)).await.map_err(|e| e.to_string())?;
            if let Err(error) = listed {
                eprintln!("[mods] listing mods placed by hand: {error}");
            }
        }
        return nexus_overview(app, shop, object_id, &game);
    }
    let ctx = ctx(app, shop, object_id).await?;
    overview_of(app, &ctx).await
}

/// Adds BepInEx mods placed in the game folder by hand to the active profile, as they are there:
/// linked into the store so they can be turned off and on. Call with `LOCK` held.
fn list_placed_mods(ctx: &NexusCtx) -> Result<(), String> {
    let Some(game_dir) = &ctx.game_dir else { return Ok(()) };
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    let found = loose::unlisted_bepinex_mods(&ctx.profile_dir(), game_dir, &mods);
    if found.is_empty() {
        return Ok(());
    }
    let mut meta = ctx.meta();
    let mut placed = Vec::new();
    for (name, files) in found {
        let base = format!("local-{}", nexus::normalize(&name).chars().take(40).collect::<String>());
        // A finished store folder is an older copy, maybe still used by another profile.
        let taken = |id: &str| mods.iter().any(|m| m.id == id) || ctx.store().join(format!("{id}-0")).join(".complete").exists();
        let id = std::iter::once(base.clone()).chain((2..).map(|n| format!("{base}-{n}"))).find(|id| !taken(id)).unwrap_or(base);
        let entry = Entry { id, version: "0".into(), enabled: true };
        let dest = ctx.store().join(entry.store_name());
        for rel in files {
            loose::link_or_copy_file(&game_dir.join(&rel), &dest.join(&rel)).map_err(|e| format!("{rel}: {e}"))?;
            placed.push((rel, entry.id.clone()));
        }
        std::fs::write(dest.join(".complete"), "").map_err(|e| e.to_string())?;
        meta[&entry.id] = json!({"name": name, "owner": Value::Null, "description": "Found in the game folder.", "icon": Value::Null, "url": Value::Null});
        mods.push(entry);
    }
    std::fs::create_dir_all(&ctx.community_dir).map_err(|e| e.to_string())?;
    std::fs::write(ctx.meta_file(), serde_json::to_string_pretty(&meta).unwrap_or_default()).map_err(|e| e.to_string())?;
    deploy::write_profile(&ctx.profile_dir(), &mods)?;
    loose::adopt_more(&ctx.profile_dir(), &placed)
}

async fn overview_of(app: &AppHandle, ctx: &Ctx) -> Result<Value, String> {
    // Never waits on the network: the list shows at once, update info comes from whatever is cached.
    let cached = thunderstore::cached_index(&ctx.index_cache(), &ctx.game).await;
    let index_pending = cached.is_none();
    let packages = cached.unwrap_or_default();
    let by_id: std::collections::HashMap<String, &Value> = packages.iter().filter_map(|p| Some((p["fullName"].as_str()?.to_lowercase(), p))).collect();
    let profile_dir = ctx.profile_dir();
    let conflicts = deploy::read_conflicts(&profile_dir);
    let mods: Vec<Value> = deploy::read_profile(&profile_dir)
        .iter()
        .map(|m| {
            let info = by_id.get(&m.id.to_lowercase());
            let latest = info.and_then(|p| p["version"].as_str());
            json!({
                "id": m.id,
                "version": m.version,
                "enabled": m.enabled,
                "name": info.map_or(Value::Null, |p| p["name"].clone()),
                "owner": info.map_or(Value::Null, |p| p["owner"].clone()),
                "description": info.map_or(Value::Null, |p| p["description"].clone()),
                "icon": info.map_or(Value::Null, |p| p["icon"].clone()),
                "url": info.map_or(Value::Null, |p| p["url"].clone()),
                "latestVersion": latest,
                "hasUpdate": latest.is_some_and(|l| thunderstore::version_cmp(l, &m.version).is_gt()),
                "isLoader": ctx.game.loader_root(&m.id).is_some(),
                "conflicts": conflicts.get(&m.id).cloned().unwrap_or_default(),
            })
        })
        .collect();
    let status = ctx.game_dir.as_ref().map_or("none", |(dir, proton)| deploy::status(&profile_dir, dir, *proton));
    let gale = gale::profiles(&gale::gale_dir(&app.path().data_dir().map_err(|e| e.to_string())?), &ctx.game.community, &ctx.root.join("tmp")).unwrap_or_default();
    Ok(json!({
        "community": ctx.game.community,
        "gameName": ctx.game.name,
        "profile": ctx.profile,
        "profiles": profile_names(&ctx.community_dir, &ctx.profile),
        "profilePath": profile_dir.to_string_lossy(),
        "gameFolder": ctx.game_dir.as_ref().map(|(d, _)| d.to_string_lossy().into_owned()),
        "status": status,
        "mods": mods,
        "galeProfiles": gale.iter().filter(|p| !p.mods.is_empty()).map(|p| json!({"name": p.name, "mods": p.mods.len()})).collect::<Vec<_>>(),
        "indexPending": index_pending,
    }))
}

/// `searchMods`: options `{query, sort, categories, deprecated, limit}`.
pub async fn search(app: &AppHandle, shop: &str, object_id: &str, options: &Value) -> Result<Value, String> {
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        return nexus::search(game["domainName"].as_str().unwrap_or_default(), options).await;
    }
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await?;
    let installed: HashSet<String> = deploy::read_profile(&ctx.profile_dir()).into_iter().map(|m| m.id.to_lowercase()).collect();
    let query = thunderstore::Query::from_value(options);
    // The loader is installed with the first mod; it is not something to pick.
    // By reference: the index can be ~20 MB of JSON, too much to copy per keystroke.
    let without_loaders = packages.iter().filter(|p| p["fullName"].as_str().is_some_and(|id| ctx.game.loader_root(id).is_none()));
    let found = thunderstore::search(without_loaders, &query);
    let hits: Vec<Value> = found
        .hits
        .into_iter()
        .map(|p| {
            let mut p = p.clone();
            p["installed"] = json!(p["fullName"].as_str().is_some_and(|id| installed.contains(&id.to_lowercase())));
            p
        })
        .collect();
    Ok(json!({
        "results": hits,
        "total": found.total,
        "categories": found.categories.into_iter().map(|(name, count)| json!({"name": name, "count": count})).collect::<Vec<_>>(),
    }))
}

/// `getModDetails`: the listing entry plus its README as safe HTML (null when offline).
pub async fn details(app: &AppHandle, shop: &str, object_id: &str, id: &str) -> Result<Value, String> {
    if !valid_package_id(id) {
        return Err("bad package id".into());
    }
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        let mod_id = nexus::mod_id_of(id).ok_or("bad Nexus mod id")?;
        return nexus::details(game["id"].as_u64().unwrap_or(0), game["domainName"].as_str().unwrap_or_default(), mod_id).await;
    }
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await?;
    let mut package = packages.iter().find(|p| p["fullName"].as_str().is_some_and(|f| f.eq_ignore_ascii_case(id))).cloned().ok_or("Not on Thunderstore")?;
    let installed = deploy::read_profile(&ctx.profile_dir()).into_iter().find(|m| m.id.eq_ignore_ascii_case(id));
    // Show the README of the version actually installed.
    let version = installed.as_ref().map_or_else(|| package["version"].as_str().unwrap_or_default().to_string(), |m| m.version.clone());
    let readme = match thunderstore::readme(&ctx.index_cache(), id, &version).await {
        Ok(html) => Value::String(html),
        Err(error) => {
            eprintln!("[mods] readme for {id}: {error}");
            Value::Null
        }
    };
    package["readme"] = readme;
    package["installed"] = json!(installed.is_some());
    package["installedVersion"] = json!(installed.map(|m| m.version));
    Ok(package)
}

/// `installMod`: the package and any missing dependencies, newest versions.
pub async fn install(app: &AppHandle, shop: &str, object_id: &str, id: &str) -> Result<Value, String> {
    if !valid_package_id(id) {
        return Err("bad package id".into());
    }
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        // Until the download flow lands, Install opens the mod's files in the Nexus window.
        let mod_id = nexus::mod_id_of(id).ok_or("bad Nexus mod id")?;
        let domain = game["domainName"].as_str().unwrap_or_default();
        nexus::open_browser(app, &format!("https://www.nexusmods.com/{domain}/mods/{mod_id}?tab=files"))?;
        return nexus_overview(app, shop, object_id, &game);
    }
    // Downloads run outside LOCK so several installs go at once; only the profile change waits.
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await?;
    let installed: HashSet<String> = deploy::read_profile(&ctx.profile_dir()).iter().map(|m| m.id.to_lowercase()).collect();
    let (plan, missing) = thunderstore::plan_install(&packages, id, &installed, &ctx.game.loaders);
    if !missing.is_empty() {
        eprintln!("[mods] {id}: dependencies not on Thunderstore: {missing:?}");
    }
    for (dep, version) in &plan {
        fetch(&ctx, dep, version).await?;
    }
    let _guard = LOCK.lock().await;
    // Re-read: another install or a profile switch may have finished meanwhile.
    let ctx = self::ctx(app, shop, object_id).await?;
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    for (dep, version) in plan {
        if mods.iter().any(|m| m.id.eq_ignore_ascii_case(&dep)) {
            continue;
        }
        // The loader goes first so its files sit under everything else.
        let entry = Entry { id: dep, version, enabled: true };
        if ctx.game.loader_root(&entry.id).is_some() { mods.insert(0, entry) } else { mods.push(entry) }
    }
    redeploy(&ctx, &mods).await?;
    overview_of(app, &ctx).await
}

/// `removeMod`: drops it from the profile. The downloaded copy stays in the store.
pub async fn remove(app: &AppHandle, shop: &str, object_id: &str, id: &str) -> Result<Value, String> {
    edit(app, shop, object_id, |mods| mods.retain(|m| m.id != id)).await
}

/// `setModEnabled`.
pub async fn set_enabled(app: &AppHandle, shop: &str, object_id: &str, id: &str, enabled: bool) -> Result<Value, String> {
    edit(app, shop, object_id, |mods| mods.iter_mut().filter(|m| m.id == id).for_each(|m| m.enabled = enabled)).await
}

/// `moveMod`: to a new position in the load order.
pub async fn move_to(app: &AppHandle, shop: &str, object_id: &str, id: &str, index: usize) -> Result<Value, String> {
    edit(app, shop, object_id, |mods| {
        if let Some(from) = mods.iter().position(|m| m.id == id) {
            let entry = mods.remove(from);
            mods.insert(index.min(mods.len()), entry);
        }
    })
    .await
}

async fn edit(app: &AppHandle, shop: &str, object_id: &str, change: impl FnOnce(&mut Vec<Entry>)) -> Result<Value, String> {
    let _guard = LOCK.lock().await;
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        let ctx = nexus_ctx(app, shop, object_id, &game)?;
        let mut mods = deploy::read_profile(&ctx.profile_dir());
        change(&mut mods);
        nexus_apply(app, shop, object_id, &ctx, &mods, false).await?;
        return Ok(nexus_overview_of(&ctx));
    }
    let ctx = ctx(app, shop, object_id).await?;
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    change(&mut mods);
    redeploy(&ctx, &mods).await?;
    overview_of(app, &ctx).await
}

/// `updateMods`: the listed ids, or every mod with an update when the list is empty.
pub async fn update(app: &AppHandle, shop: &str, object_id: &str, ids: &[String]) -> Result<Value, String> {
    let _guard = LOCK.lock().await;
    // Nexus updates are a new download from the mod's page (a free account cannot download from the API).
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        return nexus_overview(app, shop, object_id, &game);
    }
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, true).await?;
    let latest: std::collections::HashMap<String, String> = packages.iter().filter_map(|p| Some((p["fullName"].as_str()?.to_lowercase(), p["version"].as_str()?.to_string()))).collect();
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    for m in mods.iter_mut().filter(|m| ids.is_empty() || ids.contains(&m.id)) {
        let Some(newest) = latest.get(&m.id.to_lowercase()) else { continue };
        if thunderstore::version_cmp(newest, &m.version).is_gt() {
            fetch(&ctx, &m.id, newest).await?;
            m.version = newest.clone();
        }
    }
    redeploy(&ctx, &mods).await?;
    overview_of(app, &ctx).await
}

/// `switchModProfile`, creating it when new. A game folder that loaded the old profile follows.
pub async fn switch_profile(app: &AppHandle, shop: &str, object_id: &str, name: &str) -> Result<Value, String> {
    if !valid_profile_name(name) {
        return Err("Use letters, numbers, spaces, - _ ( ) only (up to 40)".into());
    }
    let _guard = LOCK.lock().await;
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        let mut ctx = nexus_ctx(app, shop, object_id, &game)?;
        let was_applied = loose::is_deployed(&ctx.profile_dir());
        if let (true, Some(dir)) = (was_applied, &ctx.game_dir) {
            ensure_closed(app, shop, object_id)?;
            loose::undeploy(&ctx.profile_dir(), dir)?;
        }
        set_active(&ctx.community_dir, name)?;
        ctx.profile = name.to_string();
        let mods = deploy::read_profile(&ctx.profile_dir());
        nexus_apply(app, shop, object_id, &ctx, &mods, was_applied).await?;
        // Not reapplied: the old profile's REDmods left with the undeploy.
        redmod_sync(app, shop, object_id, &ctx).await?;
        return Ok(nexus_overview_of(&ctx));
    }
    let mut ctx = ctx(app, shop, object_id).await?;
    let was_active = ctx.game_dir.as_ref().is_some_and(|(dir, proton)| deploy::status(&ctx.profile_dir(), dir, *proton) == "chimaera");
    if was_active {
        ensure_closed(app, shop, object_id)?;
    }
    set_active(&ctx.community_dir, name)?;
    ctx.profile = name.to_string();
    if was_active {
        if let Some((dir, proton)) = &ctx.game_dir {
            let profile = ctx.profile_dir();
            // A new profile has no loader yet; then the game goes vanilla until one is installed.
            if deploy::activate(&profile, dir, *proton).is_err() {
                deploy::disable(dir)?;
            }
        }
    }
    overview_of(app, &ctx).await
}

/// `activateMods`: the game folder loads this profile, from Chimaera and from Steam alike.
pub async fn activate(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    ensure_closed(app, shop, object_id)?;
    let _guard = LOCK.lock().await;
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        let ctx = nexus_ctx(app, shop, object_id, &game)?;
        ctx.game_dir.as_ref().ok_or("Set the game's executable first")?;
        let mods = deploy::read_profile(&ctx.profile_dir());
        nexus_apply(app, shop, object_id, &ctx, &mods, true).await?;
        return Ok(nexus_overview_of(&ctx));
    }
    let ctx = ctx(app, shop, object_id).await?;
    let (dir, proton) = ctx.game_dir.clone().ok_or("Set the game's executable first")?;
    let mods = deploy::read_profile(&ctx.profile_dir());
    redeploy(&ctx, &mods).await?;
    deploy::activate(&ctx.profile_dir(), &dir, proton)?;
    overview_of(app, &ctx).await
}

/// `disableMods`: vanilla game; files stay.
pub async fn disable(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    ensure_closed(app, shop, object_id)?;
    let _guard = LOCK.lock().await;
    if let Some(game) = nexus_game_for(app, shop, object_id).await? {
        let ctx = nexus_ctx(app, shop, object_id, &game)?;
        if let Some(dir) = &ctx.game_dir {
            loose::undeploy(&ctx.profile_dir(), dir)?;
        }
        redmod_sync(app, shop, object_id, &ctx).await?;
        return Ok(nexus_overview_of(&ctx));
    }
    let ctx = ctx(app, shop, object_id).await?;
    if let Some((dir, _)) = &ctx.game_dir {
        deploy::disable(dir)?;
    }
    overview_of(app, &ctx).await
}

/// `importGaleMods`: each Gale profile with mods becomes a Chimaera profile with the same versions and
/// configs. Gale itself is left as it is. A version Thunderstore no longer serves falls back to the newest.
pub async fn import_gale(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    let _guard = LOCK.lock().await;
    let mut ctx = ctx(app, shop, object_id).await?;
    let data_dir = app.path().data_dir().map_err(|e| e.to_string())?;
    let found = gale::profiles(&gale::gale_dir(&data_dir), &ctx.game.community, &ctx.root.join("tmp"))?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await.unwrap_or_default();
    let mut first = None;
    for gale_profile in found.into_iter().filter(|p| !p.mods.is_empty()) {
        let mut name: String = gale_profile.name.chars().filter(|c| c.is_alphanumeric() || " -_()".contains(*c)).collect();
        if !valid_profile_name(&name) {
            name = DEFAULT_PROFILE.into();
        }
        if !deploy::read_profile(&ctx.community_dir.join(&name)).is_empty() {
            name = format!("{} (Gale)", name.chars().take(32).collect::<String>());
        }
        ctx.profile = name.clone();
        std::fs::create_dir_all(ctx.profile_dir()).map_err(|e| e.to_string())?;
        // Gale's configs first, so the loader's defaults do not replace them.
        gale::copy_configs(&gale_profile.path, &ctx.profile_dir())?;
        let mut mods = Vec::new();
        for mut entry in gale_profile.mods {
            if fetch(&ctx, &entry.id, &entry.version).await.is_err() {
                let newest = packages.iter().find(|p| p["fullName"].as_str().is_some_and(|id| id.eq_ignore_ascii_case(&entry.id))).and_then(|p| p["version"].as_str());
                let Some(newest) = newest else {
                    eprintln!("[mods] Gale import: {} is no longer on Thunderstore", entry.id);
                    continue;
                };
                fetch(&ctx, &entry.id, newest).await?;
                entry.version = newest.to_string();
            }
            mods.push(entry);
        }
        redeploy(&ctx, &mods).await?;
        first.get_or_insert(name);
    }
    let name = first.ok_or("No Gale profile with mods for this game")?;
    set_active(&ctx.community_dir, &name)?;
    ctx.profile = name;
    overview_of(app, &ctx).await
}

/// `importNexusAppMods`: each Nexus Mods app loadout for this game becomes a Chimaera profile. The
/// files are already in the game folder (the app put them there), so they are copied into the store
/// (the rest unpacked from the app's `.nx` archives)
/// and taken over where they are; the game folder is not changed. The app's own data is only read.
pub async fn import_nexus_app(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    let _guard = LOCK.lock().await;
    let game = nexus_game_for(app, shop, object_id).await?.ok_or("Not a Nexus game")?;
    let mut ctx = nexus_ctx(app, shop, object_id, &game)?;
    let db = ctx.nexus_app_db.clone().ok_or("The Nexus Mods app is not installed")?;
    let game_dir = ctx.game_dir.clone().ok_or("Set the game's executable first")?;
    ensure_closed(app, shop, object_id)?;
    let scratch = ctx.root.join("tmp").join(format!("nexus-app-db-{}", uuid::Uuid::new_v4()));
    let (loadouts, archives) = tauri::async_runtime::spawn_blocking(move || nexus_app::loadouts(&db, &scratch).map(|l| (l, std::sync::Arc::new(nx::index(&nexus_app::archives_dir(&db))))))
        .await
        .map_err(|e| e.to_string())??;
    let nexus_games = nexus::games(&ctx.root.join("nexus")).await.unwrap_or_default();
    let nexus_index = nexus::name_index(&nexus_games);
    let ours: Vec<nexus_app::Loadout> = loadouts
        .into_iter()
        .filter(|l| nexus::normalize(&l.game_name) == nexus::normalize(&ctx.name) || nexus::match_indexed(&nexus_index, &l.game_name).is_some_and(|g| g["domainName"] == ctx.domain.as_str()))
        .collect();
    if ours.is_empty() {
        return Err(format!("The Nexus Mods app has no loadout for {}", ctx.name));
    }
    // Two profiles applied at once would fight over the folder: only the first one is taken over.
    if let Some(dir) = &ctx.game_dir {
        if loose::is_deployed(&ctx.profile_dir()) {
            loose::undeploy(&ctx.profile_dir(), dir)?;
        }
    }
    let mut meta = ctx.meta();
    let mut first = None;
    let mut skipped = Vec::new();
    for loadout in ours {
        let mut name: String = loadout.name.chars().filter(|c| c.is_alphanumeric() || " -_()".contains(*c)).collect();
        if !valid_profile_name(&name) {
            name = DEFAULT_PROFILE.into();
        }
        if !deploy::read_profile(&ctx.community_dir.join(&name)).is_empty() {
            name = format!("{} (Nexus app)", name.chars().take(26).collect::<String>());
        }
        ctx.profile = name.clone();
        let adopt = first.is_none();
        let (store, gd, mods, archives) = (ctx.store(), game_dir.clone(), loadout.mods.clone(), archives.clone());
        // Copy into the store off the async runtime: hundreds of files.
        let (entries, placed, missing) = tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
            let mut entries: Vec<(Entry, nexus_app::AppMod, usize)> = Vec::new();
            let mut placed = Vec::new();
            let mut missing = Vec::new();
            for m in mods.into_iter().filter(|m| !m.files.is_empty()) {
                let base = m.mod_id.map_or_else(|| format!("local-{}", nexus::normalize(&m.name).chars().take(40).collect::<String>()), |id| format!("nexus-{id}"));
                let mut id = base.clone();
                let mut n = 2;
                while entries.iter().any(|(e, _, _)| e.id == id) {
                    id = format!("{base}-{n}");
                    n += 1;
                }
                let entry = Entry { id, version: safe_version(&m.version), enabled: !m.disabled };
                let dest = store.join(entry.store_name());
                let mut lost = 0;
                // Files not in the game folder (disabled mods, other loadouts) come from the app's archives.
                let mut unpack: HashMap<usize, Vec<(usize, PathBuf)>> = HashMap::new();
                for (rel, _, hash) in &m.files {
                    let Some(rel_str) = rel.to_str().filter(|r| Path::new(r).components().all(|c| matches!(c, std::path::Component::Normal(_)))) else { continue };
                    let from = gd.join(rel);
                    if !from.is_file() {
                        match hash.and_then(|h| archives.1.get(&h)) {
                            Some(&(archive, entry)) => unpack.entry(archive).or_default().push((entry, dest.join(rel))),
                            None => lost += 1,
                        }
                        continue;
                    }
                    loose::link_or_copy_file(&from, &dest.join(rel)).map_err(|e| format!("{rel_str}: {e}"))?;
                    if entry.enabled {
                        placed.push((rel_str.to_string(), entry.id.clone()));
                    }
                }
                for (archive, wanted) in unpack {
                    if let Err(e) = archives.0[archive].extract(&wanted) {
                        eprintln!("[mods] Nexus app import, {}: {e}", m.name);
                        lost += wanted.iter().filter(|(_, to)| !to.is_file()).count();
                    }
                }
                std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
                std::fs::write(dest.join(".complete"), "").map_err(|e| e.to_string())?;
                if lost > 0 {
                    missing.push(format!("{}: {lost} of {} files", m.name, m.files.len()));
                }
                entries.push((entry, m, lost));
            }
            Ok((entries, placed, missing))
        })
        .await
        .map_err(|e| e.to_string())??;
        for (entry, m, lost) in &entries {
            meta[&entry.id] = json!({
                "name": m.name,
                "owner": Value::Null,
                "description": format!("Imported from the Nexus Mods app ({}).", m.file_name),
                "icon": Value::Null,
                "url": m.mod_id.map(|id| format!("https://www.nexusmods.com/{}/mods/{id}", ctx.domain)),
                "fileName": m.file_name,
                "missingFiles": lost,
            });
        }
        skipped.extend(loadout.mods.iter().filter(|m| m.files.is_empty()).map(|m| m.name.clone()));
        let list: Vec<Entry> = entries.into_iter().map(|(e, _, _)| e).collect();
        deploy::write_profile(&ctx.profile_dir(), &list)?;
        if adopt {
            loose::adopt(&ctx.profile_dir(), &placed)?;
        }
        if !missing.is_empty() {
            eprintln!("[mods] Nexus app import, files in neither the game folder nor the app's archives: {missing:?}");
        }
        first.get_or_insert(name);
    }
    std::fs::create_dir_all(&ctx.community_dir).map_err(|e| e.to_string())?;
    std::fs::write(ctx.meta_file(), serde_json::to_string_pretty(&meta).unwrap_or_default()).map_err(|e| e.to_string())?;
    let name = first.ok_or("Nothing to import")?;
    set_active(&ctx.community_dir, &name)?;
    ctx.profile = name;
    if !skipped.is_empty() {
        eprintln!("[mods] Nexus app import skipped mods with no files: {skipped:?}");
    }
    let mut overview = nexus_overview_of(&ctx);
    overview["importSkipped"] = json!(skipped);
    Ok(overview)
}

/// `installSmapi`: Stardew's mod loader, newest release, through SMAPI's own installer.
/// Progress goes out on `on-nexus-download` like a Nexus download.
pub async fn install_smapi(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    let game = nexus_game_for(app, shop, object_id).await?.ok_or("Not a Nexus game")?;
    let ctx = nexus_ctx(app, shop, object_id, &game)?;
    if ctx.domain != "stardewvalley" {
        return Err("SMAPI is for Stardew Valley".into());
    }
    let game_dir = ctx.game_dir.clone().ok_or("Set the game's executable first")?;
    ensure_closed(app, shop, object_id)?;
    let result = async {
        let (name, url) = smapi::latest_installer().await?;
        let zip = ctx.root.join("cache").join("smapi").join(&name);
        download(app, "SMAPI", &url, &zip).await?;
        nexus_progress(app, "SMAPI", "extract", 0.0, None);
        let _guard = LOCK.lock().await;
        let tmp = ctx.root.join("tmp").join(format!("smapi-{}", uuid::Uuid::new_v4()));
        let out = tmp.clone();
        let installed = tauri::async_runtime::spawn_blocking(move || smapi::install(&zip, &out, &game_dir)).await.map_err(|e| e.to_string());
        let _ = std::fs::remove_dir_all(&tmp);
        installed?
    }
    .await;
    match &result {
        Ok(()) => nexus_progress(app, "SMAPI", "done", 1.0, None),
        Err(error) => nexus_progress(app, "SMAPI", "error", 0.0, Some(error)),
    }
    result?;
    Ok(nexus_overview_of(&ctx))
}

fn issue(severity: &str, title: String, detail: String, url: Option<String>) -> Value {
    json!({"severity": severity, "title": title, "detail": detail, "url": url})
}

/// Frameworks Cyberpunk mods load through: (what a mod ships, the framework file, its name, Nexus mod id).
// REDmod is checked on its own in `health`.
const CYBERPUNK_FRAMEWORKS: [(&str, &str, &str, u64); 5] = [
    ("red4ext/plugins", "red4ext/RED4ext.dll", "RED4ext", 2380),
    ("bin/x64/plugins/cyber_engine_tweaks/mods", "bin/x64/plugins/cyber_engine_tweaks.asi", "Cyber Engine Tweaks", 107),
    ("r6/scripts", "engine/tools/scc.exe", "redscript", 1511),
    ("r6/tweaks", "red4ext/plugins/TweakXL/TweakXL.dll", "TweakXL", 4197),
    ("archive/pc/mod/*.xl", "red4ext/plugins/ArchiveXL/ArchiveXL.dll", "ArchiveXL", 4198),
];

fn has_content(dir: &Path) -> bool {
    std::fs::read_dir(dir).is_ok_and(|mut d| d.next().is_some())
}

/// `getModHealth`: problems with this game's mods, like the Nexus app's health check. Errors stop
/// mods from working; warnings may; info is for awareness.
pub async fn health(app: &AppHandle, shop: &str, object_id: &str) -> Result<Value, String> {
    let Some(game) = nexus_game_for(app, shop, object_id).await? else {
        // Thunderstore games: file conflicts are marked in the list, so only the Proton hint is left.
        let ctx = ctx(app, shop, object_id).await?;
        let through_steam = ctx.game_dir.as_ref().is_some_and(|(dir, proton)| *proton && crate::proton::is_steam_install(&dir.to_string_lossy()) && deploy::status(&ctx.profile_dir(), dir, true) == "chimaera");
        if !through_steam {
            return Ok(json!([]));
        }
        let line = deploy::steam_launch_line();
        return Ok(json!([issue("info", "Steam launch options for mods".into(), format!("A Steam install starts through Steam, from Chimaera too, so paste this into the game's launch options in Steam: {line}. Other installs get this from Chimaera's launch."), None)]));
    };
    let ctx = nexus_ctx(app, shop, object_id, &game)?;
    let mods = deploy::read_profile(&ctx.profile_dir());
    let meta = ctx.meta();
    let name_of = |id: &str| meta[id]["name"].as_str().unwrap_or(id).to_string();
    let page = |id: u64| format!("https://www.nexusmods.com/{}/mods/{id}", ctx.domain);
    let mut issues = Vec::new();

    if let Some(dir) = &ctx.game_dir {
        if ctx.domain == "stardewvalley" {
            if !smapi::is_installed(dir) {
                if !mods.is_empty() {
                    issues.push(issue("error", "SMAPI is missing".into(), "Stardew mods load through SMAPI. Install it from the Installed tab.".into(), None));
                }
            } else if let Some(line) = smapi::launch_line(dir) {
                issues.push(issue("info", "Start SMAPI from Steam".into(), format!("Paste this into the game's Steam launch options: {line}"), None));
            }
        }
        if ctx.domain == "cyberpunk2077" {
            if cyberpunk::has_redmods(dir) && !dir.join(cyberpunk::REDMOD_EXE).is_file() {
                issues.push(issue("error", "REDmod is missing".into(), "Mods in mods/ need the free REDmod DLC. Install it from the game's DLC list in Steam (or GOG), then change any mod to deploy them.".into(), None));
            }
            if cyberpunk::has_redmods(dir) && cyberpunk::redmod_scripts_broken(dir) {
                issues.push(issue("error", "REDmod 2.5 cannot deploy".into(), "REDmod 2.5 ships a script its own compiler rejects, so mods in mods/ are not deployed. Install the REDmod 2.5 Deploy Fix, then change any mod to deploy them.".into(), Some(page(cyberpunk::REDMOD_SCRIPT_FIX_MOD))));
            }
            if let Some(line) = cyberpunk::steam_launch_line(dir) {
                issues.push(issue("info", "Steam launch options for mods".into(), format!("A Steam install starts through Steam, from Chimaera too, so paste this into the game's launch options in Steam: {line}. Other installs get these from Chimaera's launch."), None));
            }
            for (uses, needs, framework, mod_id) in CYBERPUNK_FRAMEWORKS {
                let used = match uses.strip_suffix("/*.xl") {
                    Some(folder) => std::fs::read_dir(dir.join(folder)).into_iter().flatten().flatten().any(|e| e.path().extension().is_some_and(|x| x.eq_ignore_ascii_case("xl"))),
                    None => has_content(&dir.join(uses)),
                };
                if used && !dir.join(needs).exists() {
                    let url = Some(page(mod_id));
                    issues.push(issue("error", format!("{framework} is missing"), format!("Mods in {uses} need {framework}, and it is not in the game folder."), url));
                }
            }
        }
        let lost = loose::missing_files(&ctx.profile_dir(), dir);
        if !lost.is_empty() {
            let mut by_mod: std::collections::BTreeMap<String, usize> = Default::default();
            for (_, id) in &lost {
                *by_mod.entry(id.clone()).or_default() += 1;
            }
            for (id, count) in by_mod {
                issues.push(issue("warning", format!("{} has missing files", name_of(&id)), format!("{count} of its files are gone from the game folder. Disable all, then Activate, to put them back."), None));
            }
        }
    }
    for m in &mods {
        if let Some(lost) = meta[&m.id]["missingFiles"].as_u64().filter(|n| *n > 0) {
            issues.push(issue("warning", format!("{} was imported incomplete", name_of(&m.id)), format!("{lost} of its files were not in the game folder when it was imported. Download it again from Nexus."), meta[&m.id]["url"].as_str().map(str::to_string)));
        }
    }

    // Required Nexus mods: missing, or installed but turned off.
    let installed: HashMap<u64, bool> = mods.iter().filter_map(|m| Some((nexus::mod_id_of(&m.id)?, m.enabled))).collect();
    let enabled_ids: Vec<u64> = mods.iter().filter(|m| m.enabled).filter_map(|m| nexus::mod_id_of(&m.id)).collect();
    // Loaders put in the game folder another way (SMAPI's installer, by hand) meet the requirement too.
    let in_game_folder = |need_id: u64| {
        ctx.game_dir.as_deref().is_some_and(|dir| match ctx.domain.as_str() {
            "stardewvalley" => need_id == smapi::NEXUS_MOD_ID && smapi::is_installed(dir),
            "cyberpunk2077" => CYBERPUNK_FRAMEWORKS.iter().any(|(_, needs, _, id)| *id == need_id && dir.join(needs).exists()),
            _ => false,
        })
    };
    let needs = nexus::requirements_cached(&ctx.community_dir.join("requirements.json"), ctx.game_id, &enabled_ids).await;
    for m in mods.iter().filter(|m| m.enabled) {
        let Some(id) = nexus::mod_id_of(&m.id) else { continue };
        for need in needs.get(&id).into_iter().flatten() {
            let Some(need_id) = need["modId"].as_str().and_then(|v| v.parse::<u64>().ok()) else { continue };
            if need["gameId"].as_str().and_then(|g| g.parse::<u64>().ok()).is_some_and(|g| g != ctx.game_id) {
                continue;
            }
            let need_name = need["modName"].as_str().unwrap_or("a required mod");
            match installed.get(&need_id) {
                Some(true) => {}
                Some(false) => issues.push(issue("warning", format!("{need_name} is turned off"), format!("{} needs it. Turn it on in the list.", name_of(&m.id)), None)),
                None if in_game_folder(need_id) => {}
                None => issues.push(issue("warning", format!("{need_name} is not installed"), format!("{} needs it.", name_of(&m.id)), Some(page(need_id)))),
            }
        }
    }

    let conflicts = loose::read_conflicts(&ctx.profile_dir());
    for (id, others) in conflicts.iter().filter(|(id, _)| mods.iter().any(|m| &m.id == *id)) {
        // Each pair is listed once, from the mod lower in the list (the one that wins).
        let position = |x: &str| mods.iter().position(|m| m.id == x);
        let losers: Vec<String> = others.iter().filter(|o| position(o) < position(id)).map(|o| name_of(o)).collect();
        if !losers.is_empty() {
            issues.push(issue("info", format!("{} overrides files of other mods", name_of(id)), format!("Shared files come from it, not from: {}. Reorder the list to change that.", losers.join(", ")), None));
        }
    }
    // Errors first, then warnings, then info.
    let rank = |v: &Value| match v["severity"].as_str() { Some("error") => 0, Some("warning") => 1, _ => 2 };
    issues.sort_by_key(rank);
    Ok(Value::Array(issues))
}

/// Progress of a Nexus download for the renderer (`on-nexus-download`).
fn nexus_progress(app: &AppHandle, name: &str, stage: &str, progress: f64, message: Option<&str>) {
    use tauri::Emitter;
    let _ = app.emit("on-nexus-download", [json!({"name": name, "stage": stage, "progress": progress, "message": message})]);
}

/// Version strings become folder names.
fn safe_version(version: &str) -> String {
    let v: String = version.chars().map(|c| if c.is_ascii_alphanumeric() || ".-_".contains(c) { c } else { '_' }).take(40).collect();
    if v.is_empty() { "0".into() } else { v }
}

/// Nexus files being downloaded or installed right now. Two runs would write the same `.part` file.
static INSTALLING: LazyLock<std::sync::Mutex<HashSet<String>>> = LazyLock::new(Default::default);

/// Holds one file's place in `INSTALLING` until dropped, on every way out of an install.
struct InstallSlot(String);

impl InstallSlot {
    /// None while the same file is already on its way.
    fn take(file: String) -> Option<Self> {
        INSTALLING.lock().unwrap_or_else(|e| e.into_inner()).insert(file.clone()).then(|| Self(file))
    }
}

impl Drop for InstallSlot {
    fn drop(&mut self) {
        INSTALLING.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.0);
    }
}

/// A "Mod Manager Download" link caught in the Nexus window: download, extract, lay out by the
/// game's rules, add to the active profile and apply it. Reports through `on-nexus-download`.
/// True only when the mod went in cleanly (not failed, not cancelled).
pub async fn install_nxm(app: AppHandle, link: String) -> bool {
    install_nxm_inner(&app, &link).await.unwrap_or_else(|error| {
        eprintln!("[mods] Nexus install failed: {error}");
        nexus_progress(&app, "", "error", 0.0, Some(&error));
        false
    })
}

async fn install_nxm_inner(app: &AppHandle, link: &str) -> Result<bool, String> {
    let url: tauri::Url = link.parse().map_err(|_| "bad nxm link")?;
    let domain = url.host_str().unwrap_or_default().to_lowercase();
    let parts: Vec<&str> = url.path().trim_matches('/').split('/').collect();
    let (mod_id, file_id) = match parts.as_slice() {
        ["mods", m, "files", f] => (m.parse::<u64>().map_err(|_| "bad mod id")?, f.parse::<u64>().map_err(|_| "bad file id")?),
        _ => return Err("This Nexus link is not a mod file (collections are not supported)".into()),
    };
    let query: std::collections::HashMap<String, String> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    let api_key = nexus::api_key().ok_or("Add your Nexus API key in Settings > Integrations first")?;
    if !nexus::valid_domain(&domain) {
        return Err("bad game in nxm link".into());
    }
    let Some(_slot) = InstallSlot::take(format!("{domain}/{mod_id}/{file_id}")) else {
        eprintln!("[mods] Nexus file {file_id} is already on its way");
        return Ok(false);
    };

    // The library game this link is for.
    let root = root(app)?;
    let nexus_games = nexus::games(&root.join("nexus")).await?;
    let records = app.state::<Store>().entries("games")?;
    let nexus_index = nexus::name_index(&nexus_games);
    let copies: Vec<(String, String, Value)> = records
        .iter()
        .filter(|(_, r)| !r["isDeleted"].as_bool().unwrap_or(false))
        .filter_map(|(_, r)| {
            let game = nexus::match_indexed(&nexus_index, r["title"].as_str()?)?;
            (game["domainName"] == domain.as_str()).then(|| (r["shop"].as_str().unwrap_or_default().to_string(), r["objectId"].as_str().unwrap_or_default().to_string(), game.clone()))
        })
        .collect();
    // With copies from several shops, the installed one gets the mod.
    let installed = copies.iter().position(|(shop, id, game)| nexus_ctx(app, shop, id, game).is_ok_and(|c| c.game_dir.is_some())).unwrap_or(0);
    let (shop, object_id, game) = copies
        .into_iter()
        .nth(installed)
        .ok_or_else(|| format!("No game in your library matches Nexus game \"{domain}\""))?;

    let file = nexus::v1_get(&format!("/games/{domain}/mods/{mod_id}/files/{file_id}.json"), &api_key).await?;
    let info = nexus::v1_get(&format!("/games/{domain}/mods/{mod_id}.json"), &api_key).await?;
    let name = info["name"].as_str().or(file["name"].as_str()).unwrap_or("Nexus mod").to_string();
    nexus_progress(app, &name, "download", 0.0, None);

    let mut path = format!("/games/{domain}/mods/{mod_id}/files/{file_id}/download_link.json");
    if let (Some(key), Some(expires)) = (query.get("key"), query.get("expires")) {
        path.push_str(&format!("?key={}&expires={}", urlencode(key), urlencode(expires)));
    }
    let links = nexus::v1_get(&path, &api_key).await?;
    let source = links[0]["URI"].as_str().ok_or("Nexus gave no download link")?.to_string();

    let file_name: String = file["file_name"].as_str().unwrap_or("download.zip").chars().filter(|c| !"/\\:*?\"<>|".contains(*c)).collect();
    let cache = root.join("cache").join("nexus").join(format!("{domain}-{mod_id}-{file_id}-{file_name}"));
    download(app, &name, &source, &cache).await?;

    nexus_progress(app, &name, "extract", 0.0, None);
    let tmp = root.join("tmp").join(format!("nexus-{}", uuid::Uuid::new_v4()));
    let binary = crate::extraction::seven_zip(app)?;
    let (archive, out) = (cache.clone(), tmp.clone());
    let extracted = tauri::async_runtime::spawn_blocking(move || crate::extraction::run_7z(&binary, &archive, &out, &mut |_| {})).await.map_err(|e| e.to_string())?;
    let fomod_stage = tmp.with_extension("fomod");
    let result = async {
        extracted?;
        // A FOMOD installer: the user picks options, and only those files go on to the game's rules.
        let planned_from = match fomod::find(&tmp) {
            Some(fomod_root) => {
                let config = fomod::parse(&fomod_root)?;
                nexus_progress(app, &name, "choose", 0.0, None);
                let Some(choice) = fomod::ask(app, &name, &config).await else { return Ok(false) };
                let (config, out) = (config.clone(), fomod_stage.clone());
                tauri::async_runtime::spawn_blocking(move || fomod::stage(&fomod_root, &config, &choice, &out)).await.map_err(|e| e.to_string())??;
                fomod_stage.clone()
            }
            None => tmp.clone(),
        };
        let _guard = LOCK.lock().await;
        let ctx = nexus_ctx(app, &shop, &object_id, &game)?;
        // Main files replace each other (a new version); optional and misc files are add-ons kept beside them.
        let addon = matches!(file["category_name"].as_str(), Some("OPTIONAL" | "MISCELLANEOUS"));
        let id = if addon { format!("nexus-{mod_id}-f{file_id}") } else { format!("nexus-{mod_id}") };
        let entry = Entry { id, version: safe_version(file["version"].as_str().unwrap_or("0")), enabled: true };
        let (store_dir, d) = (ctx.store().join(entry.store_name()), domain.clone());
        let bepinex = ctx.game_dir.as_ref().is_some_and(|dir| dir.join("BepInEx").is_dir());
        tauri::async_runtime::spawn_blocking(move || loose::fill_store(&loose::plan(&d, &planned_from, bepinex)?, &store_dir)).await.map_err(|e| e.to_string())??;

        let mut meta = ctx.meta();
        let shown = match file["name"].as_str() {
            Some(file_name) if addon => format!("{name}: {file_name}"),
            _ => name.clone(),
        };
        meta[&entry.id] = json!({
            "name": shown,
            "owner": info["author"],
            "description": info["summary"],
            "icon": info["picture_url"],
            "url": format!("https://www.nexusmods.com/{domain}/mods/{mod_id}"),
            "fileId": file_id,
            "fileName": file["name"],
        });
        std::fs::create_dir_all(&ctx.community_dir).map_err(|e| e.to_string())?;
        std::fs::write(ctx.meta_file(), serde_json::to_string_pretty(&meta).unwrap_or_default()).map_err(|e| e.to_string())?;

        let mut mods = deploy::read_profile(&ctx.profile_dir());
        // Same id (a newer main file, or the same add-on again) replaces the old one in place.
        match mods.iter_mut().find(|m| m.id == entry.id) {
            Some(existing) => *existing = entry,
            None => mods.push(entry),
        }
        nexus_progress(app, &name, "apply", 1.0, None);
        nexus_apply(app, &shop, &object_id, &ctx, &mods, true).await.map(|_| true)
    }
    .await;
    let _ = std::fs::remove_dir_all(&tmp);
    let _ = std::fs::remove_dir_all(&fomod_stage);
    // Refresh even on failure: a failed REDmod deploy comes after the mod is already in the profile.
    use tauri::Emitter;
    let _ = app.emit("on-mods-changed", [json!({"shop": shop, "objectId": object_id})]);
    let installed = match result {
        // The mod is stored, listed and in the game folder; only the REDmod step after it failed.
        Err(error) if error.starts_with("REDmod deploy failed") || error.starts_with("redMod") => {
            nexus_progress(app, &name, "done", 1.0, Some(&error));
            return Ok(false);
        }
        other => other?,
    };
    if !installed {
        nexus_progress(app, &name, "idle", 0.0, None);
        return Ok(false);
    }
    nexus_progress(app, &name, "done", 1.0, None);
    Ok(true)
}

fn urlencode(text: &str) -> String {
    text.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// Streams a file to `dest` (via a `.part` file), reporting progress about every 2%.
async fn download(app: &AppHandle, name: &str, source: &str, dest: &Path) -> Result<(), String> {
    use std::io::Write;
    if dest.exists() {
        return Ok(());
    }
    let mut response = reqwest::Client::new().get(source).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("download: {e}"))?;
    let total = response.content_length().unwrap_or(0);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = dest.with_extension("part");
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let (mut done, mut reported) = (0u64, 0.0);
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("download: {e}"))? {
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        let progress = if total > 0 { done as f64 / total as f64 } else { 0.0 };
        if progress - reported >= 0.02 {
            reported = progress;
            nexus_progress(app, name, "download", progress, None);
        }
    }
    drop(out);
    std::fs::rename(&part, dest).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_install_at_a_time_per_nexus_file() {
        let first = InstallSlot::take("game/1/2".into());
        assert!(first.is_some());
        assert!(InstallSlot::take("game/1/2".into()).is_none());
        assert!(InstallSlot::take("game/1/3".into()).is_some());
        drop(first);
        assert!(InstallSlot::take("game/1/2".into()).is_some());
    }

    #[test]
    fn checks_names_from_the_renderer() {
        assert!(valid_profile_name("Default"));
        assert!(valid_profile_name("Heavy modded (Gale)"));
        for bad in ["", "..", "../x", "a/b", "a\\b", " lead", "trail ", ".hidden", &"x".repeat(41)] {
            assert!(!valid_profile_name(bad), "{bad:?}");
        }
        assert!(valid_package_id("shudnal-Seasons"));
        for bad in ["Seasons", "-x", "a-b/../c", "a-b c"] {
            assert!(!valid_package_id(bad), "{bad:?}");
        }
    }

    /// Live: real Thunderstore + the user's Gale Valheim profile, all inside a temp folder.
    /// `cargo test --lib mods::tests::live_gale_valheim -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn live_gale_valheim() {
        let root = std::env::temp_dir().join(format!("chimaera-mods-live-{}", uuid::Uuid::new_v4()));
        let schema = thunderstore::schema(&root.join("thunderstore")).await.unwrap();
        let game = thunderstore::find_game(&schema, "892970").expect("Valheim in the schema");
        let started = std::time::Instant::now();
        let packages = thunderstore::index(&root.join("thunderstore"), &game, false).await.unwrap();
        println!("index: {} packages in {:?}", packages.len(), started.elapsed());
        let found = thunderstore::search(packages.iter(), &thunderstore::Query { text: "plant everything".into(), limit: 3, ..Default::default() });
        println!("search: {:?}, categories: {:?}", found.hits.iter().map(|p| p["fullName"].as_str()).collect::<Vec<_>>(), &found.categories[..found.categories.len().min(5)]);
        assert!(!found.hits.is_empty());
        let readme = thunderstore::readme(&root.join("thunderstore"), "shudnal-Seasons", "1.6.6").await.unwrap();
        println!("readme: {} bytes, starts {:?}", readme.len(), &readme[..readme.len().min(60)]);
        assert!(readme.contains("<h1>"));

        let home = std::env::var("HOME").unwrap();
        let gale_dir = gale::gale_dir(&PathBuf::from(home).join(".local/share"));
        let found = gale::profiles(&gale_dir, "valheim", &root.join("tmp")).unwrap();
        let gale_profile = found.into_iter().find(|p| !p.mods.is_empty()).expect("a Gale Valheim profile");
        let ctx = Ctx { root: root.clone(), game: game.clone(), community_dir: root.join("valheim"), profile: "Default".into(), game_dir: None };
        gale::copy_configs(&gale_profile.path, &ctx.profile_dir()).unwrap();
        for m in &gale_profile.mods {
            fetch(&ctx, &m.id, &m.version).await.unwrap_or_else(|e| panic!("{}: {e}", m.id));
        }
        let conflicts = deploy::deploy(&ctx.profile_dir(), &ctx.store(), &game, &gale_profile.mods).unwrap();
        println!("deployed {} mods, conflicts: {conflicts:?}", gale_profile.mods.len());

        // Same plugin folders as Gale's profile.
        let names = |dir: PathBuf| -> Vec<String> {
            let mut v: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().filter_map(|e| e.file_name().to_str().map(str::to_string)).collect();
            v.sort();
            v
        };
        let ours = names(ctx.profile_dir().join("BepInEx/plugins"));
        // Gale disables a mod by renaming its files to `.old`; Chimaera just does not deploy it.
        let plugins = gale_profile.path.join("BepInEx/plugins");
        let theirs: Vec<String> = names(plugins.clone()).into_iter().filter(|d| names(plugins.join(d)).iter().any(|f| !f.ends_with(".old"))).collect();
        println!("plugins: ours {} / Gale {}", ours.len(), theirs.len());
        assert_eq!(ours, theirs);
        assert!(ctx.profile_dir().join("BepInEx/core/BepInEx.Preloader.dll").exists());

        // Activate into a throwaway "game folder", never the real one.
        let fake_game = root.join("fake-game");
        std::fs::create_dir_all(&fake_game).unwrap();
        deploy::activate(&ctx.profile_dir(), &fake_game, true).unwrap();
        let ini = std::fs::read_to_string(fake_game.join("doorstop_config.ini")).unwrap();
        println!("{}", ini.lines().filter(|l| l.starts_with("enabled") || l.starts_with("target_assembly")).collect::<Vec<_>>().join("\n"));
        assert_eq!(deploy::status(&ctx.profile_dir(), &fake_game, true), "chimaera");
        println!("kept at {}", root.display());
    }

    #[test]
    fn lists_profiles_with_default_and_active() {
        let dir = std::env::temp_dir().join(format!("chimaera-mod-profiles-{}", uuid::Uuid::new_v4()));
        assert_eq!(profile_names(&dir, "Default"), ["Default"]);
        std::fs::create_dir_all(dir.join("Heavy")).unwrap();
        std::fs::create_dir_all(dir.join(".hidden")).unwrap();
        assert_eq!(profile_names(&dir, "New"), ["Default", "Heavy", "New"]);
        set_active(&dir, "Heavy").unwrap();
        assert_eq!(active_profile(&dir), "Heavy");
        let _ = std::fs::remove_dir_all(dir);
    }
}
