//! Where E2EE keys and the chat storage key live. Desktop: the OS keyring that Messapp
//! desktop and Purrch share (`shaiyon-keys`). Android: `keyring` has no backend there and
//! keeps secrets in memory only, so every start asked for the PIN again and lost the chat
//! storage key; secrets go to files in the app's private data folder instead.
#[cfg(not(target_os = "android"))]
pub use shaiyon_keys::OsStore as Secrets;

#[cfg(target_os = "android")]
pub use android::{init, Secrets};

#[cfg(any(test, target_os = "android"))]
pub use file::FileStore;

#[cfg(any(test, target_os = "android"))]
mod file {
    use shaiyon_keys::{Error, Result, SecretStore};
    use std::path::{Path, PathBuf};

    /// One file per secret, in a folder only this app can read.
    // shortcut: relies on Android's app sandbox and file-based encryption, not on a
    // hardware-backed Keystore key; wrap the files with a Keystore key (via the shaiyon
    // plugin) when that lands in shaiyon-core.
    pub struct FileStore {
        dir: PathBuf,
    }

    impl FileStore {
        pub fn new(dir: &Path) -> Self {
            Self {
                dir: dir.to_path_buf(),
            }
        }

        // Hex keeps names like "chat-db:<uid>" a valid, collision-free file name.
        fn path(&self, name: &str) -> PathBuf {
            self.dir
                .join(name.bytes().map(|b| format!("{b:02x}")).collect::<String>())
        }
    }

    fn store_err(e: std::io::Error) -> Error {
        Error::Store(e.to_string())
    }

    impl SecretStore for FileStore {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>> {
            match std::fs::read(self.path(name)) {
                Ok(bytes) => Ok(Some(bytes)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(store_err(e)),
            }
        }

        // Write then rename, so a crash mid-write never leaves a half key that reads as damaged.
        fn set(&self, name: &str, secret: &[u8]) -> Result<()> {
            std::fs::create_dir_all(&self.dir).map_err(store_err)?;
            let path = self.path(name);
            let tmp = path.with_extension("tmp");
            write_private(&tmp, secret).map_err(store_err)?;
            std::fs::rename(&tmp, &path).map_err(store_err)
        }

        fn delete(&self, name: &str) -> Result<()> {
            match std::fs::remove_file(self.path(name)) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(store_err(e)),
            }
        }
    }

    #[cfg(unix)]
    fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(bytes)?;
        file.sync_all()
    }

    #[cfg(not(unix))]
    fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
        std::fs::write(path, bytes)
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::FileStore;
    use shaiyon_keys::{Error, Result, SecretStore};
    use std::path::Path;
    use std::sync::OnceLock;

    static STORE: OnceLock<FileStore> = OnceLock::new();

    /// Called once from setup with the app's private data folder.
    pub fn init(app_data: &Path) {
        let _ = STORE.set(FileStore::new(&app_data.join("secrets")));
    }

    /// A unit struct like `OsStore`, so callers write `Secrets` on every platform.
    pub struct Secrets;

    fn store() -> Result<&'static FileStore> {
        STORE
            .get()
            .ok_or_else(|| Error::Store("secret store not initialised".into()))
    }

    impl SecretStore for Secrets {
        fn get(&self, name: &str) -> Result<Option<Vec<u8>>> {
            store()?.get(name)
        }
        fn set(&self, name: &str, secret: &[u8]) -> Result<()> {
            store()?.set(name, secret)
        }
        fn delete(&self, name: &str) -> Result<()> {
            store()?.delete(name)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::FileStore;
    use shaiyon_keys::SecretStore;

    #[test]
    fn file_store_keeps_secrets_across_instances() {
        let dir = std::env::temp_dir().join(format!("chimaera-secrets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        FileStore::new(&dir).set("chat-db:u1", b"key").unwrap();
        let again = FileStore::new(&dir);
        assert_eq!(
            again.get("chat-db:u1").unwrap().as_deref(),
            Some(&b"key"[..])
        );
        assert_eq!(again.get("chat-db:u2").unwrap(), None);

        again.delete("chat-db:u1").unwrap();
        again.delete("chat-db:u1").unwrap();
        assert_eq!(again.get("chat-db:u1").unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
