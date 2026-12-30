//! The app's chat channels (`src-tauri/src/ipc.rs`), with the same names and arguments. Link
//! previews are not here: the page asks for those (src/web/link-preview.ts).

use crate::storage::Browser;
use base64::Engine;
use chimaera_chat as chat;
use js_sys::Function;
use serde_json::{Value, json};
use wasm_bindgen::JsValue;

pub async fn run(channel: &str, args: &[Value], rooms_changed: &Function) -> Result<Value, String> {
    let app = &Browser;
    let text = |i: usize| args.get(i).and_then(Value::as_str);
    let word = |i: usize| text(i).unwrap_or_default();
    let value = |i: usize| args.get(i).cloned().unwrap_or_default();
    let token = word(0);
    let changed = |rooms: Vec<String>| drop(rooms_changed.call1(&JsValue::NULL, &json!(rooms).to_string().into()));
    match channel {
        "chatDeleteAccount" => chat::delete_account(app, token).await,
        "chatStatus" => chat::status(app, token).await,
        "chatSetup" => chat::setup(app, token, word(1)).await,
        "chatNewRecoveryCode" => chat::new_code(app, token).await,
        "chatRestore" => chat::restore(app, token, word(1), word(2)).await,
        "chatDevices" => chat::devices(app, token).await,
        "chatRemoveDevice" => chat::remove_device(app, token, word(1)).await,
        // These four exist only here: an installed app does not take itself off the list, and has
        // its own calls for the old key.
        "chatRemoveSelf" => chat::remove_self(app, token).await,
        "chatWasRemoved" => chat::was_removed(app, token).await,
        "chatHasOldKey" => chat::has_old_key(app, token).await,
        "chatSaveOldKey" => chat::save_old_key(app, token, word(1)).await,
        "chatSend" => chat::send(app, token, word(1), value(2), text(3)).await,
        "chatSendFile" => chat::send_file(app, token, word(1), false, value(2)).await,
        "chatFile" => chat::file(app, token, word(1), word(2), args.get(3).and_then(Value::as_u64).unwrap_or_default() as usize).await,
        // The page saves it with the browser's own download, so it needs the name too.
        "chatFileToSave" => {
            let index = args.get(3).and_then(Value::as_u64).unwrap_or_default() as usize;
            let (name, bytes) = chat::file_to_save(app, token, word(1), word(2), index).await?;
            Ok(json!({ "name": name, "data": base64::engine::general_purpose::STANDARD.encode(bytes) }))
        }
        "chatImportAll" => chat::import_all(app, token, changed).await,
        "chatGroupCreate" => chat::group_create(app, token, word(1), value(2)).await,
        "chatGroupSend" => chat::group_send(app, token, word(1), value(2), text(3)).await,
        "chatGroupSendFile" => chat::send_file(app, token, word(1), true, value(2)).await,
        "chatGroupSync" => chat::group_sync(app, token, word(1)).await,
        "chatGroupAdd" => chat::group_add(app, token, word(1), value(2)).await,
        "chatGroupRemove" => chat::group_remove(app, token, word(1), word(2)).await,
        "chatGroupLeave" => chat::group_leave(app, token, word(1)).await,
        "chatSync" => chat::sync(app, token).await,
        "chatHistory" => chat::history_page(app, token, word(1), args.get(2).and_then(Value::as_i64), word(3)).await,
        "chatPreview" => chat::preview(app, token, word(1), word(2), changed).await,
        "chatSearch" => chat::search(app, token, word(1), word(2)).await,
        "chatCollection" => chat::collection(app, token, word(1), text(2) == Some("files")).await,
        "chatPeerReady" => chat::peer_ready(app, token, word(1)).await,
        "chatSafetyNumber" => chat::safety_number(app, token, word(1)).await,
        "chatVerify" => chat::verify(app, token, word(1), text(2)).await,
        "chatAcceptKey" => chat::accept_key(app, token, word(1)).await,
        #[cfg(feature = "fake")]
        test if test.starts_with("test:") => crate::test_calls::run(test, args).await,
        _ => Err(format!("Unknown chat call: {channel}")),
    }
}
