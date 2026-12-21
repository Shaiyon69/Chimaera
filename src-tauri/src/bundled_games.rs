//! Games Chimaera ships itself (`custom` shop): their store pages and install
//! checks, installers and launchers, ported from src/main/services/bloodborne/,
//! horizon/ and github-zip-install.ts. Lantern Engine has a native Linux package; Horizon is Windows only.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::electron_import::electron_user_data;
use crate::data_location::DataDir;

struct BundledGame {
    object_id: &'static str,
    title: &'static str,
    /// Folder under resources/ holding its art.
    art_dir: &'static str,
    screenshots: &'static [&'static str],
    about: &'static str,
    description: &'static str,
    developers: &'static [&'static str],
    publishers: &'static [&'static str],
    genres: &'static [(&'static str, &'static str)],
    requirements: (&'static str, &'static str),
    /// Minimum on Linux, empty when unknown.
    linux_requirements: &'static str,
    release_date: &'static str,
    /// Install folder in the app data folder (the same name Electron used).
    install_dir: &'static str,
    launcher_exe: &'static str,
    /// Names the error messages.
    label: &'static str,
    releases_url: &'static str,
    pick_release: fn(&Value) -> Option<Release>,
    /// The player's files that survive an update (Lantern's Updater.Kept).
    kept: &'static [&'static str],
}

#[derive(Debug, PartialEq)]
struct Release {
    url: String,
    sha256: String,
}

const BLOODBORNE: BundledGame = BundledGame {
    object_id: "bloodborne",
    title: "Bloodborne",
    art_dir: "bloodborne",
    screenshots: &[
        "screenshot-001.jpg", "screenshot-008.jpg", "screenshot-015.jpg", "screenshot-046.jpg", "screenshot-054.jpg",
        "screenshot-062.jpg", "screenshot-070.jpg", "screenshot-078.jpg", "screenshot-086.jpg",
    ],
    about: "Hunt your nightmares in the gothic city of Yharnam. Runs on Lantern Engine by Awaken: bring your own CUSA03173 dump.",
    description: concat!(
        "<p>Face your fears as you search for answers in the ancient city of Yharnam, now cursed with a strange endemic illness spreading through the streets like wildfire. Danger, death and madness lurk around every corner of this dark and horrifying world, and you must discover its darkest secrets in order to survive.</p>",
        "<ul><li>Fast, aggressive combat built around trick weapons and the regain system.</li>",
        "<li>Interconnected gothic world, optional chalice dungeons and three endings.</li>",
        "<li>The Old Hunters expansion adds the Hunter's Nightmare and new bosses.</li></ul>",
        "<p><strong>PC notes:</strong> runs on <a href=\"https://github.com/Awakenchan/LanternEngine\">Lantern Engine by Awaken</a>, where the game's own code runs natively and its graphics are translated to Vulkan. It needs your own decrypted CUSA03173 v1.09 dump and supports FSR, DLSS and TAA upscaling plus FPS and resolution patches.</p>",
    ),
    developers: &["FromSoftware"],
    publishers: &["Sony Interactive Entertainment"],
    genres: &[("1", "Action"), ("3", "RPG")],
    // Figures from earlier bbport-based builds and player reports
    // (RX 6650 XT + Ryzen 5 5600X: 89-100 FPS at 1080p).
    requirements: (
        concat!(
            "<ul class=\"bb_ul\"><li><strong>OS:</strong> Windows 10 (1903+) 64-bit</li>",
            "<li><strong>Processor:</strong> Intel Core 4th gen (Haswell) or AMD Ryzen, with AVX2</li>",
            "<li><strong>Memory:</strong> 6 GB free (RAM + page file)</li>",
            "<li><strong>Graphics:</strong> Vulkan 1.3 GPU: GeForce GTX 1060, Radeon RX 480 or Intel Arc A380</li>",
            "<li><strong>Additional Notes:</strong> Your own decrypted CUSA03173 v1.09 dump (eboot.bin). Target: 30-60 FPS at 720p-1080p with an upscaler.</li></ul>",
        ),
        concat!(
            "<ul class=\"bb_ul\"><li><strong>OS:</strong> Windows 11 64-bit</li>",
            "<li><strong>Processor:</strong> AMD Ryzen 5 5600X or better</li>",
            "<li><strong>Memory:</strong> 10 GB free (RAM + page file) for 1440p/4K output</li>",
            "<li><strong>Graphics:</strong> Radeon RX 6650 XT / GeForce RTX 3060 or better (RTX 20-series+ for DLSS)</li>",
            "<li><strong>Additional Notes:</strong> Current vendor drivers. Reported: 89-100 FPS at 1080p on an RX 6650 XT; about 90 FPS at 4K with FSR 4 Balanced on an RX 7800 XT.</li></ul>",
        ),
    ),
    // From Lantern's Linux README.txt.
    linux_requirements: concat!(
        "<ul class=\"bb_ul\"><li><strong>OS:</strong> 64-bit Linux with glibc 2.38+ (Arch, Fedora 39, Ubuntu 24.04, SteamOS 3.6), X11 or Wayland</li>",
        "<li><strong>Graphics:</strong> Vulkan 1.3 driver (Mesa RADV, NVIDIA, Intel ANV)</li>",
        "<li><strong>Additional Notes:</strong> Python 3. Your own decrypted CUSA03173 v1.09 dump (eboot.bin). FSR 4 and DLSS Frame Generation are Windows only.</li></ul>",
    ),
    release_date: "24 Mar, 2015",
    install_dir: "lantern-engine",
    launcher_exe: LANTERN_LAUNCHER,
    label: "Lantern Engine",
    releases_url: "https://api.github.com/repos/Awakenchan/LanternEngine/releases/latest",
    pick_release: pick_lantern_release,
    kept: &["lantern.ini", "bbport.ini", "mods.json", "patches.json", "user", "mods", "logs", "network", "engine-assets"],
};

