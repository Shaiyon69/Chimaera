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

mod restore {
    use super::*;
    use crate::restore::{DeviceInfo, ONLY_DEVICE, WRONG_CODE, devices, housekeeping, remove_device, remove_self, restore, was_removed};
    use crate::setup::load_device;
    use shaiyon_keys::{E2eeKeys, KeyVault};
    use shaiyon_ratchet::{Context, Device};
    use std::collections::HashMap;

    async fn first_pc(world: &Arc<World>, old_keys: Vec<String>) -> (Pc, String) {
        let ana = pc("ana");
        let code = setup(&Fake::new("ana", world), &ana.store, "ana", "Desktop", old_keys).await.unwrap();
        (ana, code)
    }

    #[tokio::test]
    async fn a_wiped_pc_restores_and_reads_a_message_sent_after() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let old = shaiyon_crypto::generate_keypair();
        let legacy = shaiyon_crypto::generate_keypair();
        let (_desktop, code) = first_pc(&world, vec![serde_json::to_string(&old).unwrap(), serde_json::to_string(&legacy).unwrap()]).await;

        let laptop = pc("ana");
        let vault = KeyVault::new(MemoryStore::default());
        restore(&server, &laptop.store, &vault, "ana", &code.to_lowercase(), "Laptop").await.unwrap();

        let list = world.lists.lock().unwrap()["ana"].clone();
        assert_eq!((list.version, list.devices.len()), (2, 2));
        assert!(status(&server, &laptop.store, "ana").await.unwrap().registered);
        assert_eq!(vault.load("ana").unwrap(), E2eeKeys { public: Some(old.public()), private: Some(old), legacy: vec![legacy] });

        // Someone else writes to the restored device with one of the keys it uploaded.
        let me = load_device(&laptop.store).unwrap().unwrap();
        let target = Contact::review(None, "ana", &list).unwrap().devices.into_iter().find(|d| d.id() == me.public().id).unwrap();
        let key = world.keys.lock().unwrap()[target.id()].iter().find(|k| !k.fallback).unwrap().clone();
        let mut bob = Device::new("bob", "bob-pc");
        let bob_list = shaiyon_ratchet::AccountKey::new().sign_devices("bob", 1, vec![bob.public()]);
        let bob_device = Contact::review(None, "bob", &bob_list).unwrap().devices.remove(0);
        let context = Context { room: "room", message: "m1" };
        let envelopes = bob.encrypt(std::slice::from_ref(&target), &HashMap::from([(target.id().to_string(), key)]), context, b"hi").unwrap();

        let mut me = load_device(&laptop.store).unwrap().unwrap();
        assert_eq!(me.decrypt(&bob_device, Context { room: "room", message: "m1" }, &envelopes[0]).unwrap(), b"hi");
    }

    #[tokio::test]
    async fn a_new_code_restores_and_the_old_one_stops_working() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (desktop, old) = first_pc(&world, vec![]).await;
        let new = crate::setup::new_code(&server, &desktop.store, "ana", vec![]).await.unwrap();
        assert_ne!(new, old);

        let laptop = pc("ana");
        let vault = KeyVault::new(MemoryStore::default());
        assert_eq!(restore(&server, &laptop.store, &vault, "ana", &old, "Laptop").await.unwrap_err(), WRONG_CODE);
        restore(&server, &laptop.store, &vault, "ana", &new, "Laptop").await.unwrap();
        assert_eq!(world.lists.lock().unwrap()["ana"].devices.len(), 2);

        let fresh = pc("ana");
        assert!(crate::setup::new_code(&server, &fresh.store, "ana", vec![]).await.is_err());
    }

    #[tokio::test]
    async fn a_wrong_code_changes_nothing() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        first_pc(&world, vec![]).await;
        let other = RecoveryCode::new().unwrap().to_string();

        let laptop = pc("ana");
        let vault = KeyVault::new(MemoryStore::default());
        for code in [other.as_str(), "not a code"] {
            assert_eq!(restore(&server, &laptop.store, &vault, "ana", code, "Laptop").await.unwrap_err(), WRONG_CODE);
        }
        assert_eq!(world.lists.lock().unwrap()["ana"].version, 1);
        assert_eq!(world.devices.lock().unwrap().len(), 1);
        assert!(laptop.store.get("self", "account").unwrap().is_none());
    }

    #[tokio::test]
    async fn restore_keeps_a_vault_that_has_a_key() {
        let world = Arc::new(World::default());
        let old = shaiyon_crypto::generate_keypair();
        let (_desktop, code) = first_pc(&world, vec![serde_json::to_string(&old).unwrap()]).await;

        let vault = KeyVault::new(MemoryStore::default());
        let newer = E2eeKeys { public: None, private: Some(shaiyon_crypto::generate_keypair()), legacy: vec![] };
        vault.save("ana", &newer).unwrap();
        restore(&Fake::new("ana", &world), &pc("ana").store, &vault, "ana", &code, "Laptop").await.unwrap();
        assert_eq!(vault.load("ana").unwrap(), newer);
    }

    #[tokio::test]
    async fn restore_retries_once_when_another_device_published_first() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (_desktop, code) = first_pc(&world, vec![]).await;
        world.stale_next_publish.store(true, Ordering::SeqCst);

        restore(&server, &pc("ana").store, &KeyVault::new(MemoryStore::default()), "ana", &code, "Laptop").await.unwrap();
        assert_eq!(world.lists.lock().unwrap()["ana"].devices.len(), 2);
    }

    #[tokio::test]
    async fn devices_lists_names_and_removal_publishes_a_new_list() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (desktop, code) = first_pc(&world, vec![]).await;
        let laptop = pc("ana");
        restore(&server, &laptop.store, &KeyVault::new(MemoryStore::default()), "ana", &code, "Laptop").await.unwrap();

        let mut seen = devices(&server, &desktop.store, "ana").await.unwrap();
        seen.sort_by(|a, b| a.name.cmp(&b.name));
        let laptop_id = load_device(&laptop.store).unwrap().unwrap().public().id;
        let desktop_id = load_device(&desktop.store).unwrap().unwrap().public().id;
        assert_eq!(
            seen,
            [
                DeviceInfo { id: desktop_id.clone(), name: "Desktop".into(), current: true, browser: false },
                DeviceInfo { id: laptop_id.clone(), name: "Laptop".into(), current: false, browser: false },
            ]
        );

        assert!(remove_device(&server, &desktop.store, "ana", &desktop_id).await.is_err());
        remove_device(&server, &desktop.store, "ana", &laptop_id).await.unwrap();
        let list = world.lists.lock().unwrap()["ana"].clone();
        assert_eq!((list.version, list.devices.len()), (3, 1));
        assert!(!world.devices.lock().unwrap().iter().any(|d| d.1 == laptop_id));
        assert!(remove_device(&server, &desktop.store, "ana", &laptop_id).await.is_err());
    }

    async fn join(world: &Arc<World>, code: &str, name: &str) -> Result<Pc, String> {
        let joined = pc("ana");
        restore(&Fake::new("ana", world), &joined.store, &KeyVault::new(MemoryStore::default()), "ana", code, name).await.map(|()| joined)
    }

    fn id(pc: &Pc) -> String {
        load_device(&pc.store).unwrap().unwrap().public().id
    }

    /// Makes a joined device a browser that was last used this many days ago.
    fn browser(world: &World, pc: &Pc, idle_days: i64) {
        world.browsers.lock().unwrap().insert(id(pc), idle_days);
    }

    /// Ids on the signed list, sorted.
    fn listed(world: &World) -> Vec<String> {
        let mut ids: Vec<_> = world.lists.lock().unwrap()["ana"].devices.iter().map(|d| d.id.clone()).collect();
        ids.sort();
        ids
    }

    fn ids(pcs: &[&Pc]) -> Vec<String> {
        let mut ids: Vec<_> = pcs.iter().map(|p| id(p)).collect();
        ids.sort();
        ids
    }

    #[tokio::test]
    async fn a_device_removes_itself_but_never_the_only_one() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (desktop, code) = first_pc(&world, vec![]).await;
        assert_eq!(remove_self(&server, &desktop.store, "ana").await.unwrap_err(), ONLY_DEVICE);
        assert_eq!(listed(&world), ids(&[&desktop]));

        let web = join(&world, &code, "Firefox on Windows").await.unwrap();
        remove_self(&server, &web.store, "ana").await.unwrap();
        assert_eq!(listed(&world), ids(&[&desktop]));
        assert_eq!(world.devices.lock().unwrap().len(), 1);

        // A second try, after a lost reply, is fine.
        remove_self(&server, &web.store, "ana").await.unwrap();
        assert_eq!(world.lists.lock().unwrap()["ana"].version, 3);
    }

    #[tokio::test]
    async fn the_device_list_says_which_are_browsers() {
        let world = Arc::new(World::default());
        let (desktop, code) = first_pc(&world, vec![]).await;
        let web = join(&world, &code, "Firefox on Windows").await.unwrap();
        browser(&world, &web, 0);
        for d in devices(&Fake::new("ana", &world), &desktop.store, "ana").await.unwrap() {
            assert_eq!(d.browser, d.id == id(&web));
        }
    }

    #[tokio::test]
    async fn opening_chat_reports_use_once_a_day_and_drops_only_stale_browsers() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (desktop, code) = first_pc(&world, vec![]).await;
        let app = join(&world, &code, "Laptop").await.unwrap();
        let fresh = join(&world, &code, "Fresh").await.unwrap();
        let stale = join(&world, &code, "Stale").await.unwrap();
        browser(&world, &fresh, 59);
        browser(&world, &stale, 60);

        housekeeping(&server, &desktop.store, "ana").await.unwrap();
        assert_eq!(listed(&world), ids(&[&desktop, &app, &fresh]));
        assert!(was_removed(&server, &stale.store, "ana").await.unwrap());

        browser(&world, &fresh, 60);
        housekeeping(&server, &desktop.store, "ana").await.unwrap();
        assert_eq!(*world.uses.lock().unwrap(), [id(&desktop)]);
        assert_eq!(listed(&world).len(), 3);
    }

    #[tokio::test]
    async fn a_browser_opened_after_a_long_time_keeps_itself() {
        let world = Arc::new(World::default());
        let (web, code) = first_pc(&world, vec![]).await;
        let other = join(&world, &code, "Other").await.unwrap();
        browser(&world, &web, 90);
        browser(&world, &other, 80);
        housekeeping(&Fake::new("ana", &world), &web.store, "ana").await.unwrap();
        assert_eq!(listed(&world), ids(&[&web]));
    }

    #[tokio::test]
    async fn a_browser_joins_a_full_account_by_dropping_stale_ones() {
        let world = Arc::new(World::default());
        let (desktop, code) = first_pc(&world, vec![]).await;
        let mut others = Vec::new();
        for n in 1..20 {
            others.push(join(&world, &code, &format!("Device {n}")).await.unwrap());
        }
        assert_eq!(join(&world, &code, "One too many").await.err().unwrap(), "P0001: too many devices");

        browser(&world, &others[3], 61);
        browser(&world, &others[4], 200);
        join(&world, &code, "Safari on iPhone").await.unwrap();
        let now = listed(&world);
        assert_eq!(now.len(), 19);
        assert!(now.contains(&id(&desktop)) && !now.contains(&id(&others[3])) && !now.contains(&id(&others[4])));
    }

    #[tokio::test]
    async fn joining_keeps_the_browser_used_last_when_all_are_stale() {
        let world = Arc::new(World::default());
        let (oldest, code) = first_pc(&world, vec![]).await;
        let newer = join(&world, &code, "Newer").await.unwrap();
        browser(&world, &oldest, 100);
        browser(&world, &newer, 70);
        let joined = join(&world, &code, "New").await.unwrap();
        assert_eq!(listed(&world), ids(&[&newer, &joined]));
    }

    #[tokio::test]
    async fn a_device_knows_it_was_removed_only_from_a_newer_signed_list() {
        let world = Arc::new(World::default());
        let server = Fake::new("ana", &world);
        let (desktop, code) = first_pc(&world, vec![]).await;
        let before = world.lists.lock().unwrap()["ana"].clone();
        let web = join(&world, &code, "Firefox on Windows").await.unwrap();
        let with_web = world.lists.lock().unwrap()["ana"].clone();
        let show = |list: &shaiyon_ratchet::DeviceList| drop(world.lists.lock().unwrap().insert("ana".into(), list.clone()));
        assert!(!was_removed(&server, &web.store, "ana").await.unwrap());

        // The list from before it joined.
        show(&before);
        assert!(was_removed(&server, &web.store, "ana").await.is_err());
        // Another device signed this version at the moment the browser joined.
        let account: shaiyon_ratchet::AccountKey = crate::setup::load(&desktop.store, "self", "account").unwrap().unwrap();
        show(&account.sign_devices("ana", with_web.version, before.devices.clone()));
        assert!(!was_removed(&server, &web.store, "ana").await.unwrap());
        // A list signed by another key, and one changed after signing.
        show(&shaiyon_ratchet::AccountKey::new().sign_devices("ana", 9, before.devices.clone()));
        assert!(was_removed(&server, &web.store, "ana").await.is_err());
        let mut forged = with_web.clone();
        forged.version = 9;
        forged.devices = before.devices.clone();
        show(&forged);
        assert!(was_removed(&server, &web.store, "ana").await.is_err());
        // No list, and no answer.
        world.lists.lock().unwrap().remove("ana");
        assert!(!was_removed(&server, &web.store, "ana").await.unwrap());
        show(&with_web);
        world.offline.store(true, Ordering::SeqCst);
        assert!(was_removed(&server, &web.store, "ana").await.is_err());
        world.offline.store(false, Ordering::SeqCst);

        remove_device(&server, &desktop.store, "ana", &id(&web)).await.unwrap();
        // Looking at the device list first must not hide the removal.
        devices(&server, &web.store, "ana").await.unwrap();
        assert!(was_removed(&server, &web.store, "ana").await.unwrap());
    }
}

