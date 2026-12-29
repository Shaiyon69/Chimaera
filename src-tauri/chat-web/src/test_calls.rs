//! Calls for the test page (`scripts/chat-web-test`): the real operations against the crate's
//! in-memory server. That server outlives a worker as JSON the page hands in and gets back.

use crate::secrets::Secrets;
use crate::storage::Browser;
use chimaera_chat::body::Body;
use chimaera_chat::fake::{Fake, World};
use chimaera_chat::outside::Outside;
use chimaera_chat::server::Mail;
use chimaera_chat::store::ChatStore;
use chimaera_chat::{history, receive, restore, send, setup};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use shaiyon_keys::{KeyVault, SecretStore};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// Called the moment a message reaches the server (`scripts/chat-web-test/chat_web.js`).
    #[wasm_bindgen(js_name = chatArrived)]
    fn chat_arrived();
    fn btoa(bytes: &str) -> String;
}

fn take<T: DeserializeOwned>(world: &Value, name: &str, into: &Mutex<T>) -> Result<(), String> {
    if let Some(value) = world.get(name) {
        *into.lock().unwrap() = serde_json::from_value(value.clone()).map_err(|e| format!("{name}: {e}"))?;
    }
    Ok(())
}

fn give<T: Serialize>(from: &Mutex<T>) -> Value {
    json!(&*from.lock().unwrap())
}

fn read_world(value: &Value) -> Result<World, String> {
    let world = World::default();
    take(value, "lists", &world.lists)?;
    take(value, "devices", &world.devices)?;
    take(value, "keys", &world.keys)?;
    take(value, "recovery", &world.recovery)?;
    take(value, "rooms", &world.rooms)?;
    take(value, "backups", &world.backups)?;
    take(value, "messages", &world.messages)?;
    for row in value["mail"].as_array().into_iter().flatten() {
        let text = |name: &str| row[name].as_str().unwrap_or_default().to_string();
        world.mail.lock().unwrap().push(Mail {
            id: row["id"].as_i64().unwrap_or_default(),
            room: text("room"),
            message: text("message"),
            from_user: text("from_user"),
            from_device: text("from_device"),
            envelope: serde_json::from_value(row["envelope"].clone()).map_err(|e| e.to_string())?,
        });
    }
    world.last_mail.store(value["last_mail"].as_i64().unwrap_or_default(), Ordering::SeqCst);
    world.clock.store(value["clock"].as_u64().unwrap_or_default() as usize, Ordering::SeqCst);
    *world.on_deliver.lock().unwrap() = Some(chat_arrived);
    Ok(world)
}

fn write_world(world: &World) -> Value {
    let mail = |m: &Mail| json!({ "id": m.id, "room": m.room, "message": m.message, "from_user": m.from_user, "from_device": m.from_device, "envelope": m.envelope });
    json!({
        "lists": give(&world.lists),
        "devices": give(&world.devices),
        "keys": give(&world.keys),
        "recovery": give(&world.recovery),
        "rooms": give(&world.rooms),
        "backups": give(&world.backups),
        "messages": give(&world.messages),
        "mail": world.mail.lock().unwrap().iter().map(mail).collect::<Vec<_>>(),
        "last_mail": world.last_mail.load(Ordering::SeqCst),
        "clock": world.clock.load(Ordering::SeqCst),
    })
}

