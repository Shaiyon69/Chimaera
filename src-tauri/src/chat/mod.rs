//! Chimaera Chat end-to-end encryption on this PC (plan 2026-12-16, milestone 3).
//! Rust holds every key and all ratchet state; the renderer only sees plain text.

pub mod body;
#[cfg(test)]
mod fake;
pub mod files;
pub mod group;
pub mod history;
pub mod import;
pub mod link_preview;
#[cfg(any(test, target_os = "android"))]
pub mod peek;
pub mod peer;
pub mod receive;
pub mod restore;
pub mod send;
pub mod server;
pub mod setup;
pub mod store;
#[cfg(test)]
mod tests;

use serde_json::{Value, json};
use server::{Rest, Server};
use crate::secrets::Secrets;
use shaiyon_keys::KeyVault;
use std::path::Path;
use store::ChatStore;

/// One chat operation at a time: ratchet state must be saved before the next one reads it.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Held for writing while an account is deleted: `status`, `peer_ready` and `history_page` can
/// skip `BUSY`, and opening the store then would make its file and key again.
static DELETING: tokio::sync::RwLock<()> = tokio::sync::RwLock::const_new(());

async fn open(data_dir: &Path, token: &str) -> Result<(Rest, ChatStore), String> {
    open_as(data_dir, Rest::new(token).await?)
}

fn open_as(data_dir: &Path, server: Rest) -> Result<(Rest, ChatStore), String> {
    let store = ChatStore::open(&data_dir.join(format!("chat-{}.db", server.user)), &server.user, &Secrets)?;
    Ok((server, store))
}

pub async fn status(data_dir: &Path, token: &str) -> Result<Value, String> {
    let _open = DELETING.read().await;
    let (server, store) = open(data_dir, token).await?;
    // A finished setup never changes back, so it is answered without waiting for a sync or
    // import: every chat waits for this answer before it shows its messages.
    if store.get("self", "done")?.is_some() {
        return setup::status(&server, &store, &server.user).await.map(|s| json!(s));
    }
    let _busy = BUSY.lock().await;
    setup::status(&server, &store, &server.user).await.map(|s| json!(s))
}

/// Returns the recovery code, once.
fn device_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if !(1..=60).contains(&name.chars().count()) {
        return Err("Device name must be 1 to 60 characters".into());
    }
    Ok(name)
}

pub async fn setup(data_dir: &Path, token: &str, device_name: &str) -> Result<Value, String> {
    let name = self::device_name(device_name)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    setup::setup(&server, &store, &server.user, name, old_keys(&server.user)?).await.map(Value::String)
}

/// Deletes the account online, then this device's keys and history. Once the account is gone
/// a local leftover is only logged: an error would say that the account still exists.
pub async fn delete_account(data_dir: &Path, token: &str) -> Result<Value, String> {
    // Before `BUSY`: `status` takes them in this order too.
    let _deleting = DELETING.write().await;
    let _busy = BUSY.lock().await;
    let server = Rest::new(token).await?;
    server.delete_account().await?;
    crate::messapp_keys::forget(&server.user);
    if let Err(e) = store::wipe(&data_dir.join(format!("chat-{}.db", server.user)), &server.user, &Secrets) {
        eprintln!("[Chat] Local chat data was not fully deleted: {e}");
    }
    Ok(Value::Null)
}

/// The old P-256 keys go into the recovery backup so DMs from before stay readable.
fn old_keys(uid: &str) -> Result<Vec<String>, String> {
    let old = KeyVault::new(Secrets).load(uid).map_err(|e| e.to_string())?;
    old.private.into_iter().chain(old.legacy).map(|k| serde_json::to_string(&k).map_err(|e| e.to_string())).collect()
}

/// A new recovery code; the old one stops working.
pub async fn new_code(data_dir: &Path, token: &str) -> Result<Value, String> {
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    setup::new_code(&server, &store, &server.user, old_keys(&server.user)?).await.map(Value::String)
}

pub async fn restore(data_dir: &Path, token: &str, code: &str, device_name: &str) -> Result<Value, String> {
    let name = self::device_name(device_name)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    restore::restore(&server, &store, &KeyVault::new(Secrets), &server.user, code, name).await?;
    // The restored keys may open what did not open before.
    if let Ok(mut tried) = PREVIEW_TRIED.lock() {
        tried.clear();
    }
    Ok(Value::Null)
}

