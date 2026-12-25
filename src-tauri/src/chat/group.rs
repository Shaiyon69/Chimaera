//! Group chats (plan 2026-12-19, milestone 2): one Megolm session per sending device, its key
//! handed to every member device over Olm, messages stored once on the server.

use super::body::Body;
use super::history;
use super::restore::NOT_SET_UP;
use super::send::{Sent, encrypt_and_deliver, keep_sent, review_members};
use super::server::{BACKUP_BATCH, GROUP_BATCH, GroupCursor, GroupOut, GroupRow, Outgoing, Server, SessionBackup, already_there, refused};
use super::setup::{load, load_device, save};
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use shaiyon_ratchet::{BackupKey, Content, Context, GroupMessage, InboundGroup, OutboundGroup, RoomKey, TrustedDevice};
use std::collections::HashMap;

/// Envelopes per `chat_send` call, as the server allows.
const ENVELOPE_BATCH: usize = 50;

/// Store key of an inbound session: messages name their sender device and session.
pub fn inbound_key(owner_device: &str, session_id: &str) -> String {
    format!("{owner_device}/{session_id}")
}

pub async fn create<S: Server>(server: &S, store: &ChatStore, name: &str, members: &[String]) -> Result<String, String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    // The first send makes the session, so a group nobody writes in costs nothing.
    server.create_group(name, members).await
}

#[cfg(test)]
pub async fn send<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, content: Content) -> Result<Sent, String> {
    send_as(server, store, uid, room, uuid::Uuid::new_v4().to_string(), content).await
}

/// `message`: the ID to send under, as in `send::send_as`.
pub async fn send_as<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, message: String, content: impl Into<Body>) -> Result<Sent, String> {
    send_tracked(server, store, uid, room, message, content, &mut false).await
}

/// As `send_as`; `delivered` is set once the server holds the message, so a local error after
/// that is not mistaken for a refusal.
pub async fn send_tracked<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, message: String, content: impl Into<Body>, delivered: &mut bool) -> Result<Sent, String> {
    let content = history::with_expiry(store, room, uid, content.into())?;
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    if matches!(content.content, Content::Unknown | Content::RoomKey(_)) {
        return Err("Unknown message type".into());
    }
    let backup: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
    let members = server.room_members(room).await?;
    if !members.iter().any(|m| m == uid) {
        return Err("You are not in this chat".into());
    }
    let me = load_device(store)?.ok_or(NOT_SET_UP)?.public().id;
    let (_, devices) = review_members(server, store, &members, true).await?;
    let from = devices.iter().find(|d| d.id() == me).cloned().ok_or("This PC is not in your device list")?;

    let now = (history::now_ms() / 1000) as u64;
    let mut out = match load_outbound(store, room)? {
        Some(out) if !out.needs_rotation(now, &devices) => out,
        _ => start_session(server, store, &backup, room, &from, now).await?,
    };
    share_key(server, store, room, &members, &mut out, &devices, &me).await?;

    let sent = out.encrypt(&from, Context { room, message: &message }, &content.to_bytes()).map_err(|e| e.to_string())?;
    save_outbound(store, room, &out)?;
    let answer = server
        .send_group(&GroupOut {
            room: room.into(),
            message: message.clone(),
            from_device: me,
            session: sent.session_id,
            body: sent.body,
            visible: matches!(content.content, Content::Message { .. }),
            expires: content.extras.expires_at,
        })
        .await;
    match answer {
        Err(e) if already_there(&e) => {}
        sent => sent?,
    };
    *delivered = true;

    history::after_send(store, uid, room, &content)?;
    history::apply(store, room, &message, uid, history::now_ms(), &content)?;
    store.put("seen", &message, b"1")?;
    let mut key_changed = false;
    for m in members.iter().filter(|m| *m != uid) {
        key_changed |= store.get("key_changed", m)?.is_some();
    }
    Ok(Sent { message_id: message, key_changed })
}