const HORIZON: BundledGame = BundledGame {
    object_id: "horizon",
    title: "Minecraft (Horizon)",
    art_dir: "horizon",
    // In-game shots from playhorizon.dev: village, survival, night, nether, underwater, launcher, settings.
    screenshots: &[
        "screenshot-01.jpg", "screenshot-02.jpg", "screenshot-03.jpg", "screenshot-04.jpg", "screenshot-05.jpg", "screenshot-06.jpg",
        "screenshot-07.jpg",
    ],
    about: "Minecraft: Java Edition 26.3, rewritten from scratch in Rust. Bring your own Java Edition account.",
    description: concat!(
        "<p>Horizon is a from-scratch Rust rewrite of Minecraft: Java Edition 26.3, checked against vanilla behaviour. Play singleplayer worlds, join servers, or host one from the launcher.</p>",
        "<p><strong>PC notes:</strong> runs through the <a href=\"https://playhorizon.dev\">Horizon launcher</a>, which updates itself and installs the game. It needs a Microsoft account that owns Minecraft: Java Edition; Horizon ships no Minecraft code or assets.</p>",
        "<p>Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</p>",
    ),
    developers: &["Horizon contributors"],
    publishers: &["Horizon contributors"],
    genres: &[("1", "Sandbox"), ("2", "Survival")],
    requirements: (
        concat!(
            "<ul class=\"bb_ul\"><li><strong>OS:</strong> Windows 10 64-bit</li>",
            "<li><strong>Additional Notes:</strong> A Microsoft account that owns Minecraft: Java Edition. The launcher downloads the 26.3 game files from Mojang for that account.</li></ul>",
        ),
        "",
    ),
    linux_requirements: "",
    release_date: "",
    install_dir: "horizon-launcher",
    launcher_exe: HORIZON_LAUNCHER,
    label: "Horizon launcher",
    // releases/latest is the game build; the launcher has launcher@ tags.
    releases_url: "https://api.github.com/repos/horizon-rust/horizon/releases?per_page=30",
    pick_release: pick_horizon_release,
    kept: &[],
};

#[cfg(windows)]
const LANTERN_LAUNCHER: &str = "Lantern Engine.exe";
#[cfg(not(windows))]
const LANTERN_LAUNCHER: &str = "Lantern Engine";
#[cfg(windows)]
const HORIZON_LAUNCHER: &str = "horizon-launcher.exe";
#[cfg(not(windows))]
const HORIZON_LAUNCHER: &str = "horizon-launcher";
/// The launcher package Horizon publishes for this OS (playhorizon.dev/docs/install).
const HORIZON_ASSET: &str = if cfg!(windows) { "horizon-launcher-windows-x64.zip" } else { "horizon-launcher-linux-x86_64.tar.gz" };
/// The package Lantern publishes for this OS.
const LANTERN_ASSET_SUFFIX: &str = if cfg!(windows) { "-win64.zip" } else { "-linux-x64.tar.gz" };

fn find(object_id: &str) -> Option<&'static BundledGame> {
    [&BLOODBORNE, &HORIZON].into_iter().find(|g| g.object_id == object_id)
}

/// `local:` URL of a file in the game's bundled art folder, or null when it is missing.
fn art(resources: &Path, game: &BundledGame, name: &str) -> Value {
    let file = resources.join(game.art_dir).join(name);
    if file.exists() { json!(format!("local:{}", file.to_string_lossy())) } else { Value::Null }
}

fn assets(resources: &Path, game: &BundledGame) -> Value {
    json!({
        "objectId": game.object_id,
        "shop": "custom",
        "title": game.title,
        "iconUrl": art(resources, game, "icon.png"),
        "libraryHeroImageUrl": art(resources, game, "hero.jpg"),
        "libraryImageUrl": art(resources, game, "header.png"),
        "logoImageUrl": art(resources, game, "logo.png"),
        "logoPosition": null,
        "coverImageUrl": art(resources, game, "cover.png"),
        "downloadSources": [],
    })
}

fn details(resources: &Path, game: &BundledGame) -> Value {
    let screenshots: Vec<Value> = game
        .screenshots
        .iter()
        .filter_map(|name| art(resources, game, name).as_str().map(str::to_string))
        .enumerate()
        .map(|(id, url)| json!({ "id": id, "path_thumbnail": url, "path_full": url }))
        .collect();
    let genres: Vec<Value> = game.genres.iter().map(|(id, name)| json!({ "id": id, "name": name })).collect();
    let empty = json!({ "minimum": "", "recommended": "" });
    json!({
        "objectId": game.object_id,
        "name": game.title,
        "steam_appid": 0,
        "detailed_description": game.description,
        "about_the_game": game.description,
        "short_description": game.about,
        "screenshots": screenshots,
        "developers": game.developers,
        "publishers": game.publishers,
        "genres": genres,
        "supported_languages": "English",
        // The sidebar shows only pc_requirements, so Linux gets its own list there.
        "pc_requirements": match game.linux_requirements {
            linux if !cfg!(windows) && !linux.is_empty() => json!({ "minimum": linux, "recommended": "" }),
            _ => json!({ "minimum": game.requirements.0, "recommended": game.requirements.1 }),
        },
        "mac_requirements": empty,
        "linux_requirements": { "minimum": game.linux_requirements, "recommended": "" },
        "release_date": { "coming_soon": false, "date": game.release_date },
        "content_descriptors": { "ids": [] },
    })
}

