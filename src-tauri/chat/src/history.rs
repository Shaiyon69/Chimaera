//! Decrypted messages in the local store, one row per message under the kind `room:<id>`.

use super::body::{Body, CallRecord, LinkPreview};
use super::server::{BACKUP_BATCH, Server, SystemLine};
use super::setup::{load, save};
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use shaiyon_ratchet::{BackupKey, Content, FilePointer};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicI64, Ordering};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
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
    /// Images on an old-format message that are still being copied.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub photos_coming: usize,
    /// A group membership line; `from_user` is who did it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<SystemLine>,
    /// When it disappears, milliseconds since the Unix epoch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<LinkPreview>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call: Option<CallRecord>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub forwarded: bool,
}

impl Message {
    fn is_expired(&self, now: i64) -> bool {
        self.expires_at.is_some_and(|at| at <= now)
    }
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

/// Stores a whole message as it is, unless one with its ID is already there. Returns whether it did.
pub fn insert(store: &ChatStore, room: &str, message: &Message) -> Result<bool, String> {
    if store.get(&kind(room), &message.id)?.is_some() || is_unsent(store, &message.id, &message.from_user)? {
        return Ok(false);
    }
    if let Some(at) = message.expires_at {
        expire_at(store, room, &message.id, at)?;
    }
    save(store, &kind(room), &message.id, message)?;
    Ok(true)
}

pub fn replace(store: &ChatStore, room: &str, message: &Message) -> Result<(), String> {
    save(store, &kind(room), &message.id, message)
}

/// The plain text of a `message_backup` row. The sender and every receiving PC write one, so a
/// restored PC gets both sides of the chat. Author and time sit inside the seal, out of the
/// server's reach.
#[derive(Serialize, Deserialize)]
struct Backed {
    from: String,
    at: i64,
    content: Body,
}

/// A `message_backup` body: `content` sealed with the backup key, base64.
pub fn seal(key: &BackupKey, room: &str, message: &str, from: &str, at: i64, content: &Body) -> Result<String, String> {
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

/// `backfill` ahead of time, so the first open of a chat does not wait for the network. Only once
/// this device is set up: a restore replaces the key of a setup that stopped half way, and a room
/// marked as filled in with the wrong key would never be read again.
pub async fn prefill<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<(), String> {
    if store.get("self", "done")?.is_none() {
        return Ok(());
    }
    backfill(server, store, room).await
}

const ROOM: &str = "room:";

fn kind(room: &str) -> String {
    format!("{ROOM}{room}")
}

/// One stored message, for the chats list preview.
pub fn one(store: &ChatStore, room: &str, id: &str) -> Result<Option<Message>, String> {
    store
        .get(&kind(room), id)?
        .map(|b| serde_json::from_slice::<Message>(&b).map_err(|_| "Chat history row is malformed".to_string()))
        .transpose()
        .map(|m| m.filter(|m| !m.is_expired(now_ms())))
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

/// Store kind: `(room, message, when)` of everything `sweep` must delete, by message ID.
const EXPIRY: &str = "expiry";

pub fn expire_at(store: &ChatStore, room: &str, id: &str, at: i64) -> Result<(), String> {
    save(store, EXPIRY, id, &(room, id, at))
}

/// Readies what `uid` sends. An edit or a reaction disappears with the message it belongs to: an
/// edit holds its text.
pub fn with_expiry(store: &ChatStore, room: &str, uid: &str, mut body: Body) -> Result<Body, String> {
    if let Content::Edit { target, .. } | Content::Reaction { target, .. } = &body.content {
        // Without its message the time is unknown, and the text would stay on the server for good.
        let message = get(store, room, target)?.ok_or("The message is gone")?;
        if body.unsends().is_some() && message.from_user != uid {
            return Err("Only its sender can unsend a message".into());
        }
        body.extras.expires_at = message.expires_at;
    }
    Ok(body)
}

/// Store kind: `<author>/<message>` of every unsent message, so a copy read later stays away.
const UNSENT: &str = "unsent";

/// Only the author's own unsend counts: the key names who sent it.
pub fn is_unsent(store: &ChatStore, id: &str, from_user: &str) -> Result<bool, String> {
    Ok(store.get(UNSENT, &format!("{from_user}/{id}"))?.is_some())
}

/// Store kind: paths of uploaded files that `remove_dead` must still delete.
const DEAD_FILES: &str = "dead_files";
/// Store kind: IDs of unsent messages that `remove_dead` must still delete.
const DEAD_MESSAGES: &str = "dead_messages";

/// After `uid`'s own unsend is delivered: leaves the server's copies to `remove_dead`.
pub fn after_send(store: &ChatStore, uid: &str, room: &str, body: &Body) -> Result<(), String> {
    let Some(target) = body.unsends() else { return Ok(()) };
    store.put(DEAD_MESSAGES, target, target.as_bytes())?;
    forget(store, room, target, Some(uid))
}

/// Deletes a message from this device, and leaves the files `uid` sent in it to `remove_dead`.
fn forget(store: &ChatStore, room: &str, id: &str, uid: Option<&str>) -> Result<(), String> {
    if let Some(message) = get(store, room, id)? {
        for file in message.files {
            store.delete(super::import::LOCAL_FILES, &file.path)?;
            store.delete(super::files::CACHED, &file.path)?;
            // Someone else's message can name a file of `uid`'s, which must stay.
            if uid.is_some_and(|uid| message.from_user == uid && file.path.starts_with(&format!("{uid}/"))) {
                store.put(DEAD_FILES, &file.path, file.path.as_bytes())?;
            }
        }
    }
    // The expiry goes last, so a sweep cut short starts again.
    for kind in [kind(room).as_str(), "sent", "sent_to", "backup_due", "group_wait", EXPIRY] {
        store.delete(kind, id)?;
    }
    Ok(())
}

/// Deletes the messages and files `after_send` and `sweep` left on the server; one that fails is
/// tried again next time.
pub async fn remove_dead<S: Server>(server: &S, store: &ChatStore) -> Result<(), String> {
    for id in store.list(DEAD_MESSAGES)? {
        let id = String::from_utf8(id).map_err(|_| "Unsent message row is malformed")?;
        match server.delete_message(&id).await {
            Ok(()) => store.delete(DEAD_MESSAGES, &id)?,
            Err(e) => eprintln!("[Chat] An unsent message was not deleted: {e}"),
        }
    }
    for path in store.list(DEAD_FILES)? {
        let path = String::from_utf8(path).map_err(|_| "Chat file row is malformed")?;
        match server.remove_file(&path).await {
            Ok(()) => store.delete(DEAD_FILES, &path)?,
            Err(e) => eprintln!("[Chat] A file was not deleted: {e}"),
        }
    }
    Ok(())
}

/// Deletes the messages whose time is up from this device, and leaves the files `uid` sent in them
/// to `remove_dead`. Returns their rooms.
pub fn sweep(store: &ChatStore, uid: &str) -> Result<Vec<String>, String> {
    let now = now_ms();
    let mut rooms = Vec::new();
    for row in store.list(EXPIRY)? {
        let (room, id, at): (String, String, i64) = serde_json::from_slice(&row).map_err(|_| "Chat expiry row is malformed")?;
        if at > now {
            continue;
        }
        forget(store, &room, &id, Some(uid))?;
        rooms.push(room);
    }
    Ok(rooms)
}

/// Strictly increasing, so messages read in one sync keep the server's order.
pub fn now_ms() -> i64 {
    static LAST: AtomicI64 = AtomicI64::new(0);
    let now = crate::outside::now_ms();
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
    let now = now_ms();
    all.retain(|m| !m.is_expired(now));
    all.retain(|m| before.is_none_or(|b| (m.at, m.id.as_str()) < b));
    all.sort_by(|a, b| (a.at, &a.id).cmp(&(b.at, &b.id)));
    Ok(all.split_off(all.len().saturating_sub(limit)))
}

/// `page`, when this device already holds everything it should show. None means the room must
/// first be copied from the old format (`has_old_keys`) or filled in from the backup.
pub fn ready_page(store: &ChatStore, room: &str, before: Option<(i64, &str)>, limit: usize, has_old_keys: bool) -> Result<Option<Vec<Message>>, String> {
    if before.is_none() && has_old_keys && store.get("imported", room)?.is_none() {
        return Ok(None);
    }
    let messages = page(store, room, before, limit)?;
    let whole = messages.len() == limit || store.get("backfilled", room)?.is_some();
    Ok(whole.then_some(messages))
}

/// Messages whose text holds `query`, ignoring case, newest first, at most `limit`, each with its
/// room. Looks in `room`, or in every room this device holds.
/// shortcut: opens every message each call; add a search index if long histories feel slow.
pub fn search(store: &ChatStore, room: Option<&str>, query: &str, limit: usize) -> Result<Vec<(String, Message)>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let rooms = match room {
        Some(room) => vec![room.to_string()],
        None => store.kinds(ROOM)?.iter().filter_map(|k| k.strip_prefix(ROOM)).map(str::to_string).collect(),
    };
    let mut found = Vec::new();
    for room in rooms {
        for message in page(store, &room, None, usize::MAX)? {
            if !message.failed && message.system.is_none() && message.text.to_lowercase().contains(&query) {
                found.push((room.clone(), message));
            }
        }
    }
    found.sort_by(|(_, a), (_, b)| (b.at, &b.id).cmp(&(a.at, &a.id)));
    found.truncate(limit);
    Ok(found)
}

/// The room's readable messages that `keep` picks, newest first.
pub fn collection(store: &ChatStore, room: &str, keep: impl Fn(&Message) -> bool) -> Result<Vec<Message>, String> {
    let mut found = page(store, room, None, usize::MAX)?;
    found.retain(|m| !m.failed && keep(m));
    found.reverse();
    Ok(found)
}

/// A message that would not decrypt, until the resend arrives.
pub fn placeholder(store: &ChatStore, room: &str, id: &str, from_user: &str, at: i64) -> Result<(), String> {
    if store.get(&kind(room), id)?.is_some() || is_unsent(store, id, from_user)? {
        return Ok(());
    }
    let message = Message {
        id: id.into(),
        from_user: from_user.into(),
        at,
        failed: true,
        ..Default::default()
    };
    save(store, &kind(room), id, &message)
}

/// Stores one sent or decrypted `Content`. A repeated message ID is ignored, and so is an edit
/// from anyone but the author. A placeholder under the same ID gives way.
pub fn apply(store: &ChatStore, room: &str, id: &str, from_user: &str, at: i64, body: &Body) -> Result<(), String> {
    let kind = kind(room);
    let content = &body.content;
    let placeholder = get(store, room, id)?.map(|m| m.failed);
    if placeholder == Some(true) && !matches!(content, Content::Message { .. }) {
        store.delete(&kind, id)?;
    }
    match content {
        Content::Message { text, reply_to, files, spoiler } => {
            if placeholder == Some(false) {
                return Ok(());
            }
            if body.is_expired(now_ms()) || is_unsent(store, id, from_user)? {
                return store.delete(&kind, id);
            }
            if let Some(at) = body.extras.expires_at {
                expire_at(store, room, id, at)?;
            }
            let message = Message {
                id: id.into(),
                from_user: from_user.into(),
                // It can be read long after, on a phone that was off.
                // The sender picks it, and a date out of range breaks the whole page.
                at: body.extras.call.as_ref().map_or(at, |call| call.at.min(at).max(0)),
                text: text.clone(),
                reply_to: reply_to.clone(),
                files: files.clone(),
                spoiler: *spoiler,
                edited: false,
                failed: false,
                expires_at: body.extras.expires_at,
                preview: body.extras.preview.clone(),
                call: body.extras.call.clone(),
                forwarded: body.extras.forwarded == Some(true),
                ..Default::default()
            };
            save(store, &kind, id, &message)
        }
        Content::Edit { target, .. } if body.extras.unsend == Some(true) => {
            // Kept even without the message, which may still arrive: its key or a resend can be late.
            store.put(UNSENT, &format!("{from_user}/{target}"), b"1")?;
            match get(store, room, target)? {
                Some(m) if m.from_user == from_user => forget(store, room, target, None),
                _ => Ok(()),
            }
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
            // The link may be typed without its "https://".
            m.preview = body.extras.preview.clone().or(m.preview).filter(|p| text.contains(p.url.trim_start_matches("https://")));
            m.edited = true;
            save(store, &kind, target, &m)
        }
        Content::Reaction { target, emoji, remove } => {
            let Some(mut m) = get(store, room, target)? else { return Ok(()) };
            if body.extras.pin == Some(true) {
                m.pinned = !remove;
                return save(store, &kind, target, &m);
            }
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