mod send {
    use super::*;
    use crate::body::{Body, CallRecord, Extras};
    use crate::history::{self, Message};
    use crate::restore::restore;
    use crate::send::{KEY_CHANGED, Sent, send};
    use crate::setup::{load, load_device, save, save_device};
    use shaiyon_keys::KeyVault;
    use shaiyon_ratchet::{AccountKey, BackupKey, Content, Context};

    /// Ana on a desktop and a laptop, Bob on one PC, in one DM.
    pub(super) async fn people(world: &Arc<World>) -> (Pc, Pc, Pc) {
        let desktop = pc("ana");
        let code = setup(&Fake::new("ana", world), &desktop.store, "ana", "Desktop", vec![]).await.unwrap();
        let laptop = pc("ana");
        restore(&Fake::new("ana", world), &laptop.store, &KeyVault::new(MemoryStore::default()), "ana", &code, "Laptop").await.unwrap();
        let bob = pc("bob");
        setup(&Fake::new("bob", world), &bob.store, "bob", "PC", vec![]).await.unwrap();
        world.rooms.lock().unwrap().insert("r1".into(), vec!["ana".into(), "bob".into()]);
        (desktop, laptop, bob)
    }

    pub(super) fn text(text: &str) -> Content {
        Content::Message { text: text.into(), reply_to: None, files: vec![], spoiler: false }
    }

    /// Takes this PC's mail and decrypts it, as a receiving device would.
    pub(super) fn read(world: &World, pc: &Pc) -> Vec<(String, Content)> {
        let mut device = load_device(&pc.store).unwrap().unwrap();
        let me = device.public().id;
        let mail: Vec<_> = {
            let mut all = world.mail.lock().unwrap();
            let (mine, rest) = std::mem::take(&mut *all).into_iter().partition(|m| m.envelope.to_device == me);
            *all = rest;
            mine
        };
        let out = mail
            .iter()
            .map(|m| {
                let list = world.lists.lock().unwrap()[&m.from_user].clone();
                let from = Contact::review(None, &m.from_user, &list).unwrap().devices.into_iter().find(|d| d.id() == m.from_device).unwrap();
                let plain = device.decrypt(&from, Context { room: &m.room, message: &m.message }, &m.envelope).unwrap();
                (m.message.clone(), Content::from_bytes(&plain).unwrap())
            })
            .collect();
        save_device(&pc.store, &device).unwrap();
        out
    }

    #[tokio::test]
    async fn a_message_reaches_every_other_device_of_both_people() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob) = people(&world).await;

        let sent = send(&Fake::new("ana", &world), &desktop.store, "ana", "r1", text("hi bob")).await.unwrap();
        assert!(!sent.key_changed);
        assert_eq!(world.mail.lock().unwrap().len(), 2);
        assert_eq!(read(&world, &bob), [(sent.message_id.clone(), text("hi bob"))]);
        assert_eq!(read(&world, &laptop), [(sent.message_id.clone(), text("hi bob"))]);
        assert_eq!(*world.messages.lock().unwrap(), std::slice::from_ref(&sent.message_id));

        let stored = history::get(&desktop.store, "r1", &sent.message_id).unwrap().unwrap();
        assert_eq!((stored.from_user.as_str(), stored.text.as_str()), ("ana", "hi bob"));
        let (user, message, room, body) = world.backups.lock().unwrap()[0].clone();
        let key: BackupKey = load(&laptop.store, "self", "backup").unwrap().unwrap();
        assert_eq!((user.as_str(), room.as_str()), ("ana", "r1"));
        let backed: serde_json::Value = serde_json::from_slice(&key.open(&room, &message, &STANDARD.decode(body).unwrap()).unwrap()).unwrap();
        assert_eq!((&backed["from"], &backed["at"], &backed["content"]), (&"ana".into(), &stored.at.into(), &serde_json::to_value(text("hi bob")).unwrap()));

        // A reply, on the sessions Bob now has with both of Ana's devices.
        let reply = send(&Fake::new("bob", &world), &bob.store, "bob", "r1", text("hi ana")).await.unwrap();
        assert_eq!(read(&world, &desktop), [(reply.message_id.clone(), text("hi ana"))]);
        assert_eq!(read(&world, &laptop), [(reply.message_id, text("hi ana"))]);
    }

    #[tokio::test]
    async fn edits_and_reactions_go_out_without_a_message_row_and_update_history() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let first = send(&ana, &desktop.store, "ana", "r1", text("helo")).await.unwrap();
        let edit = Content::Edit { target: first.message_id.clone(), text: "hello".into() };
        send(&ana, &desktop.store, "ana", "r1", edit.clone()).await.unwrap();
        let react = Content::Reaction { target: first.message_id.clone(), emoji: "👍".into(), remove: false };
        send(&ana, &desktop.store, "ana", "r1", react.clone()).await.unwrap();

        assert_eq!(world.messages.lock().unwrap().len(), 1);
        let got: Vec<Content> = read(&world, &bob).into_iter().map(|(_, c)| c).collect();
        assert_eq!(got, [text("helo"), edit, react]);
        let Message { text, edited, reactions, .. } = history::get(&desktop.store, "r1", &first.message_id).unwrap().unwrap();
        assert_eq!((text.as_str(), edited, reactions["👍"].clone()), ("hello", true, vec!["ana".to_string()]));
    }

    #[tokio::test]
    async fn a_call_lands_in_both_histories_at_its_own_time_without_a_message_row() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let call = CallRecord { video: true, seconds: Some(65), at: 1000 };
        let body = Body { content: text("Video call, 1:05"), extras: Extras { call: Some(call.clone()), ..Default::default() } };
        let id = uuid::Uuid::new_v4().to_string();
        crate::send::send_as(&ana, &desktop.store, "ana", "r1", id.clone(), body).await.unwrap();
        crate::receive::sync(&Fake::new("bob", &world), &bob.store).await.unwrap();

        assert_eq!(world.messages.lock().unwrap().len(), 0);
        for pc in [&desktop, &bob] {
            let line = history::get(&pc.store, "r1", &id).unwrap().unwrap();
            assert_eq!((line.at, line.call), (1000, Some(call.clone())));
        }

        // A made-up time must not break the history page.
        let body = Body { content: text("Call"), extras: Extras { call: Some(CallRecord { at: i64::MIN, ..call }), ..Default::default() } };
        history::apply(&bob.store, "r1", "bad", "ana", 5, &body).unwrap();
        assert_eq!(history::get(&bob.store, "r1", "bad").unwrap().unwrap().at, 0);
    }

    #[tokio::test]
    async fn a_forward_is_marked_on_both_sides_and_an_edit_keeps_the_mark() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let body = Body { content: text("https://a.b"), extras: Extras { forwarded: Some(true), ..Default::default() } };
        let id = uuid::Uuid::new_v4().to_string();
        crate::send::send_as(&ana, &desktop.store, "ana", "r1", id.clone(), body).await.unwrap();
        let own = send(&ana, &desktop.store, "ana", "r1", text("look")).await.unwrap().message_id;
        send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: id.clone(), text: "changed".into() }).await.unwrap();
        crate::receive::sync(&Fake::new("bob", &world), &bob.store).await.unwrap();

        for pc in [&desktop, &bob] {
            let forwarded = |id: &str| history::get(&pc.store, "r1", id).unwrap().unwrap().forwarded;
            assert_eq!((forwarded(&id), forwarded(&own)), (true, false));
        }
    }

    #[tokio::test]
    async fn anyone_pins_and_unpins_a_message_for_the_whole_chat() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let first = send(&ana, &desktop.store, "ana", "r1", text("the plan")).await.unwrap().message_id;
        send(&ana, &desktop.store, "ana", "r1", text("chatter")).await.unwrap();
        crate::receive::sync(&bob_server, &bob.store).await.unwrap();

        let pin = |remove| Body {
            content: Content::Reaction { target: first.clone(), emoji: "📌".into(), remove },
            extras: Extras { pin: Some(true), ..Default::default() },
        };
        let pinned = |pc: &Pc| history::collection(&pc.store, "r1", |m| m.pinned).unwrap().into_iter().map(|m| (m.id, m.reactions.len())).collect::<Vec<_>>();
        crate::send::send_as(&bob_server, &bob.store, "bob", "r1", uuid::Uuid::new_v4().to_string(), pin(false)).await.unwrap();
        crate::receive::sync(&ana, &desktop.store).await.unwrap();
        // A pin is not a reaction.
        assert_eq!((pinned(&desktop), pinned(&bob)), (vec![(first.clone(), 0)], vec![(first.clone(), 0)]));

        crate::send::send_as(&ana, &desktop.store, "ana", "r1", uuid::Uuid::new_v4().to_string(), pin(true)).await.unwrap();
        crate::receive::sync(&bob_server, &bob.store).await.unwrap();
        assert_eq!((pinned(&desktop), pinned(&bob)), (vec![], vec![]));
    }

    #[tokio::test]
    async fn a_stale_list_is_read_again_once() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);

        world.stale_sends.store(1, Ordering::SeqCst);
        let sent = send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap();
        assert_eq!(read(&world, &bob), [(sent.message_id, text("one"))]);
        world.mail.lock().unwrap().clear();

        world.stale_sends.store(2, Ordering::SeqCst);
        assert!(send(&ana, &desktop.store, "ana", "r1", text("two")).await.unwrap_err().starts_with("PT409"));
        assert!(world.mail.lock().unwrap().is_empty());
    }

    /// Bob's account key is swapped, as a hostile server would.
    pub(super) fn swap_bob_key(world: &World) {
        let mut lists = world.lists.lock().unwrap();
        let old = lists["bob"].clone();
        lists.insert("bob".into(), AccountKey::new().sign_devices("bob", old.version + 1, old.devices));
    }

    #[tokio::test]
    async fn a_verified_key_change_refuses_to_send() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap();
        let mut bob: Contact = load(&desktop.store, "contact", "bob").unwrap().unwrap();
        bob.verified = true;
        save(&desktop.store, "contact", "bob", &bob).unwrap();
        world.mail.lock().unwrap().clear();

        swap_bob_key(&world);
        assert_eq!(send(&ana, &desktop.store, "ana", "r1", text("two")).await.unwrap_err(), KEY_CHANGED);
        assert!(world.mail.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_unverified_key_change_sends_and_flags_the_chat() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap();

        swap_bob_key(&world);
        let Sent { key_changed, .. } = send(&ana, &desktop.store, "ana", "r1", text("two")).await.unwrap();
        assert!(key_changed);
        assert!(send(&ana, &desktop.store, "ana", "r1", text("three")).await.unwrap().key_changed);
    }
}