/// A new session, its own inbound copy (so this PC and its backup read its own messages)
/// stored and backed up before anything is encrypted with it. A failed upload fails the send;
/// the row stays queued and the next try starts a fresh session.
async fn start_session<S: Server>(server: &S, store: &ChatStore, backup: &BackupKey, room: &str, from: &TrustedDevice, now: u64) -> Result<OutboundGroup, String> {
    let out = OutboundGroup::new(room, now);
    let own = InboundGroup::new(from, Context { room, message: "" }, &out.room_key()).map_err(|e| e.to_string())?;
    keep_inbound(store, backup, room, &own)?;
    // Only this session's row: another group's failing row must not block this send.
    let id = inbound_key(own.owner_device(), &own.session_id());
    let (_, row): (String, SessionBackup) = load(store, "session_due", &id)?.ok_or("Group session backup row is missing")?;
    server.put_group_session(room, &row).await?;
    store.delete("session_due", &id)?;
    save_outbound(store, room, &out)?;
    Ok(out)
}

/// Stores an inbound session and queues its server backup row, so an upload that fails is tried
/// again on the next sync rather than lost.
pub fn keep_inbound(store: &ChatStore, backup: &BackupKey, room: &str, inbound: &InboundGroup) -> Result<(), String> {
    let session_id = inbound.session_id();
    let id = inbound_key(inbound.owner_device(), &session_id);
    store.put("group_in", &id, inbound.save().as_bytes())?;
    let sealed = backup.seal_session(room, &session_id, &inbound.export()).map_err(|e| e.to_string())?;
    let row = SessionBackup { session_id, owner_device: inbound.owner_device().into(), body: STANDARD.encode(sealed) };
    save(store, "session_due", &id, &(room, row))
}

/// Uploads the queued session backups.
pub async fn flush_sessions<S: Server>(server: &S, store: &ChatStore) -> Result<(), String> {
    for row in store.list("session_due")? {
        let (room, row): (String, SessionBackup) = serde_json::from_slice(&row).map_err(|_| "Group session backup row is malformed")?;
        match server.put_group_session(&room, &row).await {
            // Kept for later, and not in the way of the other groups' rows.
            Err(e) if refused(&e) => {
                eprintln!("[Chat] Session backup for {room} was refused: {e}");
                continue;
            }
            sent => sent?,
        }
        store.delete("session_due", &inbound_key(&row.owner_device, &row.session_id))?;
    }
    Ok(())
}

/// Sends the session key to every member device that lacks it, `ENVELOPE_BATCH` at a time.
async fn share_key<S: Server>(server: &S, store: &ChatStore, room: &str, members: &[String], out: &mut OutboundGroup, devices: &[TrustedDevice], me: &str) -> Result<(), String> {
    let unshared: Vec<String> = out.unshared(devices).iter().filter(|d| d.id() != me).map(|d| d.id().to_string()).collect();
    let content = Body::from(Content::RoomKey(out.room_key()));
    let body = content.to_bytes();
    for batch in unshared.chunks(ENVELOPE_BATCH) {
        let mut mail = Outgoing {
            room: room.into(),
            message: uuid::Uuid::new_v4().to_string(),
            from_device: String::new(),
            versions: HashMap::new(),
            envelopes: Vec::new(),
            backup: None,
            visible: false,
            expires: None,
        };
        encrypt_and_deliver(server, store, members, &mut mail, &body, Some(batch)).await?;
        keep_sent(store, room, &mail, &content)?;
        // A device with no key left on the server stays unshared and is tried on the next send.
        let got: Vec<TrustedDevice> = devices.iter().filter(|d| mail.envelopes.iter().any(|e| e.to_device == d.id())).cloned().collect();
        out.mark_shared(&got);
    }
    Ok(())
}

/// Stores a room key that came over Olm from `from`, and opens the messages that waited for it.
/// Returns whether history changed. The key is stored under the device that sent it, so a key
/// someone forwards never opens another sender's messages.
pub fn take_key(store: &ChatStore, from: &TrustedDevice, context: Context<'_>, key: &RoomKey) -> Result<bool, String> {
    let Ok(mut inbound) = InboundGroup::new(from, context, key) else { return Ok(false) };
    let id = inbound_key(inbound.owner_device(), &inbound.session_id());
    if let Some(mut old) = load_inbound(store, &id)? {
        // The copy that reaches further back wins.
        if old.merge(inbound).is_err() {
            return Ok(false);
        }
        inbound = old;
    }
    let backup: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
    keep_inbound(store, &backup, context.room, &inbound)?;
    open_waiting(store, context.room, &id)
}

