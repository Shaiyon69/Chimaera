//! The MessApp Supabase tables from `20261216120000_chat_e2ee.sql`. The server checks who may
//! write; it is never trusted for keys, signatures or lists (the crate checks those).

use crate::messapp_keys::{MESSAPP_PUBLISHABLE_KEY, MESSAPP_URL};
use serde::Deserialize;
use serde_json::{Value, json};
use shaiyon_ratchet::{DeviceList, PublicDevice, SignedKey};

pub struct OwnDevice {
    pub id: String,
}

/// Async fns in a trait: only used generically (the real one and the test fake), never as `dyn`.
#[allow(async_fn_in_trait)]
pub trait Server {
    /// The signed device list the server holds for `user`, if any.
    async fn device_list(&self, user: &str) -> Result<Option<DeviceList>, String>;
    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String>;
    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String>;
    async fn publish_device_list(&self, list: &DeviceList) -> Result<(), String>;
    /// Returns how many one-time keys the device now has on the server.
    async fn upload_keys(&self, device: &str, keys: &[SignedKey]) -> Result<i64, String>;
    async fn put_recovery(&self, body: &str) -> Result<(), String>;
}

pub struct Rest {
    token: String,
    /// From `auth/v1/user`, never from the renderer.
    pub user: String,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct PgError {
    code: Option<String>,
    message: Option<String>,
}

impl Rest {
    pub async fn new(token: &str) -> Result<Self, String> {
        let user = crate::messapp_keys::verify_session(token).await?;
        Ok(Self { token: token.into(), user, http: reqwest::Client::new() })
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{MESSAPP_URL}/rest/v1/{path}"))
            .bearer_auth(&self.token)
            .header("apikey", MESSAPP_PUBLISHABLE_KEY)
            .timeout(std::time::Duration::from_secs(20))
    }

    /// PostgREST errors come back as `"<code>: <message>"`, so callers can match `PT409`.
    async fn send(&self, req: reqwest::RequestBuilder) -> Result<Value, String> {
        let res = req.send().await.map_err(|e| e.to_string())?;
        let status = res.status();
        let text = res.text().await.map_err(|e| e.to_string())?;
        if !status.is_success() {
            let err: Option<PgError> = serde_json::from_str(&text).ok();
            let (code, message) = err.map(|e| (e.code, e.message)).unwrap_or_default();
            return Err(format!("{}: {}", code.unwrap_or_else(|| status.as_u16().to_string()), message.unwrap_or(text)));
        }
        Ok(if text.is_empty() { Value::Null } else { serde_json::from_str(&text).map_err(|e| e.to_string())? })
    }

    async fn rpc(&self, function: &str, args: Value) -> Result<Value, String> {
        self.send(self.request(reqwest::Method::POST, &format!("rpc/{function}")).json(&args)).await
    }
}

impl Server for Rest {
    async fn device_list(&self, user: &str) -> Result<Option<DeviceList>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, &format!("chat_accounts?select=device_list&profile_id=eq.{user}"))).await?;
        match rows.get(0) {
            None => Ok(None),
            Some(row) => serde_json::from_value(row["device_list"].clone()).map(Some).map_err(|_| "Server sent a malformed device list".into()),
        }
    }

    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, "chat_devices?select=id")).await?;
        Ok(rows
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some(OwnDevice { id: r["id"].as_str()?.into() }))
            .collect())
    }

    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String> {
        self.rpc("chat_register_device", json!({ "p_public": device, "p_name": name })).await.map(drop)
    }

    async fn publish_device_list(&self, list: &DeviceList) -> Result<(), String> {
        self.rpc("chat_publish_device_list", json!({ "p_list": list })).await.map(drop)
    }

    async fn upload_keys(&self, device: &str, keys: &[SignedKey]) -> Result<i64, String> {
        let total = self.rpc("chat_upload_keys", json!({ "p_device": device, "p_keys": keys })).await?;
        total.as_i64().ok_or_else(|| "Server sent no key count".into())
    }

    async fn put_recovery(&self, body: &str) -> Result<(), String> {
        let req = self
            .request(reqwest::Method::POST, "recovery_backup?on_conflict=profile_id")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .json(&json!({ "profile_id": self.user, "body": body }));
        self.send(req).await.map(drop)
    }
}
