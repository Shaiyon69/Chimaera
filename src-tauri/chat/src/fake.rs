//! An in-memory server with the migration's write rules, for tests.

use super::server::{
    BACKUP_BATCH, GROUP_BATCH, GroupCursor, GroupOut, GroupRow, MAIL_BATCH, Mail, OLD_BATCH, OldRow, OwnDevice, Outgoing, Server, SessionBackup, SystemLine,
    SystemRow,
};
use shaiyon_ratchet::{DeviceList, PublicDevice, SignedKey};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct World {
    pub lists: Mutex<HashMap<String, DeviceList>>,
    /// (user, device id, approved, name)
    pub devices: Mutex<Vec<(String, String, bool, String)>>,
    /// Device id to days without use, for the devices that are browsers.
    pub browsers: Mutex<HashMap<String, i64>>,
    /// Device ids, one per use reported.
    pub uses: Mutex<Vec<String>>,
    /// Reading a device list fails while set.
    pub offline: AtomicBool,
    pub keys: Mutex<HashMap<String, Vec<SignedKey>>>,
    pub recovery: Mutex<HashMap<String, String>>,
    pub fail_next_upload: AtomicBool,
    /// The next group session backup upload fails as if the network dropped.
    pub fail_next_session_backup: AtomicBool,
    /// Accounts whose stored list does not parse, with its version.
    pub malformed_lists: Mutex<HashMap<String, u64>>,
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
    /// The next send goes through, but the sender never hears back.
    pub lose_next_reply: AtomicBool,
    /// File and message deletes fail while set.
    pub fail_removes: AtomicBool,
    /// The next DM send is turned away because the access token ran out.
    pub expire_next_send: AtomicBool,
    /// Runs when a DM reaches the server, before anything else.
    pub on_deliver: Mutex<Option<fn()>>,
    /// Storage path to bytes.
    pub files: Mutex<HashMap<String, Vec<u8>>>,
    /// The expiry each message was delivered with.
    pub expiries: Mutex<Vec<(String, Option<i64>)>>,
    /// Old-format DMs by room, oldest first.
    pub old: Mutex<HashMap<String, Vec<OldRow>>>,
    /// Old P-256 public key JSON by user.
    pub old_keys: Mutex<HashMap<String, String>>,
    /// Accepted friendships, either direction.
    pub friends: Mutex<Vec<(String, String)>>,
    /// Group room ID to its admins. A room in here is a group.
    pub admins: Mutex<HashMap<String, Vec<String>>>,
    /// (room, line), oldest first.
    pub system: Mutex<Vec<(String, SystemRow)>>,
    /// (room, user) to when they joined, for the late-joiner read rule.
    pub joined: Mutex<HashMap<(String, String), String>>,
    /// Shared clock for `created_at` and `added_at`, sortable like the server's timestamps.
    pub clock: AtomicUsize,
    /// (room, row), oldest first.
    pub group_rows: Mutex<Vec<(String, GroupRow)>>,
    /// (user, room, row)
    pub group_sessions: Mutex<Vec<(String, String, SessionBackup)>>,
}

/// Most people in one group, as the migration.
const GROUP_MAX: usize = 50;

impl World {
    fn tick(&self) -> String {
        let n = self.clock.fetch_add(1, std::sync::atomic::Ordering::SeqCst) as i64;
        chrono::DateTime::from_timestamp(1_700_000_000 + n, 0).unwrap().to_rfc3339()
    }

    fn line(&self, room: &str, actor: &str, kind: &str, target: Option<&str>) {
        let row = SystemRow {
            id: uuid::Uuid::new_v4().to_string(),
            profile_id: actor.into(),
            created_at: self.tick(),
            system: SystemLine { kind: kind.into(), target: target.map(Into::into) },
        };
        self.system.lock().unwrap().push((room.into(), row));
    }

    fn join(&self, room: &str, user: &str) {
        let at = self.tick();
        self.joined.lock().unwrap().insert((room.into(), user.into()), at);
    }

    pub fn befriend(&self, a: &str, b: &str) {
        self.friends.lock().unwrap().push((a.into(), b.into()));
    }

