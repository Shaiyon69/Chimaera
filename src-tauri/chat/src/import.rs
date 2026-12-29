//! Copies old-format DMs (from Chimaera, MessApp and Purrch alike) into local history, once per
//! room, images included. The server copies stay, so other apps still read them. Opened with the
//! old P-256 keys in the same order as `dm-crypto.ts`.

use super::files::{IMAGE_TYPES, MAX_IMAGE_BYTES};
use super::history::{self, Message};
use super::server::{OLD_BATCH, OldAttachment, OldRow, Server};
use super::store::ChatStore;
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

/// The old keys, worked out once per room.
struct Keys<'a> {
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

/// Returns true when the room was copied now. A PC with no old private key copies nothing and
/// tries again next time, so history is not marked done before the key arrives. A download that
/// fails for a network reason stops the copy, which resumes on the next open.
pub async fn import<S: Server>(server: &S, store: &ChatStore, me: &str, room: &str, keys: &E2eeKeys) -> Result<bool, String> {
    if store.get("imported", room)?.is_some() {
        return Ok(false);
    }
    let Some(own) = keys.private.as_ref() else { return Ok(false) };
    let peer = server.room_members(room).await?.into_iter().find(|m| m != me);
    let peer_key = match &peer {
        Some(p) => server.old_public_key(p).await?.and_then(|k| serde_json::from_str::<Jwk>(&k).ok()),
        None => None,
    };
    let shared = build_shared_keys(Some(own), peer_key.as_ref(), &keys.legacy);
    let keys = Keys { own, legacy: &keys.legacy, shared: shared.iter().cloned().collect() };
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
            for attachment in &row.message_attachments {
                let index = message.files.len();
                match copy_image(server, store, &keys, mine, &row.id, index, attachment).await? {
                    Some(file) => message.files.push(file),
                    None => message.old_photos += 1,
                }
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
