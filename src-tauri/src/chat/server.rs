//! The MessApp Supabase tables from `20261216120000_chat_e2ee.sql`. The server checks who may
//! write; it is never trusted for keys, signatures or lists (the crate checks those).

use crate::messapp_keys::{MESSAPP_PUBLISHABLE_KEY, MESSAPP_URL};
use serde::Deserialize;
use serde_json::{Value, json};
use shaiyon_ratchet::{DeviceList, Envelope, PublicDevice, SignedKey};
use std::collections::HashMap;

pub struct OwnDevice {
    pub id: String,
    pub name: String,
}

/// One `chat_send` call: a message, edit or reaction for every device of the room's members.
pub struct Outgoing {
    pub room: String,
    pub message: String,
    pub from_device: String,
    /// Device list version per member, as the envelopes were made for. Any mismatch is `PT409`.
    pub versions: HashMap<String, u64>,
    pub envelopes: Vec<Envelope>,
    /// The sender's own copy, sealed with the backup key. None for resends and resend requests.
    pub backup: Option<String>,
    /// A new message (a row in `messages`), not an edit or reaction.
    pub visible: bool,
}

/// One envelope in this device's mailbox.
#[derive(Clone)]
pub struct Mail {
    pub id: i64,
    pub room: String,
    pub message: String,
    pub from_user: String,
    pub from_device: String,
    pub envelope: Envelope,
}

/// Envelopes fetched per mailbox read.
pub const MAIL_BATCH: usize = 100;

/// Private bucket shared with the old format; storage rules allow `<own id>/<room>/...` only.
pub const FILE_BUCKET: &str = "chat-attachments";

/// Backup rows fetched per read.
pub const BACKUP_BATCH: usize = 500;

/// Old-format rows fetched per read.
pub const OLD_BATCH: usize = 500;

/// A DM in `messages` from before the new format, from any app.
#[derive(Clone, Default, Deserialize)]
pub struct OldRow {
    pub id: String,
    pub profile_id: String,
    /// A `shaiyon_crypto::Envelope` as JSON, or plain text.
    pub content: String,
    pub created_at: String,
    #[serde(default)]
    pub is_spoiler: bool,
    #[serde(default)]
    pub is_edited: Option<bool>,
    #[serde(default)]
    pub reply_to_message_id: Option<String>,
    #[serde(default)]
    pub message_reactions: Vec<OldReaction>,
    #[serde(default)]
    pub message_attachments: Vec<OldAttachment>,
}

/// An old-format file: a JSON AES envelope in `chat-attachments`, sealed with the old DM key.
#[derive(Clone, Default, Deserialize)]
pub struct OldAttachment {
    pub file_url: String,
    #[serde(default)]
    pub file_type: String,
    #[serde(default)]
    pub file_name: String,
    #[serde(default)]
    pub is_spoiler: bool,
}

#[derive(Clone, Deserialize)]
pub struct OldReaction {
    pub profile_id: String,
    pub emoji: String,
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
    async fn get_recovery(&self) -> Result<Option<String>, String>;
    async fn room_members(&self, room: &str) -> Result<Vec<String>, String>;
    /// One key per (user, device) the caller may write to, by device ID.
    async fn claim_keys(&self, devices: &[(String, String)]) -> Result<HashMap<String, SignedKey>, String>;
    async fn deliver(&self, out: &Outgoing) -> Result<(), String>;
    /// Up to `MAIL_BATCH` envelopes for this device with an ID above `after`, in ID order.
    async fn mailbox(&self, device: &str, after: i64) -> Result<Vec<Mail>, String>;
    async fn delete_mail(&self, ids: &[i64]) -> Result<(), String>;
    /// A receiving PC's copy of a message. A row already there is left alone.
    async fn put_backup(&self, room: &str, message: &str, body: &str) -> Result<(), String>;
    /// Up to `BACKUP_BATCH` of this user's backup rows for `room` from `offset`, oldest first:
    /// (message ID, sealed body).
    async fn backups(&self, room: &str, offset: usize) -> Result<Vec<(String, String)>, String>;
    /// Up to `OLD_BATCH` old-format DMs of `room` from `offset`, oldest first. New-format stubs
    /// (`sender_device` set) are left out.
    async fn old_messages(&self, room: &str, offset: usize) -> Result<Vec<OldRow>, String>;
    /// Every DM room the signed-in user is in.
    async fn my_rooms(&self) -> Result<Vec<String>, String>;
    /// The old P-256 public key (JWK JSON) on `user`'s profile.
    async fn old_public_key(&self, user: &str) -> Result<Option<String>, String>;
    /// Encrypted file bytes in the `chat-attachments` bucket. Paths are `<user>/<room>/<id>`.
    async fn upload_file(&self, path: &str, bytes: Vec<u8>) -> Result<(), String>;
    async fn download_file(&self, path: &str) -> Result<Vec<u8>, String>;
    async fn remove_file(&self, path: &str) -> Result<(), String>;
}

