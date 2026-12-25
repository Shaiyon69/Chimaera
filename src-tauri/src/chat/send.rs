//! chatSend: encrypts for every device of both people and delivers in one server call.

use super::body::Body;
use super::history;
use super::restore::NOT_SET_UP;
use super::server::{Outgoing, Server, already_there};
use super::setup::{load, load_device, save, save_device};
use super::store::ChatStore;
use serde::Serialize;
use shaiyon_ratchet::{BackupKey, Contact, Content, Context, DeviceList, Error, SignedKey, TrustedDevice};
use std::collections::HashMap;

/// The UI shows this as the key notice: a verified contact's account key changed.
pub const KEY_CHANGED: &str = "KEY_CHANGED";
pub const PEER_NOT_READY: &str = "The other person has not set up chat encryption yet";

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
    pub message_id: String,
    /// An unverified contact's account key changed since this PC last saw it.
    pub key_changed: bool,
}

#[cfg(test)]
pub async fn send<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, content: Content) -> Result<Sent, String> {
    send_as(server, store, uid, room, uuid::Uuid::new_v4().to_string(), content).await
}

/// `message`: the ID to send under. A retry passes the ID of the first try, so a message whose
/// reply was lost is not sent twice.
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

    let body = content.to_bytes();
    let at = history::now_ms();
    let sealed = history::seal(&backup, room, &message, uid, at, &content)?;
    let mut out = Outgoing {
        room: room.into(),
        message: message.clone(),
        from_device: String::new(),
        versions: HashMap::new(),
        envelopes: Vec::new(),
        backup: Some(sealed),
        visible: matches!(content.content, Content::Message { .. }),
        expires: content.extras.expires_at,
    };

    match encrypt_and_deliver(server, store, &members, &mut out, &body, None).await {
        Err(e) if already_there(&e) => {}
        sent => sent?,
    };
    *delivered = true;
    keep_sent(store, room, &out, &content)?;

    history::after_send(store, uid, room, &content)?;
    history::apply(store, room, &message, uid, at, &content)?;
    let mut key_changed = false;
    for m in members.iter().filter(|m| *m != uid) {
        key_changed |= store.get("key_changed", m)?.is_some();
    }
    Ok(Sent { message_id: message, key_changed })
}

/// Kept so this PC can send it again if a receiving device asks; only the devices it went to may
/// ask (`ResendRequest` proves who asks, not that they were sent it).
pub fn keep_sent(store: &ChatStore, room: &str, out: &Outgoing, content: &Body) -> Result<(), String> {
    if let Some(at) = content.extras.expires_at {
        history::expire_at(store, room, &out.message, at)?;
    }
    save(store, "sent", &out.message, &(room, content))?;
    let to: Vec<&str> = out.envelopes.iter().map(|e| e.to_device.as_str()).collect();
    save(store, "sent_to", &out.message, &to)
}

/// Sends `content` again to one device that could not read it. Same message ID, no new backup.
pub async fn resend<S: Server>(server: &S, store: &ChatStore, room: &str, message: &str, content: &Body, to: &TrustedDevice) -> Result<(), String> {
    let members = server.room_members(room).await?;
    let mut out = Outgoing {
        room: room.into(),
        message: message.into(),
        from_device: String::new(),
        versions: HashMap::new(),
        envelopes: Vec::new(),
        backup: None,
        visible: false,
        expires: content.extras.expires_at,
    };
    encrypt_and_deliver(server, store, &members, &mut out, &content.to_bytes(), Some(&[to.id().to_string()])).await
}

/// `only`: just these devices (a resend, or a group key). Every other device of the members otherwise.
pub async fn encrypt_and_deliver<S: Server>(server: &S, store: &ChatStore, members: &[String], out: &mut Outgoing, body: &[u8], only: Option<&[String]>) -> Result<(), String> {
    let mut retried = false;
    loop {
        encrypt_for(server, store, members, out, body, only).await?;
        if only.is_some() && out.envelopes.is_empty() {
            return Ok(()); // those devices are gone or have no key left
        }
        match server.deliver(out).await {
            Ok(()) => return Ok(()),
            // A list changed after it was read: read again and encrypt for the new devices.
            Err(e) if e.starts_with("PT409") && !retried => retried = true,
            Err(e) => return Err(e),
        }
    }
}

/// Checks each member's list against the stored contact and stores the result.
/// Returns the list versions `chat_send` needs and every device the lists vouch for.
/// `skip_missing`: a send to named devices (a room key, a resend) skips members without a list;
/// a DM message needs the other person's.
pub async fn review_members<S: Server>(server: &S, store: &ChatStore, members: &[String], skip_missing: bool) -> Result<(HashMap<String, u64>, Vec<TrustedDevice>), String> {
    let mut versions = HashMap::new();
    let mut devices = Vec::new();
    let lists = server.device_lists(members).await?;
    for user in members {
        let Some((version, list)) = lists.get(user) else {
            if skip_missing {
                continue;
            }
            return Err(PEER_NOT_READY.into());
        };
        versions.insert(user.clone(), *version);
        let Some(list) = list else {
            if skip_missing {
                continue;
            }
            return Err("Server sent a malformed device list".into());
        };
        let review = review(store, user, list)?;
        devices.extend(review);
    }
    Ok((versions, devices))
}

/// One account's list against what this PC remembers. A verified key change is `KEY_CHANGED`.
pub fn review(store: &ChatStore, user: &str, list: &DeviceList) -> Result<Vec<TrustedDevice>, String> {
    let known: Option<Contact> = load(store, "contact", user)?;
    let review = Contact::review(known.as_ref(), user, list).map_err(|e| match e {
        Error::VerifiedKeyChanged => KEY_CHANGED.to_string(),
        e => e.to_string(),
    })?;
    save(store, "contact", user, &review.contact)?;
    if review.key_changed {
        store.put("key_changed", user, b"1")?;
    }
    Ok(review.devices)
}

/// Claims keys where there is no session yet, and encrypts for every device, or only those in `only`.
/// Device state is saved before the caller delivers.
async fn encrypt_for<S: Server>(server: &S, store: &ChatStore, members: &[String], out: &mut Outgoing, body: &[u8], only: Option<&[String]>) -> Result<(), String> {
    let mut device = load_device(store)?.ok_or(NOT_SET_UP)?;
    let me = device.public().id;
    let (versions, mut to) = review_members(server, store, members, only.is_some()).await?;
    out.versions = versions;
    if let Some(only) = only {
        to.retain(|d| only.iter().any(|o| o == d.id()) && d.id() != me);
    }

    let need: Vec<(String, String)> = to.iter().filter(|d| d.id() != me && device.needs_key(d)).map(|d| (d.user().into(), d.id().into())).collect();
    let keys: HashMap<String, SignedKey> = if need.is_empty() { HashMap::new() } else { server.claim_keys(&need).await? };
    // A device with no session and no key left on the server misses this message rather than
    // blocking the chat for everyone else.
    to.retain(|d| d.id() == me || !device.needs_key(d) || keys.contains_key(d.id()));

    out.envelopes = device.encrypt(&to, &keys, Context { room: &out.room, message: &out.message }, body).map_err(|e| e.to_string())?;
    out.from_device = me;
    save_device(store, &device)
}