mod receive {
    use super::send::{people, text};
    use super::*;
    use crate::history::{self, Message, page};
    use crate::receive::sync;
    use crate::send::send;
    use crate::setup::{load, save};
    use shaiyon_ratchet::{AccountKey, Content};

    fn texts(pc: &Pc) -> Vec<String> {
        page(&pc.store, "r1", None, 50).unwrap().into_iter().map(|m| m.text).collect()
    }

    #[tokio::test]
    async fn mail_read_out_of_order_lands_in_history_and_leaves_the_server() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        for t in ["one", "two", "three"] {
            send(&ana, &desktop.store, "ana", "r1", text(t)).await.unwrap();
        }
        // The server hands the mail over newest first.
        for (i, m) in world.mail.lock().unwrap().iter_mut().rev().enumerate() {
            m.id = i as i64 + 1;
        }

        assert_eq!(sync(&Fake::new("bob", &world), &bob.store).await.unwrap(), ["r1"]);
        assert_eq!(texts(&bob), ["three", "two", "one"]);
        sync(&Fake::new("ana", &world), &laptop.store).await.unwrap();
        assert_eq!(texts(&laptop).len(), 3);
        assert!(world.mail.lock().unwrap().is_empty());
        assert!(sync(&Fake::new("bob", &world), &bob.store).await.unwrap().is_empty());

        let older = page(&bob.store, "r1", None, 2).unwrap();
        assert_eq!(older.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["two", "one"]);
        assert_eq!(texts_before(&bob, older[0].at), ["three"]);

        // Bob answers on the sessions the read started.
        send(&Fake::new("bob", &world), &bob.store, "bob", "r1", text("hey")).await.unwrap();
        sync(&ana, &desktop.store).await.unwrap();
        assert_eq!(texts(&desktop).last().unwrap(), "hey");
    }

    fn texts_before(pc: &Pc, at: i64) -> Vec<String> {
        page(&pc.store, "r1", Some((at, "")), 50).unwrap().into_iter().map(|m| m.text).collect()
    }

    #[tokio::test]
    async fn a_damaged_envelope_is_asked_for_once_and_resent() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let sent = send(&ana, &desktop.store, "ana", "r1", text("hi")).await.unwrap();
        for m in world.mail.lock().unwrap().iter_mut().filter(|m| m.envelope.to_user == "bob") {
            let mut body = m.envelope.body.clone().into_bytes();
            let i = body.len() / 2;
            body[i] = if body[i] == b'A' { b'B' } else { b'A' };
            m.envelope.body = String::from_utf8(body).unwrap();
        }

        assert_eq!(sync(&bob_server, &bob.store).await.unwrap(), ["r1"]);
        let held = page(&bob.store, "r1", None, 50).unwrap();
        assert_eq!((held.len(), held[0].failed, held[0].id.as_str()), (1, true, sent.message_id.as_str()));
        let asks = |world: &World| world.mail.lock().unwrap().iter().filter(|m| m.envelope.kind == 2).count();
        assert_eq!(asks(&world), 1);

        sync(&ana, &desktop.store).await.unwrap();
        assert_eq!(asks(&world), 0);
        sync(&bob_server, &bob.store).await.unwrap();
        let Message { text, failed, .. } = history::get(&bob.store, "r1", &sent.message_id).unwrap().unwrap();
        assert_eq!((text.as_str(), failed), ("hi", false));
        // Answered once: a repeated request gets nothing.
        assert!(world.mail.lock().unwrap().iter().all(|m| m.envelope.to_user != "bob"));
    }

    #[tokio::test]
    async fn edits_and_reactions_update_both_sides() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let first = send(&ana, &desktop.store, "ana", "r1", text("helo")).await.unwrap().message_id;
        send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: first.clone(), text: "hello".into() }).await.unwrap();
        send(&ana, &desktop.store, "ana", "r1", Content::Reaction { target: first.clone(), emoji: "👍".into(), remove: false }).await.unwrap();
        sync(&bob_server, &bob.store).await.unwrap();
        send(&bob_server, &bob.store, "bob", "r1", Content::Reaction { target: first.clone(), emoji: "🎉".into(), remove: false }).await.unwrap();
        sync(&ana, &desktop.store).await.unwrap();

        for pc in [&bob, &desktop] {
            let m = history::get(&pc.store, "r1", &first).unwrap().unwrap();
            assert_eq!((m.text.as_str(), m.edited), ("hello", true));
            assert_eq!((m.reactions["👍"].clone(), m.reactions["🎉"].clone()), (vec!["ana".to_string()], vec!["bob".to_string()]));
        }
        assert_eq!(texts(&bob), ["hello"]);
    }

    #[tokio::test]
    async fn a_verified_senders_new_key_leaves_the_mail_unread() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap();
        sync(&bob_server, &bob.store).await.unwrap();
        let mut contact: Contact = load(&bob.store, "contact", "ana").unwrap().unwrap();
        contact.verified = true;
        save(&bob.store, "contact", "ana", &contact).unwrap();
        send(&ana, &desktop.store, "ana", "r1", text("two")).await.unwrap();
        {
            let mut lists = world.lists.lock().unwrap();
            let old = lists["ana"].clone();
            lists.insert("ana".into(), AccountKey::new().sign_devices("ana", old.version + 1, old.devices));
        }

        assert!(sync(&bob_server, &bob.store).await.unwrap().is_empty());
        assert_eq!(texts(&bob), ["one"]);
        assert!(world.mail.lock().unwrap().iter().any(|m| m.envelope.to_user == "bob"));
    }

    #[tokio::test]
    async fn sync_tops_up_one_time_keys_below_half() {
        let world = Arc::new(World::default());
        let (_desktop, _laptop, bob) = people(&world).await;
        let id = crate::setup::load_device(&bob.store).unwrap().unwrap().public().id;
        let count = |world: &World| world.keys.lock().unwrap()[&id].iter().filter(|k| !k.fallback).count();
        world.keys.lock().unwrap().get_mut(&id).unwrap().drain(..30);
        sync(&Fake::new("bob", &world), &bob.store).await.unwrap();
        assert_eq!(count(&world), 70);
        // At or above half, nothing is uploaded.
        sync(&Fake::new("bob", &world), &bob.store).await.unwrap();
        assert_eq!(count(&world), 70);
    }
}

mod backup {
    use super::send::{people, text};
    use super::*;
    use crate::history::{backfill, page, prefill, ready_page};
    use crate::receive::sync;
    use crate::send::send;
    use crate::setup::{load, save};
    use shaiyon_ratchet::{BackupKey, Content};

    fn history(pc: &Pc) -> Vec<(String, String, bool, Vec<String>)> {
        let all = page(&pc.store, "r1", None, 50).unwrap();
        all.into_iter().map(|m| (m.from_user, m.text, m.edited, m.reactions.into_keys().collect())).collect()
    }

    #[tokio::test]
    async fn a_restored_pc_gets_both_sides_of_the_chat_from_the_backup() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let one = send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap().message_id;
        sync(&bob_server, &bob.store).await.unwrap();
        send(&bob_server, &bob.store, "bob", "r1", text("two")).await.unwrap();
        send(&bob_server, &bob.store, "bob", "r1", Content::Reaction { target: one.clone(), emoji: "👍".into(), remove: false }).await.unwrap();
        send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: one.clone(), text: "uno".into() }).await.unwrap();
        send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: one, text: "eins".into() }).await.unwrap();
        sync(&ana, &desktop.store).await.unwrap();
        let want = vec![("ana".into(), "eins".into(), true, vec!["👍".into()]), ("bob".into(), "two".into(), false, vec![])];
        assert_eq!(history(&desktop), want);

        // A wiped PC holds only the backup key the recovery code gives back.
        let wiped = pc("ana");
        let key: BackupKey = load(&desktop.store, "self", "backup").unwrap().unwrap();
        save(&wiped.store, "self", "backup", &key).unwrap();
        backfill(&ana, &wiped.store, "r1").await.unwrap();
        assert_eq!(history(&wiped), want);

        // A PC that read everything live gains nothing twice, and no old edit is replayed.
        sync(&ana, &laptop.store).await.unwrap();
        backfill(&ana, &laptop.store, "r1").await.unwrap();
        assert_eq!(history(&laptop), want);
        // One row per message and person: the laptop's copies of rows Ana has are not added again.
        let rows = |user: &str| world.backups.lock().unwrap().iter().filter(|b| b.0 == user).count();
        assert_eq!((rows("ana"), rows("bob")), (5, 3));
    }

    #[tokio::test]
    async fn a_backup_upload_that_fails_is_tried_again_on_the_next_sync() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let bob_server = Fake::new("bob", &world);
        send(&Fake::new("ana", &world), &desktop.store, "ana", "r1", text("hi")).await.unwrap();
        // Bob counts as outside the room for one sync, so the upload is refused.
        world.rooms.lock().unwrap().insert("r1".into(), vec!["ana".into()]);
        assert_eq!(sync(&bob_server, &bob.store).await.unwrap(), ["r1"]);
        assert!(!bob.store.list("backup_due").unwrap().is_empty());
        assert_eq!(history(&bob).len(), 1);
        world.rooms.lock().unwrap().insert("r1".into(), vec!["ana".into(), "bob".into()]);
        sync(&bob_server, &bob.store).await.unwrap();
        assert!(world.backups.lock().unwrap().iter().any(|b| b.0 == "bob"));
        assert!(bob.store.list("backup_due").unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_room_is_filled_in_ahead_only_once_this_pc_is_set_up() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap();
        let wiped = pc("ana");
        let key: BackupKey = load(&desktop.store, "self", "backup").unwrap().unwrap();
        // A setup that stopped half way left another key; it must not mark the room as filled in.
        save(&wiped.store, "self", "backup", &BackupKey::new().unwrap()).unwrap();
        prefill(&ana, &wiped.store, "r1").await.unwrap();
        save(&wiped.store, "self", "backup", &key).unwrap();
        wiped.store.put("self", "done", b"1").unwrap();
        prefill(&ana, &wiped.store, "r1").await.unwrap();
        assert_eq!(ready_page(&wiped.store, "r1", None, 50, false).unwrap().map(|page| page.len()), Some(1));
    }

    #[tokio::test]
    async fn a_page_is_ready_once_the_room_is_copied_and_filled_in() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let ready = |limit, old_keys| ready_page(&desktop.store, "r1", None, limit, old_keys).unwrap().map(|page| page.len());
        for words in ["one", "two"] {
            send(&ana, &desktop.store, "ana", "r1", text(words)).await.unwrap();
        }
        // A full page needs no backup; a short one may be missing older messages.
        assert_eq!((ready(2, false), ready(50, false)), (Some(2), None));
        backfill(&ana, &desktop.store, "r1").await.unwrap();
        assert_eq!((ready(50, false), ready(50, true)), (Some(2), None));
        desktop.store.put("imported", "r1", b"1").unwrap();
        assert_eq!(ready(50, true), Some(2));
    }
}