pub fn resource_dir(app: &AppHandle) -> PathBuf {
    #[cfg(mobile)]
    return mobile_art_dir(app);
    #[cfg(desktop)]
    app.path().resource_dir().unwrap_or_default()
}

/// Android keeps resources inside the APK, where they are no files for the `local:` scheme. So the
/// key art (not the screenshots, to keep the APK small) is built in and written to app data once.
#[cfg(mobile)]
fn mobile_art_dir(app: &AppHandle) -> PathBuf {
    macro_rules! art {
        ($dir:literal, $($name:literal),+) => {
            [$(($dir, $name, &include_bytes!(concat!("../../resources/", $dir, "/", $name))[..])),+]
        };
    }
    let root = app.path().app_data_dir().unwrap_or_default().join("bundled-art");
    let files = art!("bloodborne", "cover.png", "header.png", "hero.jpg", "icon.png", "logo.png")
        .into_iter()
        .chain(art!("horizon", "cover.png", "header.png", "hero.jpg", "icon.png", "logo.png"));
    for (dir, name, bytes) in files {
        let file = root.join(dir).join(name);
        if std::fs::metadata(&file).map(|m| m.len() == bytes.len() as u64).unwrap_or(false) {
            continue;
        }
        let written = std::fs::create_dir_all(file.parent().unwrap()).and_then(|_| std::fs::write(&file, bytes));
        if let Err(error) = written {
            eprintln!("[bundled] writing {} failed: {error}", file.display());
        }
    }
    root
}

/// `getGameShopDetails` for the custom shop: a bundled game's page, or null for the user's own games.
pub fn shop_details(app: &AppHandle, object_id: &str) -> Value {
    let Some(game) = find(object_id) else { return Value::Null };
    let resources = resource_dir(app);
    let mut page = details(&resources, game);
    page["assets"] = assets(&resources, game);
    page
}

/// On every start: stores each bundled game's art (its resource path moves with each AppImage
/// mount), so the catalogue and library can show it. Never adds a game to the library: the
/// player adds it from the store like any other game.
pub fn seed(store: &crate::store::Store, resources: &Path) -> Result<(), String> {
    for game in [&BLOODBORNE, &HORIZON] {
        let key = crate::games::game_key("custom", game.object_id);
        let mut art = assets(resources, game);
        art["updatedAt"] = json!(crate::library::now_ms());
        store.put("gameShopAssets", &key, &art)?;
        // The library record copied the art paths once; a gone `local:` path is an old mount, so
        // point it at this one. The player's own art still exists on disk and stays.
        crate::games::update(store, &key, |record| {
            for field in ["iconUrl", "libraryHeroImageUrl", "logoImageUrl"] {
                let stale = match record.get(field).and_then(Value::as_str) {
                    Some(url) => url.strip_prefix("local:").is_some_and(|path| !Path::new(path).exists()),
                    None => true,
                };
                if stale {
                    record.insert(field.into(), art[field].clone());
                }
            }
        })?;
        if game.object_id == BLOODBORNE.object_id {
            // Rewritten each start: the icon path moves with each AppImage mount.
            let catalogue = json!({ "language": "en", "achievements": trophy_catalogue(&art["iconUrl"]), "updatedAt": crate::library::now_ms() });
            store.put(crate::achievements::CATALOGUE, &key, &catalogue)?;
        }
    }
    Ok(())
}

/// The sha256 GitHub publishes for an asset, as `sha256:<hex>`.
fn asset_release(asset: &Value) -> Option<Release> {
    let url = asset["browser_download_url"].as_str()?;
    let hex = asset["digest"].as_str()?.strip_prefix("sha256:")?;
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| Release { url: url.to_string(), sha256: hex.to_ascii_lowercase() })
}

/// This OS's package of a releases/latest payload (pickPortRelease).
fn pick_lantern_release(release: &Value) -> Option<Release> {
    release["tag_name"].as_str()?;
    let asset = release["assets"].as_array()?.iter().find(|a| {
        a["name"].as_str().is_some_and(|n| {
            let n = n.to_ascii_lowercase();
            n.len() > "lanternengine-".len() + LANTERN_ASSET_SUFFIX.len() && n.starts_with("lanternengine-") && n.ends_with(LANTERN_ASSET_SUFFIX)
        })
    })?;
    asset_release(asset)
}

/// The newest stable launcher@ release with a verifiable package for this OS (pickLauncherRelease).
fn pick_horizon_release(releases: &Value) -> Option<Release> {
    releases.as_array()?.iter().find_map(|r| {
        if r["prerelease"].as_bool() == Some(true) || r["draft"].as_bool() == Some(true) {
            return None;
        }
        r["tag_name"].as_str().filter(|t| t.starts_with("launcher@"))?;
        let asset = r["assets"].as_array()?.iter().find(|a| a["name"] == HORIZON_ASSET)?;
        asset_release(asset)
    })
}

/// Whether `dir` holds a usable package: the launcher, plus for Lantern the engine probe
/// (in engine\ since 0.9.37, the package itself before; engineDirOf).
fn is_valid_dir(game: &BundledGame, dir: &Path) -> bool {
    let probe = |base: &Path| base.join("out").join(format!("bb-probe{}", std::env::consts::EXE_SUFFIX)).exists();
    dir.join(game.launcher_exe).exists() && (game.object_id != "bloodborne" || probe(&dir.join("engine")) || probe(dir))
}

