//! An in-memory server with the migration's write rules, for tests.

use super::server::{OwnDevice, Server};
use shaiyon_ratchet::{DeviceList, PublicDevice, SignedKey};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct World {
    pub lists: Mutex<HashMap<String, DeviceList>>,
    /// (user, device id, approved)
    pub devices: Mutex<Vec<(String, String, bool)>>,
    pub keys: Mutex<HashMap<String, Vec<SignedKey>>>,
    pub recovery: Mutex<HashMap<String, String>>,
    pub fail_next_upload: AtomicBool,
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
        Ok(devices.iter().filter(|d| d.0 == self.user).map(|d| OwnDevice { id: d.1.clone() }).collect())
    }

    async fn register_device(&self, device: &PublicDevice, _name: &str) -> Result<(), String> {
        let mut devices = self.world.devices.lock().unwrap();
        if devices.iter().any(|d| d.0 == self.user && d.1 == device.id) {
            return Err("23505: duplicate key".into());
        }
        devices.push((self.user.clone(), device.id.clone(), false));
        Ok(())
    }

    async fn publish_device_list(&self, list: &DeviceList) -> Result<(), String> {
        if list.user != self.user {
            return Err("P0001: device list belongs to another account".into());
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
