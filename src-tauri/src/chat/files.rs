//! Images and other files in the new format. Rust encrypts, uploads and opens them, so a file's key never
//! reaches the renderer.

use super::body::{Body, Extras};
use super::group;
use super::history::{self, Message};
use super::send::{self, Sent};
use super::server::{Server, refused, session_expired};
use super::setup::{load, save};
use super::store::ChatStore;
use serde_json::{Value, json};
use shaiyon_ratchet::{Content, FilePointer, decrypt_file, encrypt_file};

/// Same list as the renderer's `IMAGE_TYPES`.
pub const IMAGE_TYPES: [&str; 5] = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"];
pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;
/// The storage bucket takes 50 MB; sealing adds a little.
pub const MAX_FILE_BYTES: usize = 49 * 1024 * 1024;
/// Store kind: the upload of a file whose message has not gone out yet, by message ID.
const UPLOADED: &str = "image_uploaded";
/// Store kind: sealed bytes of images already sent or seen, by storage path, so they show again
/// without a download. `history::sweep` deletes them with their message.
pub const CACHED: &str = "file_cache";
const MAX_CACHE_BYTES: usize = 150 * 1024 * 1024;

/// Best effort: without a copy the image is only downloaded again.
fn keep_copy(store: &ChatStore, path: &str, sealed: &[u8]) {
    if let Err(e) = store.put(CACHED, path, sealed).and_then(|()| store.keep_newest(CACHED, MAX_CACHE_BYTES)) {
        eprintln!("[Chat] An image was not kept on this device: {e}");
    }
}

pub struct Upload {
    pub bytes: Vec<u8>,
    pub mime: String,
    pub name: String,
}

/// Images go as spoilers, like the old format; other files do not.
fn is_image(mime: &str) -> bool {
    IMAGE_TYPES.contains(&mime)
}

/// What a notification calls a message with these files: "sent a photo", "sent a file", and so on.
pub fn kind(files: &[FilePointer]) -> &'static str {
    match files {
        [] => "message",
        [file] if file.mime == "image/gif" => "gif",
        [file] if is_image(&file.mime) => "photo",
        [file] if !["image/", "video/", "audio/"].iter().any(|family| file.mime.starts_with(family)) => "file",
        _ => "attachment",
    }
}

/// The bare type, or the "unknown bytes" one when it is not a plain `a/b`.
fn clean_mime(mime: &str) -> String {
    let mime = mime.split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
    let plain = mime.len() <= 100 && mime.split('/').count() == 2 && mime.split('/').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)));
    if plain { mime } else { "application/octet-stream".into() }
}

/// At most 160 characters; a cut name keeps its ending, which decides what opens the file.
fn short_name(name: &str) -> String {
    let length = name.chars().count();
    if length <= 160 {
        return name.into();
    }
    let ending = name.rfind('.').map_or("", |dot| &name[dot..]);
    let ending = if ending.chars().count() <= 16 { ending } else { "" };
    let stem: String = name.chars().take(160 - ending.chars().count()).collect();
    stem + ending
}

/// Seals and uploads a file for `message`. It touches no ratchet state, so it runs without the
/// chat lock: a long upload never holds up other chats.
/// A retry with the same `message` reuses the first upload, so a lost reply never posts it twice.
pub async fn upload<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, message: &str, file: Upload) -> Result<FilePointer, String> {
    let mime = clean_mime(&file.mime);
    let image = is_image(&mime);
    if file.bytes.is_empty() || file.bytes.len() > if image { MAX_IMAGE_BYTES } else { MAX_FILE_BYTES } {
        return Err("File is empty or too large".into());
    }
    if let Some(done) = load::<FilePointer>(store, UPLOADED, message)? {
        return Ok(done);
    }
    let name = short_name(file.name.trim());
    let name = if name.is_empty() { if image { "image" } else { "file" }.into() } else { name };
    let size = file.bytes.len() as u64;
    let (key, sealed) = encrypt_file(&file.bytes).map_err(|e| e.to_string())?;
    let path = format!("{uid}/{room}/{}", uuid::Uuid::new_v4());
    let copy = image.then(|| sealed.clone());
    server.upload_file(&path, sealed).await?;
    if let Some(copy) = copy {
        keep_copy(store, &path, &copy);
    }
    let done = FilePointer { path, key, name, mime, size, spoiler: image };
    save(store, UPLOADED, message, &done)?;
    Ok(done)
}

/// Sends the message that carries an uploaded file's key. The upload is removed if the message
/// does not go out.
#[allow(clippy::too_many_arguments)]
pub async fn send_file<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, in_group: bool, message: String, file: FilePointer, caption: String, reply_to: Option<String>, extras: Extras) -> Result<Sent, String> {
    let spoiler = file.spoiler;
    let path = file.path.clone();

    let content = Body { content: Content::Message { text: caption, reply_to, files: vec![file], spoiler }, extras };
    let mut delivered = false;
    let sent = if in_group {
        group::send_tracked(server, store, uid, room, message.clone(), content, &mut delivered).await
    } else {
        send::send_tracked(server, store, uid, room, message.clone(), content, &mut delivered).await
    };
    match sent {
        Ok(sent) => {
            store.delete(UPLOADED, &message)?;
            Ok(sent)
        }
        // The renderer tries again with a fresh token, and the upload is still good.
        Err(e) if session_expired(&e) => Err(format!("SESSION_EXPIRED: {e}")),
        Err(e) => {
            // Useless without its message; a leftover only costs storage. After a lost reply the
            // message may be out, and then the others still need the file.
            if !delivered && refused(&e) {
                let _ = server.remove_file(&path).await;
                store.delete(CACHED, &path)?;
                store.delete(UPLOADED, &message)?;
            }
            Err(e)
        }
    }
}

