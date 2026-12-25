//! Local backups of emulator saves: one PSP, GameCube or Wii save, or a whole PS1/PS2 memory card.
//! Each is a tar with a JSON sidecar in `<save backups>/emulation/<platform>/`. Hydra keeps these in
//! its cloud; here nothing leaves the PC. Cards are copied whole, so no code edits a card's contents.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::file_saves;
use crate::library::iso_now;
use crate::memcard_saves;
use crate::save_backups::{backup_path, backups_dir, delete_in, list_in, store_in};
use crate::store::Store;

/// The saved file or folder inside each tar.
const ENTRY: &str = "save";
const MAX_LABEL: usize = 80;
/// One change at a time, so a backup never reads a save that a restore is swapping.
static BUSY: Mutex<()> = Mutex::new(());

fn system_of(platform: &str) -> Result<&'static str, String> {
    match platform {
        "ps1" => Ok("ps1"),
        "ps2" => Ok("ps2"),
        "psp" => Ok("psp"),
        "gamecube" | "wii" => Ok("dolphin"),
        _ => Err("emulation-backup/unknown-platform".into()),
    }
}

fn dir_of(app: &AppHandle, platform: &str) -> Result<PathBuf, String> {
    system_of(platform)?;
    Ok(backups_dir(app)?.join("emulation").join(platform))
}

fn executable(app: &AppHandle, platform: &str) -> Result<Option<PathBuf>, String> {
    let config = crate::emulators::get_config(&app.state::<Store>(), system_of(platform)?)?;
    Ok(config["executablePath"].as_str().map(PathBuf::from))
}

/// Whether `path` is a place this platform's saves live, whether or not a save is there now.
fn is_save_location(platform: &str, executable: Option<&Path>, path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return false;
    }
    match memcard_saves::Platform::parse(platform) {
        Some(card) => card.is_card_name(path),
        None => executable.is_some_and(|exe| file_saves::is_save_location(platform, exe, path)),
    }
}

/// Whether `path` holds what this platform keeps: a folder for PSP and Wii, a file for GameCube, a formatted card.
fn is_save(platform: &str, path: &Path) -> bool {
    match platform {
        "psp" | "wii" => path.is_dir(),
        "gamecube" => path.is_file(),
        _ => path.is_file() && memcard_saves::inspect(platform, &path.to_string_lossy()) == "formatted",
    }
}

/// An open emulator holds saves in memory and would write them over a restored one.
fn emulator_running(platform: &str, executable: Option<&Path>) -> bool {
    // KDE's file manager is also called "dolphin", so Linux needs the full emulator name.
    let name = match platform {
        "ps1" => "duckstation",
        "ps2" => "pcsx2",
        "psp" => "ppsspp",
        _ if cfg!(windows) => "dolphin",
        _ => "dolphin-emu",
    };
    let mut system = sysinfo::System::new();
    let kind = sysinfo::ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::Always);
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true, kind);
    system.processes().values().any(|p| p.name().to_string_lossy().to_lowercase().contains(name) || (executable.is_some() && p.exe() == executable))
}

fn copy_in(dir: &Path, source: &Path, mut meta: Value) -> Result<Value, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!(".{}.part", uuid::Uuid::new_v4()));
    let packed = (|| {
        let mut tar = tar::Builder::new(fs::File::create(&part)?);
        if source.is_dir() { tar.append_dir_all(ENTRY, source)? } else { tar.append_path_with_name(source, ENTRY)? }
        tar.into_inner()?.sync_all()
    })();
    // Files are named by the millisecond: wait for a free one, or this copy would replace another backup.
    let mut created_at = iso_now();
    while dir.join(format!("{}.tar", created_at.replace([':', '.'], "-"))).exists() {
        std::thread::sleep(std::time::Duration::from_millis(1));
        created_at = iso_now();
    }
    meta["createdAt"] = json!(created_at);
    let stored = packed.map_err(|e: std::io::Error| e.to_string()).and_then(|()| store_in(dir, &part, meta));
    let _ = fs::remove_file(&part);
    stored
}

