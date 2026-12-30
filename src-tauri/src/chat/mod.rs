//! What this app supplies to the chat crate (`chimaera-chat`, in `src-tauri/chat`): the database
//! files, the keyring, the clock, timers, background work and save dialogs.

pub mod link_preview;
#[cfg(target_os = "android")]
mod push;

pub use chimaera_chat::*;

use crate::data_location::DataDir;
use crate::secrets::Secrets;
use chimaera_chat::outside::{Outside, Runtime};
use chimaera_chat::store::{self, ChatStore};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

/// Before any chat call, in every process that makes one.
pub fn install() {
    outside::install(Runtime {
        now_ms: || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64),
        sleep: |time| Box::pin(tokio::time::sleep(time)),
        spawn: |job| drop(tauri::async_runtime::spawn(job)),
    });
}

fn database(data_dir: &Path, uid: &str) -> PathBuf {
    data_dir.join(format!("chat-{uid}.db"))
}

/// This device's chat data, in the app's data folder.
pub struct Here(PathBuf);

impl Here {
    pub fn of(app: &AppHandle) -> Result<Self, String> {
        app.path().chimaera_data_dir().map(Self).map_err(|e| e.to_string())
    }
}

impl Outside for Here {
    type Secrets = Secrets;

    fn secrets(&self) -> Secrets {
        Secrets
    }

    async fn open_store(&self, uid: &str) -> Result<Arc<ChatStore>, String> {
        ChatStore::open(&database(&self.0, uid), uid, &Secrets).map(Arc::new)
    }

    async fn wipe_store(&self, uid: &str) -> Result<(), String> {
        crate::messapp_keys::forget_old(uid);
        store::wipe(&database(&self.0, uid), uid, &Secrets)
    }
}

/// `chimaera_chat::preview`; an open chat hears of the messages its sync took from the mailbox.
pub async fn preview(app: &AppHandle, token: &str, room: &str, id: &str) -> Result<Value, String> {
    let changed = |rooms| drop(app.emit("on-chat-rooms-changed", [json!(rooms)]));
    chimaera_chat::preview(&Here::of(app)?, token, room, id, changed).await
}

/// `chimaera_chat::import_all`; an open chat hears of old messages and photos as they come in.
pub async fn import_all(app: &AppHandle, token: &str) -> Result<Value, String> {
    let changed = |rooms| drop(app.emit("on-chat-rooms-changed", [json!(rooms)]));
    chimaera_chat::import_all(&Here::of(app)?, token, changed).await
}

/// Asks where to save a file of a stored message, then writes it there. False when cancelled.
pub async fn save_file(app: &AppHandle, token: &str, room: &str, message: &str, index: usize) -> Result<Value, String> {
    // First, as the session can end while the dialog waits, and a phone makes the file at once.
    let (name, bytes) = file_to_save(&Here::of(app)?, token, room, message, index).await?;
    // The dialog blocks until the user answers.
    let dialog = app.dialog().file().set_file_name(name);
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file()).await.map_err(|e| e.to_string())?;
    let Some(dest) = picked else { return Ok(json!(false)) };
    write_picked(app, dest, &bytes)?;
    Ok(json!(true))
}

/// Writes the recovery code to a file the user picks.
pub fn save_code(app: &AppHandle, code: &str) -> Result<Value, String> {
    let text = recovery_file(code)?;
    let picked = app.dialog().file().set_file_name("chimaera-recovery-code.txt").add_filter("Text", &["txt"]).blocking_save_file();
    let Some(dest) = picked else { return Ok(json!(false)) };
    write_picked(app, dest, text.as_bytes())?;
    Ok(json!(true))
}

/// A phone's save dialog gives a `content://` address, which only the fs plugin can open.
#[cfg(target_os = "android")]
fn write_picked(app: &AppHandle, dest: tauri_plugin_dialog::FilePath, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut options = OpenOptions::new();
    options.write(true).truncate(true).create(true);
    app.fs().open(dest, options).and_then(|mut f| f.write_all(bytes)).map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
fn write_picked(_app: &AppHandle, dest: tauri_plugin_dialog::FilePath, bytes: &[u8]) -> Result<(), String> {
    std::fs::write(dest.into_path().map_err(|e| e.to_string())?, bytes).map_err(|e| e.to_string())
}
