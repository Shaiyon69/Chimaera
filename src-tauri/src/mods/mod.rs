//! Mod manager (Phase 1: Thunderstore / BepInEx). Spec: `.scratch/mod-manager/spec.md`.
//!
//! Storage, under `<downloads folder>/Chimaera/mods/`: `cache/` zips, `store/<id>-<version>/`
//! extracted packages, `thunderstore/` schema and index caches, `<community>/<profile>/` profiles.

pub mod deploy;
pub mod gale;
pub mod thunderstore;

use crate::store::Store;
use deploy::Entry;
use serde_json::{json, Value};
use std::collections::HashSet;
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
    if shop != "steam" || object_id.is_empty() || !object_id.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(None);
    }
    let schema = thunderstore::schema(&root(app)?.join("thunderstore")).await?;
    Ok(thunderstore::find_game(&schema, object_id))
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

/// `getModdableGames`: which of these Steam app IDs Chimaera can mod, read from one schema load.
pub async fn moddable(app: &AppHandle, ids: &[String]) -> Result<Value, String> {
    let schema = thunderstore::schema(&root(app)?.join("thunderstore")).await?;
    let list: Vec<Value> = ids
        .iter()
        .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|id| thunderstore::find_game(&schema, id).map(|g| json!({"objectId": id, "community": g.community, "name": g.name})))
        .collect();
    Ok(Value::Array(list))
}

/// Makes sure the package version is downloaded and extracted in the store.
async fn fetch(ctx: &Ctx, id: &str, version: &str) -> Result<(), String> {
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
    let ctx = ctx(app, shop, object_id).await?;
    overview_of(app, &ctx).await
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
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await?;
    let installed: HashSet<String> = deploy::read_profile(&ctx.profile_dir()).into_iter().map(|m| m.id.to_lowercase()).collect();
    let query = thunderstore::Query::from_value(options);
    // The loader is installed with the first mod; it is not something to pick.
    let without_loaders: Vec<Value> = packages.iter().filter(|p| p["fullName"].as_str().is_some_and(|id| ctx.game.loader_root(id).is_none())).cloned().collect();
    let found = thunderstore::search(&without_loaders, &query);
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
    let _guard = LOCK.lock().await;
    let ctx = ctx(app, shop, object_id).await?;
    let packages = thunderstore::index(&ctx.index_cache(), &ctx.game, false).await?;
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    let installed: HashSet<String> = mods.iter().map(|m| m.id.to_lowercase()).collect();
    let (plan, missing) = thunderstore::plan_install(&packages, id, &installed);
    if !missing.is_empty() {
        eprintln!("[mods] {id}: dependencies not on Thunderstore: {missing:?}");
    }
    for (dep, version) in &plan {
        fetch(&ctx, dep, version).await?;
    }
    for (dep, version) in plan {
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
    let ctx = ctx(app, shop, object_id).await?;
    let mut mods = deploy::read_profile(&ctx.profile_dir());
    change(&mut mods);
    redeploy(&ctx, &mods).await?;
    overview_of(app, &ctx).await
}

/// `updateMods`: the listed ids, or every mod with an update when the list is empty.
pub async fn update(app: &AppHandle, shop: &str, object_id: &str, ids: &[String]) -> Result<Value, String> {
    let _guard = LOCK.lock().await;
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

#[cfg(test)]
mod tests {
    use super::*;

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
        let found = thunderstore::search(&packages, &thunderstore::Query { text: "plant everything".into(), limit: 3, ..Default::default() });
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
