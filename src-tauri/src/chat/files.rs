//! Images in the new format. Rust encrypts, uploads and opens them, so a file's key never
//! reaches the renderer.

use super::history::{self, Message};
use super::send::{self, Sent};
use super::server::Server;
use super::store::ChatStore;
use serde_json::{Value, json};
use shaiyon_ratchet::{Content, FilePointer, decrypt_file, encrypt_file};

/// Same list as the renderer's `IMAGE_TYPES`.
pub const IMAGE_TYPES: [&str; 5] = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"];
pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

pub struct Image {
    pub bytes: Vec<u8>,
    pub mime: String,
    pub name: String,
}

/// Uploads the sealed image, then sends the message that carries its key. The upload is removed
/// if the message does not go out. Images always go as spoilers, like the old format.
pub async fn send_image<S: Server>(server: &S, store: &ChatStore, uid: &str, room: &str, image: Image, caption: String, reply_to: Option<String>) -> Result<Sent, String> {
    if !IMAGE_TYPES.contains(&image.mime.as_str()) {
        return Err("Unsupported image type".into());
    }
    if image.bytes.is_empty() || image.bytes.len() > MAX_IMAGE_BYTES {
        return Err("Image is too large".into());
    }
    let name: String = image.name.trim().chars().take(160).collect();
    let size = image.bytes.len() as u64;
    let (key, sealed) = encrypt_file(&image.bytes).map_err(|e| e.to_string())?;
    let path = format!("{uid}/{room}/{}", uuid::Uuid::new_v4());
    server.upload_file(&path, sealed).await?;

    let file = FilePointer { path: path.clone(), key, name: if name.is_empty() { "image".into() } else { name }, mime: image.mime, size, spoiler: true };
    let content = Content::Message { text: caption, reply_to, files: vec![file], spoiler: true };
    match send::send(server, store, uid, room, content).await {
        Ok(sent) => Ok(sent),
        Err(e) => {
            // Useless without its message; a leftover only costs storage.
            let _ = server.remove_file(&path).await;
            Err(e)
        }
    }
}

/// The type and plain bytes of file `index` of a stored message.
pub async fn open_file<S: Server>(server: &S, store: &ChatStore, room: &str, message: &str, index: usize) -> Result<(String, Vec<u8>), String> {
    let m = history::get(store, room, message)?.ok_or("Unknown message")?;
    let file = m.files.get(index).ok_or("Unknown file")?;
    if !IMAGE_TYPES.contains(&file.mime.as_str()) {
        return Err("Unsupported image type".into());
    }
    // An image copied from the old format lives in the local store, under its own message only.
    if file.path == super::import::local_path(message, index) {
        let sealed = store.get(super::import::LOCAL_FILES, &file.path)?.ok_or("Unknown file")?;
        let plain = decrypt_file(&file.key, &sealed).map_err(|_| "The image would not open".to_string())?;
        return Ok((file.mime.clone(), plain));
    }
    if !safe_path(&file.path, room) {
        return Err("Unknown file".into());
    }
    let sealed = server.download_file(&file.path).await?;
    let plain = decrypt_file(&file.key, &sealed).map_err(|_| "The image would not open".to_string())?;
    Ok((file.mime.clone(), plain))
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
    use super::safe_path;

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