    fn check_addable(&self, actor: &str, target: &str) -> Result<(), String> {
        let friends = self.friends.lock().unwrap();
        if !friends.iter().any(|(a, b)| (a == actor && b == target) || (a == target && b == actor)) {
            return Err("P0001: you can only add friends".into());
        }
        Ok(())
    }

    pub fn is_admin_for_test(&self, room: &str, user: &str) -> bool {
        self.is_admin(room, user)
    }

    fn is_admin(&self, room: &str, user: &str) -> bool {
        self.admins.lock().unwrap().get(room).is_some_and(|a| a.iter().any(|u| u == user))
    }

    fn member(&self, room: &str, user: &str) -> bool {
        self.rooms.lock().unwrap().get(room).is_some_and(|m| m.iter().any(|u| u == user))
    }

    // The `chat_group_member_gone` trigger.
    fn gone(&self, room: &str, actor: &str, who: &str) {
        let mut rooms = self.rooms.lock().unwrap();
        let mut admins = self.admins.lock().unwrap();
        let members = rooms.get_mut(room).unwrap();
        members.retain(|u| u != who);
        let group_admins = admins.get_mut(room).unwrap();
        group_admins.retain(|u| u != who);
        if members.is_empty() {
            rooms.remove(room);
            admins.remove(room);
            return;
        }
        if group_admins.is_empty() {
            group_admins.push(members[0].clone());
        }
        drop((rooms, admins));
        self.line(room, actor, if actor == who { "left" } else { "removed" }, Some(who));
    }
}

pub struct Fake {
    pub user: String,
    pub world: Arc<World>,
}

impl Fake {
    pub fn new(user: &str, world: &Arc<World>) -> Self {
        Self { user: user.into(), world: world.clone() }
    }

    fn reply(&self) -> Result<(), String> {
        if self.world.lose_next_reply.swap(false, Ordering::SeqCst) {
            return Err("network: timed out".into());
        }
        Ok(())
    }
}

impl Server for Fake {
    async fn device_list(&self, user: &str) -> Result<Option<DeviceList>, String> {
        if self.world.offline.load(Ordering::SeqCst) {
            return Err("network: offline".into());
        }
        Ok(self.world.lists.lock().unwrap().get(user).cloned())
    }

    async fn device_lists(&self, users: &[String]) -> Result<HashMap<String, (u64, Option<DeviceList>)>, String> {
        let lists = self.world.lists.lock().unwrap();
        let mut found: HashMap<String, (u64, Option<DeviceList>)> = users.iter().filter_map(|u| Some((u.clone(), (lists.get(u)?.version, lists.get(u).cloned())))).collect();
        for (user, version) in self.world.malformed_lists.lock().unwrap().iter().filter(|(u, _)| users.contains(u)) {
            found.insert(user.clone(), (*version, None));
        }
        Ok(found)
    }

    async fn own_devices(&self) -> Result<Vec<OwnDevice>, String> {
        let devices = self.world.devices.lock().unwrap();
        let browsers = self.world.browsers.lock().unwrap();
        let mut own: Vec<_> = devices
            .iter()
            .filter(|d| d.0 == self.user)
            .map(|d| OwnDevice {
                id: d.1.clone(),
                name: d.3.clone(),
                browser: browsers.contains_key(&d.1),
                idle_days: browsers.get(&d.1).copied().unwrap_or(0),
            })
            .collect();
        own.sort_by_key(|d| d.idle_days);
        Ok(own)
    }

    async fn register_device(&self, device: &PublicDevice, name: &str) -> Result<(), String> {
        let mut devices = self.world.devices.lock().unwrap();
        if devices.iter().any(|d| d.0 == self.user && d.1 == device.id) {
            return Err("23505: duplicate key".into());
        }
        if devices.iter().filter(|d| d.0 == self.user).count() >= 20 {
            return Err("P0001: too many devices".into());
        }
        devices.push((self.user.clone(), device.id.clone(), false, name.into()));
        Ok(())
    }