/// The Tauri app data folder, unless only the Electron build's folder holds an install.
/// That one is used in place so the player's Lantern saves (in `user\`) stay put.
fn pick_install_dir(game: &BundledGame, app_data: &Path, electron_user_data: &Path) -> PathBuf {
    let own = app_data.join(game.install_dir);
    let electron = electron_user_data.join(game.install_dir);
    if !is_valid_dir(game, &own) && is_valid_dir(game, &electron) { electron } else { own }
}

fn install_dir(app: &AppHandle, game: &BundledGame) -> Result<PathBuf, String> {
    let app_data = app.path().chimaera_data_dir().map_err(|e| e.to_string())?;
    let electron = electron_user_data(&app.path().config_dir().map_err(|e| e.to_string())?);
    Ok(pick_install_dir(game, &app_data, &electron))
}

pub fn is_bundled(object_id: &str) -> bool {
    find(object_id).is_some()
}

fn known(object_id: &str) -> Result<&'static BundledGame, String> {
    find(object_id).ok_or_else(|| format!("Unknown bundled game: {object_id}"))
}

/// `getBundledGameSetup`.
pub fn setup(app: &AppHandle, object_id: &str) -> Result<Value, String> {
    let game = known(object_id)?;
    Ok(json!({ "installed": is_valid_dir(game, &install_dir(app, game)?) }))
}

fn spawn_in(app: &AppHandle, game: &BundledGame, dir: &Path, program: &Path) {
    let launch = crate::launch::LaunchCommand { command: program.to_string_lossy().into_owned(), args: vec![], env: vec![] };
    if let Err(error) = crate::launch::spawn_detached(&launch, dir) {
        let problem = format!("could not start the {}: {error}", game.label);
        let _ = app.emit("on-bundled-game-launch-error", [json!(game.object_id), json!([problem])]);
    }
}

/// `openBundledGameLauncher`: starts Lantern's or Horizon's own launcher, detached.
pub fn open_launcher(app: &AppHandle, object_id: &str) -> Result<Value, String> {
    let game = known(object_id)?;
    let dir = install_dir(app, game)?;
    spawn_in(app, game, &dir, &dir.join(game.launcher_exe));
    Ok(Value::Null)
}

/// What Play starts in a Lantern package: the game straight away once a game folder is set,
/// else the launcher, whose setup guide asks for one. Horizon's Play is its launcher.
fn play_program(game: &BundledGame, dir: &Path) -> PathBuf {
    let direct = if cfg!(windows) { dir.join("Bloodborne.exe") } else { dir.join("lantern.sh") };
    // lantern.sh remembers the last game folder here; Bloodborne.exe reads the launcher's settings.
    let configured = cfg!(windows) || dir.join("engine").join("out").join("game_dir.txt").exists();
    if game.object_id == "bloodborne" && configured && direct.exists() { direct } else { dir.join(game.launcher_exe) }
}

/// Bloodborne's library key while its game runs: the engine (bb-probe, which run.sh execs on
/// Linux and bb-start.exe starts on Windows) or Windows' Bloodborne.exe, which waits for it.
/// Not the launcher, and not bb-start on Linux, which is a bash script.
pub fn running_key(app: &AppHandle, running: &std::collections::HashSet<String>) -> Option<String> {
    let dir = install_dir(app, &BLOODBORNE).ok()?;
    // sysinfo reports resolved paths on Linux; Windows canonicalize would add a \\?\ prefix.
    let dir = if cfg!(windows) { dir } else { std::fs::canonicalize(&dir).unwrap_or(dir) };
    game_binaries(&dir).iter().any(|exe| running.contains(&crate::watcher::path_key(&exe.to_string_lossy()))).then(|| crate::games::game_key("custom", BLOODBORNE.object_id))
}

fn game_binaries(dir: &Path) -> Vec<PathBuf> {
    let engine = if dir.join("engine").join("out").exists() { dir.join("engine") } else { dir.to_path_buf() };
    let mut list = vec![engine.join("out").join(format!("bb-probe{}", std::env::consts::EXE_SUFFIX))];
    if cfg!(windows) {
        list.push(dir.join("Bloodborne.exe"));
    }
    list
}

// ---- trophies (Electron's bloodborne.ts syncTrophies) -----------------------------

