//! Chimaera Chat end-to-end encryption on this PC (plan 2026-12-16, milestone 3).
//! Rust holds every key and all ratchet state; the renderer only sees plain text.

#[cfg(test)]
mod fake;
pub mod server;
pub mod setup;
pub mod store;
#[cfg(test)]
mod tests;

use serde_json::{Value, json};
use server::Rest;
use shaiyon_keys::{KeyVault, OsStore};
use std::path::Path;
use store::ChatStore;

/// One chat operation at a time: ratchet state must be saved before the next one reads it.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn open(data_dir: &Path, token: &str) -> Result<(Rest, ChatStore), String> {
    let server = Rest::new(token).await?;
    let store = ChatStore::open(&data_dir.join(format!("chat-{}.db", server.user)), &server.user, &OsStore)?;
    Ok((server, store))
}

pub async fn status(data_dir: &Path, token: &str) -> Result<Value, String> {
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    setup::status(&server, &store, &server.user).await.map(|s| json!(s))
}

/// Returns the recovery code, once.
pub async fn setup(data_dir: &Path, token: &str, device_name: &str) -> Result<Value, String> {
    let name = device_name.trim();
    if !(1..=60).contains(&name.chars().count()) {
        return Err("Device name must be 1 to 60 characters".into());
    }
    let _busy = BUSY.lock().await;
    let (server, store) = open(data_dir, token).await?;
    // The old P-256 keys go into the recovery backup so DMs from before stay readable.
    let old = KeyVault::new(OsStore).load(&server.user).map_err(|e| e.to_string())?;
    let old_keys = old.private.into_iter().chain(old.legacy).map(|k| serde_json::to_string(&k).map_err(|e| e.to_string())).collect::<Result<_, _>>()?;
    setup::setup(&server, &store, &server.user, name, old_keys).await.map(Value::String)
}