pub async fn devices(data_dir: &Path, token: &str) -> Result<Value, String> {
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    restore::devices(&server, &store, &server.user).await.map(|d| json!(d))
}

pub async fn remove_device(data_dir: &Path, token: &str, id: &str) -> Result<Value, String> {
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    restore::remove_device(&server, &store, &server.user, id).await.map(|_| Value::Null)
}

/// Goes into a REST filter, so only a UUID is let through.
fn room_id(room: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(room).map(|u| u.to_string()).map_err(|_| "Unknown chat".into())
}

/// The ID a retry reuses; a new one for a first try.
fn message_id(id: Option<&str>) -> Result<String, String> {
    let Some(id) = id else { return Ok(uuid::Uuid::new_v4().to_string()) };
    uuid::Uuid::parse_str(id).map(|u| u.to_string()).map_err(|_| "Unknown message".into())
}

/// Goes into a REST filter, so only a UUID is let through.
fn peer_id(peer: &str) -> Result<String, String> {
    uuid::Uuid::parse_str(peer).map(|u| u.to_string()).map_err(|_| "Unknown person".into())
}

/// `{ ready, verified, keyChanged, blocked }` for the chat with `peer`.
pub async fn peer_ready(data_dir: &Path, token: &str, peer: &str) -> Result<Value, String> {
    let peer = peer_id(peer)?;
    let _open = DELETING.read().await;
    let (server, store) = open(data_dir, token).await?;
    // The composer waits for this answer, so it must not wait for a sync or an import.
    if let Some(known) = peer::unchanged(&server, &store, &peer).await? {
        return Ok(json!(known));
    }
    let _busy = BUSY.lock().await;
    peer::peer(&server, &store, &peer).await.map(|p| json!(p))
}

pub async fn safety_number(data_dir: &Path, token: &str, peer: &str) -> Result<Value, String> {
    let peer = peer_id(peer)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    peer::number(&server, &store, &server.user, &peer).await.map(Value::String)
}

/// `number` is the safety number the user compared; None takes the mark away.
pub async fn verify(data_dir: &Path, token: &str, peer: &str, number: Option<&str>) -> Result<Value, String> {
    let peer = peer_id(peer)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    peer::verify(&server, &store, &server.user, &peer, number).await.map(|_| Value::Null)
}

pub async fn accept_key(data_dir: &Path, token: &str, peer: &str) -> Result<Value, String> {
    let peer = peer_id(peer)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    peer::accept_key(&server, &store, &peer).await.map(|_| Value::Null)
}

/// `message`: the ID to send under, so a retry is not a second message.
pub async fn send(data_dir: &Path, token: &str, room: &str, content: Value, message: Option<&str>) -> Result<Value, String> {
    let room = room_id(room)?;
    let message = message_id(message)?;
    let content: body::Body = serde_json::from_value(content).map_err(|_| "Malformed message")?;
    let busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    let unsends = content.unsends().is_some();
    let sent = send::send_as(&server, &store, &server.user, &room, message, content).await?;
    drop(busy);
    if unsends {
        // Awaited, so the chats list no longer finds the message when this returns.
        remove_dead(&server, &store).await;
    }
    Ok(json!(sent))
}

/// Returns the new group's room ID.
pub async fn group_create(data_dir: &Path, token: &str, name: &str, members: Value) -> Result<Value, String> {
    let members: Vec<String> = serde_json::from_value(members).map_err(|_| "Malformed member list")?;
    let members = members.iter().map(|m| peer_id(m)).collect::<Result<Vec<_>, _>>()?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    group::create(&server, &store, name.trim(), &members).await.map(|room| json!(room))
}

pub async fn group_send(data_dir: &Path, token: &str, room: &str, content: Value, message: Option<&str>) -> Result<Value, String> {
    let room = room_id(room)?;
    let message = message_id(message)?;
    let content: body::Body = serde_json::from_value(content).map_err(|_| "Malformed message")?;
    let busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    let unsends = content.unsends().is_some();
    let sent = group::send_as(&server, &store, &server.user, &room, message, content).await?;
    drop(busy);
    if unsends {
        // Awaited, so the chats list no longer finds the message when this returns.
        remove_dead(&server, &store).await;
    }
    Ok(json!(sent))
}