/// Lantern's trophy ids index this list: (name, description, hidden).
const TROPHIES: &[(&str, &str, bool)] = &[
    ("Bloodborne", "All trophies acquired. Hats off!", false),
    ("Yharnam Sunrise", "You lived through the hunt, and saw another day.", true),
    ("Honouring Wishes", "Captivated by the moon presence, you pledge to watch over the hunter's dream.", true),
    ("Childhood's Beginning", "You became an infant Great One, lifting humanity into its next childhood.", true),
    ("Yharnam, Pthumerian Queen", "Defeat Yharnam, Blood Queen of the Old Labyrinth.", false),
    ("Hunter's Essence", "Acquire all hunter weapons.", false),
    ("Hunter's Craft", "Acquire all special hunter tools.", false),
    ("Weapon Master", "Acquire a weapon of the highest level.", false),
    ("Blood Gem Master", "Acquire an extremely precious blood gem.", false),
    ("Rune Master", "Acquire an extremely precious Caryll Rune.", false),
    ("Cainhurst", "Gain entry to Cainhurst, the lost and ruined castle.", false),
    ("The Choir", "Gain entry to the realm of the Choir, the high stratum of the Healing Church.", false),
    ("The Source of the Dream", "Discover the abandoned old workshop, the source of the hunter's dream.", false),
    ("Nightmare Lecture Building", "Gain entry into the Byrgenwerth lecture building, that drifts within the realm of nightmare.", false),
    ("Father Gascoigne", "Defeat Father Gascoigne.", false),
    ("Vicar Amelia", "Defeat Vicar Amelia.", false),
    ("Shadow of Yharnam", "Defeat the Shadows of Yharnam.", false),
    ("Rom, the Vacuous Spider", "Defeat Rom, the Vacuous Spider.", false),
    ("The One Reborn", "Defeat The One Reborn.", false),
    ("Micolash, Host of the Nightmare", "Defeat Micolash, Host of the Nightmare.", false),
    ("Mergo's Wet Nurse", "Defeat Mergo's Wet Nurse.", false),
    ("Cleric Beast", "Defeat the Cleric Beast.", false),
    ("Blood-starved Beast", "Defeat the Blood-starved Beast.", false),
    ("The Witch of Hemwick", "Defeat the Witch of Hemwick.", false),
    ("Darkbeast Paarl", "Defeat Darkbeast Paarl.", false),
    ("Amygdala", "Defeat Great One: Amygdala.", false),
    ("Martyr Logarius", "Defeat Martyr Logarius.", false),
    ("Celestial Emissary", "Defeat the Celestial Emissary.", false),
    ("Ebrietas, Daughter of the Cosmos", "Defeat Ebrietas, Daughter of the Cosmos.", false),
    ("Blood Gem Contact", "Acquire a blood gem that imbues hunter weapons with special strength.", false),
    ("Rune Contact", "Acquire a Caryll Rune that endows hunters with special strength.", false),
    ("Chalice of Pthumeru", "Acquire the Chalice of Pthumeru that seals the catacombs that form a web deep below Yharnam.", false),
    ("Chalice of Ailing Loran", "Acquire the Chalice of Ailing Loran that seals the tragic land lost to the sands.", false),
    ("Chalice of Isz", "Acquire the Great Chalice of Isz that seals the home of the cosmic kin.", false),
    ("Old Hunter's Essence", "Acquire all old hunter weapons.", false),
    ("Orphan of Kos", "Defeat Great One: Orphan of Kos.", false),
    ("Ludwig, the Holy Blade", "Defeat the beast that was once Ludwig, the Holy Blade.", false),
    ("Lady Maria of the Astral Clocktower", "Defeat Lady Maria of the Astral Clocktower.", false),
    ("Living Failures", "Defeat the failed attempts to become Great Ones.", false),
    ("Laurence, the First Vicar", "Defeat the beast that was once Laurence, the First Vicar.", false),
];

/// trophyAchievementName: "Yharnam Sunrise" is YHARNAM_SUNRISE; each run of other characters is one `_`.
fn trophy_name(display: &str) -> String {
    let mut name = String::new();
    for c in display.to_uppercase().chars() {
        if c.is_ascii_alphanumeric() {
            name.push(c);
        } else if !name.ends_with('_') {
            name.push('_');
        }
    }
    name
}

/// The achievement catalogue, in Hydra's shape, with Bloodborne's icon for every trophy.
fn trophy_catalogue(icon: &Value) -> Value {
    Value::Array(
        TROPHIES
            .iter()
            .map(|(display, description, hidden)| json!({ "name": trophy_name(display), "displayName": display, "description": description, "icon": icon, "icongray": icon, "hidden": hidden }))
            .collect(),
    )
}

/// trophies.log lines are "<trophy id> <unix seconds>"; unknown ids are skipped.
fn parse_trophy_log(text: &str) -> Vec<crate::achievement_files::Unlock> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let (id, secs) = (parts.next()?.parse::<usize>().ok()?, parts.next()?.parse::<i64>().ok()?);
            parts.next().is_none().then_some(())?;
            Some(crate::achievement_files::Unlock { name: trophy_name(TROPHIES.get(id)?.0), unlock_time: secs * 1000 })
        })
        .collect()
}

/// `%NAME%` expanded from the environment, as Lantern's launcher does.
fn expand(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        let Some(len) = rest[start + 1..].find('%') else { break };
        let name = &rest[start + 1..start + 1 + len];
        out.push_str(&rest[..start]);
        match std::env::var(name) {
            Ok(v) if !name.is_empty() => out.push_str(&v),
            _ => out.push_str(&rest[start..start + len + 2]),
        }
        rest = &rest[start + len + 2..];
    }
    out + rest
}

/// savesDir: where the engine writes saves and trophies.log, per Lantern's settings.json
/// (`user_dir`, else the package's user folder; a `player_profile` other than main has its own).
fn saves_dir(package: &Path, settings: &Value) -> PathBuf {
    let root = settings["user_dir"].as_str().filter(|d| !d.is_empty()).map_or_else(|| package.join("user"), |d| PathBuf::from(expand(d)));
    let profile: String = settings["player_profile"].as_str().unwrap_or_default().chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-')).collect();
    let profile = profile.trim();
    if profile.is_empty() || profile.eq_ignore_ascii_case("main") { root } else { root.join("profiles").join(profile) }
}

