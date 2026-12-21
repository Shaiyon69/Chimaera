//! Decrypted messages in the local store, one row per message under the kind `room:<id>`.

use super::server::{BACKUP_BATCH, Server, SystemLine};
use super::setup::{load, save};
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use shaiyon_ratchet::{BackupKey, Content, FilePointer};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, Ordering};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub from_user: String,
    /// Milliseconds since the Unix epoch, on the PC that stored it.
    pub at: i64,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<FilePointer>,
    pub spoiler: bool,
    pub edited: bool,
    /// Would not decrypt; a resend was asked for. The real message replaces it.
    #[serde(default)]
    pub failed: bool,
    /// Emoji to the users who reacted with it.
    pub reactions: BTreeMap<String, Vec<String>>,
    /// Images on an old-format message that could not be copied (gone, or no key opens them).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub old_photos: usize,
    /// A group membership line; `from_user` is who did it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<SystemLine>,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

/// Stores a whole message as it is, unless one with its ID is already there. Returns whether it did.
pub fn insert(store: &ChatStore, room: &str, message: &Message) -> Result<bool, String> {
    if store.get(&kind(room), &message.id)?.is_some() {
        return Ok(false);
    }
    save(store, &kind(room), &message.id, message)?;
    Ok(true)
}

/// The plain text of a `message_backup` row. The sender and every receiving PC write one, so a
/// restored PC gets both sides of the chat. Author and time sit inside the seal, out of the
/// server's reach.
#[derive(Serialize, Deserialize)]
struct Backed {
    from: String,
    at: i64,
    content: Content,
}

/// A `message_backup` body: `content` sealed with the backup key, base64.
pub fn seal(key: &BackupKey, room: &str, message: &str, from: &str, at: i64, content: &Content) -> Result<String, String> {
    let plain = serde_json::to_vec(&Backed { from: from.into(), at, content: content.clone() }).map_err(|e| e.to_string())?;
    key.seal(room, message, &plain).map(|s| STANDARD.encode(s)).map_err(|e| e.to_string())
}

/// Reads the room's backup into history, once per room, oldest first so edits and reactions
/// find their message. Rows this PC already sent or read are skipped: replaying an old edit
/// would undo a newer one.
pub async fn backfill<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<(), String> {
    if store.get("backfilled", room)?.is_some() {
        return Ok(());
    }
    let Some(key) = load::<BackupKey>(store, "self", "backup")? else { return Ok(()) };
    let mut offset = 0;
    loop {
        let rows = server.backups(room, offset).await?;
        for (message, body) in &rows {
            if store.get("seen", message)?.is_some() || store.get("sent", message)?.is_some() {
                continue;
            }
            // A row that will not open (damaged, or moved by the server) is skipped, not fatal.
            let opened = STANDARD.decode(body).ok().and_then(|b| key.open(room, message, &b).ok());
            let Some(b) = opened.and_then(|p| serde_json::from_slice::<Backed>(&p).ok()) else { continue };
            apply(store, room, message, &b.from, b.at, &b.content)?;
            store.put("seen", message, b"1")?;
        }
        if rows.len() < BACKUP_BATCH {
            break;
        }
        offset += rows.len();
    }
    store.put("backfilled", room, b"1")
}

fn kind(room: &str) -> String {
    format!("room:{room}")
}

/// One stored message, for the chats list preview.
pub fn one(store: &ChatStore, room: &str, id: &str) -> Result<Option<Message>, String> {
    store
        .get(&kind(room), id)?
        .map(|b| serde_json::from_slice(&b).map_err(|_| "Chat history row is malformed".to_string()))
        .transpose()
}

pub fn get(store: &ChatStore, room: &str, id: &str) -> Result<Option<Message>, String> {
    load(store, &kind(room), id)
}

/// Milliseconds since the epoch of a server `created_at`, or 0 when it will not parse.
pub fn server_ms(created_at: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(created_at).map_or(0, |t| t.timestamp_millis())
}