/// Arguments: the server, the account, then the call's own.
pub async fn run(channel: &str, args: &[Value]) -> Result<Value, String> {
    let word = |i: usize| args.get(i).and_then(Value::as_str).unwrap_or_default();
    let uid = word(1);
    let store = Browser.open_store(uid).await?;
    let world = Arc::new(read_world(args.first().ok_or("No server given")?)?);
    let server = Fake::new(uid, &world);
    let answer = match channel {
        "test:status" => json!(setup::status(&server, &store, uid).await?),
        "test:setup" => json!(setup::setup(&server, &store, uid, word(2), Vec::new()).await?),
        "test:restore" => json!(restore::restore(&server, &store, &KeyVault::new(Secrets), uid, word(2), word(3)).await?),
        "test:send" => {
            let content = serde_json::from_value::<Body>(json!({ "type": "message", "text": word(4) })).map_err(|e| e.to_string())?;
            send::send_as(&server, &store, uid, word(2), word(3).into(), content).await?;
            Value::Null
        }
        "test:sync" => json!(receive::sync(&server, &store).await?),
        "test:history" => json!(history::page(&store, word(2), None, 50)?),
        "test:state" => state(&store, uid)?,
        "test:leaks" => leaks(&store, uid, word(2))?,
        "test:speed" => {
            let from = js_sys::Date::now();
            for i in 0..100 {
                store.put("speed", &i.to_string(), &[0; 4096])?;
            }
            json!((js_sys::Date::now() - from) / 100.0)
        }
        "test:crash" => panic!("a crash with no secret in it"),
        _ => return Err(format!("Unknown test call: {channel}")),
    };
    Ok(json!({ "world": write_world(&world), "answer": answer }))
}

/// Fingerprints that change with the keys and with the ratchet state.
fn state(store: &ChatStore, uid: &str) -> Result<Value, String> {
    let print = |bytes: Option<Vec<u8>>| {
        let mut hasher = DefaultHasher::new();
        bytes.hash(&mut hasher);
        hasher.finish().to_string()
    };
    let secret = Secrets.get(&format!("chat-db:{uid}")).map_err(|e| e.to_string())?;
    Ok(json!({ "ratchet": print(store.get("self", "device")?), "account": print(store.get("self", "account")?), "secret": print(secret) }))
}

/// Every long text and byte list inside this account's secrets, in the forms it could be written
/// in. Leaves out the public keys that vodozemac saves among them; messages carry those openly.
fn secret_texts(value: &Value, into: &mut Vec<String>) {
    match value {
        Value::String(s) if s.len() >= 20 => match serde_json::from_str::<Value>(s) {
            Ok(inner) if !inner.is_number() => secret_texts(&inner, into),
            _ => into.push(s.trim_end_matches('=').into()),
        },
        Value::Array(list) => {
            let bytes: Vec<u8> = list.iter().filter_map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok())).collect();
            if bytes.len() == list.len() && bytes.len() >= 16 {
                into.push(bytes.iter().map(u8::to_string).collect::<Vec<_>>().join(","));
                into.push(bytes.iter().map(|b| format!("{b:02x}")).collect());
                let base64 = btoa(&bytes.iter().map(|b| *b as char).collect::<String>());
                into.push(base64.trim_end_matches('=').replace('+', "-").replace('/', "_"));
                into.push(base64.trim_end_matches('=').into());
            } else {
                list.iter().for_each(|v| secret_texts(v, into));
            }
        }
        Value::Object(map) => {
            // The other side's key, not ours: a session without a chain of its own, or a receiving chain.
            let theirs = map.get("type").is_some_and(|t| t == "inactive") || !map.contains_key("root_key");
            for (name, inner) in map {
                let public = matches!(name.as_str(), "user" | "id" | "session_keys" | "parent_ratchet_key" | "unpublished_public_keys") || (name == "ratchet_key" && theirs);
                if !public {
                    secret_texts(inner, into);
                }
            }
        }
        _ => {}
    }
}

/// How many of the account's secrets `transcript` holds.
fn leaks(store: &ChatStore, uid: &str, transcript: &str) -> Result<Value, String> {
    let mut texts = Vec::new();
    let mut rows = vec![Secrets.get(&format!("chat-db:{uid}")).map_err(|e| e.to_string())?];
    for key in ["device", "account", "backup"] {
        rows.push(store.get("self", key)?);
    }
    for row in rows.into_iter().flatten() {
        let text = String::from_utf8_lossy(&row).into_owned();
        secret_texts(&serde_json::from_str(&text).unwrap_or(Value::String(text)), &mut texts);
    }
    let found = texts.iter().filter(|text| transcript.contains(text.as_str())).count();
    // Proves that the search finds a secret when there is one.
    let planted = texts.last().is_some_and(|text| format!("{transcript}{text}").contains(text.as_str()));
    Ok(json!({ "secret": texts.len(), "found": found, "planted": planted }))
}
