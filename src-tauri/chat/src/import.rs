//! Copies old-format DMs (from Chimaera, MessApp and Purrch alike) into local history, once per
//! room: the text first, then the images in the background. The server copies stay, so other apps still read them. Opened with the
//! old P-256 keys in the same order as `dm-crypto.ts`.

use super::files::{IMAGE_TYPES, MAX_IMAGE_BYTES};
use super::history::{self, Message};
use super::server::{OLD_BATCH, OldAttachment, OldRow, Server};
use super::setup::save;
use super::store::ChatStore;
use serde::{Deserialize, Serialize};
use shaiyon_crypto::{AesKey, Envelope, Jwk, build_shared_keys, decrypt_bytes_any, decrypt_text_any, historical_keys};
use shaiyon_keys::E2eeKeys;
use shaiyon_ratchet::{FilePointer, encrypt_file};
use std::collections::BTreeMap;

/// Store kind for copied images: sealed with their `FilePointer` key, never uploaded.
pub const LOCAL_FILES: &str = "local_file";

/// Path of a copied image. It names its own message, so another message cannot point at it.
pub fn local_path(message: &str, index: usize) -> String {
    format!("local/{message}/{index}")
}

/// Store kind: the images of a copied message that `copy_photos` must still fetch, by message ID.
const OLD_PHOTOS: &str = "old_photos";

#[derive(Serialize, Deserialize)]
pub struct OldPhotos {
    pub room: String,
    message: String,
    at: i64,
    mine: bool,
    files: Vec<OldAttachment>,
}

/// The old keys, worked out once per room.
pub struct Keys<'a> {
    own: &'a Jwk,
    legacy: &'a [Jwk],
    shared: Vec<AesKey>,
}

impl Keys<'_> {
    /// Keys stamped on the envelope first, then the DM's keys.
    fn for_envelope(&self, envelope: &Envelope, mine: bool) -> Vec<AesKey> {
        let mut all = historical_keys(envelope, mine, Some(self.own), self.legacy);
        all.extend(self.shared.iter().cloned());
        all
    }
}

/// None on a PC with no old private key.
pub async fn room_keys<'a, S: Server>(server: &S, me: &str, room: &str, keys: &'a E2eeKeys) -> Result<Option<Keys<'a>>, String> {
    let Some(own) = keys.private.as_ref() else { return Ok(None) };
    let peer = server.room_members(room).await?.into_iter().find(|m| m != me);
    let peer_key = match &peer {
        Some(p) => server.old_public_key(p).await?.and_then(|k| serde_json::from_str::<Jwk>(&k).ok()),
        None => None,
    };
    let shared = build_shared_keys(Some(own), peer_key.as_ref(), &keys.legacy);
    Ok(Some(Keys { own, legacy: &keys.legacy, shared: shared.iter().cloned().collect() }))
}

/// Returns true when the room was copied now. A PC with no old private key copies nothing and
/// tries again next time, so history is not marked done before the key arrives. Images are only
/// noted for `copy_photos`: the caller holds the chat lock, and fetching them can take minutes.
pub async fn import<S: Server>(server: &S, store: &ChatStore, me: &str, room: &str, keys: &E2eeKeys) -> Result<bool, String> {
    if store.get("imported", room)?.is_some() {
        return Ok(false);
    }
    let Some(keys) = room_keys(server, me, room, keys).await? else { return Ok(false) };
    let mut offset = 0;
    loop {
        let rows = server.old_messages(room, offset).await?;
        for row in &rows {
            if history::get(store, room, &row.id)?.is_some() {
                continue;
            }
            let mine = row.profile_id == me;
            let text = open_text(row, mine, &keys);
            let mut message = to_message(row, text);
            message.photos_coming = row.message_attachments.len();
            if message.photos_coming > 0 {
                // Before the message, so a copy cut short in between forgets no image.
                let photos = OldPhotos { room: room.into(), message: row.id.clone(), at: message.at, mine, files: row.message_attachments.clone() };
                save(store, OLD_PHOTOS, &row.id, &photos)?;
            }
            history::insert(store, room, &message)?;
        }
        if rows.len() < OLD_BATCH {
            break;
        }
        offset += rows.len();
    }
    store.put("imported", room, b"1")?;
    Ok(true)
}

/// What `copy_photos` must still fetch, room by room, newest first.
pub fn waiting_photos(store: &ChatStore) -> Result<Vec<OldPhotos>, String> {
    let rows = store.list(OLD_PHOTOS)?;
    let mut all: Vec<OldPhotos> = rows.iter().map(|b| serde_json::from_slice(b).map_err(|_| "Old photo row is malformed".to_string())).collect::<Result<_, _>>()?;
    all.sort_by(|a, b| (&a.room, b.at).cmp(&(&b.room, a.at)));
    Ok(all)
}

/// Fetches one message's images into the local store; None for each that cannot be read. An error
/// is a network one, worth another try. Two copies of one message must not run at once: each
/// seals under the same path with its own key.
pub async fn copy_photos<S: Server>(server: &S, store: &ChatStore, keys: &Keys<'_>, photos: &OldPhotos) -> Result<Vec<Option<FilePointer>>, String> {
    let mut copied = Vec::new();
    for attachment in &photos.files {
        let index = copied.iter().flatten().count();
        copied.push(copy_image(server, store, keys, photos.mine, &photos.message, index, attachment).await?);
    }
    Ok(copied)
}

