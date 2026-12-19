//! An in-memory server with the migration's write rules, for tests.

use super::server::{BACKUP_BATCH, MAIL_BATCH, Mail, OLD_BATCH, OldRow, OwnDevice, Outgoing, Server};
use shaiyon_ratchet::{DeviceList, PublicDevice, SignedKey};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct World {
    pub lists: Mutex<HashMap<String, DeviceList>>,
    /// (user, device id, approved, name)
    pub devices: Mutex<Vec<(String, String, bool, String)>>,
    pub keys: Mutex<HashMap<String, Vec<SignedKey>>>,
    pub recovery: Mutex<HashMap<String, String>>,
    pub fail_next_upload: AtomicBool,
    /// The next publish fails as if another device had published first.
    pub stale_next_publish: AtomicBool,
    /// Room ID to member user IDs.
    pub rooms: Mutex<HashMap<String, Vec<String>>>,
    pub mail: Mutex<Vec<Mail>>,
    pub last_mail: AtomicI64,
    /// (user, message, room, sealed body)
    pub backups: Mutex<Vec<(String, String, String, String)>>,
    /// IDs of rows in `messages`.
    pub messages: Mutex<Vec<String>>,
    /// This many sends fail as if a list changed after the sender read it.
    pub stale_sends: AtomicUsize,
    /// Storage path to bytes.
    pub files: Mutex<HashMap<String, Vec<u8>>>,
    /// Old-format DMs by room, oldest first.
    pub old: Mutex<HashMap<String, Vec<OldRow>>>,
    /// Old P-256 public key JSON by user.
    pub old_keys: Mutex<HashMap<String, String>>,
}

pub struct Fake {
    pub user: String,
    pub world: Arc<World>,
}

impl Fake {
    pub fn new(user: &str, world: &Arc<World>) -> Self {
        Self { user: user.into(), world: world.clone() }
    }
}

impl Server for Fake {
    async fn device_list(&self, user: &str) -> Result<Option<DeviceList>, String> {
        Ok(self.world.lists.lock().unwrap().get(user).cloned())
    }

    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String> {
        let devices = self.world.devices.lock().unwrap();
        Ok(devices.iter().filter(|d| d.0 == self.user).map(|d| OwnDevice { id: d.1.clone(), name: d.3.clone() }).collect())
    }

    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String> {
        let mut devices = self.world.devices.lock().unwrap();
        if devices.iter().any(|d| d.0 == self.user && d.1 == device.id) {
            return Err("23505: duplicate key".into());
        }
        devices.push((self.user.clone(), device.id.clone(), false, name.into()));
        Ok(())
    }

    async fn publish_device_list(&self, list: &DeviceList) -> Result<(), String> {
        if list.user != self.user {
            return Err("P0001: device list belongs to another account".into());
        }
        if self.world.stale_next_publish.swap(false, Ordering::SeqCst) {
            return Err("PT409: stale device list".into());
        }
        let mut lists = self.world.lists.lock().unwrap();
        let current = lists.get(&self.user).map_or(0, |l| l.version);
        if list.version != current + 1 {
            return Err("PT409: stale device list".into());
        }
        let mut devices = self.world.devices.lock().unwrap();
        let ids: Vec<&str> = list.devices.iter().map(|d| d.id.as_str()).collect();
        if ids.is_empty() || !ids.iter().all(|id| devices.iter().any(|d| d.0 == self.user && d.1 == *id)) {
            return Err("P0001: unknown device in list".into());
        }
        devices.retain(|d| d.0 != self.user || !d.2 || ids.contains(&d.1.as_str()));
        for d in devices.iter_mut().filter(|d| d.0 == self.user && ids.contains(&d.1.as_str())) {
            d.2 = true;
        }
        lists.insert(self.user.clone(), list.clone());
        Ok(())
    }

    async fn upload_keys(&self, device: &str, keys: &[SignedKey]) -> Result<i64, String> {
        if self.world.fail_next_upload.swap(false, Ordering::SeqCst) {
            return Err("network down".into());
        }
        if !self.world.devices.lock().unwrap().iter().any(|d| d.0 == self.user && d.1 == device) {
            return Err("P0001: unknown device".into());
        }
        let mut all = self.world.keys.lock().unwrap();
        let stored = all.entry(device.into()).or_default();
        if keys.iter().any(|k| k.fallback) {
            stored.retain(|k| !k.fallback);
        }
        for k in keys {
            if !stored.iter().any(|s| s.key == k.key) {
                stored.push(k.clone());
            }
        }
        let total = stored.iter().filter(|k| !k.fallback).count();
        if total > 100 {
            return Err("P0001: too many one-time keys".into());
        }
        Ok(total as i64)
    }

    async fn put_recovery(&self, body: &str) -> Result<(), String> {
        self.world.recovery.lock().unwrap().insert(self.user.clone(), body.into());
        Ok(())
    }

    async fn get_recovery(&self) -> Result<Option<String>, String> {
        Ok(self.world.recovery.lock().unwrap().get(&self.user).cloned())
    }

    async fn room_members(&self, room: &str) -> Result<Vec<String>, String> {
        Ok(self.world.rooms.lock().unwrap().get(room).cloned().unwrap_or_default())
    }