pub async fn group_add(data_dir: &Path, token: &str, room: &str, members: Value) -> Result<Value, String> {
    let room = room_id(room)?;
    let members: Vec<String> = serde_json::from_value(members).map_err(|_| "Malformed member list")?;
    let members = members.iter().map(|m| peer_id(m)).collect::<Result<Vec<_>, _>>()?;
    let _busy = BUSY.lock().await;
    let (server, _store) = open(data_dir, token).await?;
    group::add(&server, &room, &members).await.map(|_| Value::Null)
}

pub async fn group_remove(data_dir: &Path, token: &str, room: &str, member: &str) -> Result<Value, String> {
    let room = room_id(room)?;
    let member = peer_id(member)?;
    let _busy = BUSY.lock().await;
    let (server, _store) = open(data_dir, token).await?;
    group::remove(&server, &room, &member).await.map(|_| Value::Null)
}

pub async fn group_leave(data_dir: &Path, token: &str, room: &str) -> Result<Value, String> {
    let room = room_id(room)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    group::leave(&server, &store, &room).await.map(|_| Value::Null)
}

/// Returns whether the group's history changed.
pub async fn group_sync(data_dir: &Path, token: &str, room: &str) -> Result<Value, String> {
    let room = room_id(room)?;
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    let swept = history::sweep(&store, &server.user)?.contains(&room);
    let changed = group::sync(&server, &store, &room).await?;
    remove_dead_later(server, store);
    Ok(json!(changed || swept))
}

/// Returns the IDs of the rooms whose history changed.
pub async fn sync(data_dir: &Path, token: &str) -> Result<Value, String> {
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    let swept = history::sweep(&store, &server.user)?;
    let mut rooms = receive::sync(&server, &store).await?;
    rooms.extend(swept);
    remove_dead_later(server, store);
    Ok(json!(rooms))
}

/// Without `BUSY`, so a slow delete never holds up a send. It touches no ratchet state.
fn remove_dead_later(server: Rest, store: ChatStore) {
    tauri::async_runtime::spawn(async move { remove_dead(&server, &store).await });
}

async fn remove_dead(server: &Rest, store: &ChatStore) {
    if let Err(e) = history::remove_dead(server, store).await {
        eprintln!("[Chat] Messages or files were not deleted: {e}");
    }
}

/// Copies every old DM room into local history. Needs only the old keys, not a new-format
/// device, so it runs before the chat tables exist. A device that is set up also fills each room
/// in from the backup. Returns how many rooms were copied now.
pub async fn import_all(data_dir: &Path, token: &str) -> Result<Value, String> {
    let server = Rest::new(token).await?;
    let keys = KeyVault::new(Secrets).load(&server.user).map_err(|e| e.to_string())?;
    let mut copied = 0;
    for room in server.my_rooms().await? {
        let room = room_id(&room)?;
        // Per room, so sends and syncs can run between rooms.
        let _busy = BUSY.lock().await;
        let store = ChatStore::open(&data_dir.join(format!("chat-{}.db", server.user)), &server.user, &Secrets)?;
        copied += usize::from(import::import(&server, &store, &server.user, &room, &keys).await?);
        // Opening the chat tries again, so one room's failure must not stop the others.
        if let Err(e) = history::prefill(&server, &store, &room).await {
            eprintln!("[Chat] A chat was not filled in ahead of time: {e}");
        }
    }
    Ok(json!(copied))
}

/// Messages per history page; the renderer's `MESSAGE_PAGE_SIZE` must match.
const PAGE: usize = 100;

/// Up to `PAGE` messages before `before` (milliseconds since the epoch) and `before_id`, oldest first.
pub async fn history_page(data_dir: &Path, token: &str, room: &str, before: Option<i64>, before_id: &str) -> Result<Value, String> {
    let room = room_id(room)?;
    let before = before.map(|at| (at, before_id));
    let _open = DELETING.read().await;
    let (server, store) = open_as(data_dir, Rest::recent(token).await?)?;
    // Every key is its own slow keyring read, so only a room that may need importing pays for them.
    let keys = match before {
        None if store.get("imported", &room)?.is_none() => {
            crate::messapp_keys::verify_session(token).await?;
            KeyVault::new(Secrets).load(&server.user).map_err(|e| e.to_string())?
        }
        _ => Default::default(),
    };
    let rows = |messages: &[history::Message]| Value::Array(messages.iter().map(files::for_renderer).collect());
    // Without the chat lock, so opening a chat never waits for another chat's send or sync: this
    // only reads history. Every sync sweeps, and an expired message never shows.
    if let Some(messages) = history::ready_page(&store, &room, before, PAGE, keys.private.is_some())? {
        return Ok(rows(&messages));
    }
    // The rest writes, which a session last checked long ago may not.
    crate::messapp_keys::verify_session(token).await?;
    let _busy = BUSY.lock().await;
    if before.is_none() {
        history::sweep(&store, &server.user)?;
        // First open in the new format: bring the old DMs over, once.
        import::import(&server, &store, &server.user, &room, &keys).await?;
    }
    let mut messages = history::page(&store, &room, before, PAGE)?;
    if messages.len() < PAGE {
        // Scrolled past what this PC holds: fill the room in from the backup, once.
        history::backfill(&server, &store, &room).await?;
        messages = history::page(&store, &room, before, PAGE)?;
    }
    Ok(rows(&messages))
}

