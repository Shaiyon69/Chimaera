//! Cyberpunk 2077 beyond plain files: REDmod deploy, and what the launch needs for RED4ext, CET and REDmod.
//! Sources: the Nexus Mods app's `RedModDeployTool.cs` and Vortex's `redmod.deploy.ts` (2026-12-02).

use super::deploy::Entry;
use crate::launch::LaunchCommand;
use std::path::Path;
use std::process::{Command, Stdio};

pub const REDMOD_EXE: &str = "tools/redmod/bin/redMod.exe";
/// redMod's output; with `-modded` the game loads from here.
const REDMOD_OUTPUT: &str = "r6/cache/modded";
const FAILED_LINE: &str = "Commandlet deploy has failed.";
/// Exit codes are not trusted (under Proton they are lost): only this line means success.
const SUCCESS_LINE: &str = "Commandlet deploy has succeeded.";

/// A REDmod is a folder under `mods/` with an `info.json`.
fn is_redmod(dir: &Path) -> bool {
    dir.join("info.json").is_file()
}

/// REDmod folder names in load order: Chimaera's enabled mods in list order, then ones placed by hand.
/// shortcut: list order passed as is (later = loaded later); unverified which end wins, flip if REDmods conflict the wrong way.
pub fn redmods(store: &Path, mods: &[Entry], deployed: bool, game_dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    if deployed {
        for entry in mods.iter().filter(|m| m.enabled) {
            for dir in std::fs::read_dir(store.join(entry.store_name()).join("mods")).into_iter().flatten().flatten() {
                if let Some(name) = dir.file_name().to_str().filter(|_| is_redmod(&dir.path())) {
                    if !names.iter().any(|n| n == name) {
                        names.push(name.to_string());
                    }
                }
            }
        }
    }
    let mut by_hand: Vec<String> = std::fs::read_dir(game_dir.join("mods"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|d| is_redmod(&d.path()))
        .filter_map(|d| d.file_name().to_str().map(str::to_string))
        .filter(|n| !names.contains(n))
        .collect();
    by_hand.sort_by_key(|n| n.to_lowercase());
    names.extend(by_hand);
    // Only folders really in the game: a mod disabled by hand-deleting stays out.
    names.retain(|n| is_redmod(&game_dir.join("mods").join(n)));
    names
}

/// redMod rejects any line break but CRLF ("Non-existant mod selected").
pub fn modlist_text(names: &[String]) -> String {
    names.join("\r\n")
}

/// What the last deploy is compared with: the list, each REDmod's files (size and time) and the
/// game exe, so an updated mod under the same folder name or a game patch redeploys too.
/// shortcut: an update with identical sizes and preserved file times is missed; hash the files if that bites.
pub fn deploy_stamp(names: &[String], game_dir: &Path) -> String {
    fn walk(dir: &Path, sum: &mut (u64, u128)) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                walk(&entry.path(), sum);
            } else {
                sum.0 += meta.len();
                sum.1 += meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
            }
        }
    }
    let mut stamp = modlist_text(names);
    for dir in names.iter().map(|n| game_dir.join("mods").join(n)).chain([game_dir.join("bin/x64/Cyberpunk2077.exe")]) {
        let mut sum = (0, 0);
        match std::fs::metadata(&dir) {
            Ok(m) if m.is_file() => sum = (m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos())),
            _ => walk(&dir, &mut sum),
        }
        stamp.push_str(&format!("\n{} {}", sum.0, sum.1));
    }
    stamp
}

/// A path as redMod sees it: under Wine, Linux paths live on drive Z:.
pub fn windows_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) {
        text.into_owned()
    } else {
        format!("Z:{}", text.replace('/', "\\"))
    }
}

/// redMod's arguments. `-force`: it misses a reorder otherwise. `-root`: under Wine it guesses the root
/// wrong. `-rttiSchemaPath`: without it script compilation fails ("Imported classes ... must derive").
fn deploy_args(game_dir: &Path, modlist: &Path) -> Vec<String> {
    vec![
        "deploy".into(),
        "-force".into(),
        "-root".into(),
        windows_path(game_dir),
        format!("-rttiSchemaPath={}", windows_path(&game_dir.join("tools/redmod/metadata.json"))),
        format!("-modlist={}", windows_path(modlist)),
    ]
}

/// Windows: redMod itself, its output caught by [`run`].
pub fn deploy_command(game_dir: &Path, modlist: &Path) -> LaunchCommand {
    LaunchCommand { command: game_dir.join(REDMOD_EXE).to_string_lossy().into_owned(), args: deploy_args(game_dir, modlist), env: Vec::new() }
}

