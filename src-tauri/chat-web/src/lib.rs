//! The chat crate for the website, run by `src/web/chat/worker.ts` in a dedicated worker. One
//! worker holds one account's chat, and its database stays open until the worker ends.
#![cfg(target_arch = "wasm32")]

mod calls;
mod secrets;
mod storage;
#[cfg(feature = "fake")]
mod test_calls;

use chimaera_chat::outside::{self, Job, Runtime};
use js_sys::{Function, Promise};
use std::time::Duration;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, spawn_local};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = setTimeout)]
    fn set_timeout(done: &Function, ms: i32);
}

fn sleep(time: Duration) -> Job {
    Box::pin(async move {
        let ms = i32::try_from(time.as_millis()).unwrap_or(i32::MAX);
        let _ = JsFuture::from(Promise::new(&mut |done, _| set_timeout(&done, ms))).await;
    })
}

/// Opens the account's storage; must finish before the first `call`. `saved` is what `save` was
/// last given, `save` keeps its bytes for good before its promise ends. Returns whether this
/// browser had lost its chat data, which then starts empty and asks for the recovery code.
#[wasm_bindgen]
pub async fn start(uid: String, saved: Option<Vec<u8>>, save: Function) -> Result<bool, String> {
    outside::install(Runtime { now_ms: || js_sys::Date::now() as i64, sleep, spawn: |job| spawn_local(job) });
    secrets::load(saved, save)?;
    storage::open(&uid).await
}

/// Runs one chat operation. `args` is a JSON list and the answer is JSON. `rooms_changed` gets a
/// JSON list of room IDs. What the operation changed is saved for good before this returns.
#[wasm_bindgen]
pub async fn call(channel: String, args: String, rooms_changed: Function) -> Result<String, String> {
    let args: Vec<serde_json::Value> = serde_json::from_str(&args).map_err(|_| "Malformed chat call")?;
    let answer = calls::run(&channel, &args, &rooms_changed).await;
    let saved = secrets::flush().await;
    let answer = answer?;
    saved?;
    Ok(answer.to_string())
}
