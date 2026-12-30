//! The MessApp Supabase tables from `20261216120000_chat_e2ee.sql` and `20261219120000_chat_groups.sql`. The server checks who may
//! write; it is never trusted for keys, signatures or lists (the crate checks those).

use crate::outside::timeout;
use crate::session::{self, MESSAPP_PUBLISHABLE_KEY, MESSAPP_URL};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use shaiyon_ratchet::{DeviceList, Envelope, PublicDevice, SignedKey};
use std::collections::HashMap;

/// Days without use after which a browser leaves the account's device list. Apps stay.
const BROWSER_IDLE_DAYS: i64 = 60;

pub struct OwnDevice {
    pub id: String,
    pub name: String,
    /// A browser, not an installed app.
    pub browser: bool,
    /// Whole days since its last use, by the server's clock.
    pub idle_days: i64,
}

impl OwnDevice {
    pub fn stale(&self) -> bool {
        self.browser && self.idle_days >= BROWSER_IDLE_DAYS
    }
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
    /// When every server copy stops being readable, milliseconds since the Unix epoch.
    pub expires: Option<i64>,
}

fn timestamp(ms: Option<i64>) -> Option<String> {
    ms.and_then(chrono::DateTime::from_timestamp_millis).map(|t| t.to_rfc3339())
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

/// Group rows fetched per read.
pub const GROUP_BATCH: usize = 200;

/// One `chat_send_group` call: a Megolm message, edit or reaction.
pub struct GroupOut {
    pub room: String,
    pub message: String,
    pub from_device: String,
    pub session: String,
    pub body: String,
    /// A new message (a placeholder row in `messages`), not an edit or reaction.
    pub visible: bool,
    pub expires: Option<i64>,
}

/// A row of `chat_group_messages`.
#[derive(Clone, Deserialize, Serialize)]
pub struct GroupRow {
    pub id: String,
    pub profile_id: String,
    pub sender_device: String,
    pub session: String,
    pub body: String,
    pub created_at: String,
}

/// A membership line from `messages.system`, written by the group functions in plain.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct SystemLine {
    /// `created`, `added`, `removed` or `left`.
    pub kind: String,
    #[serde(default)]
    pub target: Option<String>,
}

/// A `messages` row that carries a `SystemLine`.
#[derive(Clone, Deserialize)]
pub struct SystemRow {
    pub id: String,
    pub profile_id: String,
    pub created_at: String,
    pub system: SystemLine,
}


/// Where a group read stopped: the last row's (created_at, id).
pub type GroupCursor = Option<(String, String)>;

/// A row of `chat_group_session_backup`: an `InboundGroup` sealed with the backup key.
#[derive(Clone, Deserialize, Serialize)]
pub struct SessionBackup {
    pub session_id: String,
    pub owner_device: String,
    pub body: String,
}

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
#[derive(Clone, Default, Serialize, Deserialize)]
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

/// Whether the server definitely said no. A timeout, a lost reply or a 5xx may still have gone through.
pub fn refused(error: &str) -> bool {
    !error.starts_with("network") && !error.starts_with('5')
}

/// The access token ran out: `PGRST303` from the database API (`PGRST301` in older versions), 401 from storage.
pub fn session_expired(error: &str) -> bool {
    ["PGRST301", "PGRST303", "401"].iter().any(|code| error.starts_with(code))
}

/// The server already has a row with this ID: an earlier try went through and its reply was lost.
pub fn already_there(error: &str) -> bool {
    error.starts_with("23505")
}

