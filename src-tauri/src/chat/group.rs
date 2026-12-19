//! Group chats (plan 2026-12-19, milestone 2): one Megolm session per sending device, its key
//! handed to every member device over Olm, messages stored once on the server.

use super::history;
use super::restore::NOT_SET_UP;
use super::send::{Sent, encrypt_and_deliver, review_members};
use super::server::{BACKUP_BATCH, GROUP_BATCH, GroupCursor, GroupOut, GroupRow, Member, Outgoing, Server, SessionBackup};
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

pub async fn send<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, content: Content) -> Result<Sent, String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    if matches!(content, Content::Unknown | Content::RoomKey(_)) {
        return Err("Unknown message type".into());
    }
    let backup: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
    let members = server.room_members(room).await?;
    if !members.iter().any(|m| m == uid) {
        return Err("You are not in this chat".into());
    }
    let me = load_device(store)?.ok_or(NOT_SET_UP)?.public().id;
    let (_, devices) = review_members(server, store, &members).await?;
    let from = devices.iter().find(|d| d.id() == me).cloned().ok_or("This PC is not in your device list")?;

    let now = (history::now_ms() / 1000) as u64;
    let mut out = match load_outbound(store, room)? {
        Some(out) if !out.needs_rotation(now, &devices) => out,
        _ => start_session(server, store, &backup, room, &from, now).await?,
    };
    share_key(server, store, room, &members, &mut out, &devices, &me).await?;

    let message = uuid::Uuid::new_v4().to_string();
    let sent = out.encrypt(&from, Context { room, message: &message }, &content.to_bytes()).map_err(|e| e.to_string())?;
    save_outbound(store, room, &out)?;
    server
        .send_group(&GroupOut {
            room: room.into(),
            message: message.clone(),
            from_device: me,
            session: sent.session_id,
            body: sent.body,
            visible: matches!(content, Content::Message { .. }),
        })
        .await?;

    history::apply(store, room, &message, uid, history::now_ms(), &content)?;
    let mut key_changed = false;
    for m in members.iter().filter(|m| *m != uid) {
        key_changed |= store.get("key_changed", m)?.is_some();
    }
    Ok(Sent { message_id: message, key_changed })
}

/// A new session, its own inbound copy (so this PC and its backup read its own messages)
/// stored and backed up before anything is encrypted with it.
async fn start_session<S: Server>(server: &S, store: &ChatStore, backup: &BackupKey, room: &str, from: &TrustedDevice, now: u64) -> Result<OutboundGroup, String> {
    let out = OutboundGroup::new(room, now);
    let own = InboundGroup::new(from, Context { room, message: "" }, &out.room_key()).map_err(|e| e.to_string())?;
    keep_inbound(server, store, backup, room, &own).await?;
    save_outbound(store, room, &out)?;
    Ok(out)
}

/// Stores an inbound session and its server backup row.
pub async fn keep_inbound<S: Server>(server: &S, store: &ChatStore, backup: &BackupKey, room: &str, inbound: &InboundGroup) -> Result<(), String> {
    let session_id = inbound.session_id();
    store.put("group_in", &inbound_key(inbound.owner_device(), &session_id), inbound.save().as_bytes())?;
    let sealed = backup.seal_session(room, &session_id, &inbound.export()).map_err(|e| e.to_string())?;
    let row = SessionBackup { session_id, owner_device: inbound.owner_device().into(), body: STANDARD.encode(sealed) };
    server.put_group_session(room, &row).await
}