mod peer {
    use super::send::{people, swap_bob_key, text};
    use super::*;
    use crate::peer::{NUMBER_CHANGED, Peer, accept_key, number, peer, unchanged, verify};
    use crate::send::{KEY_CHANGED, send};

    #[tokio::test]
    async fn peer_state_follows_the_key_notice_and_verification() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        assert_eq!(peer(&ana, &desktop.store, "carol").await.unwrap(), Peer::default());
        assert_eq!(peer(&ana, &desktop.store, "bob").await.unwrap(), Peer { ready: true, ..Peer::default() });

        // Both sides see the same number, and verifying needs the one on screen.
        let shown = number(&ana, &desktop.store, "ana", "bob").await.unwrap();
        assert_eq!(number(&Fake::new("bob", &world), &bob.store, "bob", "ana").await.unwrap(), shown);
        assert_eq!(verify(&ana, &desktop.store, "ana", "bob", Some("0")).await.unwrap_err(), NUMBER_CHANGED);
        verify(&ana, &desktop.store, "ana", "bob", Some(&shown)).await.unwrap();
        assert!(peer(&ana, &desktop.store, "bob").await.unwrap().verified);

        // A verified key changes: blocked until accepted, then unverified and free to send.
        swap_bob_key(&world);
        assert!(peer(&ana, &desktop.store, "bob").await.unwrap().blocked);
        assert_eq!(send(&ana, &desktop.store, "ana", "r1", text("hi")).await.unwrap_err(), KEY_CHANGED);
        assert_ne!(number(&ana, &desktop.store, "ana", "bob").await.unwrap(), shown);
        accept_key(&ana, &desktop.store, "bob").await.unwrap();
        assert_eq!(peer(&ana, &desktop.store, "bob").await.unwrap(), Peer { ready: true, ..Peer::default() });
        send(&ana, &desktop.store, "ana", "r1", text("hi")).await.unwrap();

        // An unverified change only flags the chat; verifying the new number clears it.
        swap_bob_key(&world);
        assert_eq!(peer(&ana, &desktop.store, "bob").await.unwrap(), Peer { ready: true, key_changed: true, ..Peer::default() });
        let new = number(&ana, &desktop.store, "ana", "bob").await.unwrap();
        verify(&ana, &desktop.store, "ana", "bob", Some(&new)).await.unwrap();
        assert_eq!(peer(&ana, &desktop.store, "bob").await.unwrap(), Peer { ready: true, verified: true, ..Peer::default() });
        verify(&ana, &desktop.store, "ana", "bob", None).await.unwrap();
        assert!(!peer(&ana, &desktop.store, "bob").await.unwrap().verified);
    }

    /// The answer given without the chat lock may never save or hide a change.
    #[tokio::test]
    async fn an_unchanged_peer_is_answered_without_saving() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        assert_eq!(unchanged(&ana, &desktop.store, "carol").await.unwrap(), Some(Peer::default()));
        // Never seen: the key has to be remembered first.
        desktop.store.delete("contact", "bob").unwrap();
        assert_eq!(unchanged(&ana, &desktop.store, "bob").await.unwrap(), None);
        assert!(desktop.store.get("contact", "bob").unwrap().is_none());
        let known = peer(&ana, &desktop.store, "bob").await.unwrap();
        assert_eq!(unchanged(&ana, &desktop.store, "bob").await.unwrap(), Some(known));

        swap_bob_key(&world);
        assert_eq!(unchanged(&ana, &desktop.store, "bob").await.unwrap(), None);
        // Once saved, the notice still shows.
        let changed = peer(&ana, &desktop.store, "bob").await.unwrap();
        assert!(changed.key_changed);
        assert_eq!(unchanged(&ana, &desktop.store, "bob").await.unwrap(), Some(changed));
    }
}

mod files {
    use super::send::people;
    use super::*;
    use crate::files::{MAX_FILE_BYTES, MAX_IMAGE_BYTES, Upload, for_renderer, open_file, send_file, upload};

    /// Upload, then send, as the app does.
    #[allow(clippy::too_many_arguments)]
    pub(super) async fn send_image(server: &Fake, store: &ChatStore, uid: &str, room: &str, in_group: bool, message: String, file: Upload, caption: String, reply_to: Option<String>) -> Result<crate::send::Sent, String> {
        let pointer = upload(server, store, uid, room, &message, file).await?;
        send_file(server, store, uid, room, in_group, message, pointer, caption, reply_to, Default::default()).await
    }
    use crate::history::page;
    use crate::receive::sync;

    fn png() -> Upload {
        Upload { bytes: b"\x89PNG fake pixels".to_vec(), mime: "image/png".into(), name: "cat.png".into() }
    }

    fn new_id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    #[tokio::test]
    async fn an_image_whose_reply_was_lost_is_posted_once_by_the_retry() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let id = new_id();
        world.lose_next_reply.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(send_image(&ana, &desktop.store, "ana", "r1", false, id.clone(), png(), "look".into(), None).await.is_err());
        send_image(&ana, &desktop.store, "ana", "r1", false, id.clone(), png(), "look".into(), None).await.unwrap();
        assert_eq!(world.files.lock().unwrap().len(), 1);

        let bob_server = Fake::new("bob", &world);
        sync(&bob_server, &bob.store).await.unwrap();
        assert_eq!(page(&bob.store, "r1", None, 50).unwrap().len(), 1);
        // The retry's own copy points at the one upload, so this PC opens it too.
        let (_, bytes) = open_file((), &ana, &desktop.store, "r1", &id, 0).await.unwrap();
        assert_eq!(bytes, png().bytes);
    }

    #[tokio::test]
    async fn an_upload_that_outlived_the_session_is_kept_for_the_retry() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let id = new_id();
        world.expire_next_send.store(true, std::sync::atomic::Ordering::SeqCst);
        let refused = send_image(&ana, &desktop.store, "ana", "r1", false, id.clone(), png(), "look".into(), None).await.err().unwrap();
        assert!(refused.starts_with("SESSION_EXPIRED"), "{refused}");
        let uploaded: Vec<String> = world.files.lock().unwrap().keys().cloned().collect();
        assert_eq!(uploaded.len(), 1);

        send_image(&ana, &desktop.store, "ana", "r1", false, id.clone(), png(), "look".into(), None).await.unwrap();
        let after: Vec<String> = world.files.lock().unwrap().keys().cloned().collect();
        assert_eq!(after, uploaded);
        assert!(open_file((), &ana, &desktop.store, "r1", &id, 0).await.is_ok());
    }

    #[tokio::test]
    async fn an_image_reaches_the_other_person_and_opens() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let sent = send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), png(), "look".into(), None).await.unwrap();

        // The server only ever holds the sealed bytes.
        let stored = world.files.lock().unwrap().values().next().cloned().unwrap();
        assert!(!stored.windows(4).any(|w| w == b"fake"));

        let bob_server = Fake::new("bob", &world);
        sync(&bob_server, &bob.store).await.unwrap();
        let message = page(&bob.store, "r1", None, 50).unwrap().pop().unwrap();
        assert_eq!((message.id.as_str(), message.text.as_str(), message.spoiler), (sent.message_id.as_str(), "look", true));
        let (mime, bytes) = open_file((), &bob_server, &bob.store, "r1", &sent.message_id, 0).await.unwrap();
        assert_eq!((mime.as_str(), bytes), ("image/png", png().bytes));

        // The renderer gets name, type and size, never the key or where it lives.
        let shown = for_renderer(&message);
        assert_eq!(shown["files"][0]["name"], "cat.png");
        assert!(shown["files"][0].get("key").is_none() && shown["files"][0].get("path").is_none());
    }

    #[tokio::test]
    async fn an_image_is_downloaded_once_and_other_files_every_time() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let voice = Upload { bytes: b"opus".to_vec(), mime: "audio/webm".into(), name: "voice.webm".into() };
        let photo = send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), png(), String::new(), None).await.unwrap().message_id;
        let voice = send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), voice, String::new(), None).await.unwrap().message_id;
        sync(&bob_server, &bob.store).await.unwrap();
        for id in [&photo, &voice] {
            open_file((), &bob_server, &bob.store, "r1", id, 0).await.unwrap();
        }

        // Offline from here on: the sender kept the photo too.
        world.files.lock().unwrap().clear();
        for (server, pc) in [(&ana, &desktop), (&bob_server, &bob)] {
            assert_eq!(open_file((), server, &pc.store, "r1", &photo, 0).await.unwrap().1, png().bytes);
            assert!(open_file((), server, &pc.store, "r1", &voice, 0).await.is_err());
        }
    }

    #[tokio::test]
    async fn a_send_that_fails_removes_the_upload() {
        let world = Arc::new(World::default());
        let ana = pc("ana");
        let server = Fake::new("ana", &world);
        setup(&server, &ana.store, "ana", "PC", vec![]).await.unwrap();
        // Bob never set up the new format, so the message cannot go out.
        world.rooms.lock().unwrap().insert("r1".into(), vec!["ana".into(), "bob".into()]);
        assert!(send_image(&server, &ana.store, "ana", "r1", false, new_id(), png(), String::new(), None).await.is_err());
        assert!(world.files.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn any_file_goes_and_only_images_are_spoilers() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let voice = Upload { bytes: b"opus".to_vec(), mime: "audio/webm;codecs=opus".into(), name: "voice-message-7s.webm".into() };
        let sent = send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), voice, String::new(), None).await.unwrap();

        let bob_server = Fake::new("bob", &world);
        sync(&bob_server, &bob.store).await.unwrap();
        let message = page(&bob.store, "r1", None, 50).unwrap().pop().unwrap();
        assert!(!message.spoiler && !message.files[0].spoiler);
        assert_eq!((message.files[0].name.as_str(), message.files[0].size), ("voice-message-7s.webm", 4));
        let (mime, bytes) = open_file((), &bob_server, &bob.store, "r1", &sent.message_id, 0).await.unwrap();
        assert_eq!((mime.as_str(), bytes.as_slice()), ("audio/webm", b"opus".as_slice()));
    }

    #[tokio::test]
    async fn empty_and_huge_files_are_refused() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let zip = |size| Upload { bytes: vec![0; size], mime: "application/zip".into(), name: "a.zip".into() };
        let image = Upload { bytes: vec![0; MAX_IMAGE_BYTES + 1], ..png() };
        for file in [zip(0), zip(MAX_FILE_BYTES + 1), image] {
            assert!(send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), file, String::new(), None).await.is_err());
        }
        assert!(world.files.lock().unwrap().is_empty());
        // Over the image limit is fine for any other file.
        send_image(&ana, &desktop.store, "ana", "r1", false, new_id(), zip(MAX_IMAGE_BYTES + 1), String::new(), None).await.unwrap();
    }
}

