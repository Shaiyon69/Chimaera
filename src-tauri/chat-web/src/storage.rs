//! The account's database, in the browser's private file system (OPFS).

use crate::secrets::{self, Secrets};
use chimaera_chat::outside::Outside;
use chimaera_chat::store::ChatStore;
use rusqlite::{Connection, OpenFlags};
use shaiyon_keys::SecretStore;
use sqlite_wasm_rs::WasmOsCallback;
use rsqlite_vfs::VfsFilesManager;
use sqlite_wasm_vfs::sahpool::{OpfsSAHPoolCfgBuilder, OpfsSAHPoolUtil, install};
use std::cell::RefCell;
use std::sync::Arc;

const FILE: &str = "chat.db";

struct Open {
    uid: String,
    files: OpfsSAHPoolUtil,
    /// None once wiped.
    store: Option<Arc<ChatStore>>,
}

thread_local! {
    static OPEN: RefCell<Option<Open>> = const { RefCell::new(None) };
}

/// Fails while another tab has the account's chat open. Returns whether chat data was lost: the
/// database and its key are only of use together, so when one is gone the other is cleared. A new
/// setup cannot follow from that, because the server still has the account's device list.
pub async fn open(uid: &str) -> Result<bool, String> {
    let name = format!("chat-{uid}");
    let pool = OpfsSAHPoolCfgBuilder::new().vfs_name(&name).directory(&name).build();
    let files = install::<WasmOsCallback>(&pool, false).await.map_err(|e| format!("Chat storage did not open: {e}"))?;

    let has_file = files.contains(FILE).map_err(|e| e.to_string())?;
    let has_key = Secrets.get(&format!("chat-db:{uid}")).map_err(|e| e.to_string())?.is_some();
    let lost = has_file != has_key;
    if lost {
        secrets::clear();
        secrets::flush().await?;
        files.clear().map_err(|e| e.to_string())?;
    }

    let conn = Connection::open_with_flags_and_vfs(FILE, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE, name.as_str()).map_err(|e| e.to_string())?;
    // WAL needs shared memory, which these files do not have. FULL: a commit is on disk when it
    // returns, so ratchet state is saved before a message goes out.
    conn.execute_batch("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = FULL;").map_err(|e| e.to_string())?;
    let store = ChatStore::with_connection(conn, uid, &Secrets)?;
    // Before the first row: rows sealed with a key that was never saved would not open again.
    secrets::flush().await?;
    OPEN.set(Some(Open { uid: uid.into(), files, store: Some(Arc::new(store)) }));
    Ok(lost)
}

pub struct Browser;

impl Outside for Browser {
    type Secrets = Secrets;

    fn secrets(&self) -> Secrets {
        Secrets
    }

    async fn open_store(&self, uid: &str) -> Result<Arc<ChatStore>, String> {
        OPEN.with_borrow(|open| match open {
            Some(open) if open.uid == uid => open.store.clone().ok_or_else(|| "This browser's chat data was deleted".into()),
            Some(_) => Err("Chat is open for another account".into()),
            None => Err("Chat is not started".into()),
        })
    }

    async fn wipe_store(&self, uid: &str) -> Result<(), String> {
        // First: without its key the database is only noise, and the next start clears it.
        Secrets.delete(&format!("chat-db:{uid}")).map_err(|e| e.to_string())?;
        secrets::flush().await?;
        OPEN.with_borrow_mut(|open| match open {
            Some(open) if open.uid == uid => {
                open.store = None;
                open.files.clear().map_err(|e| e.to_string())
            }
            _ => Err("Chat is not open for this account".into()),
        })
    }
}