/// Async fns in a trait: only used generically (the real one and the test fake), never as `dyn`.
#[allow(async_fn_in_trait)]
pub trait Server {
    /// The signed device list the server holds for `user`, if any.
    async fn device_list(&self, user: &str) -> Result<Option<DeviceList>, String>;
    /// The list version and list of several accounts in one read. An account without one is left
    /// out; a list that does not parse is `None`, with its version, which `chat_send` still checks.
    async fn device_lists(&self, users: &[String]) -> Result<HashMap<String, (u64, Option<DeviceList>)>, String>;
    /// The one used last comes first.
    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String>;
    /// Joins as a browser when this crate runs in one, else as an app.
    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String>;
    /// Tells the server this device was used now.
    async fn device_used(&self, device: &str) -> Result<(), String>;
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
    async fn put_backup(&self, room: &str, message: &str, body: &str, expires: Option<i64>) -> Result<(), String>;
    /// Up to `BACKUP_BATCH` of this user's backup rows for `room` from `offset`, oldest first:
    /// (message ID, sealed body).
    async fn backups(&self, room: &str, offset: usize) -> Result<Vec<(String, String)>, String>;
    /// Up to `OLD_BATCH` old-format DMs of `room` from `offset`, oldest first. New-format stubs
    /// (`sender_device` set) are left out, and so are disappearing messages.
    async fn old_messages(&self, room: &str, offset: usize) -> Result<Vec<OldRow>, String>;
    /// Every DM room the signed-in user is in.
    async fn my_rooms(&self) -> Result<Vec<String>, String>;
    /// The old P-256 public key (JWK JSON) on `user`'s profile.
    async fn old_public_key(&self, user: &str) -> Result<Option<String>, String>;
    /// Encrypted file bytes in the `chat-attachments` bucket. Paths are `<user>/<room>/<id>`.
    async fn upload_file(&self, path: &str, bytes: Vec<u8>) -> Result<(), String>;
    async fn download_file(&self, path: &str) -> Result<Vec<u8>, String>;
    async fn remove_file(&self, path: &str) -> Result<(), String>;
    /// Deletes the caller's own message with every encrypted copy: mail, backups, group row. One
    /// already gone is fine.
    async fn delete_message(&self, id: &str) -> Result<(), String>;
    /// A new group with the caller as admin. Returns its room ID.
    async fn create_group(&self, name: &str, members: &[String]) -> Result<String, String>;
    async fn add_members(&self, room: &str, members: &[String]) -> Result<(), String>;
    async fn remove_member(&self, room: &str, member: &str) -> Result<(), String>;
    async fn leave_group(&self, room: &str) -> Result<(), String>;
    async fn send_group(&self, out: &GroupOut) -> Result<(), String>;
    /// Up to `GROUP_BATCH` rows of `room` after `after`, oldest first.
    async fn group_messages(&self, room: &str, after: &GroupCursor) -> Result<Vec<GroupRow>, String>;
    /// Up to `GROUP_BATCH` membership lines after `after`, oldest first.
    async fn group_system(&self, room: &str, after: &GroupCursor) -> Result<Vec<SystemRow>, String>;
    /// Replaces a row with the same (session, owner device): a merged session may know more.
    async fn put_group_session(&self, room: &str, backup: &SessionBackup) -> Result<(), String>;
    /// Up to `BACKUP_BATCH` of this user's session rows for `room` from `offset`.
    async fn group_sessions(&self, room: &str, offset: usize) -> Result<Vec<SessionBackup>, String>;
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
        Ok(Self::of(session::verify_session(token).await?, token))
    }

    /// `new`, without waiting for a check that is due again. For reading what this device holds.
    pub async fn recent(token: &str) -> Result<Self, String> {
        Ok(Self::of(session::recent_session(token).await?, token))
    }

    fn of(user: String, token: &str) -> Self {
        Self { token: token.into(), user, http: session::supabase_http().clone() }
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{MESSAPP_URL}/rest/v1/{path}"))
            .bearer_auth(&self.token)
            .header("apikey", MESSAPP_PUBLISHABLE_KEY)
            .timeout(std::time::Duration::from_secs(20))
    }

    /// PostgREST errors come back as `"<code>: <message>"`, so callers can match `PT409`. A request
    /// with no readable answer is `"network: ..."` (see `refused`).
    async fn send(&self, req: reqwest::RequestBuilder) -> Result<Value, String> {
        let network = |e: reqwest::Error| format!("network: {e}");
        let res = req.send().await.map_err(network)?;
        let status = res.status();
        let text = res.text().await.map_err(network)?;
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

    /// The data goes first: the account row alone can't be deleted while the user owns a server.
    /// Both steps can run again if the second one fails.
    pub async fn delete_account(&self) -> Result<(), String> {
        self.rpc("delete_user_data", json!({})).await?;
        self.rpc("delete_user_account", json!({})).await.map(drop)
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

    async fn device_lists(&self, users: &[String]) -> Result<HashMap<String, (u64, Option<DeviceList>)>, String> {
        let path = format!("chat_accounts?select=profile_id,version,device_list&profile_id=in.({})", users.join(","));
        let rows = self.send(self.request(reqwest::Method::GET, &path)).await?;
        // Parsed per row, so one bad list cannot block a whole group.
        Ok(rows
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let user = r["profile_id"].as_str()?.to_string();
                let list = serde_json::from_value(r["device_list"].clone()).ok();
                if list.is_none() {
                    eprintln!("[Chat] Malformed device list for {user}");
                }
                Some((user, (r["version"].as_u64()?, list)))
            })
            .collect())
    }

    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String> {
        let rows = match self.send(self.request(reqwest::Method::GET, "chat_devices?select=id,name,kind,idle_days&order=last_used_at.desc")).await {
            // Before the browser migration is deployed every device is an app.
            Err(e) if e.starts_with("42703") => self.send(self.request(reqwest::Method::GET, "chat_devices?select=id,name")).await?,
            other => other?,
        };
        Ok(rows
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                Some(OwnDevice {
                    id: r["id"].as_str()?.into(),
                    name: r["name"].as_str()?.into(),
                    browser: r["kind"] == "browser",
                    idle_days: r["idle_days"].as_i64().unwrap_or(0),
                })
            })
            .collect())
    }

    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String> {
        let mut args = json!({ "p_public": device, "p_name": name });
        // Apps leave the kind out, so they also work before the browser migration is deployed.
        if cfg!(target_arch = "wasm32") {
            args["p_kind"] = json!("browser");
        }
        self.rpc("chat_register_device", args).await.map(drop)
    }

    async fn device_used(&self, device: &str) -> Result<(), String> {
        self.rpc("chat_device_used", json!({ "p_device": device })).await.map(drop)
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
            "p_expires_at": timestamp(out.expires),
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

    async fn put_backup(&self, room: &str, message: &str, body: &str, expires: Option<i64>) -> Result<(), String> {
        let req = self
            .request(reqwest::Method::POST, "message_backup?on_conflict=profile_id,message_id")
            .header("Prefer", "resolution=ignore-duplicates,return=minimal")
            .json(&json!({ "profile_id": self.user, "message_id": message, "dm_room_id": room, "body": body, "expires_at": timestamp(expires) }));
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
             &dm_room_id=eq.{room}&is_deleted=eq.false&expires_at=is.null&order=created_at,id&limit={OLD_BATCH}&offset={offset}"
        );
        // Before the chat tables are deployed there is no `sender_device`, and no new-format rows either.
        // `system` (a group's membership lines) comes with the later groups migration.
        for filter in ["&sender_device=is.null&system=is.null", "&sender_device=is.null", ""] {
            match self.send(self.request(reqwest::Method::GET, &format!("{path}{filter}"))).await {
                Err(e) if e.starts_with("42703") && !filter.is_empty() => {}
                other => return serde_json::from_value(other?).map_err(|_| "Server sent malformed messages".into()),
            }
        }
        unreachable!("the last filter always returns")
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
            // Room for a slow line: 50 KB a second.
            .timeout(std::time::Duration::from_secs(60 + bytes.len() as u64 / 50_000))
            .body(bytes);
        self.send(req).await.map(|_| ())
    }

    async fn download_file(&self, path: &str) -> Result<Vec<u8>, String> {
        // A big file may take minutes, but a silent line is given up on.
        const SILENCE: std::time::Duration = std::time::Duration::from_secs(60);
        let silent = || "network: timed out".to_string();
        let network = |e: reqwest::Error| format!("network: {e}");
        let req = self.storage(reqwest::Method::GET, &format!("authenticated/{FILE_BUCKET}/{path}")).timeout(std::time::Duration::from_secs(20 * 60));
        #[cfg_attr(target_arch = "wasm32", allow(unused_mut))]
        let mut res = timeout(SILENCE, req.send()).await.ok_or_else(silent)?.map_err(network)?;
        if !res.status().is_success() {
            let status = res.status().as_u16();
            return Err(format!("{}: file download failed", storage_code(status, &res.text().await.unwrap_or_default())));
        }
        // A browser gives no parts, so there only the limit on the whole download applies.
        #[cfg(target_arch = "wasm32")]
        let bytes = res.bytes().await.map_err(network)?.to_vec();
        #[cfg(not(target_arch = "wasm32"))]
        let bytes = {
            let mut bytes = Vec::new();
            while let Some(chunk) = timeout(SILENCE, res.chunk()).await.ok_or_else(silent)?.map_err(network)? {
                bytes.extend_from_slice(&chunk);
            }
            bytes
        };
        Ok(bytes)
    }

    async fn remove_file(&self, path: &str) -> Result<(), String> {
        self.send(self.storage(reqwest::Method::DELETE, FILE_BUCKET).json(&json!({ "prefixes": [path] }))).await.map(|_| ())
    }

    async fn delete_message(&self, id: &str) -> Result<(), String> {
        // Triggers on `messages` delete the copies.
        self.send(self.request(reqwest::Method::DELETE, &format!("messages?id=eq.{id}&profile_id=eq.{}", self.user))).await.map(drop)
    }

    async fn create_group(&self, name: &str, members: &[String]) -> Result<String, String> {
        let room = self.rpc("chat_create_group", json!({ "p_name": name, "p_members": members })).await?;
        room.as_str().map(Into::into).ok_or_else(|| "Server sent no group".into())
    }

    async fn add_members(&self, room: &str, members: &[String]) -> Result<(), String> {
        self.rpc("chat_add_members", json!({ "p_room": room, "p_members": members })).await.map(drop)
    }

    async fn remove_member(&self, room: &str, member: &str) -> Result<(), String> {
        self.rpc("chat_remove_member", json!({ "p_room": room, "p_member": member })).await.map(drop)
    }

    // A plain delete; the server's trigger writes the line and keeps an admin.
    async fn leave_group(&self, room: &str) -> Result<(), String> {
        let path = format!("dm_members?dm_room_id=eq.{room}&profile_id=eq.{}", self.user);
        self.send(self.request(reqwest::Method::DELETE, &path)).await.map(drop)
    }

    async fn send_group(&self, out: &GroupOut) -> Result<(), String> {
        let args = json!({
            "p_room": out.room,
            "p_message": out.message,
            "p_from_device": out.from_device,
            "p_session": out.session,
            "p_body": out.body,
            "p_visible": out.visible,
            "p_expires_at": timestamp(out.expires),
        });
        self.rpc("chat_send_group", args).await.map(drop)
    }

    async fn group_messages(&self, room: &str, after: &GroupCursor) -> Result<Vec<GroupRow>, String> {
        let path = format!(
            "chat_group_messages?select=id,profile_id,sender_device,session,body,created_at&dm_room_id=eq.{room}&order=created_at,id&limit={GROUP_BATCH}"
        );
        serde_json::from_value(self.send(after_cursor(self.request(reqwest::Method::GET, &path), after)).await?).map_err(|_| "Server sent malformed group messages".into())
    }

    async fn group_system(&self, room: &str, after: &GroupCursor) -> Result<Vec<SystemRow>, String> {
        let path = format!("messages?select=id,profile_id,created_at,system&dm_room_id=eq.{room}&system=not.is.null&order=created_at,id&limit={GROUP_BATCH}");
        serde_json::from_value(self.send(after_cursor(self.request(reqwest::Method::GET, &path), after)).await?).map_err(|_| "Server sent malformed membership lines".into())
    }

    async fn put_group_session(&self, room: &str, backup: &SessionBackup) -> Result<(), String> {
        let req = self
            .request(reqwest::Method::POST, "chat_group_session_backup?on_conflict=profile_id,session_id,owner_device")
            .header("Prefer", "resolution=merge-duplicates,return=minimal")
            .json(&json!({
                "profile_id": self.user,
                "dm_room_id": room,
                "session_id": backup.session_id,
                "owner_device": backup.owner_device,
                "body": backup.body,
            }));
        self.send(req).await.map(drop)
    }

    async fn group_sessions(&self, room: &str, offset: usize) -> Result<Vec<SessionBackup>, String> {
        let path = format!(
            "chat_group_session_backup?select=session_id,owner_device,body&profile_id=eq.{}&dm_room_id=eq.{room}&order=created_at,session_id,owner_device&limit={BACKUP_BATCH}&offset={offset}",
            self.user
        );
        serde_json::from_value(self.send(self.request(reqwest::Method::GET, &path)).await?).map_err(|_| "Server sent malformed session backups".into())
    }
}

