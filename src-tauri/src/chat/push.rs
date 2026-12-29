//! Called by `MessageReader.kt`, possibly in a process where the app itself never started.

use chimaera_chat::peek::{Peek, Push, peek};
use chimaera_chat::store::ChatStore;
use jni::JNIEnv;
use jni::objects::{JObject, JString};
use jni::sys::jstring;
use std::path::Path;

fn read(dir: &str, push: &str) -> Result<Option<Peek>, String> {
    let push: Push = serde_json::from_str(push).map_err(|_| "Push is malformed")?;
    // It names a file below.
    uuid::Uuid::parse_str(&push.recipient_id).map_err(|_| "Push has no valid recipient")?;
    let dir = Path::new(dir);
    let db = super::database(dir, &push.recipient_id);
    // Opening makes the file and its key; only the app may do that.
    if !db.exists() {
        return Ok(None);
    }
    crate::secrets::init(dir);
    super::install();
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