/// Admins only, friends of the adder only (the server checks both). The next send hands the
/// new people the current session's key from where it stands, so they read only from here on.
pub async fn add<S: Server>(server: &S, room: &str, members: &[String]) -> Result<(), String> {
    server.add_members(room, members).await
}

/// Admins only. Every member's next send starts a new session (`needs_rotation` sees the
/// removed person's devices gone), so the removed person reads nothing after this.
pub async fn remove<S: Server>(server: &S, room: &str, member: &str) -> Result<(), String> {
    server.remove_member(room, member).await
}

/// History stays on this PC; the outbound session goes, so a later re-add starts fresh.
pub async fn leave<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<(), String> {
    server.leave_group(room).await?;
    store.delete("group_out", room)?;
    store.delete("group_cursor", room)?;
    store.delete("group_system_cursor", room)
}

/// Reads the group's new messages and membership lines into history. Returns whether history
/// changed.
pub async fn sync<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<bool, String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    let me = load_device(store)?.ok_or(NOT_SET_UP)?.public().id;
    let mut changed = restore_sessions(server, store, room).await?;
    changed |= sync_system(server, store, room).await?;
    let mut cursor = overlap(load(store, "group_cursor", room)?);
    loop {
        let rows = server.group_messages(room, &cursor).await?;
        for row in &rows {
            let seen = store.get("seen", &row.id)?.is_some();
            // An own message without the mark is one whose reply was lost: read it like any other.
            if !seen && store.get("group_wait", &row.id)?.is_none() {
                changed |= open_row(store, room, row)?;
            } else if seen && row.sender_device == me {
                // Sent with this PC's clock; the server's time keeps the order the same for everyone.
                changed |= history::restamp(store, room, &row.id, history::server_ms(&row.created_at))?;
            }
            cursor = Some((row.created_at.clone(), row.id.clone()));
        }
        if !rows.is_empty() {
            save(store, "group_cursor", room, &cursor)?;
        }
        if rows.len() < GROUP_BATCH {
            return Ok(changed);
        }
    }
}

/// `created_at` is when the sender's transaction began, so a slow send can land behind a row that
/// was already read. Each read starts a little earlier; rows already handled are skipped.
/// shortcut: a send that takes over a minute to commit is still missed; number rows on commit if it shows up.
fn overlap(cursor: GroupCursor) -> GroupCursor {
    let (at, id) = cursor?;
    let Ok(t) = chrono::DateTime::parse_from_rfc3339(&at) else { return Some((at, id)) };
    Some(((t - chrono::Duration::seconds(60)).to_rfc3339(), uuid::Uuid::nil().to_string()))
}

/// Once per room, and again while messages wait for a key (at most every `RESTORE_RETRY_MS`, as a
/// key may never come): merges this user's backed-up sessions into this PC's, so a wiped or new PC
/// reads the group's old messages. Group history is not in the DM backup.
async fn restore_sessions<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<bool, String> {
    let now = history::now_ms();
    if store.get("group_restored", room)?.is_some() {
        let last: i64 = load(store, "group_restore_at", room)?.unwrap_or(0);
        if waiting(store, room)?.is_empty() || now - last < RESTORE_RETRY_MS {
            return Ok(false);
        }
    }
    save(store, "group_restore_at", room, &now)?;
    let backup: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
    let mut changed = false;
    let mut offset = 0;
    loop {
        let rows = server.group_sessions(room, offset).await?;
        for row in &rows {
            // A row that will not open, or names another room or session, is skipped, not fatal.
            let opened = STANDARD.decode(&row.body).ok().and_then(|b| backup.open_session(room, &row.session_id, &b).ok());
            let Some(mut inbound) = opened.and_then(|p| InboundGroup::import(&p).ok()) else { continue };
            if inbound.session_id() != row.session_id || inbound.owner_device() != row.owner_device {
                continue;
            }
            let id = inbound_key(&row.owner_device, &row.session_id);
            if let Some(mut old) = load_inbound(store, &id)? {
                if old.merge(inbound).is_err() {
                    continue;
                }
                inbound = old;
            }
            store.put("group_in", &id, inbound.save().as_bytes())?;
            changed |= open_waiting(store, room, &id)?;
        }
        if rows.len() < BACKUP_BATCH {
            break;
        }
        offset += rows.len();
    }
    store.put("group_restored", room, b"1")?;
    Ok(changed)
}