/// Unpacks next to `target`, checks the result, then swaps it in by rename. The old save returns if the swap fails.
fn put_back(platform: &str, tar_path: &Path, target: &Path) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    // A linked card or save folder keeps its link: the file it points to is replaced.
    let target = &fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let parent = target.parent().ok_or("emulation-backup/not-on-this-pc")?;
    fs::create_dir_all(parent).map_err(text)?;
    let staging = parent.join(format!(".chimaera-restore-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&staging).map_err(text)?;
    let (fresh, old) = (staging.join(ENTRY), staging.join("old"));
    let unpacked = fs::File::open(tar_path).and_then(|f| tar::Archive::new(f).unpack(&staging)).map_err(text);
    let ready = unpacked.and_then(|()| if is_save(platform, &fresh) { Ok(()) } else { Err("emulation-backup/damaged".into()) });
    let swapped = ready.and_then(|()| {
        let had_old = target.exists();
        if had_old {
            fs::rename(target, &old).map_err(text)?;
        }
        fs::rename(&fresh, target).map_err(|e| {
            if had_old {
                let _ = fs::rename(&old, target);
            }
            e.to_string()
        })
    });
    // An "old" left behind by a failed swap is the only copy in place: keep it.
    if swapped.is_ok() || !old.exists() {
        let _ = fs::remove_dir_all(&staging);
    }
    swapped
}

fn relabel(dir: &Path, file: &str, label: &str) -> Result<(), String> {
    let sidecar = backup_path(dir, file)?.with_extension("json");
    let mut meta: Value = serde_json::from_str(&fs::read_to_string(&sidecar).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    meta["label"] = json!(label.trim().chars().take(MAX_LABEL).collect::<String>());
    let part = sidecar.with_extension("json.part");
    fs::write(&part, serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&part, &sidecar).map_err(|e| e.to_string())
}

fn meta(platform: &str, source: &Path, title: &str, before_restore: bool) -> Value {
    json!({
        "label": "", "title": title, "platform": platform, "source": source, "beforeRestore": before_restore,
        "hostname": sysinfo::System::host_name().unwrap_or_default(),
    })
}

fn restore(dir: &Path, platform: &str, executable: Option<&Path>, file: &str) -> Result<Value, String> {
    let tar_path = backup_path(dir, file)?;
    let backup = list_in(dir).into_iter().find(|b| b["file"] == file).ok_or("emulation-backup/not-found")?;
    let source = PathBuf::from(backup["source"].as_str().unwrap_or_default());
    // The sidecar may come from another PC through a shared backups folder.
    if !is_save_location(platform, executable, &source) {
        return Err("emulation-backup/not-on-this-pc".into());
    }
    if memcard_saves::Platform::parse(platform).is_some() && !source.parent().is_some_and(Path::is_dir) {
        return Err("emulation-backup/not-on-this-pc".into());
    }
    if source.exists() {
        copy_in(dir, &source, meta(platform, &source, backup["title"].as_str().unwrap_or_default(), true))?;
    }
    put_back(platform, &tar_path, &source)?;
    Ok(json!(source))
}

/// The five `*EmulationBackup*` channels. Blocks on disk.
pub fn run(app: &AppHandle, channel: &str, args: &[Value]) -> Result<Value, String> {
    let arg = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or_default();
    let (platform, dir) = (arg(0), dir_of(app, arg(0))?);
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    match channel {
        "listEmulationBackups" => Ok(json!(list_in(&dir))),
        "createEmulationBackup" => {
            let source = Path::new(arg(1));
            if !is_save_location(platform, executable(app, platform)?.as_deref(), source) || !is_save(platform, source) {
                return Err("emulation-backup/not-found".into());
            }
            copy_in(&dir, source, meta(platform, source, arg(2), false))
        }
        "renameEmulationBackup" => relabel(&dir, arg(1), arg(2)).map(|()| Value::Null),
        "deleteEmulationBackup" => delete_in(&dir, arg(1)).map(|()| Value::Null),
        "restoreEmulationBackup" => {
            let executable = executable(app, platform)?;
            if emulator_running(platform, executable.as_deref()) {
                return Err("emulation-backup/emulator-running".into());
            }
            restore(&dir, platform, executable.as_deref(), arg(1))
        }
        _ => Err(format!("unknown channel {channel}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::memory_card::tests::{ps1_card, temp_file};

    fn names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn restores_a_psp_folder_and_keeps_the_replaced_one() {
        let root = temp_file("x", b"").parent().unwrap().to_path_buf();
        let exe = root.join("PPSSPPWindows64.exe");
        let saves = root.join("memstick").join("PSP").join("SAVEDATA");
        let save = saves.join("ULUS10041DATA00");
        fs::create_dir_all(&save).unwrap();
        fs::write(save.join("DATA.BIN"), b"first").unwrap();
        let backups = root.join("backups");
        let made = copy_in(&backups, &save, meta("psp", &save, "Game", false)).unwrap();
        let file = made["file"].as_str().unwrap();

        fs::write(save.join("DATA.BIN"), b"second").unwrap();
        fs::write(save.join("EXTRA.BIN"), b"new").unwrap();
        restore(&backups, "psp", Some(&exe), file).unwrap();
        assert_eq!(fs::read(save.join("DATA.BIN")).unwrap(), b"first");
        assert_eq!(names(&save), ["DATA.BIN"], "files newer than the backup go");
        assert_eq!(names(&saves), ["ULUS10041DATA00"], "no staging folder stays");

        let list = list_in(&backups);
        assert_eq!((list.len(), &list[0]["beforeRestore"]), (2, &json!(true)));
        restore(&backups, "psp", Some(&exe), list[0]["file"].as_str().unwrap()).unwrap();
        assert_eq!(fs::read(save.join("DATA.BIN")).unwrap(), b"second", "the replaced save comes back");

        fs::remove_dir_all(&save).unwrap();
        restore(&backups, "psp", Some(&exe), file).unwrap();
        assert_eq!(fs::read(save.join("DATA.BIN")).unwrap(), b"first", "a deleted save comes back");
    }

    #[test]
    fn a_damaged_backup_leaves_the_card_alone() {
        let card = temp_file("shared_card_1.mcd", &ps1_card(0));
        let before = fs::read(&card).unwrap();
        let backups = card.parent().unwrap().join("backups");
        let made = copy_in(&backups, &card, meta("ps1", &card, "Card", false)).unwrap();
        let file = made["file"].as_str().unwrap();
        fs::write(backups.join(file), b"not a tar").unwrap();
        assert!(restore(&backups, "ps1", None, file).is_err());
        assert_eq!(fs::read(&card).unwrap(), before);

        let bad = card.with_file_name("bad.mcd");
        fs::write(&bad, b"not a card").unwrap();
        let made = copy_in(&backups, &bad, meta("ps1", &card, "Card", false)).unwrap();
        assert_eq!(restore(&backups, "ps1", None, made["file"].as_str().unwrap()), Err("emulation-backup/damaged".into()));
        assert_eq!(fs::read(&card).unwrap(), before);
        assert!(!names(card.parent().unwrap()).iter().any(|n| n.starts_with(".chimaera-restore-")));
    }

    #[test]
    fn refuses_places_that_hold_no_saves_and_relabels() {
        let root = temp_file("x", b"").parent().unwrap().to_path_buf();
        let exe = root.join("PPSSPP");
        let saves = root.join("memstick").join("PSP").join("SAVEDATA");
        assert!(is_save_location("psp", Some(&exe), &saves.join("ULUS10041")));
        assert!(!is_save_location("psp", Some(&exe), &saves));
        assert!(!is_save_location("psp", Some(&exe), &saves.join("..").join("SAVEDATA")));
        assert!(!is_save_location("psp", Some(&exe), &root.join("Documents")));
        assert!(!is_save_location("psp", None, &saves.join("ULUS10041")));
        assert!(!is_save_location("ps2", None, &root.join(".bashrc")));

        let card = root.join("a.mcd");
        fs::write(&card, ps1_card(0)).unwrap();
        let backups = root.join("backups");
        let made = copy_in(&backups, &card, meta("ps1", &card, "Card", false)).unwrap();
        relabel(&backups, made["file"].as_str().unwrap(), "  Before the last boss ").unwrap();
        assert_eq!(list_in(&backups)[0]["label"], "Before the last boss");
        assert!(relabel(&backups, "../x.tar", "no").is_err());
    }
}
