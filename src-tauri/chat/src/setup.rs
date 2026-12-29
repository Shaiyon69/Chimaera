//! First-device setup and status. A new device on an account that already exists joins
//! through the recovery code instead (`restore`).

use super::server::Server;
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use serde::de::DeserializeOwned;
use shaiyon_ratchet::{AccountKey, BackupKey, Contact, Device, RecoveryCode, RecoverySecrets};

/// One-time keys uploaded per batch. The server allows 100 per device.
pub const KEY_BATCH: usize = 50;
pub const NEEDS_RECOVERY: &str = "Chat encryption is already set up on another device. Enter your recovery code.";

pub fn load<T: DeserializeOwned>(store: &ChatStore, kind: &str, key: &str) -> Result<Option<T>, String> {
    store.get(kind, key)?.map(|b| serde_json::from_slice(&b).map_err(|_| format!("Chat storage row {kind}/{key} is malformed"))).transpose()
}

pub fn save<T: Serialize>(store: &ChatStore, kind: &str, key: &str, value: &T) -> Result<(), String> {
    store.put(kind, key, &serde_json::to_vec(value).map_err(|e| e.to_string())?)
}

pub fn load_device(store: &ChatStore) -> Result<Option<Device>, String> {
    let Some(state) = store.get("self", "device")? else { return Ok(None) };
    let state = String::from_utf8(state).map_err(|_| "Chat device state is malformed")?;
    Device::load(&state).map(Some).map_err(|e| e.to_string())
}

pub fn save_device(store: &ChatStore, device: &Device) -> Result<(), String> {
    store.put("self", "device", device.save().as_bytes())
}

/// A fresh fallback key and a batch of one-time keys. State is saved before the upload,
/// so a failed upload is retried with the same keys.
pub async fn publish_keys<S: Server>(server: &S, store: &ChatStore, device: &mut Device) -> Result<(), String> {
    device.rotate_fallback_key();
    let keys = device.new_keys(KEY_BATCH);
    save_device(store, device)?;
    server.upload_keys(&device.public().id, &keys).await?;
    device.keys_published();
    save_device(store, device)
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub registered: bool,
    pub device_id: Option<String>,
    pub needs_recovery: bool,
}

pub async fn status<S: Server>(server: &S, store: &ChatStore, uid: &str) -> Result<Status, String> {
    let device_id = load_device(store)?.map(|d| d.public().id);
    if store.get("self", "done")?.is_some() {
        return Ok(Status { registered: true, device_id, needs_recovery: false });
    }
    if store.get("self", "restoring")?.is_some() {
        return Ok(Status { registered: false, device_id, needs_recovery: true });
    }
    let ours = |list: &shaiyon_ratchet::DeviceList| device_id.as_ref().is_some_and(|id| list.devices.iter().any(|d| &d.id == id));
    let needs_recovery = server.device_list(uid).await?.is_some_and(|list| !ours(&list));
    Ok(Status { registered: false, device_id, needs_recovery })
}

/// Makes this PC the account's first device and returns the recovery code. The code is shown
/// once and never stored. A setup that stopped half way resumes with the same keys.
pub async fn setup<S: Server>(server: &S, store: &ChatStore, uid: &str, name: &str, old_keys: Vec<String>) -> Result<String, String> {
    if store.get("self", "done")?.is_some() {
        return Err("Chat encryption is already set up on this PC".into());
    }
    // A restore that stopped half way: the recovery code finishes it.
    if store.get("self", "restoring")?.is_some() {
        return Err(NEEDS_RECOVERY.into());
    }
    let account: AccountKey = match load(store, "self", "account")? {
        Some(k) => k,
        None => {
            let k = AccountKey::new();
            save(store, "self", "account", &k)?;
            k
        }
    };
    let backup: BackupKey = match load(store, "self", "backup")? {
        Some(k) => k,
        None => {
            let k = BackupKey::new().map_err(|e| e.to_string())?;
            save(store, "self", "backup", &k)?;
            k
        }
    };
    let mut device = match load_device(store)? {
        Some(d) => d,
        None => {
            let d = Device::new(uid, &uuid::Uuid::new_v4().to_string());
            save_device(store, &d)?;
            d
        }
    };
    let me = device.public();

    match server.device_list(uid).await? {
        None => {
            if !server.own_devices().await?.iter().any(|d| d.id == me.id) {
                server.register_device(&me, name).await?;
            }
            server.publish_device_list(&account.sign_devices(uid, 1, vec![me.clone()])).await?;
        }
        // Published before an earlier attempt stopped.
        Some(list) if list.account_key == account.public() && list.devices.contains(&me) => {}
        Some(_) => return Err(NEEDS_RECOVERY.into()),
    }

    publish_keys(server, store, &mut device).await?;

    let mut own = Contact::own(uid, &account);
    own.list_version = 1;
    let code = RecoveryCode::new().map_err(|e| e.to_string())?;
    let sealed = code.seal(uid, &RecoverySecrets { account_key: account, backup_key: backup, old_keys }).map_err(|e| e.to_string())?;
    server.put_recovery(&STANDARD.encode(sealed)).await?;

    save(store, "contact", uid, &own)?;
    save(store, "self", "listed", &own.list_version)?;
    store.put("self", "done", b"1")?;
    Ok(code.to_string())
}

/// Replaces the recovery backup under a new code, so the old code stops working.
pub async fn new_code<S: Server>(server: &S, store: &ChatStore, uid: &str, old_keys: Vec<String>) -> Result<String, String> {
    if store.get("self", "done")?.is_none() {
        return Err(super::restore::NOT_SET_UP.into());
    }
    let account_key: AccountKey = load(store, "self", "account")?.ok_or(super::restore::NOT_SET_UP)?;
    let backup_key: BackupKey = load(store, "self", "backup")?.ok_or(super::restore::NOT_SET_UP)?;
    let code = RecoveryCode::new().map_err(|e| e.to_string())?;
    let sealed = code.seal(uid, &RecoverySecrets { account_key, backup_key, old_keys }).map_err(|e| e.to_string())?;
    server.put_recovery(&STANDARD.encode(sealed)).await?;
    Ok(code.to_string())
}