mod import {
    use super::*;
    use crate::history;
    use crate::import::{attach_photos, copy_photos, import, room_keys, waiting_photos};
    use crate::files::open_file;
    use crate::server::{OldAttachment, OldReaction, OldRow};
    use shaiyon_crypto::{derive_shared, encrypt_bytes, encrypt_text, generate_keypair};
    use shaiyon_keys::E2eeKeys;

    fn row(id: &str, from: &str, content: String, at: &str) -> OldRow {
        OldRow { id: id.into(), profile_id: from.into(), content, created_at: at.into(), ..Default::default() }
    }

    #[tokio::test]
    async fn old_dms_from_every_app_are_copied_once() {
        let world = Arc::new(World::default());
        world.rooms.lock().unwrap().insert("r1".into(), vec!["ana".into(), "bob".into()]);
        let (ana_key, bob_key, lost) = (generate_keypair(), generate_keypair(), generate_keypair());
        world.old_keys.lock().unwrap().insert("bob".into(), serde_json::to_string(&bob_key.public()).unwrap());
        let seal = |text: &str| serde_json::to_string(&encrypt_text(&derive_shared(&bob_key, &ana_key.public()).unwrap(), text)).unwrap();
        let mut stamped = encrypt_text(&derive_shared(&ana_key, &bob_key.public()).unwrap(), "with keys");
        stamped.spub = Some(ana_key.public());
        stamped.tpub = Some(bob_key.public());
        let mut reply = row("m2", "ana", serde_json::to_string(&stamped).unwrap(), "2026-01-01T00:00:02+00:00");
        reply.reply_to_message_id = Some("m1".into());
        reply.is_edited = Some(true);
        reply.message_reactions = vec![OldReaction { profile_id: "bob".into(), emoji: "👍".into() }];
        let mut photo = row("m3", "bob", "plain".into(), "2026-01-01T00:00:03.5+00:00");
        let mut blob = serde_json::to_value(encrypt_bytes(&derive_shared(&bob_key, &ana_key.public()).unwrap(), b"png bytes")).unwrap();
        blob["type"] = "image/png".into();
        world.files.lock().unwrap().insert("bob/r1/a1.json".into(), serde_json::to_vec(&blob).unwrap());
        let attachment = |url: &str| OldAttachment { file_url: url.into(), file_type: "encrypted:image/png".into(), file_name: "cat.png".into(), is_spoiler: true };
        // The second is gone from storage: it stays behind as a note, not an error.
        photo.message_attachments = vec![attachment("https://x.supabase.co/storage/v1/object/public/chat-attachments/bob/r1/a1.json"), attachment("bob/r1/gone.json")];
        let unreadable = serde_json::to_string(&encrypt_text(&derive_shared(&lost, &bob_key.public()).unwrap(), "x")).unwrap();
        world.old.lock().unwrap().insert(
            "r1".into(),
            vec![row("m1", "bob", seal("hi from messapp"), "2026-01-01T00:00:01+00:00"), reply, photo, row("m4", "bob", unreadable, "2026-01-01T00:00:04+00:00")],
        );
        let ana = pc("ana");
        let keys = E2eeKeys { private: Some(ana_key.clone()), public: Some(ana_key.public()), legacy: vec![] };

        assert!(import(&Fake::new("ana", &world), &ana.store, "ana", "r1", &keys).await.unwrap());

        let page = history::page(&ana.store, "r1", None, 10).unwrap();
        let texts: Vec<&str> = page.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(texts, ["hi from messapp", "with keys", "plain", ""]);
        assert_eq!(page[0].at, 1_767_225_601_000);
        assert_eq!(page[1].reply_to.as_deref(), Some("m1"));
        assert!(page[1].edited);
        assert_eq!(page[1].reactions["👍"], ["bob"]);
        // The text does not wait for the images: they are only noted.
        assert_eq!((page[2].photos_coming, page[2].old_photos, page[2].files.len()), (2, 0, 0));

        let server = Fake::new("ana", &world);
        let waiting = waiting_photos(&ana.store).unwrap();
        assert_eq!(waiting.len(), 1);
        let old = room_keys(&server, "ana", "r1", &keys).await.unwrap().unwrap();
        let copied = copy_photos(&server, &ana.store, &old, &waiting[0]).await.unwrap();
        // What happened to the message while they were fetched stays.
        let like = shaiyon_ratchet::Content::Reaction { target: "m3".into(), emoji: "👍".into(), remove: false };
        history::apply(&ana.store, "r1", "r", "bob", 1, &like.into()).unwrap();
        attach_photos(&ana.store, &waiting[0], copied).unwrap();
        assert!(waiting_photos(&ana.store).unwrap().is_empty());
        let page = history::page(&ana.store, "r1", None, 10).unwrap();
        assert_eq!(page[2].reactions["👍"], ["bob"]);
        assert_eq!((page[2].photos_coming, page[2].old_photos), (0, 1));
        assert_eq!((page[2].files[0].name.as_str(), page[2].files[0].spoiler), ("cat.png", true));
        let (mime, bytes) = open_file((), &Fake::new("ana", &world), &ana.store, "r1", "m3", 0).await.unwrap();
        assert_eq!((mime.as_str(), bytes.as_slice()), ("image/png", b"png bytes".as_slice()));
        // Another message cannot point at the copy.
        assert!(open_file((), &Fake::new("ana", &world), &ana.store, "r1", "m2", 0).await.is_err());
        assert!(page[3].failed);

        // Once per room: a later change on the server is not copied again.
        world.old.lock().unwrap().get_mut("r1").unwrap().push(row("m5", "bob", "late".into(), "2026-01-01T00:00:05+00:00"));
        assert!(!import(&Fake::new("ana", &world), &ana.store, "ana", "r1", &keys).await.unwrap());
        assert_eq!(history::page(&ana.store, "r1", None, 10).unwrap().len(), 4);
    }

    #[tokio::test]
    async fn without_an_old_key_nothing_is_copied_or_marked() {
        let world = Arc::new(World::default());
        world.old.lock().unwrap().insert("r1".into(), vec![row("m1", "bob", "hi".into(), "2026-01-01T00:00:01+00:00")]);
        let ana = pc("ana");
        assert!(!import(&Fake::new("ana", &world), &ana.store, "ana", "r1", &E2eeKeys::default()).await.unwrap());
        assert!(ana.store.get("imported", "r1").unwrap().is_none());

        // The key comes later, from the PIN: the room is copied then.
        let (key, bob) = (generate_keypair(), generate_keypair());
        world.old_keys.lock().unwrap().insert("bob".into(), serde_json::to_string(&bob.public()).unwrap());
        let vault = shaiyon_keys::KeyVault::new(MemoryStore::default());
        let legacy = generate_keypair();
        vault.save("ana", &E2eeKeys { legacy: vec![legacy.clone()], ..Default::default() }).unwrap();
        crate::keep_old_key(&vault, "ana", crate::old_private_key(&serde_json::to_string(&key).unwrap()).unwrap()).unwrap();
        let keys = vault.load("ana").unwrap();
        assert_eq!((&keys.public, &keys.legacy), (&Some(key.public()), &vec![legacy]));
        assert!(import(&Fake::new("ana", &world), &ana.store, "ana", "r1", &keys).await.unwrap());
        assert_eq!(history::page(&ana.store, "r1", None, 10).unwrap().len(), 1);
    }

    #[test]
    fn a_public_key_or_junk_is_not_an_old_private_key() {
        for bad in [serde_json::to_string(&generate_keypair().public()).unwrap(), "{}".into(), "junk".into()] {
            assert!(crate::old_private_key(&bad).is_err());
        }
    }
}

// The fake must hold the group rules of `20261219120000_chat_groups.sql`; later tests lean on it.
#[tokio::test]
async fn fake_server_keeps_the_group_rules() {
    use super::server::{GroupOut, Server, SessionBackup};
    let world = Arc::new(World::default());
    let (ana, ben, cat) = (Fake::new("ana", &world), Fake::new("ben", &world), Fake::new("cat", &world));
    world.befriend("ana", "ben");
    world.befriend("cat", "ana");
    let ids = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();

    assert!(ben.create_group("g", &ids(&["cat"])).await.unwrap_err().contains("only add friends"));
    let room = ana.create_group("Squad", &ids(&["ben"])).await.unwrap();
    assert!(ben.add_members(&room, &ids(&["cat"])).await.unwrap_err().contains("only group admins"));
    ana.add_members(&room, &ids(&["cat"])).await.unwrap();

    world.devices.lock().unwrap().push(("ben".into(), "b1".into(), true, "PC".into()));
    let out = |id: &str| GroupOut { room: room.clone(), message: id.into(), from_device: "b1".into(), session: "s".into(), body: "c".into(), visible: id == "m1", expires: None };
    for id in ["m1", "m2", "m3"] {
        ben.send_group(&out(id)).await.unwrap();
    }
    assert!(ana.send_group(&GroupOut { from_device: "b1".into(), ..out("m4") }).await.unwrap_err().contains("unknown sending device"));
    assert_eq!(*world.messages.lock().unwrap(), ["m1"]);
    let first = cat.group_messages(&room, &None).await.unwrap();
    let cursor = Some((first[0].created_at.clone(), first[0].id.clone()));
    let rest: Vec<String> = cat.group_messages(&room, &cursor).await.unwrap().into_iter().map(|r| r.id).collect();
    assert_eq!(rest, ["m2", "m3"]);

    let backup = |body: &str| SessionBackup { session_id: "s".into(), owner_device: "b1".into(), body: body.into() };
    ben.put_group_session(&room, &backup("old")).await.unwrap();
    ben.put_group_session(&room, &backup("merged")).await.unwrap();
    assert_eq!(ben.group_sessions(&room, 0).await.unwrap().iter().map(|b| b.body.as_str()).collect::<Vec<_>>(), ["merged"]);
    assert!(ana.group_sessions(&room, 0).await.unwrap().is_empty());

    ana.remove_member(&room, "ben").await.unwrap();
    assert!(ben.group_messages(&room, &None).await.unwrap().is_empty());
    assert!(ben.put_group_session(&room, &backup("x")).await.is_err());
    ana.leave_group(&room).await.unwrap();
    assert!(world.is_admin_for_test(&room, "cat"));
    cat.leave_group(&room).await.unwrap();
    assert!(!world.rooms.lock().unwrap().contains_key(&room));
    let kinds: Vec<String> = world.system.lock().unwrap().iter().map(|s| s.1.system.kind.clone()).collect();
    assert_eq!(kinds, ["created", "added", "removed", "left"]);
}

mod group {
    use super::*;
    use super::send::{people, read, text};
    use crate::group::{create, send};
    use crate::server::Server;
    use shaiyon_ratchet::{Content, Context, GroupMessage, InboundGroup, RoomKey};

