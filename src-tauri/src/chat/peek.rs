//! Reads one message straight out of an Android push, for its notification. The push carries the
//! same ciphertext the server stores. Nothing is saved: the ratchet steps happen on a copy, so the
//! next sync reads the message as if this never ran. That also makes it safe without `BUSY`.

use super::body::Body;
use super::files::kind;
use super::group::inbound_key;
use super::history;
use super::setup::{load, load_device};
use super::store::ChatStore;
use serde::{Deserialize, Serialize};
use shaiyon_ratchet::{Contact, Content, Context, Device, DeviceList, Envelope, GroupMessage, InboundGroup, TrustedDevice};

/// FCM data values are all strings; `devices` and `mail` hold JSON.
#[derive(Deserialize)]
pub struct Push {
    pub recipient_id: String,
    pub sender_id: String,
    pub sender_device: Option<String>,
    pub dm_room_id: String,
    pub message_id: String,
    /// The sender's signed device list.
    pub devices: Option<String>,
    /// The Olm envelope for this device: a DM itself, or the key of a group message.
    pub mail: Option<String>,
    /// A group message's session and ciphertext.
    pub session: Option<String>,
    pub ciphertext: Option<String>,
}

#[derive(Deserialize)]
struct Mail {
    message_id: String,
    kind: u8,
    session: String,
    body: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Peek {
    /// Stays in Rust: the notification only says what kind of message it is.
    #[serde(skip)]
    pub text: String,
    /// See `files::kind`.
    pub kind: &'static str,
    /// When the message disappears, milliseconds since the epoch; the notification goes with it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
}

/// `None` when this device cannot read the message, or should not trust who sent it.
pub fn peek(store: &ChatStore, push: &Push) -> Result<Option<Peek>, String> {
    if store.get("self", "done")?.is_none() {
        return Ok(None);
    }
    // A sync in the background app may have taken the message first, even halfway through this.
    if let Some(read) = from_history(store, push)? {
        return Ok(Some(read));
    }
    match decrypt(store, push)? {
        Some(Body { content: Content::Message { text, files, .. }, extras }) => Ok(Some(Peek { text, kind: kind(&files), expires_at: extras.expires_at })),
        _ => from_history(store, push),
    }
}

fn from_history(store: &ChatStore, push: &Push) -> Result<Option<Peek>, String> {
    let message = history::get(store, &push.dm_room_id, &push.message_id)?;
    Ok(message
        .filter(|m| !m.failed && m.from_user == push.sender_id)
        .map(|m| Peek { kind: kind(&m.files), text: m.text, expires_at: m.expires_at }))
}

fn decrypt(store: &ChatStore, push: &Push) -> Result<Option<Body>, String> {
    let Some(sender_device) = &push.sender_device else { return Ok(None) };
    let (Some(session), Some(ciphertext)) = (&push.session, &push.ciphertext) else {
        // A DM is its own envelope.
        return Ok(open_mail(store, push, sender_device)?.filter(|(mail, _, _)| mail.message_id == push.message_id).map(|(_, _, content)| content));
    };
    let mut inbound = match store.get("group_in", &inbound_key(sender_device, session))? {
        Some(state) => {
            let state = String::from_utf8(state).map_err(|_| "Group session state is malformed")?;
            InboundGroup::load(&state).map_err(|e| e.to_string())?
        }
        None => {
            let Some((mail, from, Body { content: Content::RoomKey(key), .. })) = open_mail(store, push, sender_device)? else { return Ok(None) };
            let context = Context { room: &push.dm_room_id, message: &mail.message_id };
            let Ok(inbound) = InboundGroup::new(&from, context, &key) else { return Ok(None) };
            inbound
        }
    };
    if inbound.owner_user() != push.sender_id {
        return Ok(None);
    }
    let sent = GroupMessage { session_id: session.clone(), sender_device: sender_device.clone(), body: ciphertext.clone() };
    let context = Context { room: &push.dm_room_id, message: &push.message_id };
    Ok(inbound.decrypt(context, &sent).ok().and_then(|plain| Body::from_bytes(&plain).ok()))
}

fn open_mail(store: &ChatStore, push: &Push, sender_device: &str) -> Result<Option<(Mail, TrustedDevice, Body)>, String> {
    let (Some(devices), Some(mail)) = (&push.devices, &push.mail) else { return Ok(None) };
    let (Ok(list), Ok(mail)) = (serde_json::from_str::<DeviceList>(devices), serde_json::from_str::<Mail>(mail)) else { return Ok(None) };
    let known: Option<Contact> = load(store, "contact", &push.sender_id)?;
    // A changed key shows no text here; the app itself warns about it.
    let Ok(review) = Contact::review(known.as_ref(), &push.sender_id, &list) else { return Ok(None) };
    if review.key_changed {
        return Ok(None);
    }
    let Some(from) = review.devices.into_iter().find(|d| d.id() == sender_device) else { return Ok(None) };
    let Some(mut device): Option<Device> = load_device(store)? else { return Ok(None) };
    let envelope = Envelope {
        to_user: push.recipient_id.clone(),
        to_device: device.public().id,
        kind: mail.kind,
        session: mail.session.clone(),
        body: mail.body.clone(),
    };
    let context = Context { room: &push.dm_room_id, message: &mail.message_id };
    let Ok(plain) = device.decrypt(&from, context, &envelope) else { return Ok(None) };
    Ok(Body::from_bytes(&plain).ok().map(|content| (mail, from, content)))
}

/// Called by `MessageReader.kt`, possibly in a process where the app itself never started.
#[cfg(target_os = "android")]
mod android {
    use super::*;
    use jni::JNIEnv;
    use jni::objects::{JObject, JString};
    use jni::sys::jstring;
    use std::path::Path;

    fn read(dir: &str, push: &str) -> Result<Option<Peek>, String> {
        let push: Push = serde_json::from_str(push).map_err(|_| "Push is malformed")?;
        // It names a file below.
        uuid::Uuid::parse_str(&push.recipient_id).map_err(|_| "Push has no valid recipient")?;
        let dir = Path::new(dir);
        let db = dir.join(format!("chat-{}.db", push.recipient_id));
        // Opening makes the file and its key; only the app may do that.
        if !db.exists() {
            return Ok(None);
        }
        crate::secrets::init(dir);
        peek(&ChatStore::open(&db, &push.recipient_id, &crate::secrets::Secrets)?, &push)
    }

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_com_shaiyon_chimaera_push_MessageReader_read<'l>(mut env: JNIEnv<'l>, _this: JObject<'l>, dir: JString<'l>, push: JString<'l>) -> jstring {
        let (Ok(dir), Ok(push)) = (env.get_string(&dir).map(String::from), env.get_string(&push).map(String::from)) else {
            return std::ptr::null_mut();
        };
        // A panic must not cross into Java.
        let found = std::panic::catch_unwind(|| read(&dir, &push)).unwrap_or_else(|_| Err("panicked".into())).unwrap_or_else(|e| {
            eprintln!("[Chat] Push was not read: {e}");
            None
        });
        found
            .and_then(|p| serde_json::to_string(&p).ok())
            .and_then(|json| env.new_string(json).ok())
            .map_or(std::ptr::null_mut(), |s| s.into_raw())
    }
}