pub struct Rest {
    token: String,
    /// From `auth/v1/user`, never from the renderer.
    pub user: String,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct MailRow {
    id: i64,
    dm_room_id: String,
    message_id: String,
    from_user: String,
    from_device: String,
    to_user: String,
    to_device: String,
    kind: u8,
    session: String,
    body: String,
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

    fn storage(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{MESSAPP_URL}/storage/v1/object/{path}"))
            .bearer_auth(&self.token)
            .header("apikey", MESSAPP_PUBLISHABLE_KEY)
            .timeout(std::time::Duration::from_secs(60))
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
        let rows = self.send(self.request(reqwest::Method::GET, "chat_devices?select=id,name")).await?;
        Ok(rows
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some(OwnDevice { id: r["id"].as_str()?.into(), name: r["name"].as_str()?.into() }))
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

    async fn get_recovery(&self) -> Result<Option<String>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, &format!("recovery_backup?select=body&profile_id=eq.{}", self.user))).await?;
        Ok(rows.get(0).and_then(|r| r["body"].as_str()).map(Into::into))
    }

    async fn room_members(&self, room: &str) -> Result<Vec<String>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, &format!("dm_members?select=profile_id&dm_room_id=eq.{room}"))).await?;
        Ok(rows.as_array().into_iter().flatten().filter_map(|r| r["profile_id"].as_str().map(Into::into)).collect())
    }

    async fn claim_keys(&self, devices: &[(String, String)]) -> Result<HashMap<String, SignedKey>, String> {
        let devices: Vec<Value> = devices.iter().map(|(user, device)| json!({ "user": user, "device": device })).collect();
        let keys = self.rpc("chat_claim_keys", json!({ "p_devices": devices })).await?;
        serde_json::from_value(keys).map_err(|_| "Server sent malformed keys".into())
    }

    async fn deliver(&self, out: &Outgoing) -> Result<(), String> {
        let args = json!({
            "p_room": out.room,
            "p_message": out.message,
            "p_from_device": out.from_device,
            "p_versions": out.versions,
            "p_envelopes": out.envelopes,
            "p_backup": out.backup,
        });
        self.rpc(if out.visible { "chat_send_message" } else { "chat_send" }, args).await.map(drop)
    }

    async fn mailbox(&self, device: &str, after: i64) -> Result<Vec<Mail>, String> {
        let path = format!(
            "chat_envelopes?select=id,dm_room_id,message_id,from_user,from_device,to_user,to_device,kind,session,body&to_device=eq.{device}&id=gt.{after}&order=id&limit={MAIL_BATCH}"
        );
        let rows: Vec<MailRow> = serde_json::from_value(self.send(self.request(reqwest::Method::GET, &path)).await?).map_err(|_| "Server sent malformed mail")?;
        Ok(rows
            .into_iter()
            .map(|r| Mail {
                id: r.id,
                room: r.dm_room_id,
                message: r.message_id,
                from_user: r.from_user,
                from_device: r.from_device,
                envelope: Envelope { to_user: r.to_user, to_device: r.to_device, kind: r.kind, session: r.session, body: r.body },
            })
            .collect())
    }

    async fn delete_mail(&self, ids: &[i64]) -> Result<(), String> {
        if ids.is_empty() {
            return Ok(());
        }
        let ids: Vec<String> = ids.iter().map(i64::to_string).collect();
        self.send(self.request(reqwest::Method::DELETE, &format!("chat_envelopes?id=in.({})", ids.join(",")))).await.map(drop)
    }

    async fn put_backup(&self, room: &str, message: &str, body: &str) -> Result<(), String> {
        let req = self
            .request(reqwest::Method::POST, "message_backup?on_conflict=profile_id,message_id")
            .header("Prefer", "resolution=ignore-duplicates,return=minimal")
            .json(&json!({ "profile_id": self.user, "message_id": message, "dm_room_id": room, "body": body }));
        self.send(req).await.map(drop)
    }

    async fn backups(&self, room: &str, offset: usize) -> Result<Vec<(String, String)>, String> {
        let path = format!(
            "message_backup?select=message_id,body&profile_id=eq.{}&dm_room_id=eq.{room}&order=created_at,message_id&limit={BACKUP_BATCH}&offset={offset}",
            self.user
        );
        let rows = self.send(self.request(reqwest::Method::GET, &path)).await?;
        Ok(rows
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some((r["message_id"].as_str()?.into(), r["body"].as_str()?.into())))
            .collect())
    }

    async fn old_messages(&self, room: &str, offset: usize) -> Result<Vec<OldRow>, String> {
        let path = format!(
            "messages?select=id,profile_id,content,created_at,is_spoiler,is_edited,reply_to_message_id,message_reactions(profile_id,emoji),message_attachments(file_url,file_type,file_name,is_spoiler)\
             &dm_room_id=eq.{room}&is_deleted=eq.false&order=created_at,id&limit={OLD_BATCH}&offset={offset}"
        );
        let rows = match self.send(self.request(reqwest::Method::GET, &format!("{path}&sender_device=is.null"))).await {
            // Before the chat tables are deployed there is no `sender_device`, and no new-format rows either.
            Err(e) if e.starts_with("42703") => self.send(self.request(reqwest::Method::GET, &path)).await?,
            other => other?,
        };
        serde_json::from_value(rows).map_err(|_| "Server sent malformed messages".into())
    }

    async fn my_rooms(&self) -> Result<Vec<String>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, &format!("dm_members?select=dm_room_id&profile_id=eq.{}", self.user))).await?;
        Ok(rows.as_array().into_iter().flatten().filter_map(|r| r["dm_room_id"].as_str().map(Into::into)).collect())
    }

    async fn old_public_key(&self, user: &str) -> Result<Option<String>, String> {
        let rows = self.send(self.request(reqwest::Method::GET, &format!("profiles?select=public_key&id=eq.{user}"))).await?;
        Ok(rows[0]["public_key"].as_str().map(Into::into))
    }

    async fn upload_file(&self, path: &str, bytes: Vec<u8>) -> Result<(), String> {
        let req = self
            .storage(reqwest::Method::POST, &format!("{FILE_BUCKET}/{path}"))
            .header("content-type", "application/octet-stream")
            .header("x-upsert", "false")
            .body(bytes);
        self.send(req).await.map(|_| ())
    }

    async fn download_file(&self, path: &str) -> Result<Vec<u8>, String> {
        let res = self.storage(reqwest::Method::GET, &format!("authenticated/{FILE_BUCKET}/{path}")).send().await.map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("{}: file download failed", res.status().as_u16()));
        }
        res.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())
    }

    async fn remove_file(&self, path: &str) -> Result<(), String> {
        self.send(self.storage(reqwest::Method::DELETE, FILE_BUCKET).json(&json!({ "prefixes": [path] }))).await.map(|_| ())
    }
}
