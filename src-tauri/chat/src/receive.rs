//! chatSync: reads this device's mailbox into history, answers resend requests, and tops up
//! one-time keys.

use super::group;
use super::history;
use super::restore::NOT_SET_UP;
use super::send;
use super::body::Body;
use super::server::{MAIL_BATCH, Mail, Outgoing, Server, refused};
use super::setup::{KEY_BATCH, load, load_device, publish_keys, save, save_device};
use super::store::ChatStore;
use shaiyon_ratchet::{BackupKey, Content, Context, Device, Envelope, ResendRequest, TrustedDevice};
use std::collections::{BTreeSet, HashMap};

/// Envelope kind of a signed `ResendRequest`; 0 and 1 are Olm messages.
const RESEND_KIND: u8 = 2;

/// Returns the rooms whose history changed.
/// A failure after some rooms changed is only logged: the next sync carries on, and the caller
/// must still reload those rooms.
pub async fn sync<S: Server>(server: &S, store: &ChatStore) -> Result<Vec<String>, String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    let me = load_device(store)?.ok_or(NOT_SET_UP)?.public().id;
    let mut rooms = BTreeSet::new();
    let done = async {
        read_mail(server, store, &me, &mut rooms).await?;
        flush_backups(server, store).await?;
        group::flush_sessions(server, store).await?;
        if server.upload_keys(&me, &[]).await? < KEY_BATCH as i64 {
            let mut device = load_device(store)?.ok_or(NOT_SET_UP)?;
            publish_keys(server, store, &mut device).await?;
        }
        Ok(())
    }
    .await;
    match done {
        Err(e) if rooms.is_empty() => return Err(e),
        Err(e) => eprintln!("[Chat] Sync stopped early: {e}"),
        Ok(()) => {}
    }
    Ok(rooms.into_iter().collect())
}

/// Reads the whole mailbox and adds the rooms whose history changed to `rooms`.
async fn read_mail<S: Server>(server: &S, store: &ChatStore, me: &str, rooms: &mut BTreeSet<String>) -> Result<(), String> {
    // Each sender's list is read and reviewed once per sync.
    let mut senders: HashMap<String, Result<Vec<TrustedDevice>, String>> = HashMap::new();
    let mut after = 0;
    loop {
        let batch = server.mailbox(me, after).await?;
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
                    // Left on the server for the next sync, so one bad envelope does not hold up the rest.
                    // A clear refusal counts toward MAIL_TRIES; after that the mail is dropped.
                    Err(e) => {
                        eprintln!("[Chat] Message {} was not read: {e}", mail.message);
                        if !refused(&e) || !gave_up(store, mail.id)? {
                            continue;
                        }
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
    Ok(())
}

/// Refusals a mail may get before it is dropped: a room the user left or a used-up key never reads.
const MAIL_TRIES: u32 = 5;

/// Counts one more refusal for `mail`; true once it has had `MAIL_TRIES`.
// shortcut: the count of a mail that later reads fine stays behind; a few bytes, drop when the store grows.
pub(super) fn gave_up(store: &ChatStore, mail: i64) -> Result<bool, String> {
    let key = mail.to_string();
    let tries = load::<u32>(store, "mail_tries", &key)?.unwrap_or(0) + 1;
    if tries < MAIL_TRIES {
        save(store, "mail_tries", &key, &tries)?;
        return Ok(false);
    }
    store.delete("mail_tries", &key)?;
    Ok(true)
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
        // Only a message this PC sent, into the room the request names, to a device it went to.
        // Older DM rows have no recipient list; a room key always has one.
        let sent: Option<(String, Body)> = load(store, "sent", &mail.message)?;
        let sent_to: Option<Vec<String>> = load(store, "sent_to", &mail.message)?;
        let was_sent = |content: &Body| match &sent_to {
            Some(to) => to.iter().any(|d| d == from.id()),
            None => !matches!(content.content, Content::RoomKey(_)),
        };
        if let Some((room, content)) = sent.filter(|(room, content)| *room == mail.room && was_sent(content)) {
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
            let content = Body::from_bytes(&plain).unwrap_or(Content::Unknown.into());
            let at = history::now_ms();
            // Group keys are secrets: kept as sessions, never in history or the message backup.
            if let Content::RoomKey(key) = &content.content {
                let waiting = history::get(store, &mail.room, &mail.message)?.is_some();
                let changed = group::take_key(store, from, context, key)?;
                // Takes away the placeholder of a key that would not open the first time.
                history::apply(store, &mail.room, &mail.message, from.user(), at, &content)?;
                store.put("seen", &mail.message, b"1")?;
                return Ok(changed || waiting);
            }
            history::apply(store, &mail.room, &mail.message, from.user(), at, &content)?;
            // shortcut: content from a newer app is not backed up, since `Unknown` keeps none of it.
            let gone = content.is_expired(at) || history::is_unsent(store, &mail.message, from.user())?;
            if !matches!(content.content, Content::Unknown) && !gone {
                let key: BackupKey = load(store, "self", "backup")?.ok_or(NOT_SET_UP)?;
                let body = history::seal(&key, &mail.room, &mail.message, from.user(), at, &content)?;
                save(store, "backup_due", &mail.message, &(&mail.room, &mail.message, body, content.extras.expires_at))?;
            }
            store.put("seen", &mail.message, b"1")?;
        }
        Err(_) => {
            history::placeholder(store, &mail.room, &mail.message, from.user(), history::now_ms())?;
            if store.get("asked", &once)?.is_none() {
                ask_again(server, &device, from, context, &mail.envelope).await?;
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
        let (room, message, body, expires): (String, String, String, Option<i64>) = serde_json::from_slice(&row)
            // Queued by a version without disappearing messages.
            .or_else(|_| serde_json::from_slice(&row).map(|(room, message, body)| (room, message, body, None)))
            .map_err(|_| "Chat backup row is malformed")?;
        match server.put_backup(&room, &message, &body, expires).await {
            // Kept for later, and not in the way of the other rooms' rows.
            Err(e) if refused(&e) => {
                eprintln!("[Chat] Backup of {message} was refused: {e}");
                continue;
            }
            sent => sent?,
        }
        store.delete("backup_due", &message)?;
    }
    Ok(())
}

/// Sends a signed resend request to the device whose envelope would not open.
pub(super) async fn ask_again<S: Server>(server: &S, device: &Device, from: &TrustedDevice, context: Context<'_>, envelope: &Envelope) -> Result<(), String> {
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
        expires: None,
    };
    let mut retried = false;
    loop {
        // Only the numbers the server compares: `from` is already reviewed, and a member without a
        // list, or with a changed key, must not stop this request.
        out.versions = server.device_lists(&members).await?.into_iter().map(|(user, (version, _))| (user, version)).collect();
        match server.deliver(&out).await {
            Ok(()) => return Ok(()),
            Err(e) if e.starts_with("PT409") && !retried => retried = true,
            Err(e) => return Err(e),
        }
    }
}