/// The unlocks in Bloodborne's trophies.log, while Bloodborne is in the library.
pub fn trophy_unlocks(app: &AppHandle) -> Option<Vec<crate::achievement_files::Unlock>> {
    let game = app.state::<crate::store::Store>().get("games", &crate::games::game_key("custom", BLOODBORNE.object_id)).ok()?;
    if game.is_null() || game["isDeleted"].as_bool().unwrap_or(false) {
        return None;
    }
    // Lantern's launcher keeps settings.json in the roaming AppData folder (~/.config on Linux).
    let settings_file = app.path().config_dir().ok()?.join("Lantern Engine").join("settings.json");
    let settings = std::fs::read_to_string(settings_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let log = saves_dir(&install_dir(app, &BLOODBORNE).ok()?, &settings).join("trophies.log");
    let unlocks = parse_trophy_log(&std::fs::read_to_string(log).ok()?);
    (!unlocks.is_empty()).then_some(unlocks)
}

/// `openGame` for a bundled game.
pub fn play(app: &AppHandle, object_id: &str) -> Result<Value, String> {
    let game = known(object_id)?;
    let dir = install_dir(app, game)?;
    spawn_in(app, game, &dir, &play_program(game, &dir));
    Ok(Value::Null)
}

// One install at a time per game (BLOODBORNE, HORIZON); a second click waits for the first.
static INSTALLING: [tokio::sync::Mutex<()>; 2] = [tokio::sync::Mutex::const_new(()), tokio::sync::Mutex::const_new(())];

/// `downloadBundledGame`: installs the latest release. The game's own launcher keeps it current after that.
// shortcut: no migrateLegacyData (Mrsuss60 port and old launcher saves) and no NSIS "Include Bloodborne" marker; Electron builds did both already.
pub async fn download(app: &AppHandle, object_id: &str) -> Result<Value, String> {
    let game = known(object_id)?;
    let _guard = INSTALLING[usize::from(game.object_id != "bloodborne")].lock().await;
    let target = install_dir(app, game)?;
    let scratch = app.path().chimaera_data_dir().map_err(|e| e.to_string())?;
    let zip_path = scratch.join(format!("{}.download.part", game.install_dir));
    let extract_dir = scratch.join(format!("{}.tmp", game.install_dir));
    let progress = |phase: &str, percent: u64| {
        let _ = app.emit("on-bundled-game-progress", [json!({ "id": game.object_id, "phase": phase, "percent": percent })]);
    };
    let result = install(game, &target, &zip_path, &extract_dir, &progress).await;
    let _ = std::fs::remove_file(&zip_path);
    let _ = std::fs::remove_dir_all(&extract_dir);
    result.map(|()| Value::Null)
}

async fn install(game: &BundledGame, target: &Path, zip_path: &Path, extract_dir: &Path, progress: &(dyn Fn(&str, u64) + Sync)) -> Result<(), String> {
    let label = game.label;
    // GitHub's API refuses requests without a User-Agent.
    let client = reqwest::Client::builder().user_agent("Chimaera").build().map_err(|e| e.to_string())?;
    let response = client.get(game.releases_url).header("Accept", "application/vnd.github+json").send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("{label} release lookup failed: HTTP {}", response.status().as_u16()));
    }
    let payload: Value = response.json().await.map_err(|e| e.to_string())?;
    let release = (game.pick_release)(&payload).ok_or_else(|| format!("No {label} release has a verifiable zip"))?;

    let mut response = client.get(&release.url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("{label} download failed: HTTP {}", response.status().as_u16()));
    }
    if let Some(parent) = zip_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let total = response.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(zip_path).map_err(|e| e.to_string())?;
    let (mut hash, mut received, mut last) = (Sha256::new(), 0u64, u64::MAX);
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        hash.update(&chunk);
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        let percent = if total > 0 { received * 100 / total } else { 0 };
        if percent != last {
            last = percent;
            progress("downloading", percent);
        }
    }
    drop(file);
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if digest != release.sha256 {
        return Err(format!("{label} download is corrupted (checksum mismatch)"));
    }

    progress("extracting", 0);
    let (zip, out) = (zip_path.to_path_buf(), extract_dir.to_path_buf());
    let is_tar_gz = release.url.ends_with(".tar.gz");
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let _ = std::fs::remove_dir_all(&out);
        let file = std::fs::File::open(&zip).map_err(|e| e.to_string())?;
        // Both refuse entries whose paths escape `out`; tar keeps the exec bits.
        if is_tar_gz {
            tar::Archive::new(flate2::read::GzDecoder::new(file)).unpack(&out).map_err(|e| e.to_string())
        } else {
            zip::ZipArchive::new(file).and_then(|mut archive| archive.extract(&out)).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    progress("extracting", 100);
    swap_in(game, extract_dir, target)
}

