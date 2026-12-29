//! The other person in a chat: whether they can get the new format, the key notice, and the
//! safety number.

use super::restore::NOT_SET_UP;
use super::send::{self, KEY_CHANGED, PEER_NOT_READY};
use super::server::Server;
use super::setup::{load, save};
use super::store::ChatStore;
use serde::Serialize;
use shaiyon_ratchet::{Contact, safety_number};

pub const NUMBER_CHANGED: &str = "The safety number changed while it was on screen. Compare the new one.";

#[derive(Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    /// They have a device list, so the new format can reach them.
    pub ready: bool,
    pub verified: bool,
    /// Their account key changed since this PC last saw it: show the key notice.
    pub key_changed: bool,
    /// The change was to a verified key, so sending waits until the user accepts it.
    pub blocked: bool,
}

pub async fn peer<S: Server>(server: &S, store: &ChatStore, peer: &str) -> Result<Peer, String> {
    let Some(list) = server.device_list(peer).await? else { return Ok(Peer::default()) };
    match send::review(store, peer, &list) {
        Ok(_) => {}
        Err(e) if e == KEY_CHANGED => return Ok(Peer { ready: true, verified: true, key_changed: true, blocked: true }),
        Err(e) => return Err(e),
    }
    let contact: Contact = load(store, "contact", peer)?.ok_or(PEER_NOT_READY)?;
    Ok(Peer { ready: true, verified: contact.verified, key_changed: store.get("key_changed", peer)?.is_some(), blocked: false })
}

/// `peer`, when it has nothing new to save, so it needs no chat lock. None: ask `peer`.
pub async fn unchanged<S: Server>(server: &S, store: &ChatStore, peer: &str) -> Result<Option<Peer>, String> {
    let Some(list) = server.device_list(peer).await? else { return Ok(Some(Peer::default())) };
    let Some(known) = load::<Contact>(store, "contact", peer)? else { return Ok(None) };
    if !Contact::review(Some(&known), peer, &list).is_ok_and(|r| !r.key_changed && r.contact == known) {
        return Ok(None);
    }
    Ok(Some(Peer { ready: true, verified: known.verified, key_changed: store.get("key_changed", peer)?.is_some(), blocked: false }))
}

/// The key the server holds now, unverified and not stored, so a changed key shows its new number.
async fn current<S: Server>(server: &S, peer: &str) -> Result<Contact, String> {
    let list = server.device_list(peer).await?.ok_or(PEER_NOT_READY)?;
    Contact::review(None, peer, &list).map(|r| r.contact).map_err(|e| e.to_string())
}

pub async fn number<S: Server>(server: &S, store: &ChatStore, uid: &str, peer: &str) -> Result<String, String> {
    let own: Contact = load(store, "contact", uid)?.ok_or(NOT_SET_UP)?;
    Ok(safety_number(&own, &current(server, peer).await?))
}

/// Marks the peer verified against the `number` the user compared, or unverified with None.
/// Verifying takes the key the number was made from, so it also clears the key notice.
pub async fn verify<S: Server>(server: &S, store: &ChatStore, uid: &str, peer: &str, number: Option<&str>) -> Result<(), String> {
    let Some(number) = number else {
        let mut contact: Contact = load(store, "contact", peer)?.ok_or(PEER_NOT_READY)?;
        contact.verified = false;
        return save(store, "contact", peer, &contact);
    };
    let own: Contact = load(store, "contact", uid)?.ok_or(NOT_SET_UP)?;
    let mut contact = current(server, peer).await?;
    // The key may have changed since the number was shown; never verify one the user did not see.
    if safety_number(&own, &contact) != number {
        return Err(NUMBER_CHANGED.into());
    }
    contact.verified = true;
    save(store, "contact", peer, &contact)?;
    store.delete("key_changed", peer)
}

/// The user read the key notice: take the new key, unverified, and clear the notice.
pub async fn accept_key<S: Server>(server: &S, store: &ChatStore, peer: &str) -> Result<(), String> {
    save(store, "contact", peer, &current(server, peer).await?)?;
    store.delete("key_changed", peer)
}
