//! What the apps keep in the OS keyring: here a map in memory, which JavaScript encrypts and saves
//! as one record (`src/web/chat/secrets.ts`). Never log it.

use js_sys::{Function, Promise, Uint8Array};
use shaiyon_keys::{Error, SecretStore};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::Mutex;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::{JsFuture, spawn_local};

struct Kept {
    secrets: BTreeMap<String, Vec<u8>>,
    /// Counts every change.
    version: u64,
}

static KEPT: Mutex<Kept> = Mutex::new(Kept { secrets: BTreeMap::new(), version: 0 });

/// The version that is saved. Locked while saving, so an older save never lands on a newer one.
static SAVED: tokio::sync::Mutex<u64> = tokio::sync::Mutex::const_new(0);

thread_local! {
    static SAVE: RefCell<Option<Function>> = const { RefCell::new(None) };
}

pub fn load(saved: Option<Vec<u8>>, save: Function) -> Result<(), String> {
    if let Some(bytes) = saved {
        KEPT.lock().unwrap().secrets = serde_json::from_slice(&bytes).map_err(|_| "The saved chat keys are malformed")?;
    }
    SAVE.set(Some(save));
    Ok(())
}

/// Returns once every change made so far is saved for good.
pub async fn flush() -> Result<(), String> {
    let mut saved = SAVED.lock().await;
    let (bytes, version) = {
        let kept = KEPT.lock().unwrap();
        if kept.version == *saved {
            return Ok(());
        }
        // Nothing left to keep: the record goes too.
        let bytes = if kept.secrets.is_empty() { JsValue::UNDEFINED } else { Uint8Array::from(serde_json::to_vec(&kept.secrets).map_err(|e| e.to_string())?.as_slice()).into() };
        (bytes, kept.version)
    };
    let failed = |_| "This browser could not save the chat keys".to_string();
    let save = SAVE.with_borrow(Clone::clone).ok_or("Chat is not started")?;
    let saving: Promise = save.call1(&JsValue::NULL, &bytes).map_err(failed)?.dyn_into().map_err(failed)?;
    JsFuture::from(saving).await.map_err(failed)?;
    *saved = version;
    Ok(())
}

pub fn clear() {
    let mut kept = KEPT.lock().unwrap();
    kept.secrets.clear();
    kept.version += 1;
}

pub struct Secrets;

impl Secrets {
    fn change(change: impl FnOnce(&mut BTreeMap<String, Vec<u8>>) -> bool) {
        let mut kept = KEPT.lock().unwrap();
        if change(&mut kept.secrets) {
            kept.version += 1;
            // Early, in case the tab closes before the operation ends. The operation itself waits
            // for its own flush, which reports a failure.
            spawn_local(async { drop(flush().await) });
        }
    }
}

impl SecretStore for Secrets {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, Error> {
        Ok(KEPT.lock().unwrap().secrets.get(name).cloned())
    }

    fn set(&self, name: &str, value: &[u8]) -> Result<(), Error> {
        Self::change(|secrets| secrets.insert(name.into(), value.into()).as_deref() != Some(value));
        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), Error> {
        Self::change(|secrets| secrets.remove(name).is_some());
        Ok(())
    }
}