const SEARCH_LIMIT: usize = 100;

/// Stored messages that hold `query`, as `{ room, message }`, newest first. An empty `room` means every chat.
pub async fn search(data_dir: &Path, token: &str, query: &str, room: &str) -> Result<Value, String> {
    let room = if room.is_empty() { None } else { Some(room_id(room)?) };
    let (_, store) = open(data_dir, token).await?;
    let found = history::search(&store, room.as_deref(), query, SEARCH_LIMIT)?;
    Ok(found.iter().map(|(room, m)| json!({ "room": room, "message": files::for_renderer(m) })).collect())
}

/// The chat's pinned messages, or with `files` those that hold files, newest first.
pub async fn collection(data_dir: &Path, token: &str, room: &str, files: bool) -> Result<Value, String> {
    let room = room_id(room)?;
    let (server, store) = open(data_dir, token).await?;
    if store.get("backfilled", &room)?.is_none() {
        // The list covers the whole chat, so what only the backup holds comes over first.
        let _busy = BUSY.lock().await;
        history::backfill(&server, &store, &room).await?;
    }
    let found = history::collection(&store, &room, |m| if files { !m.files.is_empty() } else { m.pinned })?;
    Ok(found.iter().map(files::for_renderer).collect())
}

/// Messages `preview` already synced for: one that will never decrypt must not sync on every refresh.
static PREVIEW_TRIED: std::sync::Mutex<std::collections::BTreeSet<String>> = std::sync::Mutex::new(std::collections::BTreeSet::new());

/// A message as `{ text, kind }` for the chats list and toasts, or null when it will not decrypt yet.
pub async fn preview(app: &tauri::AppHandle, data_dir: &Path, token: &str, room: &str, id: &str) -> Result<Value, String> {
    use tauri::Emitter;
    let room = room_id(room)?;
    let (server, store) = open(data_dir, token).await?;
    let read = |store: &ChatStore| Ok::<_, String>(history::one(store, &room, id)?.filter(|m| !m.failed).map(|m| json!({ "text": m.text, "kind": files::kind(&m.files) })));
    if let Some(message) = read(&store)? {
        return Ok(message);
    }
    // Only a message not stored yet waits for the chat lock; a sync may bring it meanwhile.
    let _busy = BUSY.lock().await;
    if let Some(message) = read(&store)? {
        return Ok(message);
    }
    if PREVIEW_TRIED.lock().is_ok_and(|tried| tried.contains(id)) {
        return Ok(Value::Null);
    }
    // Not on this PC yet: it may wait in the mailbox, or (a new PC) only in the backup.
    let rooms = receive::sync(&server, &store).await?;
    if !rooms.is_empty() {
        // This sync took them from the mailbox, so an open chat must hear of them here.
        let _ = app.emit("on-chat-rooms-changed", [json!(rooms)]);
    }
    if let Some(message) = read(&store)? {
        return Ok(message);
    }
    history::backfill(&server, &store, &room).await?;
    if let Ok(mut tried) = PREVIEW_TRIED.lock() {
        tried.insert(id.to_string());
    }
    Ok(read(&store)?.unwrap_or(Value::Null))
}

