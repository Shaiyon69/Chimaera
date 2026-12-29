//! What the app around this crate supplies. `Runtime` is set once per process; `Outside` goes into
//! every operation in `lib.rs`.

use crate::store::ChatStore;
use shaiyon_keys::SecretStore;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// Browser futures hold JavaScript values, which cannot move between threads.
#[cfg(not(target_arch = "wasm32"))]
pub type Job = Pin<Box<dyn Future<Output = ()> + Send>>;
#[cfg(target_arch = "wasm32")]
pub type Job = Pin<Box<dyn Future<Output = ()>>>;

/// Clock, timer and background work. Rust's own do not work in a browser.
pub struct Runtime {
    /// Milliseconds since the Unix epoch.
    pub now_ms: fn() -> i64,
    /// Finishes after the given time.
    pub sleep: fn(Duration) -> Job,
    /// Runs the job without waiting for it.
    pub spawn: fn(Job),
}

static RUNTIME: OnceLock<Runtime> = OnceLock::new();

/// Must run before any other call into this crate. Only the first call counts.
pub fn install(runtime: Runtime) {
    let _ = RUNTIME.set(runtime);
}

#[cfg(not(test))]
fn runtime() -> &'static Runtime {
    RUNTIME.get().expect("chimaera_chat::outside::install was not called")
}

#[cfg(test)]
fn runtime() -> &'static Runtime {
    RUNTIME.get_or_init(|| Runtime {
        now_ms: || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64,
        sleep: |time| Box::pin(tokio::time::sleep(time)),
        spawn: |job| drop(tokio::spawn(job)),
    })
}

/// The plain clock. Message times use `history::now_ms`, which never repeats.
pub(crate) fn now_ms() -> i64 {
    (runtime().now_ms)()
}

pub(crate) fn spawn(job: Job) {
    (runtime().spawn)(job)
}

/// None when `work` took longer than `limit`.
pub(crate) async fn timeout<T>(limit: Duration, work: impl Future<Output = T>) -> Option<T> {
    tokio::select! {
        biased;
        done = work => Some(done),
        _ = (runtime().sleep)(limit) => None,
    }
}

/// Where one device keeps its chat data. Async fns in a trait: only used generically, never as `dyn`.
#[allow(async_fn_in_trait)]
pub trait Outside {
    type Secrets: SecretStore;

    /// The store that holds the user's old DM keys (`shaiyon_keys::KeyVault`).
    fn secrets(&self) -> Self::Secrets;

    /// The user's database. An app may open it anew each time or hand out one it keeps open. The
    /// database key may be made here, and must be kept for good before this returns.
    async fn open_store(&self, uid: &str) -> Result<Arc<ChatStore>, String>;

    /// Deletes the user's database, its key, and any key only this app knows of.
    async fn wipe_store(&self, uid: &str) -> Result<(), String>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn work_that_takes_too_long_is_given_up_on() {
        assert_eq!(timeout(Duration::from_secs(60), async { 7 }).await, Some(7));
        assert_eq!(timeout(Duration::from_millis(5), std::future::pending::<()>()).await, None);
    }
}