    /// Ana (desktop and laptop) and Bob in a new group; Ana's desktop sends `first`.
    async fn group_with_bob(world: &Arc<World>) -> (Pc, Pc, Pc, String) {
        let (desktop, laptop, bob) = people(world).await;
        world.befriend("ana", "bob");
        let room = create(&Fake::new("ana", world), &desktop.store, "Squad", &["bob".into()]).await.unwrap();
        (desktop, laptop, bob, room)
    }

    /// The room keys in this PC's mail, as the session they open, by message sender.
    fn keys(world: &World, pc: &Pc, room: &str) -> Vec<InboundGroup> {
        read(world, pc)
            .into_iter()
            .filter_map(|(message, content)| match content {
                Content::RoomKey(key) => Some((message, key)),
                _ => None,
            })
            .map(|(message, key): (String, RoomKey)| {
                let list = world.lists.lock().unwrap()["ana"].clone();
                let desktop = Contact::review(None, "ana", &list).unwrap().devices.remove(0);
                InboundGroup::new(&desktop, Context { room, message: &message }, &key).unwrap()
            })
            .collect()
    }

    fn open(world: &World, inbound: &mut InboundGroup, room: &str, i: usize) -> Content {
        let row = world.group_rows.lock().unwrap()[i].1.clone();
        let sent = GroupMessage { session_id: row.session, sender_device: row.sender_device, body: row.body };
        Content::from_bytes(&inbound.decrypt(Context { room, message: &row.id }, &sent).unwrap()).unwrap()
    }

    #[tokio::test]
    async fn a_room_key_is_sent_again_only_to_a_device_it_went_to() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", &room, text("before carol")).await.unwrap();
        let share = read(&world, &bob).into_iter().find(|(_, c)| matches!(c, Content::RoomKey(_))).unwrap().0;

        let carol = pc("carol");
        setup(&Fake::new("carol", &world), &carol.store, "carol", "PC", vec![]).await.unwrap();
        world.rooms.lock().unwrap().get_mut(&room).unwrap().push("carol".into());
        let list = world.lists.lock().unwrap()["ana"].clone();
        let ana_desktop = Contact::review(None, "ana", &list).unwrap().devices.remove(0);
        let envelope = shaiyon_ratchet::Envelope { to_user: "ana".into(), to_device: ana_desktop.id().into(), kind: 0, session: "x".into(), body: String::new() };
        let context = Context { room: &room, message: &share };
        for (uid, asker) in [("carol", &carol), ("bob", &bob)] {
            let device = crate::setup::load_device(&asker.store).unwrap().unwrap();
            crate::receive::ask_again(&Fake::new(uid, &world), &device, &ana_desktop, context, &envelope).await.unwrap();
        }
        crate::receive::sync(&ana, &desktop.store).await.unwrap();

        // Carol joined after this key went out: asking for it gets her nothing. Bob had it.
        assert!(read(&world, &carol).is_empty());
        assert!(read(&world, &bob).iter().any(|(m, c)| *m == share && matches!(c, Content::RoomKey(_))));
    }

    #[tokio::test]
    async fn a_group_message_is_stored_once_and_every_other_device_gets_the_key() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);

        let sent = send(&ana, &desktop.store, "ana", &room, text("hi all")).await.unwrap();
        let again = send(&ana, &desktop.store, "ana", &room, text("again")).await.unwrap();

        // One key per other device, once: the second message reuses the session.
        for pc in [&bob, &laptop] {
            let mut sessions = keys(&world, pc, &room);
            assert_eq!(sessions.len(), 1);
            assert_eq!(open(&world, &mut sessions[0], &room, 0), text("hi all"));
            assert_eq!(open(&world, &mut sessions[0], &room, 1), text("again"));
        }
        assert_eq!(*world.messages.lock().unwrap(), [sent.message_id, again.message_id]);
        let page = crate::history::page(&desktop.store, &room, None, 50).unwrap();
        assert_eq!(page.len(), 2);
        // The sender's own session is backed up for a restored PC.
        assert_eq!(ana.group_sessions(&room, 0).await.unwrap().len(), 1);
        assert!(send(&ana, &desktop.store, "ana", &room, Content::Unknown).await.is_err());
    }

    #[tokio::test]
    async fn a_removed_member_gets_no_key_for_what_comes_next() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", &room, text("before")).await.unwrap();
        let first = world.group_rows.lock().unwrap()[0].1.session.clone();
        keys(&world, &bob, &room);
        keys(&world, &laptop, &room);

        ana.remove_member(&room, "bob").await.unwrap();
        send(&ana, &desktop.store, "ana", &room, text("after")).await.unwrap();

        assert_ne!(world.group_rows.lock().unwrap()[1].1.session, first);
        assert!(keys(&world, &bob, &room).is_empty());
        let mut laptop_keys = keys(&world, &laptop, &room);
        assert_eq!(open(&world, &mut laptop_keys[0], &room, 1), text("after"));
    }

    fn shown(pc: &Pc, room: &str) -> Vec<(String, bool, bool)> {
        crate::history::page(&pc.store, room, None, 50).unwrap().into_iter().filter(|m| m.system.is_none()).map(|m| (m.text, m.failed, !m.reactions.is_empty())).collect()
    }

    #[tokio::test]
    async fn a_message_read_before_its_key_opens_when_the_key_arrives_and_takes_edits() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let first = send(&ana, &desktop.store, "ana", &room, text("hi")).await.unwrap().message_id;

        assert!(crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
        assert_eq!(shown(&bob, &room), [(String::new(), true, false)]);
        assert_eq!(crate::receive::sync(&bob_server, &bob.store).await.unwrap(), std::slice::from_ref(&room));
        assert_eq!(shown(&bob, &room), [("hi".into(), false, false)]);

        send(&ana, &desktop.store, "ana", &room, Content::Edit { target: first.clone(), text: "hello".into() }).await.unwrap();
        send(&ana, &desktop.store, "ana", &room, Content::Reaction { target: first, emoji: "👍".into(), remove: false }).await.unwrap();
        assert!(crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
        assert_eq!(shown(&bob, &room), [("hello".into(), false, true)]);
        // The cursor moved on: nothing new, nothing changed.
        assert!(!crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
        // Bob's PC backed up the session it got.
        assert_eq!(bob_server.group_sessions(&room, 0).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_forwarded_key_opens_nothing() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob, room) = group_with_bob(&world).await;
        let (ana, bob_server, laptop_server) = (Fake::new("ana", &world), Fake::new("bob", &world), Fake::new("ana", &world));
        send(&ana, &desktop.store, "ana", &room, text("secret")).await.unwrap();
        let bob_device = crate::setup::load_device(&bob.store).unwrap().unwrap().public().id;
        world.mail.lock().unwrap().retain(|m| m.envelope.to_device != bob_device);

        // Ana's laptop hands the real key on to Bob as its own.
        let out = shaiyon_ratchet::OutboundGroup::load(std::str::from_utf8(&desktop.store.get("group_out", &room).unwrap().unwrap()).unwrap()).unwrap();
        let mut mail = crate::server::Outgoing {
            room: room.clone(),
            message: "forward".into(),
            from_device: String::new(),
            versions: Default::default(),
            envelopes: vec![],
            backup: None,
            visible: false, expires: None,
        };
        let members = ["ana".to_string(), "bob".to_string()];
        crate::send::encrypt_and_deliver(&laptop_server, &laptop.store, &members, &mut mail, &Content::RoomKey(out.room_key()).to_bytes(), Some(&[bob_device])).await.unwrap();

        crate::receive::sync(&bob_server, &bob.store).await.unwrap();
        crate::group::sync(&bob_server, &bob.store, &room).await.unwrap();
        // Bob did take the key, filed under the laptop, which wrote nothing.
        assert_eq!(bob_server.group_sessions(&room, 0).await.unwrap()[0].owner_device, crate::setup::load_device(&laptop.store).unwrap().unwrap().public().id);
        assert_eq!(shown(&bob, &room), [(String::new(), true, false)]);
    }

    #[tokio::test]
    async fn a_late_member_reads_only_from_joining_and_sees_the_membership_lines() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        send(&ana, &desktop.store, "ana", &room, text("before")).await.unwrap();
        let cara = pc("cara");
        let cara_server = Fake::new("cara", &world);
        setup(&cara_server, &cara.store, "cara", "PC", vec![]).await.unwrap();
        world.befriend("ana", "cara");

        crate::group::add(&ana, &room, &["cara".into()]).await.unwrap();
        send(&ana, &desktop.store, "ana", &room, text("after")).await.unwrap();
        crate::receive::sync(&cara_server, &cara.store).await.unwrap();
        crate::group::sync(&cara_server, &cara.store, &room).await.unwrap();

        let lines = crate::history::page(&cara.store, &room, None, 50).unwrap();
        let kinds: Vec<_> = lines.iter().filter_map(|m| m.system.as_ref().map(|s| s.kind.as_str())).collect();
        assert_eq!(kinds, ["created", "added"]);
        let texts: Vec<_> = lines.iter().filter(|m| m.system.is_none()).map(|m| (m.text.as_str(), m.failed)).collect();
        assert_eq!(texts, [("after", false)]);
        assert_eq!(world.rooms.lock().unwrap()[&room], ["ana", "bob", "cara"]);
        assert_eq!(world.admins.lock().unwrap()[&room], ["ana"]);
    }

    #[tokio::test]
    async fn a_wiped_pc_reads_old_group_messages_from_the_session_backup() {
        let world = Arc::new(World::default());
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let desktop = pc("ana");
        let code = setup(&ana, &desktop.store, "ana", "Desktop", vec![]).await.unwrap();
        let bob = pc("bob");
        setup(&bob_server, &bob.store, "bob", "PC", vec![]).await.unwrap();
        world.befriend("ana", "bob");
        let room = create(&ana, &desktop.store, "Squad", &["bob".into()]).await.unwrap();
        send(&ana, &desktop.store, "ana", &room, text("hi")).await.unwrap();
        crate::receive::sync(&bob_server, &bob.store).await.unwrap();
        crate::group::sync(&bob_server, &bob.store, &room).await.unwrap();
        send(&bob_server, &bob.store, "bob", &room, text("yo")).await.unwrap();
        crate::receive::sync(&ana, &desktop.store).await.unwrap();
        crate::group::sync(&ana, &desktop.store, &room).await.unwrap();

        // No Olm mail reaches the wiped PC: both keys come from Ana's session backup.
        let wiped = pc("ana");
        crate::restore::restore(&ana, &wiped.store, &shaiyon_keys::KeyVault::new(MemoryStore::default()), "ana", &code, "Wiped").await.unwrap();
        assert!(crate::group::sync(&ana, &wiped.store, &room).await.unwrap());
        assert_eq!(shown(&wiped, &room), [("hi".into(), false, false), ("yo".into(), false, false)]);
        // Times are the server's, so the order is the same on every PC, membership lines included.
        let order = |pc: &Pc| crate::history::page(&pc.store, &room, None, 50).unwrap().into_iter().map(|m| (m.id, m.at)).collect::<Vec<_>>();
        assert_eq!(order(&wiped).len(), 3);
        assert_eq!(order(&wiped), order(&desktop));
        // Read once: the next sync fetches no sessions and changes nothing.
        assert!(!crate::group::sync(&ana, &wiped.store, &room).await.unwrap());
    }

    #[tokio::test]
    async fn a_group_image_goes_out_as_a_group_message_and_opens() {
        use super::files::send_image;
        use crate::files::{Upload, open_file};
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let image = Upload { bytes: b"pixels".to_vec(), mime: "image/png".into(), name: "cat.png".into() };
        let sent = send_image(&ana, &desktop.store, "ana", &room, true, uuid::Uuid::new_v4().to_string(), image, "look".into(), None).await.unwrap();
        assert_eq!(world.group_rows.lock().unwrap().len(), 1);

        crate::receive::sync(&bob_server, &bob.store).await.unwrap();
        crate::group::sync(&bob_server, &bob.store, &room).await.unwrap();
        assert_eq!(open_file((), &bob_server, &bob.store, &room, &sent.message_id, 0).await.unwrap().1, b"pixels");
    }

    #[tokio::test]
    async fn after_someone_leaves_the_next_send_starts_a_new_session() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        send(&ana, &desktop.store, "ana", &room, text("one")).await.unwrap();
        crate::group::sync(&bob_server, &bob.store, &room).await.unwrap();
        assert!(bob.store.get("group_cursor", &room).unwrap().is_some());

        crate::group::leave(&bob_server, &bob.store, &room).await.unwrap();
        assert!(bob.store.get("group_cursor", &room).unwrap().is_none());
        send(&ana, &desktop.store, "ana", &room, text("two")).await.unwrap();

        let sessions: Vec<String> = world.group_rows.lock().unwrap().iter().map(|r| r.1.session.clone()).collect();
        assert_ne!(sessions[0], sessions[1]);
        assert!(crate::group::send(&bob_server, &bob.store, "bob", &room, text("x")).await.is_err());
    }
    #[tokio::test]
    async fn a_group_message_whose_reply_was_lost_is_there_once_with_or_without_a_retry() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        // The room key goes out with this one, so the lost reply below is the message's own.
        send(&ana, &desktop.store, "ana", &room, text("first")).await.unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        world.lose_next_reply.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(crate::group::send_as(&ana, &desktop.store, "ana", &room, id.clone(), text("hi")).await.is_err());

        assert!(crate::group::sync(&ana, &desktop.store, &room).await.unwrap());
        assert_eq!(shown(&desktop, &room), [("first".into(), false, false), ("hi".into(), false, false)]);
        crate::group::send_as(&ana, &desktop.store, "ana", &room, id, text("hi")).await.unwrap();
        assert_eq!(world.group_rows.lock().unwrap().len(), 2);
        assert_eq!(shown(&desktop, &room), [("first".into(), false, false), ("hi".into(), false, false)]);
    }

    #[tokio::test]
    async fn a_send_waits_until_its_new_session_is_backed_up() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        world.fail_next_session_backup.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(send(&ana, &desktop.store, "ana", &room, text("hi")).await.is_err());
        assert!(world.group_rows.lock().unwrap().is_empty());

        send(&ana, &desktop.store, "ana", &room, text("hi")).await.unwrap();
        let session = world.group_rows.lock().unwrap()[0].1.session.clone();
        assert!(world.group_sessions.lock().unwrap().iter().any(|(user, _, b)| user == "ana" && b.session_id == session));
    }

    #[tokio::test]
    async fn a_member_without_a_device_list_does_not_block_the_group() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, _bob, room) = group_with_bob(&world).await;
        let ana = Fake::new("ana", &world);
        let bob_list = world.lists.lock().unwrap().remove("bob").unwrap();
        send(&ana, &desktop.store, "ana", &room, text("hi")).await.unwrap();
        world.malformed_lists.lock().unwrap().insert("bob".into(), bob_list.version);
        send(&ana, &desktop.store, "ana", &room, text("again")).await.unwrap();
        assert_eq!(world.group_rows.lock().unwrap().len(), 2);
    }

    #[test]
    fn mail_that_keeps_being_refused_is_dropped_after_five_tries() {
        let store = pc("ana").store;
        let tries: Vec<bool> = (0..5).map(|_| crate::receive::gave_up(&store, 7).unwrap()).collect();
        assert_eq!(tries, [false, false, false, false, true]);
        assert!(!crate::receive::gave_up(&store, 7).unwrap());
    }

    #[tokio::test]
    async fn a_row_that_lands_behind_the_cursor_is_still_read() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        for t in ["slow", "fast"] {
            send(&ana, &desktop.store, "ana", &room, text(t)).await.unwrap();
        }
        crate::receive::sync(&bob_server, &bob.store).await.unwrap();
        let slow = world.group_rows.lock().unwrap().remove(0);
        crate::group::sync(&bob_server, &bob.store, &room).await.unwrap();
        assert_eq!(shown(&bob, &room).len(), 1);

        world.group_rows.lock().unwrap().insert(0, slow);
        assert!(crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
        assert_eq!(shown(&bob, &room), [("slow".into(), false, false), ("fast".into(), false, false)]);
    }

    #[tokio::test]
    async fn a_message_still_waiting_for_its_key_is_not_news_again() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob, room) = group_with_bob(&world).await;
        let bob_server = Fake::new("bob", &world);
        send(&Fake::new("ana", &world), &desktop.store, "ana", &room, text("hi")).await.unwrap();
        assert!(crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
        assert!(!crate::group::sync(&bob_server, &bob.store, &room).await.unwrap());
    }
}

