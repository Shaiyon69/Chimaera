//! SMAPI, Stardew Valley's mod loader: installed from its GitHub releases with its own installer,
//! run without prompts (`--install --no-prompt --game-path`).

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SUCCESS_LINE: &str = "SMAPI is installed!";
const RELEASES: &str = "https://api.github.com/repos/Pathoschild/SMAPI/releases/latest";

/// SMAPI's Nexus page, which mods list as a requirement.
pub const NEXUS_MOD_ID: u64 = 2400;

pub fn is_installed(game_dir: &Path) -> bool {
    game_dir.join("smapi-internal").is_dir()
}

/// The Steam launch options that start SMAPI. Only Windows needs one: on Linux the installer puts
/// SMAPI behind the game's own launcher.
pub fn launch_line(game_dir: &Path) -> Option<String> {
    cfg!(windows).then(|| format!("\"{}\" %command%", game_dir.join("StardewModdingAPI.exe").display()))
}

/// (file name, download URL) of the newest installer zip.
pub async fn latest_installer() -> Result<(String, String), String> {
    let release: Value = super::thunderstore::client()?.get(RELEASES).send().await.and_then(|r| r.error_for_status()).map_err(|e| format!("SMAPI releases: {e}"))?.json().await.map_err(|e| e.to_string())?;
    release["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|a| {
            let name = a["name"].as_str()?;
            // `-installer-double-zipped.zip` is the same installer inside another zip.
            (name.starts_with("SMAPI-") && name.ends_with("-installer.zip") && !name.contains('/')).then(|| Some((name.to_string(), a["browser_download_url"].as_str()?.to_string())))?
        })
        .ok_or_else(|| "The latest SMAPI release has no installer".into())
}

/// `internal/<os>/SMAPI.Installer[.exe]` somewhere under the extracted zip.
fn find_installer(dir: &Path) -> Option<PathBuf> {
    let (os, exe) = if cfg!(windows) { ("windows", "SMAPI.Installer.exe") } else if cfg!(target_os = "macos") { ("macos", "SMAPI.Installer") } else { ("linux", "SMAPI.Installer") };
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let candidate = current.join("internal").join(os).join(exe);
        if candidate.is_file() {
            return Some(candidate);
        }
        stack.extend(std::fs::read_dir(&current).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()));
    }
    None
}

/// Extracts the installer zip into `tmp` and installs SMAPI into `game_dir`. Blocking.
pub fn install(zip: &Path, tmp: &Path, game_dir: &Path) -> Result<(), String> {
    // The Linux installer would put its Unix files into a Windows build run through Proton.
    if !cfg!(windows) && game_dir.join("Stardew Valley.exe").is_file() {
        return Err("This is the Windows build of Stardew (Proton): install SMAPI with its Windows installer".into());
    }
    super::deploy::extract(zip, tmp)?;
    let installer = find_installer(tmp).ok_or("The SMAPI download has no installer for this system")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // The zip reader drops the executable bit.
        std::fs::set_permissions(&installer, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    // A file, not a pipe: a full pipe would stall the installer while it is only polled.
    let log_path = tmp.join("installer.log");
    let log = std::fs::File::create(&log_path).map_err(|e| e.to_string())?;
    let mut child = Command::new(&installer)
        .args(["--install", "--no-prompt", "--game-path"])
        .arg(game_dir)
        .current_dir(installer.parent().unwrap_or(tmp))
        // Closed stdin: on a bad path the installer would otherwise wait for an answer.
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log)
        .spawn()
        .map_err(|e| format!("SMAPI installer: {e}"))?;
    let started = Instant::now();
    loop {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() {
            break;
        }
        // It can retry a locked file forever with prompts off.
        if started.elapsed() > Duration::from_secs(180) {
            let _ = child.kill();
            return Err("The SMAPI installer did not finish in 3 minutes".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    let log = std::fs::read_to_string(&log_path).unwrap_or_default();
    match failure(&log, is_installed(game_dir)) {
        Some(reason) => Err(format!("SMAPI did not install: {reason}")),
        None => Ok(()),
    }
}

/// `smapi-internal` alone proves nothing on an update, since an earlier install left it. Only the
/// installer's own success line ("SMAPI is installed! ...", checked in 4.5.2) counts.
fn failure(log: &str, installed: bool) -> Option<String> {
    if installed && log.contains(SUCCESS_LINE) {
        return None;
    }
    let last: Vec<&str> = log.lines().filter(|l| !l.trim().is_empty()).collect();
    Some(last[last.len().saturating_sub(3)..].join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_update_counts_only_with_the_success_line() {
        assert_eq!(failure("Extracting install files...\nSMAPI is installed! Launch the game the same way as before to play with mods.\n", true), None);
        assert_eq!(failure("Extracting install files...\nOops! The installer couldn't delete x\n", true).as_deref(), Some("Extracting install files... Oops! The installer couldn't delete x"));
        assert!(failure("SMAPI is installed!", false).is_some());
    }

    /// Live: installs the newest SMAPI into a copy of the user's game folder (the real one is not touched).
    /// `cargo test --lib mods::smapi -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_installs_into_a_copy() {
        let real = PathBuf::from(std::env::var("HOME").unwrap()).join(".local/share/Steam/steamapps/common/Stardew Valley");
        let work = std::env::temp_dir().join(format!("chimaera-smapi-{}", uuid::Uuid::new_v4()));
        let game = work.join("game");
        std::fs::create_dir_all(&work).unwrap();
        assert!(Command::new("cp").arg("-a").arg(&real).arg(&game).status().unwrap().success());
        let zip = work.join("installer.zip");
        tauri::async_runtime::block_on(async {
            let (name, url) = latest_installer().await.unwrap();
            println!("{name}");
            let bytes = super::super::thunderstore::client().unwrap().get(url).send().await.unwrap().bytes().await.unwrap();
            std::fs::write(&zip, bytes).unwrap();
        });
        let result = install(&zip, &work.join("tmp"), &game);
        let ok = is_installed(&game);
        println!("{result:?}; mods: {:?}", std::fs::read_dir(game.join("Mods")).map(|d| d.flatten().map(|e| e.file_name()).collect::<Vec<_>>()));
        let _ = std::fs::remove_dir_all(&work);
        result.unwrap();
        assert!(ok && !is_installed(&real));
    }
}