/// Sends the session key to every member device that lacks it, `ENVELOPE_BATCH` at a time.
async fn share_key<S: Server>(server: &S, store: &ChatStore, room: &str, members: &[String], out: &mut OutboundGroup, devices: &[TrustedDevice], me: &str) -> Result<(), String> {
    let unshared: Vec<String> = out.unshared(devices).iter().filter(|d| d.id() != me).map(|d| d.id().to_string()).collect();
    let body = Content::RoomKey(out.room_key()).to_bytes();
    for batch in unshared.chunks(ENVELOPE_BATCH) {
        let mut mail = Outgoing {
            room: room.into(),
            message: uuid::Uuid::new_v4().to_string(),
            from_device: String::new(),
            versions: HashMap::new(),
            envelopes: Vec::new(),
            backup: None,
            visible: false,
        };
        encrypt_and_deliver(server, store, members, &mut mail, &body, Some(batch)).await?;
        // A device with no key left on the server stays unshared and is tried on the next send.
        let got: Vec<TrustedDevice> = devices.iter().filter(|d| mail.envelopes.iter().any(|e| e.to_device == d.id())).cloned().collect();
        out.mark_shared(&got);
    }
    Ok(())
}

/// Stores a room key that came over Olm from `from`, and opens the messages that waited for it.
/// Returns whether history changed. The key is stored under the device that sent it, so a key
/// someone forwards never opens another sender's messages.
pub async fn take_key<S: Server>(server: &S, store: &ChatStore, from: &TrustedDevice, context: Context<'_>, key: &RoomKey) -> Result<bool, String> {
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
    keep_inbound(server, store, &backup, context.room, &inbound).await?;
    open_waiting(store, context.room, &id)
}

pub async fn members<S: Server>(server: &S, room: &str) -> Result<Vec<Member>, String> {
    server.group_members(room).await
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
    let mut cursor: GroupCursor = load(store, "group_cursor", room)?;
    loop {
        let rows = server.group_messages(room, &cursor).await?;
        for row in &rows {
            // This PC put its own messages into history when it sent them.
            if row.sender_device != me {
                changed |= open_row(store, room, row)?;
            }
            cursor = Some((row.created_at.clone(), row.id.clone()));
        }
        if let Some(at) = &cursor {
            save(store, "group_cursor", room, at)?;
        }
        if rows.len() < GROUP_BATCH {
            return Ok(changed);
        }
    }
}

/// Once per room: merges this user's backed-up sessions into this PC's, so a wiped or new PC
/// reads the group's old messages. Group history is not in the DM backup.
async fn restore_sessions<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<bool, String> {
    if store.get("group_restored", room)?.is_some() {
        return Ok(false);
    }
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

/// Opens the rows of `room` that waited for session `id`.
fn open_waiting(store: &ChatStore, room: &str, id: &str) -> Result<bool, String> {
    let mut changed = false;
    for row in store.list("group_wait")? {
        let (r, row): (String, GroupRow) = serde_json::from_slice(&row).map_err(|_| "Group waiting row is malformed")?;
        if r == room && inbound_key(&row.sender_device, &row.session) == id {
            changed |= open_row(store, &r, &row)?;
        }
    }
    Ok(changed)
}

async fn sync_system<S: Server>(server: &S, store: &ChatStore, room: &str) -> Result<bool, String> {
    let mut cursor: GroupCursor = load(store, "group_system_cursor", room)?;
    let mut changed = false;
    loop {
        let lines = server.group_system(room, &cursor).await?;
        for line in &lines {
            let message = history::Message {
                id: line.id.clone(),
                from_user: line.profile_id.clone(),
                at: history::now_ms(),
                text: String::new(),
                reply_to: None,
                files: vec![],
                spoiler: false,
                edited: false,
                failed: false,
                reactions: Default::default(),
                old_photos: 0,
                system: Some(line.system.clone()),
            };
            history::insert(store, room, &message)?;
            cursor = Some((line.created_at.clone(), line.id.clone()));
            changed = true;
        }
        if let Some(at) = &cursor {
            save(store, "group_system_cursor", room, at)?;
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
        history::placeholder(store, room, &row.id, &row.profile_id, history::now_ms())?;
        save(store, "group_wait", &row.id, &(room, row))?;
        return Ok(true);
    };
    // A room key belongs in Olm mail only; one inside a group message is ignored.
    let content = match Content::from_bytes(&plain) {
        Ok(Content::RoomKey(_)) | Err(_) => Content::Unknown,
        Ok(c) => c,
    };
    history::apply(store, room, &row.id, &row.profile_id, history::now_ms(), &content)?;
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