    async fn claim_keys(&self, devices: &[(String, String)]) -> Result<HashMap<String, SignedKey>, String> {
        let approved = self.world.devices.lock().unwrap();
        let mut all = self.world.keys.lock().unwrap();
        let mut out = HashMap::new();
        for (user, device) in devices {
            if !approved.iter().any(|d| &d.0 == user && &d.1 == device && d.2) {
                continue;
            }
            let Some(stored) = all.get_mut(device) else { continue };
            let key = match stored.iter().position(|k| !k.fallback) {
                Some(i) => stored.remove(i),
                None => match stored.iter().find(|k| k.fallback) {
                    Some(k) => k.clone(),
                    None => continue,
                },
            };
            out.insert(device.clone(), key);
        }
        Ok(out)
    }

    async fn deliver(&self, out: &Outgoing) -> Result<(), String> {
        let members = self.world.rooms.lock().unwrap().get(&out.room).cloned().unwrap_or_default();
        if !members.contains(&self.user) {
            return Err("P0001: not a member of this chat".into());
        }
        if self.world.stale_sends.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1)).is_ok() {
            return Err("PT409: stale device list".into());
        }
        let lists = self.world.lists.lock().unwrap();
        if members.iter().any(|m| lists.get(m).map_or(0, |l| l.version) != out.versions.get(m).copied().unwrap_or(0)) {
            return Err("PT409: stale device list".into());
        }
        let devices = self.world.devices.lock().unwrap();
        let approved = |user: &str, id: &str| devices.iter().any(|d| d.0 == user && d.1 == id && d.2);
        if !approved(&self.user, &out.from_device) {
            return Err("P0001: unknown sending device".into());
        }
        if !out.envelopes.iter().all(|e| members.contains(&e.to_user) && approved(&e.to_user, &e.to_device)) {
            return Err("P0001: unknown receiving device".into());
        }
        self.world.mail.lock().unwrap().extend(out.envelopes.iter().map(|e| Mail {
            id: self.world.last_mail.fetch_add(1, Ordering::SeqCst) + 1,
            room: out.room.clone(),
            message: out.message.clone(),
            from_user: self.user.clone(),
            from_device: out.from_device.clone(),
            envelope: e.clone(),
        }));
        if let Some(backup) = &out.backup {
            self.world.backups.lock().unwrap().push((self.user.clone(), out.message.clone(), out.room.clone(), backup.clone()));
        }
        if out.visible {
            self.world.messages.lock().unwrap().push(out.message.clone());
        }
        Ok(())
    }

    async fn mailbox(&self, device: &str, after: i64) -> Result<Vec<Mail>, String> {
        let all = self.world.mail.lock().unwrap();
        let mut mine: Vec<&Mail> = all.iter().filter(|m| m.envelope.to_user == self.user && m.envelope.to_device == device && m.id > after).collect();
        mine.sort_by_key(|m| m.id);
        Ok(mine.into_iter().take(MAIL_BATCH).cloned().collect())
    }

    async fn delete_mail(&self, ids: &[i64]) -> Result<(), String> {
        self.world.mail.lock().unwrap().retain(|m| m.envelope.to_user != self.user || !ids.contains(&m.id));
        Ok(())
    }

    async fn put_backup(&self, room: &str, message: &str, body: &str) -> Result<(), String> {
        if !self.world.rooms.lock().unwrap().get(room).is_some_and(|m| m.contains(&self.user)) {
            return Err("42501: row-level security".into());
        }
        let mut backups = self.world.backups.lock().unwrap();
        if !backups.iter().any(|b| b.0 == self.user && b.1 == message) {
            backups.push((self.user.clone(), message.into(), room.into(), body.into()));
        }
        Ok(())
    }

    async fn backups(&self, room: &str, offset: usize) -> Result<Vec<(String, String)>, String> {
        let backups = self.world.backups.lock().unwrap();
        let mine = backups.iter().filter(|b| b.0 == self.user && b.2 == room);
        Ok(mine.skip(offset).take(BACKUP_BATCH).map(|b| (b.1.clone(), b.3.clone())).collect())
    }

    async fn old_messages(&self, room: &str, offset: usize) -> Result<Vec<OldRow>, String> {
        let old = self.world.old.lock().unwrap();
        Ok(old.get(room).into_iter().flatten().skip(offset).take(OLD_BATCH).cloned().collect())
    }

    async fn my_rooms(&self) -> Result<Vec<String>, String> {
        let rooms = self.world.rooms.lock().unwrap();
        Ok(rooms.iter().filter(|(_, m)| m.contains(&self.user)).map(|(r, _)| r.clone()).collect())
    }

    async fn old_public_key(&self, user: &str) -> Result<Option<String>, String> {
        Ok(self.world.old_keys.lock().unwrap().get(user).cloned())
    }

    // Same rule as the storage policy: own folder, a room you are in.
    async fn upload_file(&self, path: &str, bytes: Vec<u8>) -> Result<(), String> {
        let mut parts = path.split('/');
        let (owner, room) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
        let member = self.world.rooms.lock().unwrap().get(room).is_some_and(|m| m.contains(&self.user));
        if owner != self.user || !member {
            return Err("403: not allowed".into());
        }
        if self.world.files.lock().unwrap().insert(path.into(), bytes).is_some() {
            return Err("409: exists".into());
        }
        Ok(())
    }

    async fn download_file(&self, path: &str) -> Result<Vec<u8>, String> {
        self.world.files.lock().unwrap().get(path).cloned().ok_or_else(|| "404: file download failed".into())
    }

    async fn remove_file(&self, path: &str) -> Result<(), String> {
        self.world.files.lock().unwrap().remove(path);
        Ok(())
    }
}

/// A temporary folder, removed on drop.
pub struct Dir(pub std::path::PathBuf);

impl Dir {
    pub fn new() -> Self {
        let p = std::env::temp_dir().join(format!("chimaera-chat-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&p).unwrap();
        Self(p)
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