/// Puts the copied images into their message. The caller holds the chat lock, as an edit or a
/// reaction rewrites the message too.
pub fn attach_photos(store: &ChatStore, photos: &OldPhotos, copied: Vec<Option<FilePointer>>) -> Result<(), String> {
    let missing = copied.iter().filter(|file| file.is_none()).count();
    let files: Vec<FilePointer> = copied.into_iter().flatten().collect();
    if let Some(mut message) = history::get(store, &photos.room, &photos.message)? {
        message.files = files;
        message.old_photos = missing;
        message.photos_coming = 0;
        history::replace(store, &photos.room, &message)?;
    } else {
        // Unsent meanwhile.
        for file in files {
            store.delete(LOCAL_FILES, &file.path)?;
        }
    }
    store.delete(OLD_PHOTOS, &photos.message)
}

fn envelope(json: &str) -> Option<Envelope> {
    json.starts_with('{').then(|| serde_json::from_str(json).ok()).flatten()
}

/// Plain text, or None when no key this PC holds opens it. Content that is not an envelope is
/// returned as it is, like the old apps show it.
fn open_text(row: &OldRow, mine: bool, keys: &Keys) -> Option<String> {
    let Some(envelope) = envelope(&row.content) else { return Some(row.content.clone()) };
    decrypt_text_any(&keys.for_envelope(&envelope, mine), &envelope)
}

/// Downloads, opens and re-seals one old image into the local store. None when it is gone, not
/// an image, too large, or no key opens it; the message then says a photo is left in MessApp.
async fn copy_image<S: Server>(server: &S, store: &ChatStore, keys: &Keys<'_>, mine: bool, message: &str, index: usize, a: &OldAttachment) -> Result<Option<FilePointer>, String> {
    let Some(path) = object_path(&a.file_url) else { return Ok(None) };
    let blob = match server.download_file(&path).await {
        Ok(b) => b,
        // Deleted or not ours to read: nothing to retry.
        Err(e) if ["400", "403", "404", "410"].iter().any(|c| e.starts_with(c)) => return Ok(None),
        Err(e) => return Err(e),
    };
    let Ok(blob) = serde_json::from_slice::<serde_json::Value>(&blob) else { return Ok(None) };
    let Some(envelope) = serde_json::from_value::<Envelope>(blob.clone()).ok() else { return Ok(None) };
    let Some(plain) = decrypt_bytes_any(&keys.for_envelope(&envelope, mine), &envelope) else { return Ok(None) };
    // Whatever the sender claims, only known image types are kept (as `loadAttachmentImage`).
    let claimed = a.file_type.trim_start_matches("encrypted:");
    let claimed = if claimed.is_empty() { blob["type"].as_str().unwrap_or_default() } else { claimed };
    let mime = claimed.split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
    if !IMAGE_TYPES.contains(&mime.as_str()) || plain.is_empty() || plain.len() > MAX_IMAGE_BYTES {
        return Ok(None);
    }
    let (key, sealed) = encrypt_file(&plain).map_err(|e| e.to_string())?;
    let path = local_path(message, index);
    store.put(LOCAL_FILES, &path, &sealed)?;
    let name: String = a.file_name.trim().chars().take(160).collect();
    Ok(Some(FilePointer { path, key, name: if name.is_empty() { "image".into() } else { name }, mime, size: plain.len() as u64, spoiler: a.is_spoiler }))
}

/// Storage path inside `chat-attachments` from the URL MessApp stored (or a bare path), as
/// `attachmentObjectPath` in the renderer. Anything that could leave the bucket is refused.
fn object_path(url: &str) -> Option<String> {
    let path = if url.starts_with("http://") || url.starts_with("https://") {
        let parsed = url::Url::parse(url).ok()?;
        let rest = ["/storage/v1/object/public/chat-attachments/", "/storage/v1/object/sign/chat-attachments/"]
            .iter()
            .find_map(|p| parsed.path().find(p).map(|i| parsed.path()[i + p.len()..].to_string()))?;
        percent_encoding::percent_decode_str(&rest).decode_utf8().ok()?.into_owned()
    } else if url.is_empty() || url.starts_with("data:") || url.starts_with("blob:") {
        return None;
    } else {
        url.to_string()
    };
    let safe = path.split('/').all(|p| !p.is_empty() && p != ".." && p != "." && !p.contains(['\\', '?', '#']));
    safe.then_some(path)
}

fn to_message(row: &OldRow, text: Option<String>) -> Message {
    let mut reactions: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for r in &row.message_reactions {
        reactions.entry(r.emoji.clone()).or_default().push(r.profile_id.clone());
    }
    let at = history::server_ms(&row.created_at);
    Message {
        id: row.id.clone(),
        from_user: row.profile_id.clone(),
        at,
        failed: text.is_none(),
        text: text.unwrap_or_default(),
        reply_to: row.reply_to_message_id.clone(),
        files: vec![],
        spoiler: row.is_spoiler,
        edited: row.is_edited.unwrap_or(false),
        reactions,
        old_photos: 0,
        system: None,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::object_path;

    #[test]
    fn object_paths_match_the_renderer_and_stay_in_the_bucket() {
        let base = "https://x.supabase.co/storage/v1/object";
        assert_eq!(object_path(&format!("{base}/public/chat-attachments/u/r/a%20b.json")).as_deref(), Some("u/r/a b.json"));
        assert_eq!(object_path(&format!("{base}/sign/chat-attachments/u/r/f?token=t")).as_deref(), Some("u/r/f"));
        assert_eq!(object_path("u/r/f").as_deref(), Some("u/r/f"));
        assert_eq!(object_path("https://evil.example/elsewhere"), None);
        assert_eq!(object_path("u/../../secret"), None);
        // The URL parser folds dot segments, so an encoded `..` cannot climb out either.
        assert!(object_path(&format!("{base}/public/chat-attachments/u/%2E%2E/%2E%2E/x")).is_none_or(|p| !p.contains("..")));
        assert_eq!(object_path("data:image/png;base64,AA"), None);
        assert_eq!(object_path(""), None);
    }
}
