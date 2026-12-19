//! chatSync: reads this device's mailbox into history, answers resend requests, and tops up
//! one-time keys.

use super::group;
use super::history;
use super::restore::NOT_SET_UP;
use super::send;
use super::server::{MAIL_BATCH, Mail, Outgoing, Server};
use super::setup::{KEY_BATCH, load, load_device, publish_keys, save, save_device};
use super::store::ChatStore;
use shaiyon_ratchet::{BackupKey, Content, Context, Device, Envelope, ResendRequest, TrustedDevice};
use std::collections::{BTreeSet, HashMap};

/// Envelope kind of a signed `ResendRequest`; 0 and 1 are Olm messages.
const RESEND_KIND: u8 = 2;

/// Returns the rooms whose history changed.
pub async fn sync<S: Server>(server: &S, store: &ChatStore) -> Result<Vec<String>, String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    let me = load_device(store)?.ok_or(NOT_SET_UP)?.public().id;
    // Each sender's list is read and reviewed once per sync.
    let mut senders: HashMap<String, Result<Vec<TrustedDevice>, String>> = HashMap::new();
    let mut rooms = BTreeSet::new();
    let mut after = 0;
    loop {
        let batch = server.mailbox(&me, after).await?;
        let Some(last) = batch.last() else { break };
        after = last.id;
        let mut done = Vec::new();
        for mail in &batch {
            if !senders.contains_key(&mail.from_user) {
                let devices = match server.device_list(&mail.from_user).await? {
                    Some(list) => send::review(store, &mail.from_user, &list),
                    None => Err(send::PEER_NOT_READY.into()),
                };
                senders.insert(mail.from_user.clone(), devices);
            }
            // A list that fails review (a verified key changed) leaves its mail on the server
            // until the user accepts the new key.
            let Ok(devices) = &senders[&mail.from_user] else { continue };
            // A device the account no longer vouches for gets nothing read.
            if let Some(from) = devices.iter().find(|d| d.id() == mail.from_device) {
                match take(server, store, mail, from).await {
                    Ok(true) => drop(rooms.insert(mail.room.clone())),
                    Ok(false) => {}
                    Err(e) => {
                        server.delete_mail(&done).await?;
                        return Err(e);
                    }
                }
            }
            done.push(mail.id);
        }
        server.delete_mail(&done).await?;
        if batch.len() < MAIL_BATCH {
            break;
        }
    }

    flush_backups(server, store).await?;
    if server.upload_keys(&me, &[]).await? < KEY_BATCH as i64 {
        let mut device = load_device(store)?.ok_or(NOT_SET_UP)?;
        publish_keys(server, store, &mut device).await?;
    }
    Ok(rooms.into_iter().collect())
}

/// One envelope from a trusted device. Returns whether history changed.
async fn take<S: Server>(server: &S, store: &ChatStore, mail: &Mail, from: &TrustedDevice) -> Result<bool, String> {
    let context = Context { room: &mail.room, message: &mail.message };
    // Once per message and device, for both asking and answering.
    let once = format!("{}/{}", mail.message, from.id());
    let mut device = load_device(store)?.ok_or(NOT_SET_UP)?;

    if mail.envelope.kind == RESEND_KIND {
        let Ok(request) = serde_json::from_str::<ResendRequest>(&mail.envelope.body) else { return Ok(false) };
        if request.room != mail.room || request.message != mail.message || device.accept_resend(from, &request).is_err() {
            return Ok(false);
        }
        save_device(store, &device)?;
        // Only a message this PC sent, into the room the request names.
        let sent: Option<(String, Content)> = load(store, "sent", &mail.message)?;
        if let Some((room, content)) = sent.filter(|(room, _)| *room == mail.room) {
            if store.get("resent", &once)?.is_none() {
                send::resend(server, store, &room, &mail.message, &content, from).await?;
                store.put("resent", &once, b"1")?;
            }
        }
        return Ok(false);
    }

    // A fallback-key envelope can open twice; the crate leaves repeats to the caller.
    if store.get("seen", &mail.message)?.is_some() {
        return Ok(false);
    }
    let opened = device.decrypt(from, context, &mail.envelope);
    save_device(store, &device)?;
    match opened {
        Ok(plain) => {
            let content = Content::from_bytes(&plain).unwrap_or(Content::Unknown);
            let at = history::now_ms();
            // Group keys are secrets: kept as sessions, never in history or the message backup.
            if let Content::RoomKey(key) = &content {
                let changed = group::take_key(server, store, from, context, key).await?;
                store.put("seen", &mail.message, b"1")?;
                return Ok(changed);
            }
            history::apply(store, &mail.room, &mail.message, from.user(), at, &content)?;
            // shortcut: content from a newer app is not backed up, since `Unknown` keeps none of it.
            if !matches!(content, Content::Unknown) {
                let key: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
                let body = history::seal(&key, &mail.room, &mail.message, from.user(), at, &content)?;
                save(store, "backup_due", &mail.message, &(&mail.room, &mail.message, body))?;
            }
            store.put("seen", &mail.message, b"1")?;
        }
        Err(_) => {
            history::placeholder(store, &mail.room, &mail.message, from.user(), history::now_ms())?;
            if store.get("asked", &once)?.is_none() {
                ask_again(server, store, &device, from, context, &mail.envelope).await?;
                store.put("asked", &once, b"1")?;
            }
        }
    }
    Ok(true)
}

/// Uploads this PC's copies of what it read. Queued in the store first, so an upload that fails
/// is tried again on the next sync rather than lost.
async fn flush_backups<S: Server>(server: &S, store: &ChatStore) -> Result<(), String> {
    for row in store.list("backup_due")? {
        let (room, message, body): (String, String, String) = serde_json::from_slice(&row).map_err(|_| "Chat backup row is malformed")?;
        server.put_backup(&room, &message, &body).await?;
        store.delete("backup_due", &message)?;
    }
    Ok(())
}

/// Sends a signed resend request to the device whose envelope would not open.
async fn ask_again<S: Server>(server: &S, store: &ChatStore, device: &Device, from: &TrustedDevice, context: Context<'_>, envelope: &Envelope) -> Result<(), String> {
    let request = device.request_resend(from, context, envelope);
    let members = server.room_members(context.room).await?;
    let mut out = Outgoing {
        room: context.room.into(),
        message: context.message.into(),
        from_device: device.public().id,
        versions: HashMap::new(),
        envelopes: vec![Envelope {
            to_user: from.user().into(),
            to_device: from.id().into(),
            kind: RESEND_KIND,
            session: request.session.clone(),
            body: serde_json::to_string(&request).map_err(|e| e.to_string())?,
        }],
        backup: None,
        visible: false,
    };
    let mut retried = false;
    loop {
        out.versions = send::review_members(server, store, &members).await?.0;
        match server.deliver(&out).await {
            Ok(()) => return Ok(()),
            Err(e) if e.starts_with("PT409") && !retried => retried = true,
            Err(e) => return Err(e),
        }
    }
}