#[tokio::test]
async fn a_dm_whose_reply_was_lost_is_sent_once_by_the_retry() {
    use self::send::{people, read, text};
    let world = Arc::new(World::default());
    let (desktop, _laptop, bob) = people(&world).await;
    let ana = Fake::new("ana", &world);
    let id = uuid::Uuid::new_v4().to_string();
    world.lose_next_reply.store(true, std::sync::atomic::Ordering::SeqCst);
    assert!(crate::send::send_as(&ana, &desktop.store, "ana", "r1", id.clone(), text("hi")).await.is_err());
    crate::send::send_as(&ana, &desktop.store, "ana", "r1", id.clone(), text("hi")).await.unwrap();
    assert_eq!(read(&world, &bob), [(id, text("hi"))]);
    assert_eq!(crate::history::page(&desktop.store, "r1", None, 50).unwrap().len(), 1);
}

#[tokio::test]
async fn a_restore_that_stopped_half_way_asks_for_the_code_again() {
    let world = Arc::new(World::default());
    let pc = pc("ana");
    let ana = Fake::new("ana", &world);
    setup(&ana, &pc.store, "ana", "PC", vec![]).await.unwrap();
    pc.store.delete("self", "done").unwrap();
    pc.store.put("self", "restoring", b"1").unwrap();
    assert!(crate::setup::status(&ana, &pc.store, "ana").await.unwrap().needs_recovery);
}

#[test]
fn paging_keeps_messages_that_share_a_time() {
    let pc = pc("ana");
    for id in ["a", "b", "c"] {
        crate::history::apply(&pc.store, "r1", id, "ana", 5, &send::text(id).into()).unwrap();
    }
    let ids: Vec<_> = crate::history::page(&pc.store, "r1", Some((5, "c")), 50).unwrap().into_iter().map(|m| m.id).collect();
    assert_eq!(ids, ["a", "b"]);
}

mod peek {
    use super::send::{people, swap_bob_key, text};
    use super::*;
    use crate::history::page;
    use crate::peek::{Peek, Push, peek};
    use crate::receive::sync;
    use crate::setup::load_device;

    /// What send-message-push puts in a push from `sender` for this PC.
    fn push(world: &World, pc: &Pc, to: &str, sender: &str, room: &str, message: &str) -> Push {
        let me = load_device(&pc.store).unwrap().unwrap().public().id;
        let row = world.group_rows.lock().unwrap().iter().find(|(_, r)| r.id == message).map(|(_, r)| r.clone());
        let mail = world.mail.lock().unwrap().iter().rev().find(|m| m.envelope.to_device == me && m.room == room && (row.is_some() || m.message == message)).cloned().unwrap();
        Push {
            recipient_id: to.into(),
            sender_id: sender.into(),
            sender_device: Some(mail.from_device.clone()),
            dm_room_id: room.into(),
            message_id: message.into(),
            devices: Some(serde_json::to_string(&world.lists.lock().unwrap()[sender]).unwrap()),
            mail: Some(serde_json::json!({ "message_id": mail.message, "kind": mail.envelope.kind, "session": mail.envelope.session, "body": mail.envelope.body }).to_string()),
            session: row.as_ref().map(|r| r.session.clone()),
            ciphertext: row.map(|r| r.body),
        }
    }

    fn says(text: &str) -> Option<Peek> {
        Some(Peek { text: text.into(), kind: "message", expires_at: None })
    }

    #[test]
    fn a_message_is_named_by_its_files() {
        use crate::files::kind;
        let (key, _) = shaiyon_ratchet::encrypt_file(b"x").unwrap();
        let file = |mime: &str| shaiyon_ratchet::FilePointer { path: "p".into(), key: key.clone(), name: "n".into(), mime: mime.into(), size: 1, spoiler: false };
        assert_eq!(kind(&[]), "message");
        for (mime, name) in [("image/gif", "gif"), ("image/webp", "photo"), ("application/pdf", "file"), ("video/mp4", "attachment"), ("audio/webm", "attachment"), ("image/svg+xml", "attachment")] {
            assert_eq!(kind(&[file(mime)]), name, "{mime}");
        }
        assert_eq!(kind(&[file("image/png"), file("image/png")]), "attachment");
    }

    #[tokio::test]
    async fn a_pushed_dm_reads_without_disturbing_the_sync() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let ana = Fake::new("ana", &world);
        let first = crate::send::send(&ana, &desktop.store, "ana", "r1", text("one")).await.unwrap().message_id;
        let second = crate::send::send(&ana, &desktop.store, "ana", "r1", text("two")).await.unwrap().message_id;
        let (first, second) = (push(&world, &bob, "bob", "ana", "r1", &first), push(&world, &bob, "bob", "ana", "r1", &second));

        let timed = crate::body::Body { content: text("brief"), extras: crate::body::Extras { expires_at: Some(9_000_000_000_000), ..Default::default() } };
        let brief = crate::send::send_as(&ana, &desktop.store, "ana", "r1", uuid::Uuid::new_v4().to_string(), timed).await.unwrap().message_id;
        assert_eq!(peek(&bob.store, &push(&world, &bob, "bob", "ana", "r1", &brief)).unwrap().unwrap().expires_at, Some(9_000_000_000_000));

        // Newest first, and twice: no state moves.
        assert_eq!(peek(&bob.store, &second).unwrap(), says("two"));
        assert_eq!(peek(&bob.store, &first).unwrap(), says("one"));
        assert_eq!(peek(&bob.store, &second).unwrap(), says("two"));