/// Moves the extracted package into place last, so a failed attempt never leaves a
/// half-installed one. Windows refuses the first rename while the game runs, which
/// aborts and leaves the old package untouched.
fn swap_in(game: &BundledGame, extract_dir: &Path, target: &Path) -> Result<(), String> {
    // Some release zips wrap everything in one folder.
    let inner: Vec<PathBuf> = std::fs::read_dir(extract_dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path())
        .collect();
    let package = if !is_valid_dir(game, extract_dir) && inner.len() == 1 { inner[0].clone() } else { extract_dir.to_path_buf() };
    if !is_valid_dir(game, &package) {
        return Err(format!("Archive is missing {}", game.launcher_exe));
    }
    let mut old = target.as_os_str().to_owned();
    old.push(".old");
    let old = PathBuf::from(old);
    let _ = std::fs::remove_dir_all(&old);
    if target.exists() {
        std::fs::rename(target, &old).map_err(|e| e.to_string())?;
    }
    if let Err(error) = std::fs::rename(&package, target) {
        if old.exists() {
            let _ = std::fs::rename(&old, target);
        }
        return Err(error.to_string());
    }
    if !old.exists() {
        return Ok(());
    }
    for name in game.kept {
        let source = old.join(name);
        if !source.exists() {
            continue;
        }
        let dest = target.join(name);
        let _ = std::fs::remove_dir_all(&dest);
        let _ = std::fs::remove_file(&dest);
        // Leaves `.old` in place on failure so the player's files are never lost.
        std::fs::rename(&source, &dest).map_err(|e| format!("could not keep {name}: {e}"))?;
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trophy_names_match_electron() {
        assert_eq!(trophy_name("Yharnam Sunrise"), "YHARNAM_SUNRISE");
        assert_eq!(trophy_name("Ludwig, the Holy Blade"), "LUDWIG_THE_HOLY_BLADE");
        assert_eq!(trophy_name("Childhood's Beginning"), "CHILDHOOD_S_BEGINNING");
        assert_eq!(TROPHIES.len(), 40);
    }

    #[test]
    fn parses_trophy_log_lines() {
        let unlocks = parse_trophy_log("1 1700000000\r\nbad line\n99 1700000001\n 0 5 \n2 3 4\n");
        let got: Vec<(String, i64)> = unlocks.into_iter().map(|u| (u.name, u.unlock_time)).collect();
        assert_eq!(got, [("YHARNAM_SUNRISE".to_string(), 1_700_000_000_000), ("BLOODBORNE".to_string(), 5000)]);
    }

    #[test]
    fn saves_dir_follows_lantern_settings() {
        let package = Path::new("/p");
        assert_eq!(saves_dir(package, &Value::Null), package.join("user"));
        assert_eq!(saves_dir(package, &json!({ "player_profile": "Main" })), package.join("user"));
        assert_eq!(saves_dir(package, &json!({ "user_dir": "/u", "player_profile": "Hunter 2/.." })), Path::new("/u").join("profiles").join("Hunter 2"));
    }

    #[test]
    fn expands_percent_variables() {
        std::env::set_var("CHIMAERA_TEST_DIR", "/x");
        assert_eq!(expand("%CHIMAERA_TEST_DIR%/saves"), "/x/saves");
        assert_eq!(expand("%NOPE_NOT_SET%/a%"), "%NOPE_NOT_SET%/a%");
    }

    #[test]
    fn bloodborne_binaries_are_the_engine() {
        let dir = std::env::temp_dir().join(format!("chimaera-bb-bin-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("engine").join("out")).unwrap();
        let probe = format!("bb-probe{}", std::env::consts::EXE_SUFFIX);
        assert_eq!(game_binaries(&dir)[0], dir.join("engine").join("out").join(&probe));
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(game_binaries(&dir)[0], dir.join("out").join(&probe));
    }

    #[test]
    fn pages_list_only_art_that_exists() {
        let resources = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(resources.join("bloodborne")).unwrap();
        std::fs::write(resources.join("bloodborne").join("screenshot-015.jpg"), b"").unwrap();
        std::fs::write(resources.join("bloodborne").join("cover.png"), b"").unwrap();
        let page = details(&resources, &BLOODBORNE);
        assert_eq!(page["screenshots"].as_array().unwrap().len(), 1);
        assert_eq!(page["screenshots"][0]["id"], 0);
        assert_eq!(page["genres"][1], json!({ "id": "3", "name": "RPG" }));
        let art = assets(&resources, &BLOODBORNE);
        assert!(art["coverImageUrl"].as_str().unwrap().starts_with("local:"));
        assert!(art["heroImageUrl"].is_null() && art["libraryHeroImageUrl"].is_null());
        std::fs::remove_dir_all(&resources).unwrap();
    }

    #[test]
    fn detects_both_lantern_layouts() {
        let user_data = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        let dir = user_data.join("lantern-engine");
        std::fs::create_dir_all(dir.join("engine").join("out")).unwrap();
        assert!(!is_valid_dir(&BLOODBORNE, &dir));
        std::fs::write(dir.join(LANTERN_LAUNCHER), b"").unwrap();
        std::fs::write(dir.join("engine").join("out").join(format!("bb-probe{}", std::env::consts::EXE_SUFFIX)), b"").unwrap();
        assert!(is_valid_dir(&BLOODBORNE, &dir));
        assert!(!is_valid_dir(&HORIZON, &user_data.join("horizon-launcher")));
        // Only the Electron folder holds an install: it is used in place.
        let own = user_data.join("tauri");
        assert_eq!(pick_install_dir(&BLOODBORNE, &own, &user_data), dir);
        assert_eq!(pick_install_dir(&HORIZON, &own, &user_data), own.join("horizon-launcher"));
        std::fs::remove_dir_all(&user_data).unwrap();
    }

    #[test]
    fn picks_verifiable_release_zips() {
        let digest = format!("sha256:{}", "AB".repeat(32));
        let lantern = json!({ "tag_name": "v1", "assets": [
            { "name": "LanternEngine-1.0-linux.zip", "browser_download_url": "x", "digest": digest },
            { "name": "LanternEngine-1.0-win64.zip", "browser_download_url": "w", "digest": digest },
            { "name": "LanternEngine-v1.0-linux-x64.tar.gz", "browser_download_url": "l", "digest": digest },
        ]});
        let ours = if cfg!(windows) { "w" } else { "l" };
        assert_eq!(pick_lantern_release(&lantern), Some(Release { url: ours.into(), sha256: "ab".repeat(32) }));
        let unsigned = json!({ "tag_name": "v1", "assets": [{ "name": "LanternEngine-1-win64.zip", "browser_download_url": "u" }] });
        assert_eq!(pick_lantern_release(&unsigned), None);
        let asset = |url: &str| json!({ "name": HORIZON_ASSET, "browser_download_url": url, "digest": digest });
        let horizon = json!([
            { "tag_name": "v26.3", "assets": [asset("game")] },
            { "tag_name": "launcher@2", "prerelease": true, "assets": [asset("pre")] },
            { "tag_name": "launcher@1", "assets": [asset("stable")] },
        ]);
        assert_eq!(pick_horizon_release(&horizon).unwrap().url, "stable");
    }

    #[test]
    #[ignore = "downloads the Horizon launcher from GitHub"]
    fn installs_live_horizon_release() {
        let root = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        let target = root.join("horizon-launcher");
        let progress = |_: &str, _: u64| {};
        tauri::async_runtime::block_on(install(&HORIZON, &target, &root.join("h.zip.part"), &root.join("h.tmp"), &progress)).unwrap();
        assert!(is_valid_dir(&HORIZON, &target));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn seed_refreshes_art_without_adding_to_library() {
        let store = crate::store::Store::memory().unwrap();
        let resources = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(resources.join("bloodborne")).unwrap();
        std::fs::write(resources.join("bloodborne").join("cover.png"), b"").unwrap();
        seed(&store, &resources).unwrap();
        // Not in the library until the player adds it.
        assert!(store.get("games", "custom:horizon").unwrap().is_null());
        crate::games::add_to_library(&store, "custom", "bloodborne", "Bloodborne", None).unwrap();
        assert!(store.get("gameShopAssets", "custom:bloodborne").unwrap()["coverImageUrl"].as_str().unwrap().starts_with("local:"));
        // An old AppImage mount's hero path is replaced; the player's own logo stays.
        std::fs::write(resources.join("bloodborne").join("hero.jpg"), b"").unwrap();
        let own_logo = resources.join("own-logo.png");
        std::fs::write(&own_logo, b"").unwrap();
        crate::games::update(&store, "custom:bloodborne", |g| {
            g.insert("libraryHeroImageUrl".into(), json!("local:/tmp/.mount_gone/bloodborne/hero.jpg"));
            g.insert("logoImageUrl".into(), json!(format!("local:{}", own_logo.to_string_lossy())));
        })
        .unwrap();
        seed(&store, &resources).unwrap();
        let record = store.get("games", "custom:bloodborne").unwrap();
        assert_eq!(record["libraryHeroImageUrl"], json!(format!("local:{}", resources.join("bloodborne").join("hero.jpg").to_string_lossy())));
        assert_eq!(record["logoImageUrl"], json!(format!("local:{}", own_logo.to_string_lossy())));
        std::fs::remove_dir_all(&resources).unwrap();
    }

    #[test]
    fn play_starts_the_game_once_a_folder_is_set() {
        let dir = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("engine").join("out")).unwrap();
        let direct = dir.join(if cfg!(windows) { "Bloodborne.exe" } else { "lantern.sh" });
        std::fs::write(&direct, b"").unwrap();
        if !cfg!(windows) {
            assert_eq!(play_program(&BLOODBORNE, &dir), dir.join(LANTERN_LAUNCHER));
            std::fs::write(dir.join("engine").join("out").join("game_dir.txt"), b"/g").unwrap();
        }
        assert_eq!(play_program(&BLOODBORNE, &dir), direct);
        assert_eq!(play_program(&HORIZON, &dir), dir.join(HORIZON.launcher_exe));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    #[ignore = "downloads Lantern Engine from GitHub"]
    fn installs_live_lantern_release() {
        let root = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        let target = root.join("lantern-engine");
        let progress = |_: &str, _: u64| {};
        tauri::async_runtime::block_on(install(&BLOODBORNE, &target, &root.join("l.part"), &root.join("l.tmp"), &progress)).unwrap();
        assert!(is_valid_dir(&BLOODBORNE, &target));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn update_keeps_player_files_and_unwraps_one_folder() {
        let root = std::env::temp_dir().join(format!("chimaera-bundled-{}", uuid::Uuid::new_v4()));
        let (target, extract) = (root.join("lantern-engine"), root.join("tmp"));
        let package = extract.join("LanternEngine-1.0");
        std::fs::create_dir_all(package.join("out")).unwrap();
        std::fs::write(package.join(LANTERN_LAUNCHER), b"new").unwrap();
        std::fs::write(package.join("out").join(format!("bb-probe{}", std::env::consts::EXE_SUFFIX)), b"").unwrap();
        std::fs::write(package.join("lantern.ini"), b"default").unwrap();
        std::fs::create_dir_all(target.join("user")).unwrap();
        std::fs::write(target.join("user").join("save.dat"), b"save").unwrap();
        std::fs::write(target.join("lantern.ini"), b"mine").unwrap();
        swap_in(&BLOODBORNE, &extract, &target).unwrap();
        assert_eq!(std::fs::read(target.join(LANTERN_LAUNCHER)).unwrap(), b"new");
        assert_eq!(std::fs::read(target.join("user").join("save.dat")).unwrap(), b"save");
        assert_eq!(std::fs::read(target.join("lantern.ini")).unwrap(), b"mine");
        assert!(!root.join("lantern-engine.old").exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