/// Storage answers 400 for a missing file and for an expired session alike; the body tells which.
fn storage_code(status: u16, body: &str) -> String {
    if status != 400 {
        return status.to_string();
    }
    let lower = body.to_ascii_lowercase();
    if lower.contains("jwt") || lower.contains("claim") {
        return "401".into();
    }
    let body: Value = serde_json::from_str(body).unwrap_or_default();
    body["statusCode"].as_str().map_or_else(|| status.to_string(), Into::into)
}

/// Keyset paging after (created_at, id). `.query` encodes the `+` in the timestamp's offset.
fn after_cursor(req: reqwest::RequestBuilder, after: &GroupCursor) -> reqwest::RequestBuilder {
    match after {
        Some((at, id)) => req.query(&[("or", format!("(created_at.gt.{at},and(created_at.eq.{at},id.gt.{id}))"))]),
        None => req,
    }
}

#[cfg(test)]
mod tests {
    use super::{refused, session_expired, storage_code};

    #[test]
    fn an_expired_session_is_not_a_missing_file() {
        assert_eq!(storage_code(400, r#"{"statusCode":"404","error":"not_found","message":"Object not found"}"#), "404");
        assert_eq!(storage_code(400, r#"{"statusCode":"403","error":"Unauthorized","message":"\"exp\" claim timestamp check failed"}"#), "401");
        assert_eq!(storage_code(429, ""), "429");
        assert_eq!(storage_code(400, "oops"), "400");
    }

    #[test]
    fn an_expired_token_is_told_from_other_refusals() {
        assert!(session_expired("PGRST303: JWT expired"));
        assert!(session_expired("401: file upload failed"));
        assert!(!session_expired("P0001: not a member of this chat"));
    }

    #[test]
    fn only_a_clear_answer_counts_as_refused() {
        assert!(refused("P0001: not a member of this chat"));
        assert!(refused("KEY_CHANGED"));
        assert!(!refused("network: timed out"));
        assert!(!refused("504: gateway timeout"));
    }
}