        sync(&Fake::new("bob", &world), &bob.store).await.unwrap();
        let read: Vec<_> = page(&bob.store, "r1", None, 50).unwrap().into_iter().map(|m| (m.text, m.failed)).collect();
        assert_eq!(read, [("one".into(), false), ("two".into(), false), ("brief".into(), false)]);
        // The ratchet has moved on; history answers.
        assert_eq!(peek(&bob.store, &second).unwrap(), says("two"));
    }

    #[tokio::test]
    async fn a_pushed_group_message_reads_with_the_key_in_the_push_or_the_stored_one() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        world.befriend("ana", "bob");
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let room = crate::group::create(&ana, &desktop.store, "Squad", &["bob".into()]).await.unwrap();
        let first = crate::group::send(&ana, &desktop.store, "ana", &room, text("one")).await.unwrap().message_id;
        let mut pushed = push(&world, &bob, "bob", "ana", &room, &first);
        assert_eq!(peek(&bob.store, &pushed).unwrap(), says("one"));

        pushed.mail = None;
        assert_eq!(peek(&bob.store, &pushed).unwrap(), None);
        sync(&bob_server, &bob.store).await.unwrap();
        assert_eq!(peek(&bob.store, &pushed).unwrap(), says("one"));
        // The server cannot pass the message off as someone else's.
        pushed.sender_id = "cara".into();
        assert_eq!(peek(&bob.store, &pushed).unwrap(), None);
    }

    #[tokio::test]
    async fn a_sender_whose_key_changed_shows_no_text() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        // Sending makes Bob's key known here.
        crate::send::send(&ana, &desktop.store, "ana", "r1", text("hi")).await.unwrap();
        let sent = crate::send::send(&bob_server, &bob.store, "bob", "r1", text("yo")).await.unwrap().message_id;
        assert_eq!(peek(&desktop.store, &push(&world, &desktop, "ana", "bob", "r1", &sent)).unwrap(), says("yo"));

        swap_bob_key(&world);
        assert_eq!(peek(&desktop.store, &push(&world, &desktop, "ana", "bob", "r1", &sent)).unwrap(), None);
    }
}

mod disappearing {
    use super::send::{people, text};
    use super::*;
    use crate::body::{Body, Extras};
    use crate::files::{self, Upload};
    use crate::history::{Message, apply, get, insert, now_ms, page, placeholder, remove_dead, sweep};
    use crate::receive::sync;
    use crate::send::{send, send_as};
    use shaiyon_ratchet::Content;
    use std::time::Duration;

    fn id() -> String {
        uuid::Uuid::new_v4().to_string()
    }

    fn until(content: Content, at: i64) -> Body {
        Body { content, extras: Extras { expires_at: Some(at), ..Default::default() } }
    }

    #[tokio::test]
    async fn a_message_its_edit_and_its_file_go_on_both_sides_when_time_is_up() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let at = now_ms() + 1500;
        let first = send_as(&ana, &desktop.store, "ana", "r1", id(), until(text("soon gone"), at)).await.unwrap().message_id;
        let edit = send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: first.clone(), text: "gone soon".into() }).await.unwrap().message_id;
        let photo = id();
        let up = Upload { bytes: b"fake png".to_vec(), mime: "image/png".into(), name: "cat.png".into() };
        let pointer = files::upload(&ana, &desktop.store, "ana", "r1", &photo, up).await.unwrap();
        files::send_file(&ana, &desktop.store, "ana", "r1", false, photo.clone(), pointer, String::new(), None, Extras { expires_at: Some(at), ..Default::default() }).await.unwrap();
        send(&ana, &desktop.store, "ana", "r1", text("stays")).await.unwrap();

        sync(&bob_server, &bob.store).await.unwrap();
        assert_eq!(page(&bob.store, "r1", None, 50).unwrap().len(), 3);
        files::open_file((), &bob_server, &bob.store, "r1", &photo, 0).await.unwrap();
        for pc in [&desktop, &bob] {
            assert_eq!(pc.store.list(files::CACHED).unwrap().len(), 1);
        }
        assert_eq!(get(&bob.store, "r1", &first).unwrap().unwrap().expires_at, Some(at));
        assert!(sweep(&desktop.store, "ana").unwrap().is_empty());
        // The edit holds the text, so its copies expire with the message.
        assert!(world.expiries.lock().unwrap().contains(&(edit.clone(), Some(at))));

        // Not one sleep: tests running beside this one push `now_ms` ahead of the real clock.
        while now_ms() <= at {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        for (pc, uid) in [(&desktop, "ana"), (&bob, "bob")] {
            assert_eq!(page(&pc.store, "r1", None, 50).unwrap().iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["stays"]);
            assert!(!sweep(&pc.store, uid).unwrap().is_empty());
            assert!(pc.store.list(files::CACHED).unwrap().is_empty());
            for gone in [&first, &edit, &photo] {
                assert!(get(&pc.store, "r1", gone).unwrap().is_none());
                assert!(pc.store.get("sent", gone).unwrap().is_none());
            }
            assert!(sweep(&pc.store, uid).unwrap().is_empty());
        }
        // Its message is gone, so an edit would have no time to go with.
        let late = send(&ana, &desktop.store, "ana", "r1", Content::Edit { target: first, text: "too late".into() }).await;
        assert_eq!(late.unwrap_err(), "The message is gone");

        // Offline, the file waits for the next try.
        world.fail_removes.store(true, std::sync::atomic::Ordering::SeqCst);
        remove_dead(&ana, &desktop.store).await.unwrap();
        assert!(!world.files.lock().unwrap().is_empty());
        world.fail_removes.store(false, std::sync::atomic::Ordering::SeqCst);
        remove_dead(&ana, &desktop.store).await.unwrap();
        assert!(world.files.lock().unwrap().is_empty());
    }

    fn unsend(target: &str) -> Body {
        Body { content: Content::Edit { target: target.into(), text: String::new() }, extras: Extras { unsend: Some(true), ..Default::default() } }
    }

    #[tokio::test]
    async fn an_unsent_message_and_its_file_go_everywhere_and_stay_gone() {
        let world = Arc::new(World::default());
        let (desktop, laptop, bob) = people(&world).await;
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let photo = id();
        let up = Upload { bytes: b"fake png".to_vec(), mime: "image/png".into(), name: "cat.png".into() };
        let pointer = files::upload(&ana, &desktop.store, "ana", "r1", &photo, up).await.unwrap();
        files::send_file(&ana, &desktop.store, "ana", "r1", false, photo.clone(), pointer, "oops".into(), None, Extras::default()).await.unwrap();
        let stays = send(&ana, &desktop.store, "ana", "r1", text("stays")).await.unwrap().message_id;
        sync(&bob_server, &bob.store).await.unwrap();
        files::open_file((), &bob_server, &bob.store, "r1", &photo, 0).await.unwrap();

        // Only the sender may: this app refuses, and a changed app's unsend does nothing.
        assert!(send_as(&bob_server, &bob.store, "bob", "r1", id(), unsend(&photo)).await.unwrap_err().contains("Only its sender"));
        apply(&desktop.store, "r1", &id(), "bob", 1, &unsend(&photo)).unwrap();
        assert!(get(&desktop.store, "r1", &photo).unwrap().is_some());

        // Offline after the send, the server's copies wait for the next try.
        world.fail_removes.store(true, std::sync::atomic::Ordering::SeqCst);
        send_as(&ana, &desktop.store, "ana", "r1", id(), unsend(&photo)).await.unwrap();
        remove_dead(&ana, &desktop.store).await.unwrap();
        assert!(world.messages.lock().unwrap().contains(&photo));
        world.fail_removes.store(false, std::sync::atomic::Ordering::SeqCst);

        // The laptop gets the message and its unsend in one go.
        assert!(sync(&bob_server, &bob.store).await.unwrap().contains(&"r1".to_string()));
        sync(&ana, &laptop.store).await.unwrap();
        remove_dead(&ana, &desktop.store).await.unwrap();
        assert!(world.files.lock().unwrap().is_empty());
        assert_eq!(*world.messages.lock().unwrap(), [stays.clone()]);
        assert!(world.backups.lock().unwrap().iter().all(|b| b.1 != photo));

        for pc in [&desktop, &laptop, &bob] {
            assert!(pc.store.list(files::CACHED).unwrap().is_empty());
            assert!(pc.store.get("sent", &photo).unwrap().is_none());
            // A late copy of any kind does not bring it back.
            apply(&pc.store, "r1", &photo, "ana", 1, &text("oops").into()).unwrap();
            placeholder(&pc.store, "r1", &photo, "ana", 1).unwrap();
            insert(&pc.store, "r1", &Message { id: photo.clone(), from_user: "ana".into(), ..Default::default() }).unwrap();
            assert_eq!(page(&pc.store, "r1", None, 50).unwrap().into_iter().map(|m| m.id).collect::<Vec<_>>(), [stays.clone()]);
        }
    }

    #[tokio::test]
    async fn an_unsent_group_message_goes_for_every_member() {
        use crate::group;
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        world.befriend("ana", "bob");
        let (ana, bob_server) = (Fake::new("ana", &world), Fake::new("bob", &world));
        let room = group::create(&ana, &desktop.store, "Squad", &["bob".into()]).await.unwrap();
        let first = group::send_as(&ana, &desktop.store, "ana", &room, id(), text("oops")).await.unwrap().message_id;
        sync(&bob_server, &bob.store).await.unwrap();
        group::sync(&bob_server, &bob.store, &room).await.unwrap();
        assert!(get(&bob.store, &room, &first).unwrap().is_some());

        group::send_as(&ana, &desktop.store, "ana", &room, id(), unsend(&first)).await.unwrap();
        remove_dead(&ana, &desktop.store).await.unwrap();
        assert!(group::sync(&bob_server, &bob.store, &room).await.unwrap());
        assert!(world.group_rows.lock().unwrap().iter().all(|(_, r)| r.id != first));
        for pc in [&desktop, &bob] {
            assert!(get(&pc.store, &room, &first).unwrap().is_none());
        }
    }

    #[tokio::test]
    async fn a_message_read_too_late_is_never_stored() {
        let world = Arc::new(World::default());
        let (desktop, _laptop, bob) = people(&world).await;
        send_as(&Fake::new("ana", &world), &desktop.store, "ana", "r1", id(), until(text("late"), now_ms() - 1)).await.unwrap();
        world.backups.lock().unwrap().clear();
        sync(&Fake::new("bob", &world), &bob.store).await.unwrap();
        assert!(bob.store.list("room:r1").unwrap().is_empty());
        assert!(world.backups.lock().unwrap().is_empty());
    }
}

#[test]
fn search_finds_text_in_every_room_newest_first_and_skips_what_is_gone() {
    use crate::history;
    let pc = pc("ana");
    let add = |room: &str, id: &str, at: i64, text: &str| history::apply(&pc.store, room, id, "ana", at, &send::text(text).into()).unwrap();
    add("r1", "m1", 1, "Pizza tonight?");
    add("r1", "m2", 2, "no");
    add("r2", "m3", 3, "more pizza");
    let gone = history::Message { id: "m4".into(), at: 4, text: "pizza".into(), expires_at: Some(1), ..Default::default() };
    history::insert(&pc.store, "r2", &gone).unwrap();
    history::placeholder(&pc.store, "r2", "m5", "bo", 5).unwrap();

    let ids = |room, query, limit| history::search(&pc.store, room, query, limit).unwrap().into_iter().map(|(room, m)| (room, m.id)).collect::<Vec<_>>();
    let hit = |room: &str, id: &str| (room.to_string(), id.to_string());
    assert_eq!(ids(None, " PIZZA ", 9), [hit("r2", "m3"), hit("r1", "m1")]);
    assert_eq!(ids(None, "pizza", 1), [hit("r2", "m3")]);
    assert_eq!(ids(Some("r1"), "pizza", 9), [hit("r1", "m1")]);
    assert!(ids(None, "  ", 9).is_empty());
}

#[test]
fn only_a_real_recovery_code_goes_into_the_saved_file() {
    let code = RecoveryCode::new().unwrap().to_string();
    assert_eq!(super::recovery_file(&code).unwrap(), format!("Chimaera chat recovery code\n\n{code}\n"));
    assert!(super::recovery_file("rm -rf /").is_err());
}
