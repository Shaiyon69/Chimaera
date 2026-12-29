//! Local chat state in `chat-<user id>.db`. Every value is sealed with a key kept in the
//! OS keyring, so the file alone reads as noise. Keys and ratchet state must never be logged.

use rusqlite::{Connection, OptionalExtension, params};
use shaiyon_keys::SecretStore;
use shaiyon_ratchet::BackupKey;
use std::path::Path;
use std::sync::Mutex;

/// A random AES-256-GCM key. `BackupKey` is reused only for its seal with bound place;
/// this key is never uploaded or shared with the backup.
type LocalKey = BackupKey;

/// Two first opens at once must not each make a key: rows sealed with the lost one never open.
static KEY: Mutex<()> = Mutex::new(());

pub struct ChatStore {
    conn: Mutex<Connection>,
    key: LocalKey,
}

fn key_name(uid: &str) -> String {
    format!("chat-db:{uid}")
}

/// Deletes one user's chat storage for good. The key goes first: without it, a file that
/// can't be removed is only noise.
pub fn wipe(path: &Path, uid: &str, secrets: &dyn SecretStore) -> Result<(), String> {
    let key = secrets.delete(&key_name(uid)).map_err(|e| e.to_string());
    let files = ["", "-wal", "-shm"].map(|end| {
        let mut file = path.as_os_str().to_owned();
        file.push(end);
        match std::fs::remove_file(file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    });
    files.into_iter().fold(key, Result::and)
}

impl ChatStore {
    pub fn open(path: &Path, uid: &str, secrets: &dyn SecretStore) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA journal_mode = WAL;").map_err(|e| e.to_string())?;
        Self::with_connection(conn, uid, secrets)
    }

    /// For an app that has no plain files. The caller picks the journal mode; a commit must be on
    /// disk when it returns, as ratchet state is saved before a message goes out.
    pub fn with_connection(conn: Connection, uid: &str, secrets: &dyn SecretStore) -> Result<Self, String> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sealed (
               kind TEXT NOT NULL,
               key TEXT NOT NULL,
               value BLOB NOT NULL,
               PRIMARY KEY (kind, key)
             );",
        )
        .map_err(|e| e.to_string())?;
        let making = KEY.lock().map_err(|_| "Chat storage lock poisoned")?;
        let key = match secrets.get(&key_name(uid)).map_err(|e| e.to_string())? {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(|_| "Chat storage key is damaged".to_string())?,
            None => {
                let rows: i64 = conn.query_row("SELECT COUNT(*) FROM sealed", [], |r| r.get(0)).map_err(|e| e.to_string())?;
                // A fresh key would orphan the rows for good; let the caller restore instead.
                if rows > 0 {
                    return Err("Chat storage key is missing from the keyring".into());
                }
                let key = LocalKey::new().map_err(|e| e.to_string())?;
                let bytes = serde_json::to_vec(&key).map_err(|e| e.to_string())?;
                secrets.set(&key_name(uid), &bytes).map_err(|e| e.to_string())?;
                key
            }
        };
        drop(making);
        Ok(Self { conn: Mutex::new(conn), key })
    }

    pub fn put(&self, kind: &str, key: &str, plain: &[u8]) -> Result<(), String> {
        let sealed = self.key.seal(kind, key, plain).map_err(|e| e.to_string())?;
        self.conn
            .lock()
            .map_err(|_| "Chat storage lock poisoned")?
            .execute("INSERT OR REPLACE INTO sealed (kind, key, value) VALUES (?1, ?2, ?3)", params![kind, key, sealed])
            .map(drop)
            .map_err(|e| e.to_string())
    }

    pub fn get(&self, kind: &str, key: &str) -> Result<Option<Vec<u8>>, String> {
        let sealed: Option<Vec<u8>> = self
            .conn
            .lock()
            .map_err(|_| "Chat storage lock poisoned")?
            .query_row("SELECT value FROM sealed WHERE kind = ?1 AND key = ?2", params![kind, key], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        sealed.map(|s| self.key.open(kind, key, &s).map_err(|_| format!("Chat storage row {kind}/{key} is damaged"))).transpose()
    }

    pub fn delete(&self, kind: &str, key: &str) -> Result<(), String> {
        self.conn
            .lock()
            .map_err(|_| "Chat storage lock poisoned")?
            .execute("DELETE FROM sealed WHERE kind = ?1 AND key = ?2", params![kind, key])
            .map(drop)
            .map_err(|e| e.to_string())
    }

    /// Deletes the oldest rows of one kind until the rest fit in `max_bytes`.
    pub fn keep_newest(&self, kind: &str, max_bytes: usize) -> Result<(), String> {
        self.conn
            .lock()
            .map_err(|_| "Chat storage lock poisoned")?
            .execute(
                "DELETE FROM sealed WHERE rowid IN (
                   SELECT id FROM (SELECT rowid AS id, SUM(length(value)) OVER (ORDER BY rowid DESC) AS total FROM sealed WHERE kind = ?1)
                   WHERE total > ?2
                 )",
                params![kind, max_bytes as i64],
            )
            .map(drop)
            .map_err(|e| e.to_string())
    }

    /// Every value of one kind, in no particular order.
    /// Every kind that starts with `prefix`.
    pub fn kinds(&self, prefix: &str) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|_| "Chat storage lock poisoned")?;
        let mut stmt = conn.prepare("SELECT DISTINCT kind FROM sealed WHERE substr(kind, 1, length(?1)) = ?1").map_err(|e| e.to_string())?;
        stmt.query_map(params![prefix], |r| r.get(0)).and_then(Iterator::collect).map_err(|e| e.to_string())
    }

    pub fn list(&self, kind: &str) -> Result<Vec<Vec<u8>>, String> {
        let rows: Vec<(String, Vec<u8>)> = {
            let conn = self.conn.lock().map_err(|_| "Chat storage lock poisoned")?;
            let mut stmt = conn.prepare("SELECT key, value FROM sealed WHERE kind = ?1").map_err(|e| e.to_string())?;
            stmt.query_map(params![kind], |r| Ok((r.get(0)?, r.get(1)?))).and_then(Iterator::collect).map_err(|e| e.to_string())?
        };
        rows.into_iter().map(|(key, s)| self.key.open(kind, &key, &s).map_err(|_| format!("Chat storage row {kind}/{key} is damaged"))).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fake::Dir;
    use shaiyon_keys::MemoryStore;

    fn file() -> (Dir, std::path::PathBuf) {
        let dir = Dir::new();
        let path = dir.0.join("chat.db");
        (dir, path)
    }

    #[test]
    fn values_read_back_after_reopen_and_are_not_plain_on_disk() {
        let (_dir, path) = file();
        let secrets = MemoryStore::default();
        ChatStore::open(&path, "u1", &secrets).unwrap().put("device", "state", b"secret ratchet").unwrap();
        let store = ChatStore::open(&path, "u1", &secrets).unwrap();
        assert_eq!(store.get("device", "state").unwrap().unwrap(), b"secret ratchet");
        assert_eq!(store.get("device", "other").unwrap(), None);
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.windows(14).any(|w| w == b"secret ratchet"));
    }

    #[test]
    fn first_opens_at_the_same_time_share_one_key() {
        let (_dir, path) = file();
        let secrets = MemoryStore::default();
        ChatStore::open(&path, "other", &secrets).unwrap();
        let stores: Vec<_> = std::thread::scope(|s| {
            let opens: Vec<_> = (0..8).map(|_| s.spawn(|| ChatStore::open(&path, "u1", &secrets).unwrap())).collect();
            opens.into_iter().map(|o| o.join().unwrap()).collect()
        });
        stores[0].put("device", "state", b"x").unwrap();
        for store in &stores {
            assert_eq!(store.get("device", "state").unwrap().unwrap(), b"x");
        }
    }

    #[test]
    fn keep_newest_drops_the_oldest_rows_of_that_kind_only() {
        let (_dir, path) = file();
        let store = ChatStore::open(&path, "u1", &MemoryStore::default()).unwrap();
        store.put("room", "old", &[0; 1000]).unwrap();
        for key in ["a", "b", "c"] {
            store.put("cache", key, &[0; 1000]).unwrap();
        }
        // Sealing adds a few bytes, so two rows need a little over 2000.
        store.keep_newest("cache", 2500).unwrap();
        assert!(store.get("cache", "a").unwrap().is_none());
        assert!(store.get("cache", "b").unwrap().is_some() && store.get("cache", "c").unwrap().is_some());
        assert!(store.get("room", "old").unwrap().is_some());
    }

    #[test]
    fn moved_or_altered_rows_fail() {
        let (_dir, path) = file();
        let secrets = MemoryStore::default();
        let store = ChatStore::open(&path, "u1", &secrets).unwrap();
        store.put("contact", "a", b"alice").unwrap();
        let conn = store.conn.lock().unwrap();
        conn.execute("INSERT INTO sealed SELECT kind, 'b', value FROM sealed WHERE key = 'a'", []).unwrap();
        conn.execute("UPDATE sealed SET value = CAST(value || x'00' AS BLOB) WHERE key = 'a'", []).unwrap();
        drop(conn);
        assert!(store.get("contact", "b").is_err());
        assert!(store.get("contact", "a").is_err());
    }

    #[test]
    fn wipe_removes_one_users_files_and_key_only() {
        let (dir, path) = file();
        let other = dir.0.join("other.db");
        let secrets = MemoryStore::default();
        ChatStore::open(&other, "u2", &secrets).unwrap().put("device", "state", b"y").unwrap();
        // Still open, so the -wal and -shm files exist.
        #[cfg(unix)]
        let _open = ChatStore::open(&path, "u1", &secrets).unwrap();
        wipe(&path, "u1", &secrets).unwrap();
        assert!(["chat.db", "chat.db-wal", "chat.db-shm"].iter().all(|f| !dir.0.join(f).exists()));
        assert_eq!(secrets.get(&key_name("u1")).unwrap(), None);
        assert_eq!(ChatStore::open(&other, "u2", &secrets).unwrap().get("device", "state").unwrap().unwrap(), b"y");
        // Nothing left to delete is fine.
        wipe(&path, "u1", &secrets).unwrap();
    }

    #[test]
    fn a_connection_from_outside_keeps_its_own_journal_mode() {
        let (_dir, path) = file();
        let secrets = MemoryStore::default();
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("PRAGMA journal_mode = TRUNCATE;").unwrap();
        let store = ChatStore::with_connection(conn, "u1", &secrets).unwrap();
        store.put("device", "state", b"x").unwrap();
        let mode: String = store.conn.lock().unwrap().query_row("PRAGMA journal_mode", [], |r| r.get(0)).unwrap();
        assert_eq!(mode, "truncate");
        drop(store);
        assert_eq!(ChatStore::open(&path, "u1", &secrets).unwrap().get("device", "state").unwrap().unwrap(), b"x");
    }

    #[test]
    fn a_lost_keyring_key_never_makes_a_new_one_over_old_rows() {
        let (_dir, path) = file();
        ChatStore::open(&path, "u1", &MemoryStore::default()).unwrap().put("device", "state", b"x").unwrap();
        let fresh = MemoryStore::default();
        assert!(ChatStore::open(&path, "u1", &fresh).is_err());
        assert_eq!(fresh.get(&key_name("u1")).unwrap(), None);
    }

    #[test]
    fn opens_a_database_made_by_the_released_version() {
        // Made with this file's code on rusqlite 0.32 (SQLite 3.46) and copied while still open,
        // so the newest rows are only in the -wal file, as after a crash. The key is a throwaway.
        let (dir, path) = file();
        std::fs::write(&path, include_bytes!("fixtures/rusqlite-0.32/chat.db")).unwrap();
        std::fs::write(dir.0.join("chat.db-wal"), include_bytes!("fixtures/rusqlite-0.32/chat.db-wal")).unwrap();
        let secrets = MemoryStore::default();
        secrets.set(&key_name("u1"), include_bytes!("fixtures/rusqlite-0.32/chat-key.json")).unwrap();

        // The second round reads what the new version itself wrote back.
        for round in 0..2 {
            let store = ChatStore::open(&path, "u1", &secrets).unwrap();
            assert_eq!(store.get("device", "state").unwrap().unwrap(), b"newest ratchet");
            assert_eq!(store.get("cache", "big").unwrap().unwrap(), [7; 20_000]);
            assert_eq!(store.get("contact", "deleted").unwrap(), None);
            assert_eq!(store.list("contact").unwrap().len(), 30 + round);
            let mut kinds = store.kinds("").unwrap();
            kinds.sort();
            assert_eq!(kinds, ["cache", "contact", "device"]);
            store.put("contact", "new", b"new").unwrap();
        }
    }
}