/// The type and plain bytes of file `index` of a stored message.
/// `busy` is the chat lock: it is let go once the local read is done, so a download never holds up a send.
pub async fn open_file<S: Server, B>(busy: B, server: &S, store: &ChatStore, room: &str, message: &str, index: usize) -> Result<(String, Vec<u8>), String> {
    let m = history::get(store, room, message)?.ok_or("Unknown message")?;
    let file = m.files.get(index).ok_or("Unknown file")?;
    // An image copied from the old format lives in the local store, under its own message only.
    if file.path == super::import::local_path(message, index) {
        let sealed = store.get(super::import::LOCAL_FILES, &file.path)?.ok_or("Unknown file")?;
        let plain = decrypt_file(&file.key, &sealed).map_err(|_| "The file would not open".to_string())?;
        return Ok((file.mime.clone(), plain));
    }
    if !safe_path(&file.path, room) {
        return Err("Unknown file".into());
    }
    drop(busy);
    // A copy that will not open is downloaded again.
    if let Some(plain) = store.get(CACHED, &file.path).ok().flatten().and_then(|sealed| decrypt_file(&file.key, &sealed).ok()) {
        return Ok((file.mime.clone(), plain));
    }
    let sealed = server.download_file(&file.path).await?;
    let plain = decrypt_file(&file.key, &sealed).map_err(|_| "The file would not open".to_string())?;
    // The type is the sender's word, so the size is checked too. The message can expire during the download.
    if is_image(&file.mime) && plain.len() <= MAX_IMAGE_BYTES && history::one(store, room, message)?.is_some() {
        keep_copy(store, &file.path, &sealed);
    }
    Ok((file.mime.clone(), plain))
}

/// A name to offer in the save dialog. It comes from the other person's message, so it never
/// carries a folder.
pub fn save_name(store: &ChatStore, room: &str, message: &str, index: usize) -> Result<String, String> {
    let m = history::get(store, room, message)?.ok_or("Unknown message")?;
    let name = &m.files.get(index).ok_or("Unknown file")?.name;
    Ok(bare_name(name))
}

fn bare_name(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    // Direction marks can make "exe.txt" out of "txt.exe".
    let plain: String = last.chars().filter(|c| !c.is_control() && !"<>:\"|?*\u{200e}\u{200f}\u{202a}\u{202b}\u{202c}\u{202d}\u{202e}\u{2066}\u{2067}\u{2068}\u{2069}".contains(*c)).collect();
    let plain = plain.trim_matches(['.', ' ']);
    if plain.is_empty() { "file".into() } else { plain.into() }
}

/// The path comes from the other person's message, so only `<user>/<this room>/<id>` is fetched.
fn safe_path(path: &str, room: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    let plain = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    parts.len() == 3 && parts[1] == room && parts.iter().all(|p| plain(p))
}

/// A history row as the renderer sees it: file keys and storage paths stay in Rust.
pub fn for_renderer(m: &Message) -> Value {
    let mut value = json!(m);
    for file in value["files"].as_array_mut().into_iter().flatten() {
        if let Some(file) = file.as_object_mut() {
            file.remove("key");
            file.remove("path");
        }
    }
    value
}

#[cfg(test)]
mod tests {
    use super::{bare_name, clean_mime, safe_path, short_name};

    #[test]
    fn a_saved_name_never_carries_a_folder_or_hides_its_ending() {
        assert_eq!(bare_name("notes v2.pdf"), "notes v2.pdf");
        assert_eq!(bare_name("../../.bashrc"), "bashrc");
        assert_eq!(bare_name("C:\\x\\run.exe"), "run.exe");
        assert_eq!(bare_name("cat\u{202e}gpj.exe"), "catgpj.exe");
        assert_eq!(bare_name(".."), "file");
    }

    #[test]
    fn a_long_name_keeps_its_ending() {
        assert_eq!(short_name("cat.png"), "cat.png");
        let short = short_name(&format!("{}.pdf", "é".repeat(200)));
        assert_eq!(short.chars().count(), 160);
        assert!(short.ends_with("é.pdf"));
        assert_eq!(short_name(&format!("a.{}", "b".repeat(200))).chars().count(), 160);
    }

    #[test]
    fn a_type_is_bare_or_unknown() {
        assert_eq!(clean_mime("audio/webm;codecs=opus"), "audio/webm");
        assert_eq!(clean_mime("Image/SVG+xml"), "image/svg+xml");
        assert_eq!(clean_mime(""), "application/octet-stream");
        assert_eq!(clean_mime("text/html\"><x"), "application/octet-stream");
    }

    #[test]
    fn only_paths_in_this_room_are_fetched() {
        assert!(safe_path("ana/r1/5f0c-aa", "r1"));
        assert!(!safe_path("ana/r2/5f0c", "r1"));
        assert!(!safe_path("ana/r1/../x", "r1"));
        assert!(!safe_path("ana/r1/x/y", "r1"));
        assert!(!safe_path("ana/r1/", "r1"));
        assert!(!safe_path("ana/r1/a%2F", "r1"));
    }
}