/// Wine: Proton loses a console program's output, so a batch file runs redMod and writes it to
/// `log` itself. A file, because the paths have spaces that a `cmd /c` line would mangle.
pub fn deploy_batch(game_dir: &Path, modlist: &Path, log: &Path) -> String {
    let bin = game_dir.join(REDMOD_EXE);
    // Quotes keep `&` and `^` literal; `%` still expands inside them, so it is doubled.
    let quote = |a: String| if a.starts_with('-') && !a.contains('=') || a == "deploy" { a } else { format!("\"{}\"", a.replace('%', "%%")) };
    let args: Vec<String> = deploy_args(game_dir, modlist).into_iter().map(quote).collect();
    format!("@echo off\r\ncd /d {}\r\nredMod.exe {} > {} 2>&1\r\n", quote(windows_path(bin.parent().unwrap_or(game_dir))), args.join(" "), quote(windows_path(log)))
}

/// Empties redMod's output, so a game started with `-modded` loads no stale REDmods.
pub fn clear_output(game_dir: &Path) -> Result<(), String> {
    let out = game_dir.join(REDMOD_OUTPUT);
    if out.is_dir() {
        std::fs::remove_dir_all(&out).map_err(|e| format!("{REDMOD_OUTPUT}: {e}"))?;
        std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Runs a deploy command to the end, its own output into `process_log`, then reads redMod's
/// output from `redmod_log` (the same file on Windows). Blocking.
pub fn run(command: &LaunchCommand, cwd: &Path, process_log: &Path, redmod_log: &Path) -> Result<(), String> {
    let mut cmd = Command::new(&command.command);
    crate::proton::use_host_env(&mut cmd).args(&command.args).envs(command.env.iter().cloned()).current_dir(cwd).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut output = String::new();
    // A Wine dialog or stuck wineserver must not hold the mods lock forever; one deadline for both runs.
    let started = std::time::Instant::now();
    // Under Proton redMod sometimes dies mid-stage with no error; a second run then succeeds.
    for _ in 0..2 {
        let _ = std::fs::remove_file(redmod_log);
        let file = std::fs::File::create(process_log).map_err(|e| e.to_string())?;
        cmd.stdout(file.try_clone().map_err(|e| e.to_string())?).stderr(file);
        let mut child = cmd.spawn().map_err(|e| format!("redMod: {e}"))?;
        while child.try_wait().map_err(|e| format!("redMod: {e}"))?.is_none() {
            if started.elapsed() > std::time::Duration::from_secs(600) {
                let _ = child.kill();
                return Err(format!("redMod did not finish in 10 minutes (log: {})", redmod_log.display()));
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        output = std::fs::read_to_string(redmod_log).unwrap_or_default();
        if !died_midway(&output) {
            break;
        }
    }
    failure(&output).map_or(Ok(()), |reason| Err(format!("{reason} (log: {})", redmod_log.display())))
}

/// A stage started, then neither the success nor the failure line nor an error: the process ended early.
/// An empty log (redMod never ran) is not retried.
fn died_midway(output: &str) -> bool {
    output.contains("[DEPLOY]") && !output.lines().map(str::trim).any(|l| l == SUCCESS_LINE || l == FAILED_LINE || l.contains("ERROR"))
}

/// redMod prints its reason as the last line before the failure line.
fn failure(output: &str) -> Option<String> {
    let lines: Vec<&str> = output.lines().map(str::trim).collect();
    if lines.contains(&SUCCESS_LINE) {
        return None;
    }
    let failed_at = lines.iter().position(|l| *l == FAILED_LINE).unwrap_or(lines.len());
    let reason = lines[..failed_at].iter().rev().find(|l| !l.is_empty() && !l.starts_with("[DEPLOY]"));
    Some(format!("REDmod deploy failed: {}", reason.unwrap_or(&"no result from redMod")))
}

/// Loader DLLs in `bin/x64` that Wine must take from the game folder: RED4ext (`winmm`), CET (`version`).
fn native_dlls(game_dir: &Path) -> Vec<&'static str> {
    ["winmm", "version"].into_iter().filter(|dll| game_dir.join("bin/x64").join(format!("{dll}.dll")).is_file()).collect()
}

/// REDmod 2.5 ships a script that its own compiler rejects ("Imported classes (like 'ISerializable') must
/// derive from something."), so every deploy fails at script compilation until it is patched.
/// The community fix (Nexus mod 36429) gives the class a parent or removes it.
pub const REDMOD_SCRIPT_FIX_MOD: u64 = 36429;
const REDMOD_BROKEN_SCRIPT: &str = "tools/redmod/scripts/mods/codeware/callbackSystem.script";

pub fn redmod_scripts_broken(game_dir: &Path) -> bool {
    std::fs::read_to_string(game_dir.join(REDMOD_BROKEN_SCRIPT)).is_ok_and(|s| s.lines().any(|l| l.trim() == "importonly abstract class ISerializable"))
}

pub fn has_redmods(game_dir: &Path) -> bool {
    std::fs::read_dir(game_dir.join("mods")).into_iter().flatten().flatten().any(|d| is_redmod(&d.path()))
}

/// Adds what the game folder's mods need to Chimaera's own launch of `Cyberpunk2077.exe`.
pub fn add_launch_needs(launch: &mut LaunchCommand, exe: &Path) {
    let Some(game_dir) = exe.parent().and_then(Path::parent).and_then(Path::parent).filter(|_| exe.file_name().is_some_and(|n| n.eq_ignore_ascii_case("Cyberpunk2077.exe"))) else { return };
    let dlls = native_dlls(game_dir);
    if !cfg!(windows) && !dlls.is_empty() && !launch.env.iter().any(|(k, _)| k == "WINEDLLOVERRIDES") {
        launch.env.push(("WINEDLLOVERRIDES".into(), format!("{}=n,b", dlls.join(","))));
    }
    if has_redmods(game_dir) && !launch.args.iter().any(|a| a == "-modded") {
        launch.args.push("-modded".into());
    }
}

/// The Steam launch options the mods need, when they need any.
pub fn steam_launch_line(game_dir: &Path) -> Option<String> {
    let dlls = if cfg!(windows) { Vec::new() } else { native_dlls(game_dir) };
    let modded = has_redmods(game_dir);
    match (dlls.is_empty(), modded) {
        (true, false) => None,
        (true, true) => Some("-modded".into()),
        (false, _) => Some(format!("WINEDLLOVERRIDES=\"{}=n,b\" %command%{}", dlls.join(","), if modded { " -modded" } else { "" })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamp_changes_when_a_redmod_changes_under_the_same_name() {
        let game = std::env::temp_dir().join(format!("chimaera-redmod-stamp-{}", uuid::Uuid::new_v4()));
        let info = game.join("mods/Foo/info.json");
        std::fs::create_dir_all(info.parent().unwrap()).unwrap();
        std::fs::write(&info, "{}").unwrap();
        let names = vec!["Foo".to_string()];
        let before = deploy_stamp(&names, &game);
        assert_eq!(before, deploy_stamp(&names, &game));
        std::fs::write(game.join("mods/Foo/sound.wav"), "new").unwrap();
        assert_ne!(before, deploy_stamp(&names, &game));
        std::fs::remove_dir_all(&game).unwrap();
    }

    #[test]
    fn spots_the_unpatched_redmod_script() {
        let game = std::env::temp_dir().join(format!("chimaera-redmod-script-{}", uuid::Uuid::new_v4()));
        let file = game.join(REDMOD_BROKEN_SCRIPT);
        assert!(!redmod_scripts_broken(&game));
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "importonly abstract class ISerializable\r\n{\r\n}\r\n").unwrap();
        assert!(redmod_scripts_broken(&game));
        std::fs::write(&file, "importonly abstract class ISerializable extends IScriptable\n{\n}\n").unwrap();
        assert!(!redmod_scripts_broken(&game));
        std::fs::remove_dir_all(&game).unwrap();
    }

    #[test]
    fn lists_redmods_in_order_then_by_hand() {
        let root = std::env::temp_dir().join(format!("chimaera-redmod-{}", uuid::Uuid::new_v4()));
        let (store, game) = (root.join("store"), root.join("game"));
        let a = Entry { id: "nexus-1".into(), version: "1".into(), enabled: true };
        let b = Entry { id: "nexus-2".into(), version: "1".into(), enabled: true };
        let off = Entry { id: "nexus-3".into(), version: "1".into(), enabled: false };
        for (entry, name) in [(&a, "Zeta"), (&b, "Alpha"), (&off, "Off")] {
            std::fs::create_dir_all(store.join(entry.store_name()).join("mods").join(name)).unwrap();
            std::fs::write(store.join(entry.store_name()).join("mods").join(name).join("info.json"), "{}").unwrap();
        }
        for name in ["Zeta", "Alpha", "hand b", "Hand a"] {
            std::fs::create_dir_all(game.join("mods").join(name)).unwrap();
            std::fs::write(game.join("mods").join(name).join("info.json"), "{}").unwrap();
        }
        std::fs::create_dir_all(game.join("mods/not a redmod")).unwrap();
        let mods = [a, b, off];
        assert_eq!(redmods(&store, &mods, true, &game), ["Zeta", "Alpha", "Hand a", "hand b"]);
        // Not deployed: the game folder's REDmods all count as placed by hand.
        assert_eq!(redmods(&store, &mods, false, &game), ["Alpha", "Hand a", "hand b", "Zeta"]);
        assert_eq!(modlist_text(&["A".into(), "B".into()]), "A\r\nB");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_redmod_failures() {
        assert_eq!(failure("[DEPLOY] Stage 1/5\r\nCommandlet deploy has succeeded.\r\n"), None);
        assert_eq!(failure("[DEPLOY] x\nScript compilation error in foo.script\nCommandlet deploy has failed."), Some("REDmod deploy failed: Script compilation error in foo.script".into()));
        assert_eq!(failure(""), Some("REDmod deploy failed: no result from redMod".into()));
        assert!(died_midway("[DEPLOY] Stage 3/5 - TweakDB Compilation\n"));
        assert!(!died_midway("ScriptCompiler: ERROR: x\nERROR: Script compilation has failed!"));
        assert!(!died_midway("Commandlet deploy has succeeded."));
        assert!(!died_midway(""));
    }

    #[test]
    fn writes_a_deploy_batch_with_quoted_paths() {
        if cfg!(windows) {
            return;
        }
        let bat = deploy_batch(Path::new("/g/Cyberpunk 2077"), Path::new("/m/list.txt"), Path::new("/m/my log.txt"));
        assert_eq!(bat, "@echo off\r\ncd /d \"Z:\\g\\Cyberpunk 2077\\tools\\redmod\\bin\"\r\nredMod.exe deploy -force -root \"Z:\\g\\Cyberpunk 2077\" \"-rttiSchemaPath=Z:\\g\\Cyberpunk 2077\\tools\\redmod\\metadata.json\" \"-modlist=Z:\\m\\list.txt\" > \"Z:\\m\\my log.txt\" 2>&1\r\n");
        let odd = deploy_batch(Path::new("/g/R&D 100%"), Path::new("/m/l.txt"), Path::new("/m/l.log"));
        assert!(odd.contains("-root \"Z:\\g\\R&D 100%%\""), "{odd}");
    }

    #[test]
    fn adds_launch_needs_only_to_cyberpunk() {
        let root = std::env::temp_dir().join(format!("chimaera-cp-{}", uuid::Uuid::new_v4()));
        let exe = root.join("bin/x64/Cyberpunk2077.exe");
        std::fs::create_dir_all(root.join("mods/R")).unwrap();
        std::fs::write(root.join("mods/R/info.json"), "{}").unwrap();
        std::fs::create_dir_all(root.join("bin/x64")).unwrap();
        std::fs::write(root.join("bin/x64/winmm.dll"), "").unwrap();
        let mut launch = LaunchCommand { command: exe.to_string_lossy().into_owned(), args: vec![], env: vec![] };
        add_launch_needs(&mut launch, &exe);
        assert_eq!(launch.args, ["-modded"]);
        if !cfg!(windows) {
            assert_eq!(launch.env, [("WINEDLLOVERRIDES".to_string(), "winmm=n,b".to_string())]);
            assert_eq!(steam_launch_line(&root).as_deref(), Some("WINEDLLOVERRIDES=\"winmm=n,b\" %command% -modded"));
        }
        let mut other = LaunchCommand { command: "x".into(), args: vec![], env: vec![] };
        add_launch_needs(&mut other, &root.join("bin/x64/Other.exe"));
        assert!(other.args.is_empty() && other.env.is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Live, Linux: redMod through umu in Steam's prefix, with a modlist naming no real mod, so it
    /// refuses without deploying. `cargo test --lib mods::cyberpunk -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_runs_redmod_under_proton() {
        let home = std::path::PathBuf::from(std::env::var("HOME").unwrap());
        let game = home.join(".local/share/Steam/steamapps/common/Cyberpunk 2077");
        let prefix = home.join(".local/share/Steam/steamapps/compatdata/1091500/pfx");
        let work = std::env::temp_dir().join(format!("chimaera redmod {}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&work).unwrap();
        let (modlist, log, batch) = (work.join("modlist.txt"), work.join("redmod.log"), work.join("deploy.bat"));
        std::fs::write(&modlist, modlist_text(&["No Such Mod Chimaera".into()])).unwrap();
        std::fs::write(&batch, deploy_batch(&game, &modlist, &log)).unwrap();
        let cmd = LaunchCommand { command: "C:\\windows\\system32\\cmd.exe".into(), args: vec!["/c".into(), windows_path(&batch)], env: vec![] };
        let proton = crate::proton::steam_prefix_proton(&prefix);
        let command = crate::proton::umu_command(&["umu-run".into()], cmd, "C:\\windows\\system32\\cmd.exe", proton.as_deref(), &crate::proton::umu_prefix(&prefix), None, false, false);
        let result = run(&command, &game.join("tools/redmod/bin"), &work.join("proton.log"), &log);
        println!("{result:?}\n--- redmod.log\n{}", std::fs::read_to_string(&log).unwrap_or_default());
        let _ = std::fs::remove_dir_all(&work);
        assert!(result.is_err());
    }
}