/// Moves a stored message to `at`. Returns whether that changed it.
pub fn restamp(store: &ChatStore, room: &str, id: &str, at: i64) -> Result<bool, String> {
    let Some(mut m) = get(store, room, id)?.filter(|m| m.at != at) else { return Ok(false) };
    m.at = at;
    save(store, &kind(room), id, &m)?;
    Ok(true)
}

/// Strictly increasing, so messages read in one sync keep the server's order.
pub fn now_ms() -> i64 {
    static LAST: AtomicI64 = AtomicI64::new(0);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    let next = |last: i64| (last + 1).max(now);
    next(LAST.try_update(Ordering::SeqCst, Ordering::SeqCst, |last| Some(next(last))).unwrap_or_default())
}

/// Messages before `before` (milliseconds and message ID, as several can share a time), oldest
/// first, at most `limit`.
/// shortcut: reads the whole room each call; add an index row per room if rooms get large.
pub fn page(store: &ChatStore, room: &str, before: Option<(i64, &str)>, limit: usize) -> Result<Vec<Message>, String> {
    let mut all: Vec<Message> = store
        .list(&kind(room))?
        .iter()
        .map(|b| serde_json::from_slice(b).map_err(|_| "Chat history row is malformed".to_string()))
        .collect::<Result<_, _>>()?;
    all.retain(|m| before.is_none_or(|b| (m.at, m.id.as_str()) < b));
    all.sort_by(|a, b| (a.at, &a.id).cmp(&(b.at, &b.id)));
    Ok(all.split_off(all.len().saturating_sub(limit)))
}

/// A message that would not decrypt, until the resend arrives.
pub fn placeholder(store: &ChatStore, room: &str, id: &str, from_user: &str, at: i64) -> Result<(), String> {
    if store.get(&kind(room), id)?.is_some() {
        return Ok(());
    }
    let message = Message {
        id: id.into(),
        from_user: from_user.into(),
        at,
        text: String::new(),
        reply_to: None,
        files: vec![],
        spoiler: false,
        edited: false,
        failed: true,
        reactions: BTreeMap::new(),
        old_photos: 0,
        system: None,
    };
    save(store, &kind(room), id, &message)
}

/// Stores one sent or decrypted `Content`. A repeated message ID is ignored, and so is an edit
/// from anyone but the author. A placeholder under the same ID gives way.
pub fn apply(store: &ChatStore, room: &str, id: &str, from_user: &str, at: i64, content: &Content) -> Result<(), String> {
    let kind = kind(room);
    let placeholder = get(store, room, id)?.map(|m| m.failed);
    if placeholder == Some(true) && !matches!(content, Content::Message { .. }) {
        store.delete(&kind, id)?;
    }
    match content {
        Content::Message { text, reply_to, files, spoiler } => {
            if placeholder == Some(false) {
                return Ok(());
            }
            let message = Message {
                id: id.into(),
                from_user: from_user.into(),
                at,
                text: text.clone(),
                reply_to: reply_to.clone(),
                files: files.clone(),
                spoiler: *spoiler,
                edited: false,
                failed: false,
                reactions: BTreeMap::new(),
                old_photos: 0,
                system: None,
            };
            save(store, &kind, id, &message)
        }
        // shortcut: an edit or reaction to a message this PC lacks is dropped; backfill applies the
        // backup oldest first, so only an edit read live before its message is lost. Keep it
        // pending if that shows up.
        Content::Edit { target, text } => {
            let Some(mut m) = get(store, room, target)? else { return Ok(()) };
            if m.from_user != from_user {
                return Ok(());
            }
            m.text = text.clone();
            m.edited = true;
            save(store, &kind, target, &m)
        }
        Content::Reaction { target, emoji, remove } => {
            let Some(mut m) = get(store, room, target)? else { return Ok(()) };
            let users = m.reactions.entry(emoji.clone()).or_default();
            users.retain(|u| u != from_user);
            if !remove {
                users.push(from_user.into());
            }
            if users.is_empty() {
                m.reactions.remove(emoji);
            }
            save(store, &kind, target, &m)
        }
        // Group keys are state, not history; `receive` passes them only to clear a placeholder.
        Content::RoomKey(_) | Content::Unknown => Ok(()),
    }
}