const RESTORE_RETRY_MS: i64 = 10 * 60 * 1000;

/// The rows of `room` that wait for a key, oldest first so edits find their message.
fn waiting(store: &ChatStore, room: &str) -> Result<Vec<GroupRow>, String> {
    let mut rows = Vec::new();
    for row in store.list("group_wait")? {
        let (r, row): (String, GroupRow) = serde_json::from_slice(&row).map_err(|_| "Group waiting row is malformed")?;
        if r == room {
            rows.push(row);
        }
    }
    rows.sort_by(|a, b| (&a.created_at, &a.id).cmp(&(&b.created_at, &b.id)));
    Ok(rows)
}

/// Opens the rows of `room` that waited for session `id`.
fn open_waiting(store: &ChatStore, room: &str, id: &str) -> Result<bool, String> {
    let mut changed = false;
    for row in waiting(store, room)? {
        if inbound_key(&row.sender_device, &row.session) == id {
            changed |= open_row(store, room, &row)?;
        }
    }
    Ok(changed)
}

async fn sync_system<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<bool, String> {
    let mut cursor = overlap(load(store, "group_system_cursor", room)?);
    let mut changed = false;
    loop {
        let lines = server.group_system(room, &cursor).await?;
        for line in &lines {
            let message = history::Message {
                id: line.id.clone(),
                from_user: line.profile_id.clone(),
                at: history::server_ms(&line.created_at),
                system: Some(line.system.clone()),
                ..Default::default()
            };
            changed |= history::insert(store, room, &message)?;
            cursor = Some((line.created_at.clone(), line.id.clone()));
        }
        if !lines.is_empty() {
            save(store, "group_system_cursor", room, &cursor)?;
        }
        if lines.len() < GROUP_BATCH {
            return Ok(changed);
        }
    }
}

/// Opens one group row into history, or leaves a placeholder and keeps the row until its key
/// arrives. Returns whether history changed.
fn open_row(store: &ChatStore, room: &str, row: &GroupRow) -> Result<bool, String> {
    let id = inbound_key(&row.sender_device, &row.session);
    let sent = GroupMessage { session_id: row.session.clone(), sender_device: row.sender_device.clone(), body: row.body.clone() };
    let opened = match load_inbound(store, &id)? {
        Some(mut inbound) if inbound.owner_user() == row.profile_id => {
            let plain = inbound.decrypt(Context { room, message: &row.id }, &sent).ok();
            store.put("group_in", &id, inbound.save().as_bytes())?;
            plain
        }
        _ => None,
    };
    let Some(plain) = opened else {
        if store.get("group_wait", &row.id)?.is_some() {
            return Ok(false);
        }
        history::placeholder(store, room, &row.id, &row.profile_id, history::server_ms(&row.created_at))?;
        save(store, "group_wait", &row.id, &(room, row))?;
        return Ok(true);
    };
    // A room key belongs in Olm mail only; one inside a group message is ignored.
    let content = match Body::from_bytes(&plain) {
        Ok(Body { content: Content::RoomKey(_), .. }) | Err(_) => Content::Unknown.into(),
        Ok(c) => c,
    };
    history::apply(store, room, &row.id, &row.profile_id, history::server_ms(&row.created_at), &content)?;
    store.put("seen", &row.id, b"1")?;
    store.delete("group_wait", &row.id)?;
    Ok(true)
}

fn load_inbound(store: &ChatStore, id: &str) -> Result<Option<InboundGroup>, String> {
    let Some(state) = store.get("group_in", id)? else { return Ok(None) };
    let state = String::from_utf8(state).map_err(|_| "Group session state is malformed")?;
    InboundGroup::load(&state).map(Some).map_err(|e| e.to_string())
}

fn load_outbound(store: &ChatStore, room: &str) -> Result<Option<OutboundGroup>, String> {
    let Some(state) = store.get("group_out", room)? else { return Ok(None) };
    let state = String::from_utf8(state).map_err(|_| "Group session state is malformed")?;
    OutboundGroup::load(&state).map(Some).map_err(|e| e.to_string())
}

fn save_outbound(store: &ChatStore, room: &str, out: &OutboundGroup) -> Result<(), String> {
    store.put("group_out", room, out.save().as_bytes())
}
