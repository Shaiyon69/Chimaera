//! A wiped or new PC joins the account with the recovery code, and the user's own device list.

use super::server::Server;
use super::setup::{load, load_device, publish_keys, save, save_device};
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use shaiyon_crypto::Jwk;
use shaiyon_keys::{KeyVault, SecretStore};
use shaiyon_ratchet::{AccountKey, Contact, Device, PublicDevice, RecoveryCode, Review, TrustedDevice};

pub const WRONG_CODE: &str = "That recovery code is not right. Check it and try again.";
pub const NOT_SET_UP: &str = "Chat encryption is not set up on this PC";

/// Opens the recovery backup, adds this PC to the device list and uploads its keys.
/// A wrong code fails before anything is written, here or on the server.
pub async fn restore<S: Server, V: SecretStore>(server: &S, store: &ChatStore, vault: &KeyVault<V>, uid: &str, code: &str, name: &str) -> Result<(), String> {
    if store.get("self", "done")?.is_some() {
        return Err("Chat encryption is already set up on this PC".into());
    }
    let sealed = server.get_recovery().await?.ok_or("There is no recovery backup for this account. Set up chat encryption first.")?;
    let sealed = STANDARD.decode(sealed).map_err(|_| "The recovery backup on the server is damaged")?;
    let secrets = RecoveryCode::parse(code).and_then(|c| c.open(uid, &sealed)).map_err(|_| WRONG_CODE)?;

    restore_old_keys(vault, uid, &secrets.old_keys)?;
    // Until this is done, setup must not take these keys for its own and make a new code.
    store.put("self", "restoring", b"1")?;
    // Overwrites the keys of a setup that stopped half way on this PC.
    save(store, "self", "account", &secrets.account_key)?;
    save(store, "self", "backup", &secrets.backup_key)?;
    let mut device = match load_device(store)? {
        Some(d) => d,
        None => {
            let d = Device::new(uid, &uuid::Uuid::new_v4().to_string());
            save_device(store, &d)?;
            d
        }
    };
    let me = device.public();
    if !server.own_devices().await?.iter().any(|d| d.id == me.id) {
        server.register_device(&me, name).await?;
    }

    let own = Contact::own(uid, &secrets.account_key);
    let (_, review) = change_list(server, uid, &secrets.account_key, &own, |devices| {
        if !devices.contains(&me) {
            devices.push(me.clone());
        }
    })
    .await?;
    publish_keys(server, store, &mut device).await?;
    save(store, "contact", uid, &review.contact)?;
    store.put("self", "done", b"1")?;
    store.delete("self", "restoring")
}

/// Puts the old P-256 keys back so DMs from before stay readable. A vault that already has a
/// private key is left alone: it is newer than the backup.
pub fn restore_old_keys<V: SecretStore>(vault: &KeyVault<V>, uid: &str, old_keys: &[String]) -> Result<(), String> {
    let mut keys = vault.load(uid).map_err(|e| e.to_string())?;
    if keys.private.is_some() || old_keys.is_empty() {
        return Ok(());
    }
    let mut old = old_keys
        .iter()
        .map(|k| serde_json::from_str::<Jwk>(k).map_err(|_| "A key in the recovery backup is malformed".to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    // Setup stores the current private key first, then the legacy ones.
    let private = old.remove(0);
    keys.public = Some(private.public());
    keys.private = Some(private);
    for k in old {
        if !keys.legacy.contains(&k) {
            keys.legacy.push(k);
        }
    }
    vault.save(uid, &keys).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub current: bool,
}

/// The devices in the signed list, with the names the server keeps for them.
pub async fn devices<S: Server>(server: &S, store: &ChatStore, uid: &str) -> Result<Vec<DeviceInfo>, String> {
    let (known, device) = own_state(store, uid)?;
    let list = server.device_list(uid).await?.ok_or(NOT_SET_UP)?;
    let review = Contact::review(Some(&known), uid, &list).map_err(|e| e.to_string())?;
    save(store, "contact", uid, &review.contact)?;
    let names = server.own_devices().await?;
    let current = device.public().id;
    Ok(review
        .devices
        .iter()
        .map(|d| DeviceInfo {
            id: d.id().into(),
            name: names.iter().find(|n| n.id == d.id()).map_or_else(|| "Unknown device".into(), |n| n.name.clone()),
            current: d.id() == current,
        })
        .collect())
}

/// Publishes the list without `id`. The device in use cannot remove itself.
pub async fn remove_device<S: Server>(server: &S, store: &ChatStore, uid: &str, id: &str) -> Result<(), String> {
    let (known, mut device) = own_state(store, uid)?;
    if device.public().id == id {
        return Err("This is the device you are using. Remove it from another device.".into());
    }
    let account: AccountKey = load(store, "self", "account")?.ok_or(NOT_SET_UP)?;
    let (before, after) = change_list(server, uid, &account, &known, |devices| devices.retain(|d| d.id != id)).await?;
    if before.len() == after.devices.len() {
        return Err("That device is not on your list".into());
    }
    device.forget_removed(&before, &after.devices);
    save_device(store, &device)?;
    save(store, "contact", uid, &after.contact)
}

fn own_state(store: &ChatStore, uid: &str) -> Result<(Contact, Device), String> {
    if store.get("self", "done")?.is_none() {
        return Err(NOT_SET_UP.into());
    }
    let known: Contact = load(store, "contact", uid)?.ok_or(NOT_SET_UP)?;
    Ok((known, load_device(store)?.ok_or(NOT_SET_UP)?))
}

/// Signs and publishes the account's list as changed by `edit`, retrying once if another
/// device published first. Returns the devices before and the review of the list now live.
async fn change_list<S: Server>(
    server: &S,
    uid: &str,
    account: &AccountKey,
    known: &Contact,
    edit: impl Fn(&mut Vec<PublicDevice>),
) -> Result<(Vec<TrustedDevice>, Review), String> {
    let mut retried = false;
    loop {
        let list = server.device_list(uid).await?.ok_or(NOT_SET_UP)?;
        let current = Contact::review(Some(known), uid, &list).map_err(|e| e.to_string())?;
        let mut devices = list.devices.clone();
        edit(&mut devices);
        if devices == list.devices {
            return Ok((current.devices.clone(), current));
        }
        let next = account.sign_devices(uid, list.version + 1, devices);
        match server.publish_device_list(&next).await {
            Ok(()) => {
                let after = Contact::review(Some(known), uid, &next).map_err(|e| e.to_string())?;
                return Ok((current.devices, after));
            }
            Err(e) if e.starts_with("PT409") && !retried => retried = true,
            Err(e) => return Err(e),
        }
    }
}