    async fn device_used(&self, device: &str) -> Result<(), String> {
        self.world.uses.lock().unwrap().push(device.into());
        if let Some(days) = self.world.browsers.lock().unwrap().get_mut(device) {
            *days = 0;
        }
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
        if let Some(arrived) = *self.world.on_deliver.lock().unwrap() {
            arrived();
        }
        if self.world.expire_next_send.swap(false, Ordering::SeqCst) {
            return Err("PGRST303: JWT expired".into());
        }
        let members = self.world.rooms.lock().unwrap().get(&out.room).cloned().unwrap_or_default();
        if !members.contains(&self.user) {
            return Err("P0001: not a member of this chat".into());
        }
        if self.world.stale_sends.try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1)).is_ok() {
            return Err("PT409: stale device list".into());
        }
        let lists = self.world.lists.lock().unwrap();
        let malformed = self.world.malformed_lists.lock().unwrap();
        let version = |m: &String| lists.get(m).map(|l| l.version).or_else(|| malformed.get(m).copied()).unwrap_or(0);
        if members.iter().any(|m| version(m) != out.versions.get(m).copied().unwrap_or(0)) {
            return Err("PT409: stale device list".into());
        }
        let devices = self.world.devices.lock().unwrap();
        let approved = |user: &str, id: &str| devices.iter().any(|d| d.0 == user && d.1 == id && d.2);
        if !approved(&self.user, &out.from_device) {
            return Err("P0001: unknown sending device".into());
        }
        // `message_backup` holds one row per user and message.
        if out.backup.is_some() && self.world.backups.lock().unwrap().iter().any(|b| b.0 == self.user && b.1 == out.message) {
            return Err("23505: duplicate key".into());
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
        self.world.expiries.lock().unwrap().push((out.message.clone(), out.expires));
        if let Some(backup) = &out.backup {
            self.world.backups.lock().unwrap().push((self.user.clone(), out.message.clone(), out.room.clone(), backup.clone()));
        }
        if out.visible {
            self.world.messages.lock().unwrap().push(out.message.clone());
        }
        self.reply()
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

    async fn put_backup(&self, room: &str, message: &str, body: &str, _expires: Option<i64>) -> Result<(), String> {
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
        if self.world.fail_removes.load(Ordering::SeqCst) {
            return Err("network: timed out".into());
        }
        self.world.files.lock().unwrap().remove(path);
        Ok(())
    }

    async fn delete_message(&self, id: &str) -> Result<(), String> {
        if self.world.fail_removes.load(Ordering::SeqCst) {
            return Err("network: timed out".into());
        }
        self.world.messages.lock().unwrap().retain(|m| m != id);
        self.world.mail.lock().unwrap().retain(|m| m.message != id);
        self.world.backups.lock().unwrap().retain(|b| b.1 != id);
        self.world.group_rows.lock().unwrap().retain(|(_, r)| r.id != id);
        Ok(())
    }

    async fn create_group(&self, _name: &str, members: &[String]) -> Result<String, String> {
        let mut others: Vec<String> = members.iter().filter(|m| **m != self.user).cloned().collect();
        others.dedup();
        if others.is_empty() {
            return Err("P0001: add at least one friend".into());
        }
        if others.len() >= GROUP_MAX {
            return Err("P0001: a group holds at most 50 people".into());
        }
        for m in &others {
            self.world.check_addable(&self.user, m)?;
        }
        let room = uuid::Uuid::new_v4().to_string();
        let mut all = vec![self.user.clone()];
        all.extend(others);
        for m in &all {
            self.world.join(&room, m);
        }
        self.world.rooms.lock().unwrap().insert(room.clone(), all);
        self.world.admins.lock().unwrap().insert(room.clone(), vec![self.user.clone()]);
        self.world.line(&room, &self.user, "created", None);
        Ok(room)
    }

    async fn add_members(&self, room: &str, members: &[String]) -> Result<(), String> {
        if !self.world.is_admin(room, &self.user) {
            return Err("P0001: only group admins can add people".into());
        }
        let new: Vec<&String> = members.iter().filter(|m| !self.world.member(room, m)).collect();
        for m in &new {
            self.world.check_addable(&self.user, m)?;
        }
        let mut rooms = self.world.rooms.lock().unwrap();
        let list = rooms.get_mut(room).unwrap();
        if list.len() + new.len() > GROUP_MAX {
            return Err("P0001: a group holds at most 50 people".into());
        }
        list.extend(new.iter().map(|m| (*m).clone()));
        drop(rooms);
        for m in new {
            self.world.join(room, m);
            self.world.line(room, &self.user, "added", Some(m));
        }
        Ok(())
    }

    async fn remove_member(&self, room: &str, member: &str) -> Result<(), String> {
        if !self.world.is_admin(room, &self.user) {
            return Err("P0001: only group admins can remove people".into());
        }
        if member == self.user {
            return Err("P0001: leave the group instead".into());
        }
        if !self.world.member(room, member) {
            return Err("P0001: not a member of this group".into());
        }
        self.world.gone(room, &self.user, member);
        Ok(())
    }

    async fn leave_group(&self, room: &str) -> Result<(), String> {
        // A delete matching no row is not an error over REST.
        if self.world.member(room, &self.user) && self.world.admins.lock().unwrap().contains_key(room) {
            self.world.gone(room, &self.user, &self.user);
        }
        Ok(())
    }

    async fn send_group(&self, out: &GroupOut) -> Result<(), String> {
        if !self.world.admins.lock().unwrap().contains_key(&out.room) || !self.world.member(&out.room, &self.user) {
            return Err("P0001: not a member of this group".into());
        }
        if !self.world.devices.lock().unwrap().iter().any(|d| d.0 == self.user && d.1 == out.from_device && d.2) {
            return Err("P0001: unknown sending device".into());
        }
        let mut rows = self.world.group_rows.lock().unwrap();
        if rows.iter().any(|(_, r)| r.id == out.message) {
            return Err("23505: duplicate key".into());
        }
        let row = GroupRow {
            id: out.message.clone(),
            profile_id: self.user.clone(),
            sender_device: out.from_device.clone(),
            session: out.session.clone(),
            body: out.body.clone(),
            created_at: self.world.tick(),
        };
        rows.push((out.room.clone(), row));
        if out.visible {
            self.world.messages.lock().unwrap().push(out.message.clone());
        }
        self.reply()
    }

    async fn group_messages(&self, room: &str, after: &GroupCursor) -> Result<Vec<GroupRow>, String> {
        if !self.world.member(room, &self.user) {
            return Ok(Vec::new());
        }
        // The read policy: only rows written since this user joined.
        let joined = self.world.joined.lock().unwrap().get(&(room.to_string(), self.user.clone())).cloned().unwrap_or_default();
        let rows = self.world.group_rows.lock().unwrap();
        let newer = |r: &GroupRow| r.created_at >= joined && after.as_ref().is_none_or(|(at, id)| (&r.created_at, &r.id) > (at, id));
        Ok(rows.iter().filter(|(rm, r)| rm == room && newer(r)).map(|(_, r)| r.clone()).take(GROUP_BATCH).collect())
    }

    async fn group_system(&self, room: &str, after: &GroupCursor) -> Result<Vec<SystemRow>, String> {
        if !self.world.member(room, &self.user) {
            return Ok(Vec::new());
        }
        let lines = self.world.system.lock().unwrap();
        let newer = |r: &SystemRow| after.as_ref().is_none_or(|(at, id)| (&r.created_at, &r.id) > (at, id));
        Ok(lines.iter().filter(|(rm, r)| rm == room && newer(r)).map(|(_, r)| r.clone()).take(GROUP_BATCH).collect())
    }

    async fn put_group_session(&self, room: &str, backup: &SessionBackup) -> Result<(), String> {
        if self.world.fail_next_session_backup.swap(false, Ordering::SeqCst) {
            return Err("network down".into());
        }
        if !self.world.member(room, &self.user) {
            return Err("42501: row-level security".into());
        }
        let mut all = self.world.group_sessions.lock().unwrap();
        all.retain(|(u, _, b)| !(*u == self.user && b.session_id == backup.session_id && b.owner_device == backup.owner_device));
        all.push((self.user.clone(), room.into(), backup.clone()));
        Ok(())
    }

    async fn group_sessions(&self, room: &str, offset: usize) -> Result<Vec<SessionBackup>, String> {
        let all = self.world.group_sessions.lock().unwrap();
        Ok(all.iter().filter(|(u, r, _)| *u == self.user && r == room).skip(offset).take(BACKUP_BATCH).map(|(_, _, b)| b.clone()).collect())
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
