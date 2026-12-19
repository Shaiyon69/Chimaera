use super::fake::{Dir, Fake, World};
use super::setup::{NEEDS_RECOVERY, Status, setup, status};
use super::store::ChatStore;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use shaiyon_keys::MemoryStore;
use shaiyon_ratchet::{Contact, RecoveryCode};
use std::sync::Arc;
use std::sync::atomic::Ordering;

/// One PC: its own data folder and keyring.
struct Pc {
    _dir: Dir,
    store: ChatStore,
}

fn pc(uid: &str) -> Pc {
    let dir = Dir::new();
    let store = ChatStore::open(&dir.0.join("chat.db"), uid, &MemoryStore::default()).unwrap();
    Pc { _dir: dir, store }
}

#[tokio::test]
async fn setup_publishes_a_signed_list_keys_and_a_recovery_backup() {
    let world = Arc::new(World::default());
    let server = Fake::new("ana", &world);
    let ana = pc("ana");

    let code = setup(&server, &ana.store, "ana", "Desktop PC", vec!["{\"old\":1}".into()]).await.unwrap();

    let list = world.lists.lock().unwrap()["ana"].clone();
    let review = Contact::review(None, "ana", &list).unwrap();
    assert_eq!(list.version, 1);
    let status = status(&server, &ana.store, "ana").await.unwrap();
    assert_eq!(status, Status { registered: true, device_id: Some(review.devices[0].id().into()), needs_recovery: false });
    let keys = &world.keys.lock().unwrap()[review.devices[0].id()];
    assert_eq!(keys.iter().filter(|k| !k.fallback).count(), 50);
    assert_eq!(keys.iter().filter(|k| k.fallback).count(), 1);

    let sealed = STANDARD.decode(&world.recovery.lock().unwrap()["ana"]).unwrap();
    let secrets = RecoveryCode::parse(&code).unwrap().open("ana", &sealed).unwrap();
    assert_eq!(secrets.account_key.public(), list.account_key);
    assert_eq!(secrets.old_keys, ["{\"old\":1}"]);
}

#[tokio::test]
async fn setup_twice_is_refused() {
    let world = Arc::new(World::default());
    let server = Fake::new("ana", &world);
    let ana = pc("ana");
    setup(&server, &ana.store, "ana", "PC", vec![]).await.unwrap();
    assert!(setup(&server, &ana.store, "ana", "PC", vec![]).await.is_err());
    assert_eq!(world.lists.lock().unwrap()["ana"].version, 1);
}

#[tokio::test]
async fn a_second_pc_is_sent_to_recovery() {
    let world = Arc::new(World::default());
    let server = Fake::new("ana", &world);
    setup(&server, &pc("ana").store, "ana", "PC", vec![]).await.unwrap();

    let laptop = pc("ana");
    assert!(status(&server, &laptop.store, "ana").await.unwrap().needs_recovery);
    assert_eq!(setup(&server, &laptop.store, "ana", "Laptop", vec![]).await.unwrap_err(), NEEDS_RECOVERY);
    assert_eq!(world.lists.lock().unwrap()["ana"].devices.len(), 1);
}

#[tokio::test]
async fn a_setup_cut_short_resumes_with_the_same_keys() {
    let world = Arc::new(World::default());
    let server = Fake::new("ana", &world);
    let ana = pc("ana");
    world.fail_next_upload.store(true, Ordering::SeqCst);
    assert!(setup(&server, &ana.store, "ana", "PC", vec![]).await.is_err());
    let first = world.lists.lock().unwrap()["ana"].clone();
    assert!(!status(&server, &ana.store, "ana").await.unwrap().needs_recovery);

    let code = setup(&server, &ana.store, "ana", "PC", vec![]).await.unwrap();
    let list = world.lists.lock().unwrap()["ana"].clone();
    assert_eq!((list.version, list.account_key, list.devices.clone()), (1, first.account_key, first.devices));
    assert!(RecoveryCode::parse(&code).is_ok());
}