/// `file` is `{ data (base64), mime, name, caption, replyTo?, messageId? }`; a retry passes the same `messageId`.
/// shortcut: the whole file crosses the IPC as base64, raise the size limit only with streaming.
pub async fn send_file(data_dir: &Path, token: &str, room: &str, in_group: bool, file: Value) -> Result<Value, String> {
    use base64::Engine;
    let room = room_id(room)?;
    let field = |k: &str| file[k].as_str().unwrap_or_default();
    // Checked before decoding so a huge string is not copied again.
    if field("data").len() > files::MAX_FILE_BYTES / 3 * 4 + 4 {
        return Err("File is too large".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(field("data")).map_err(|_| "Malformed file")?;
    let extras = body::Extras { expires_at: file["expiresAt"].as_i64(), forwarded: file["forwarded"].as_bool(), ..Default::default() };
    let reply_to = file["replyTo"].as_str().map(String::from);
    let message = message_id(file["messageId"].as_str())?;
    let start = std::time::Instant::now();
    let (server, store) = open(data_dir, token).await?;
    let opened = start.elapsed();
    let up = files::Upload { bytes, mime: field("mime").into(), name: field("name").into() };
    let pointer = files::upload(&server, &store, &server.user, &room, &message, up).await?;
    let uploaded = start.elapsed();
    let _busy = BUSY.lock().await;
    let waited = start.elapsed();
    let sent = files::send_file(&server, &store, &server.user, &room, in_group, message, pointer, field("caption").into(), reply_to, extras).await;
    if cfg!(debug_assertions) {
        eprintln!("[Chat] File send: open {opened:?}, upload {:?}, lock {:?}, deliver {:?}", uploaded - opened, waited - uploaded, start.elapsed() - waited);
    }
    sent.map(|s| json!(s))
}

/// Asks where to save a file of a stored message, then downloads it there. False when cancelled.
pub async fn save_file(app: &tauri::AppHandle, data_dir: &Path, token: &str, room: &str, message: &str, index: usize) -> Result<Value, String> {
    use tauri_plugin_dialog::DialogExt;
    let room = room_id(room)?;
    let busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    drop(busy);
    let name = files::save_name(&store, &room, message, index)?;
    // First, as the session can end while the dialog waits, and a phone makes the file at once.
    let (_, bytes) = files::open_file((), &server, &store, &room, message, index).await?;
    // The dialog blocks until the user answers.
    let dialog = app.dialog().file().set_file_name(name);
    let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file()).await.map_err(|e| e.to_string())?;
    let Some(dest) = picked else { return Ok(json!(false)) };
    write_picked(app, dest, &bytes)?;
    Ok(json!(true))
}

/// A phone's save dialog gives a `content://` address, which only the fs plugin can open.
#[cfg(target_os = "android")]
fn write_picked(app: &tauri::AppHandle, dest: tauri_plugin_dialog::FilePath, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut options = OpenOptions::new();
    options.write(true).truncate(true).create(true);
    app.fs().open(dest, options).and_then(|mut f| f.write_all(bytes)).map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
fn write_picked(_app: &tauri::AppHandle, dest: tauri_plugin_dialog::FilePath, bytes: &[u8]) -> Result<(), String> {
    std::fs::write(dest.into_path().map_err(|e| e.to_string())?, bytes).map_err(|e| e.to_string())
}

/// `{ mime, data (base64) }` of one file in a stored message.
pub async fn file(data_dir: &Path, token: &str, room: &str, message: &str, index: usize) -> Result<Value, String> {
    use base64::Engine;
    let room = room_id(room)?;
    // Without the chat lock, so a photo or voice message never waits for a send or a sync: this
    // only reads history.
    let (server, store) = open(data_dir, token).await?;
    let (mime, bytes) = files::open_file((), &server, &store, &room, message, index).await?;
    Ok(json!({ "mime": mime, "data": base64::engine::general_purpose::STANDARD.encode(bytes) }))
}

/// Writes the recovery code to a file the user picks. Only a well-formed code is written, so the
/// renderer cannot use this to put other text on disk.
pub fn save_code(app: &tauri::AppHandle, code: &str) -> Result<Value, String> {
    use tauri_plugin_dialog::DialogExt;
    let code = shaiyon_ratchet::RecoveryCode::parse(code).map_err(|_| "Not a recovery code")?;
    let picked = app.dialog().file().set_file_name("chimaera-recovery-code.txt").add_filter("Text", &["txt"]).blocking_save_file();
    let Some(dest) = picked else { return Ok(json!(false)) };
    write_picked(app, dest, format!("Chimaera chat recovery code\n\n{code}\n").as_bytes())?;
    Ok(json!(true))
}
