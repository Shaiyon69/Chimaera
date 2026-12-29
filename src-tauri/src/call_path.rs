//! Carries a call's packets past home routers on Linux. WebKitGTK's own network code (librice 0.4.3)
//! crashes on any relay address, and never connects when it answers from behind a router. So
//! WebKitGTK only talks to sockets on this computer, one for each address of the friend, and this
//! passes the packets on through one outside socket: straight to them, or through the relay.
//! The call's encryption is WebKitGTK's; nothing here can read it.
//!
//! shortcut: IPv4 and UDP only. Add TURN over TCP if calls fail on networks that block UDP.

use std::collections::HashMap;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use hmac::{Hmac, Mac};
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use tauri::async_runtime::{spawn, JoinHandle};
use tokio::net::UdpSocket;
use tokio::sync::oneshot;
use tokio::time::{sleep, timeout};

const STUN_SERVER: (&str, u16) = ("stun.l.google.com", 19302);
/// The relay forgets an address after 10 minutes and a permission after 5.
const RENEW: Duration = Duration::from_secs(240);
/// WebKitGTK asks the friend for consent every few seconds, so a quiet one is gone.
const IDLE: Duration = Duration::from_secs(60);
/// How soon an address the relay did not agree to is tried again.
const TICK: Duration = Duration::from_secs(5);
const RESENDS: [u64; 4] = [250, 500, 750, 1000];
/// Anyone can send to the outside socket, so the addresses it makes room for are limited.
const MAX_WAYS: usize = 64;

const COOKIE: [u8; 4] = [0x21, 0x12, 0xa4, 0x42];
const BINDING: u16 = 0x0001;
const ALLOCATE: u16 = 0x0003;
const REFRESH: u16 = 0x0004;
const CREATE_PERMISSION: u16 = 0x0008;
const SEND: u16 = 0x0016;
const DATA_INDICATION: u16 = 0x0017;
const SUCCESS: u16 = 0x0100;
const USERNAME: u16 = 0x0006;
const INTEGRITY: u16 = 0x0008;
const ERROR_CODE: u16 = 0x0009;
const LIFETIME: u16 = 0x000d;
const PEER: u16 = 0x0012;
const DATA: u16 = 0x0013;
const REALM: u16 = 0x0014;
const NONCE: u16 = 0x0015;
const RELAYED: u16 = 0x0016;
const TRANSPORT: u16 = 0x0019;
const MAPPED: u16 = 0x0020;
const FINGERPRINT: u16 = 0x8028;

type Attributes<'a> = Vec<(u16, &'a [u8])>;

fn kind(packet: &[u8]) -> Option<u16> {
    (packet.len() >= 20 && packet[0] < 0x40 && packet[4..8] == COOKIE).then(|| u16::from_be_bytes([packet[0], packet[1]]))
}

fn attributes(packet: &[u8]) -> Option<Attributes<'_>> {
    kind(packet)?;
    let mut rest = packet.get(20..)?;
    let mut found = Vec::new();
    while rest.len() >= 4 {
        let size = u16::from_be_bytes([rest[2], rest[3]]) as usize;
        found.push((u16::from_be_bytes([rest[0], rest[1]]), rest.get(4..4 + size)?));
        rest = rest.get(4 + size.next_multiple_of(4)..).unwrap_or_default();
    }
    Some(found)
}

fn find<'a>(attributes: &Attributes<'a>, wanted: u16) -> Option<&'a [u8]> {
    attributes.iter().find(|(name, _)| *name == wanted).map(|(_, value)| *value)
}

fn push(packet: &mut Vec<u8>, name: u16, value: &[u8]) {
    packet.extend(name.to_be_bytes());
    packet.extend((value.len() as u16).to_be_bytes());
    packet.extend(value);
    packet.resize(packet.len().next_multiple_of(4), 0);
    let size = (packet.len() - 20) as u16;
    packet[2..4].copy_from_slice(&size.to_be_bytes());
}

fn message(kind: u16, id: &[u8], attributes: &[(u16, &[u8])]) -> Vec<u8> {
    let mut packet = [&kind.to_be_bytes()[..], &[0, 0], &COOKIE, id].concat();
    for (name, value) in attributes {
        push(&mut packet, *name, value);
    }
    packet
}

/// The signature covers a length that already counts it.
fn signer(before: &[u8], key: &[u8]) -> Hmac<Sha1> {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("any key length works");
    let size = (before.len() - 20 + 24) as u16;
    mac.update(&before[..2]);
    mac.update(&size.to_be_bytes());
    mac.update(&before[4..]);
    mac
}

fn sign(packet: &mut Vec<u8>, key: &[u8]) {
    let signature = signer(packet, key).finalize().into_bytes();
    push(packet, INTEGRITY, &signature);
}

/// Its checksum covers a length that already counts it.
fn push_fingerprint(packet: &mut Vec<u8>) {
    let end = packet.len();
    push(packet, FINGERPRINT, &[0; 4]);
    let sum = crc32fast::hash(&packet[..end]) ^ 0x5354_554e;
    packet[end + 4..].copy_from_slice(&sum.to_be_bytes());
}

fn xor_address(address: SocketAddrV4) -> [u8; 8] {
    let port = address.port().to_be_bytes();
    let ip = address.ip().octets();
    let mut value = [0, 1, port[0] ^ COOKIE[0], port[1] ^ COOKIE[1], 0, 0, 0, 0];
    (0..4).for_each(|i| value[4 + i] = ip[i] ^ COOKIE[i]);
    value
}

fn read_address(value: &[u8]) -> Option<SocketAddrV4> {
    let v: &[u8; 8] = value.try_into().ok()?;
    let port = u16::from_be_bytes([v[2] ^ COOKIE[0], v[3] ^ COOKIE[1]]);
    (v[1] == 1).then(|| SocketAddrV4::new(Ipv4Addr::from(std::array::from_fn::<u8, 4, _>(|i| v[4 + i] ^ COOKIE[i])), port))
}

/// The attributes a signature covers. None when it is missing or made with another password.
fn signed<'a>(packet: &'a [u8], password: &str) -> Option<Attributes<'a>> {
    let mut all = attributes(packet)?;
    let end = all.iter().position(|(name, _)| *name == INTEGRITY)?;
    let size = 20 + all[..end].iter().map(|(_, value)| 4 + value.len().next_multiple_of(4)).sum::<usize>();
    signer(&packet[..size], password.as_bytes()).verify_slice(all[end].1).ok()?;
    all.truncate(end);
    Some(all)
}

/// The friend's answer to a check names the address they saw. Seeing another one than its own,
/// librice drops the friend's choice of connection (its issue 168), so it gets to see its own.
/// None when the packet is no such answer, or not signed by the friend.
fn with_address(packet: &[u8], address: SocketAddrV4, password: &str) -> Option<Vec<u8>> {
    if kind(packet)? != BINDING | SUCCESS {
        return None;
    }
    let all = signed(packet, password)?;
    let own = xor_address(address);
    let kept: Vec<(u16, &[u8])> = all.iter().map(|&(name, value)| (name, if name == MAPPED { &own[..] } else { value })).collect();
    let mut changed = message(BINDING | SUCCESS, &packet[8..20], &kept);
    sign(&mut changed, password.as_bytes());
    push_fingerprint(&mut changed);
    Some(changed)
}

#[derive(Deserialize)]
pub struct Relay {
    host: String,
    port: u16,
    username: String,
    credential: String,
}

#[derive(Default)]
struct Login {
    username: String,
    credential: String,
    realm: Vec<u8>,
    nonce: Vec<u8>,
}

#[derive(Serialize)]
pub struct Opened {
    id: u32,
    /// Where WebKitGTK finds the sockets that stand for the friend.
    ip: Ipv4Addr,
    /// How the friend reaches this computer.
    direct: Option<SocketAddrV4>,
    relayed: Option<SocketAddrV4>,
}

struct Path {
    ip: Ipv4Addr,
    outside: UdpSocket,
    server: Option<SocketAddrV4>,
    login: Mutex<Login>,
    /// WebKitGTK's own socket, once it is known.
    webkit: Mutex<Option<SocketAddrV4>>,
    /// The friend's, for the answers they sign.
    password: Mutex<String>,
    /// WebKitGTK's, which the friend signs their checks with.
    own_password: Mutex<Option<String>>,
    /// The sockets that stand for the friend's addresses. True: through the relay.
    ways: Mutex<HashMap<(SocketAddrV4, bool), Arc<UdpSocket>>>,
    /// The friend's addresses, and whether the relay last agreed to let them through.
    allowed: Mutex<HashMap<Ipv4Addr, bool>>,
    waiting: Mutex<HashMap<[u8; 12], oneshot::Sender<Vec<u8>>>>,
    heard: Mutex<Instant>,
    /// None once closed, so that a `join` still on its way starts nothing.
    tasks: Mutex<Option<Vec<JoinHandle<()>>>>,
}

static PATHS: LazyLock<Mutex<HashMap<u32, Arc<Path>>>> = LazyLock::new(Mutex::default);
static NEXT: AtomicU32 = AtomicU32::new(1);

async fn resolve(host: &str, port: u16) -> Option<SocketAddrV4> {
    tokio::net::lookup_host((host, port)).await.ok()?.find_map(|found| match found {
        SocketAddr::V4(v4) => Some(v4),
        SocketAddr::V6(_) => None,
    })
}

fn v4(address: SocketAddr) -> Option<SocketAddrV4> {
    match address {
        SocketAddr::V4(v4) => Some(v4),
        SocketAddr::V6(_) => None,
    }
}

impl Path {
    /// Sends until it is answered.
    async fn request(&self, to: SocketAddrV4, packet: Vec<u8>) -> Option<Vec<u8>> {
        let id: [u8; 12] = packet[8..20].try_into().ok()?;
        let (tell, mut answer) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id, tell);
        let mut got = None;
        for wait in RESENDS {
            let _ = self.outside.send_to(&packet, to).await;
            if let Ok(answered) = timeout(Duration::from_millis(wait), &mut answer).await {
                got = answered.ok();
                break;
            }
        }
        self.waiting.lock().unwrap().remove(&id);
        got
    }

    /// Signed once the relay has said what to sign with.
    fn to_relay(&self, what: u16, with: &[(u16, &[u8])]) -> Vec<u8> {
        let login = self.login.lock().unwrap();
        let mut packet = message(what, &new_id(), with);
        if !login.nonce.is_empty() {
            push(&mut packet, USERNAME, login.username.as_bytes());
            push(&mut packet, REALM, &login.realm);
            push(&mut packet, NONCE, &login.nonce);
            let key = Md5::digest([login.username.as_bytes(), b":", &login.realm, b":", login.credential.as_bytes()].concat());
            sign(&mut packet, &key);
        }
        packet
    }

    async fn ask(&self, what: u16, with: &[(u16, &[u8])]) -> Result<Vec<u8>, String> {
        let server = self.server.ok_or("no relay")?;
        for _ in 0..3 {
            let answer = self.request(server, self.to_relay(what, with)).await.ok_or("the relay does not answer")?;
            if kind(&answer) == Some(what | SUCCESS) {
                return Ok(answer);
            }
            let said = attributes(&answer).ok_or("bad answer")?;
            let code = find(&said, ERROR_CODE).filter(|v| v.len() >= 4).map_or(0, |v| u16::from(v[2]) * 100 + u16::from(v[3]));
            let mut login = self.login.lock().unwrap();
            match (code, find(&said, NONCE)) {
                (401, Some(nonce)) if login.nonce.is_empty() => {
                    login.realm = find(&said, REALM).unwrap_or_default().to_vec();
                    login.nonce = nonce.to_vec();
                }
                (438, Some(nonce)) => login.nonce = nonce.to_vec(),
                _ => return Err(format!("the relay refused with {code}")),
            }
        }
        Err("the relay keeps refusing".into())
    }

    async fn allocate(&self) -> Result<(Option<SocketAddrV4>, SocketAddrV4), String> {
        let answer = self.ask(ALLOCATE, &[(TRANSPORT, &[17, 0, 0, 0]), (LIFETIME, &600u32.to_be_bytes())]).await?;
        let said = attributes(&answer).ok_or("bad answer")?;
        let relayed = find(&said, RELAYED).and_then(read_address).ok_or("no relay address")?;
        Ok((find(&said, MAPPED).and_then(read_address), relayed))
    }

    async fn seen_as(&self) -> Option<SocketAddrV4> {
        let server = resolve(STUN_SERVER.0, STUN_SERVER.1).await?;
        let answer = self.request(server, message(BINDING, &new_id(), &[])).await?;
        find(&attributes(&answer)?, MAPPED).and_then(read_address)
    }

    /// The relay only takes packets from addresses it was told of.
    async fn allow(&self, ips: Vec<Ipv4Addr>) {
        for ip in ips {
            let peer = xor_address(SocketAddrV4::new(ip, 0));
            let answer = self.ask(CREATE_PERMISSION, &[(PEER, &peer)]).await;
            self.allowed.lock().unwrap().insert(ip, answer.is_ok());
            if let Err(e) = answer {
                eprintln!("[call] the relay lets nothing through: {e}");
            }
        }
    }

    /// The addresses to tell the relay of: all of them, or only those it did not agree to yet.
    fn to_allow(&self, all: bool) -> Vec<Ipv4Addr> {
        self.allowed.lock().unwrap().iter().filter(|(_, agreed)| all || !**agreed).map(|(ip, _)| *ip).collect()
    }

    /// The socket that stands for this address of the friend.
    async fn way(self: &Arc<Self>, peer: SocketAddrV4, relayed: bool) -> Option<Arc<UdpSocket>> {
        if let Some(way) = self.ways.lock().unwrap().get(&(peer, relayed)) {
            return Some(way.clone());
        }
        let way = Arc::new(UdpSocket::bind((self.ip, 0)).await.ok()?);
        {
            let mut ways = self.ways.lock().unwrap();
            if ways.len() >= MAX_WAYS {
                return None;
            }
            // Two can come here at once.
            if let Some(way) = ways.get(&(peer, relayed)) {
                return Some(way.clone());
            }
            ways.insert((peer, relayed), way.clone());
        }
        let (path, socket) = (self.clone(), way.clone());
        self.run(async move {
            let mut buffer = vec![0; 65536];
            loop {
                let Ok((size, from)) = socket.recv_from(&mut buffer).await else { return };
                if v4(from) != *path.webkit.lock().unwrap() {
                    continue;
                }
                *path.heard.lock().unwrap() = Instant::now();
                let _ = match path.server.filter(|_| relayed) {
                    Some(server) => {
                        let packet = message(SEND, &new_id(), &[(PEER, &xor_address(peer)), (DATA, &buffer[..size])]);
                        path.outside.send_to(&packet, server).await
                    }
                    None => path.outside.send_to(&buffer[..size], peer).await,
                };
            }
        });
        Some(way)
    }

    /// Hands WebKitGTK a packet of the friend, from the socket that stands for where it came from.
    async fn deliver(self: &Arc<Self>, peer: SocketAddrV4, relayed: bool, packet: &[u8]) {
        let Some(webkit) = *self.webkit.lock().unwrap() else { return };
        let known = self.ways.lock().unwrap().contains_key(&(peer, relayed));
        // The friend's router can show another address than they know of. They start with a check,
        // and only they can sign it: a stranger's would use up the room for new addresses.
        if !known {
            let own = self.own_password.lock().unwrap();
            let Some(own) = own.as_deref() else { return };
            if kind(packet) != Some(BINDING) || signed(packet, own).is_none() {
                return;
            }
        }
        let Some(way) = self.way(peer, relayed).await else { return };
        let changed = with_address(packet, webkit, &self.password.lock().unwrap());
        let _ = way.send_to(changed.as_deref().unwrap_or(packet), webkit).await;
    }

    async fn listen(self: Arc<Self>) {
        let mut buffer = vec![0; 65536];
        loop {
            let Ok((size, from)) = self.outside.recv_from(&mut buffer).await else { return };
            let (packet, Some(from)) = (&buffer[..size], v4(from)) else { continue };
            if kind(packet).is_some() {
                let waiting = self.waiting.lock().unwrap().remove(&packet[8..20]);
                if let Some(tell) = waiting {
                    let _ = tell.send(packet.to_vec());
                    continue;
                }
            }
            if Some(from) != self.server {
                self.deliver(from, false, packet).await;
            } else if kind(packet) == Some(DATA_INDICATION) {
                let Some(said) = attributes(packet) else { continue };
                if let (Some(peer), Some(data)) = (find(&said, PEER).and_then(read_address), find(&said, DATA)) {
                    self.deliver(peer, true, data).await;
                }
            }
        }
    }

    async fn reach(self: &Arc<Self>, peer: SocketAddrV4) -> [Option<u16>; 2] {
        let mut ports = [None; 2];
        for relayed in [false, true] {
            if relayed && self.server.is_none() {
                continue;
            }
            let way = self.way(peer, relayed).await;
            ports[usize::from(relayed)] = way.and_then(|way| Some(way.local_addr().ok()?.port()));
        }
        let new = self.server.is_some() && {
            let mut allowed = self.allowed.lock().unwrap();
            !allowed.contains_key(peer.ip()) && allowed.insert(*peer.ip(), false).is_none()
        };
        if new {
            let path = self.clone();
            self.run(async move { path.allow(vec![*peer.ip()]).await });
        }
        ports
    }

    /// Keeps the relay from forgetting this path, and closes it once WebKitGTK is done with it.
    async fn keep(self: Arc<Self>, id: u32) {
        let mut renewed = Instant::now();
        loop {
            sleep(TICK).await;
            if self.heard.lock().unwrap().elapsed() > IDLE {
                spawn(close(id));
                return;
            }
            if self.server.is_none() {
                continue;
            }
            if renewed.elapsed() < RENEW {
                self.allow(self.to_allow(false)).await;
                continue;
            }
            renewed = Instant::now();
            if let Err(e) = self.ask(REFRESH, &[(LIFETIME, &600u32.to_be_bytes())]).await {
                eprintln!("[call] the relay was not renewed: {e}");
            }
            self.allow(self.to_allow(true)).await;
        }
    }

    fn run(&self, work: impl std::future::Future<Output = ()> + Send + 'static) {
        if let Some(tasks) = self.tasks.lock().unwrap().as_mut() {
            tasks.push(spawn(work));
        }
    }
}

fn new_id() -> [u8; 12] {
    std::array::from_fn({
        let random = uuid::Uuid::new_v4().into_bytes();
        move |i| random[i]
    })
}

/// The address this computer reaches the internet from. Nothing is sent.
async fn own_ip() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").await.ok()?;
    socket.connect("1.1.1.1:53").await.ok()?;
    v4(socket.local_addr().ok()?).map(|own| *own.ip())
}

/// WebKitGTK reaches the others itself, and the relay refuses them.
fn is_public(ip: Ipv4Addr) -> bool {
    let shared = ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64;
    !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_multicast() || ip.is_broadcast() || ip.is_unspecified() || shared)
}

/// A way out for one connection of a call.
pub async fn open(relay: Option<Relay>) -> Result<Opened, String> {
    let ip = own_ip().await.ok_or("no network")?;
    let server = match &relay {
        Some(relay) => resolve(&relay.host, relay.port).await,
        None => None,
    };
    open_from(ip, server, relay).await
}

async fn open_from(ip: Ipv4Addr, server: Option<SocketAddrV4>, relay: Option<Relay>) -> Result<Opened, String> {
    let (username, credential) = relay.map(|relay| (relay.username, relay.credential)).unwrap_or_default();
    let path = Arc::new(Path {
        ip,
        outside: UdpSocket::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?,
        server,
        login: Mutex::new(Login { username, credential, ..Login::default() }),
        webkit: Mutex::default(),
        password: Mutex::default(),
        own_password: Mutex::default(),
        ways: Mutex::default(),
        allowed: Mutex::default(),
        waiting: Mutex::default(),
        heard: Mutex::new(Instant::now()),
        tasks: Mutex::new(Some(Vec::new())),
    });
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    path.run(path.clone().listen());
    path.run(path.clone().keep(id));
    PATHS.lock().unwrap().insert(id, path.clone());

    let (direct, relayed) = match server {
        Some(_) => match path.allocate().await {
            Ok((seen, relayed)) => (seen, Some(relayed)),
            Err(e) => {
                eprintln!("[call] no relay: {e}");
                (path.seen_as().await, None)
            }
        },
        None => (path.seen_as().await, None),
    };
    Ok(Opened { id, ip, direct, relayed })
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ends {
    /// The port of WebKitGTK's own socket.
    webkit: Option<u16>,
    password: Option<String>,
    own_password: Option<String>,
    #[serde(default)]
    peers: Vec<SocketAddrV4>,
}

/// Tells a path who is at its ends. Gives, for each address of the friend, the port that stands for
/// it when reached straight and through the relay.
pub async fn join(id: u32, ends: Ends) -> Result<Vec<[Option<u16>; 2]>, String> {
    let path = PATHS.lock().unwrap().get(&id).cloned().ok_or("this call path is closed")?;
    if let Some(port) = ends.webkit {
        *path.webkit.lock().unwrap() = Some(SocketAddrV4::new(path.ip, port));
    }
    if let Some(password) = ends.password {
        *path.password.lock().unwrap() = password;
    }
    if let Some(password) = ends.own_password {
        *path.own_password.lock().unwrap() = Some(password);
    }
    let mut ports = Vec::new();
    for peer in &ends.peers {
        ports.push(if is_public(*peer.ip()) { path.reach(*peer).await } else { [None; 2] });
    }
    Ok(ports)
}

pub async fn close(id: u32) {
    let Some(path) = PATHS.lock().unwrap().remove(&id) else { return };
    for task in path.tasks.lock().unwrap().take().into_iter().flatten() {
        task.abort();
    }
    if let Some(server) = path.server {
        let packet = path.to_relay(REFRESH, &[(LIFETIME, &[0; 4])]);
        let _ = path.outside.send_to(&packet, server).await;
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    /// RFC 5769, 2.2: a signed answer that saw 192.0.2.1:32853.
    const ANSWER: &str = "0101003c2112a442b7e7a701bc34d686fa87dfae8022000b7465737420766563746f7220002000080001a147e112a643000800142b91f599fd9e90c38c7489f92af9ba53f06be7d780280004c07d4c96";
    const PASSWORD: &str = "VOkJxbRl1RmTxUk/WvJxBt";

    fn bytes(hex: &str) -> Vec<u8> {
        (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect()
    }

    #[test]
    fn an_answer_names_another_address_and_stays_signed() {
        let answer = bytes(ANSWER);
        let mut again = answer[..answer.len() - 8].to_vec();
        push_fingerprint(&mut again);
        assert_eq!(again, answer);

        let own: SocketAddrV4 = "192.168.1.5:40000".parse().unwrap();
        let changed = with_address(&answer, own, PASSWORD).unwrap();
        assert_eq!(find(&attributes(&changed).unwrap(), MAPPED).and_then(read_address), Some(own));
        // Only a signed one is changed, so this also checks the new signature.
        assert!(with_address(&changed, own, PASSWORD).is_some());
        assert!(with_address(&answer, own, "wrong").is_none());
        assert!(with_address(&[0x80; 40], own, PASSWORD).is_none());
    }

    #[test]
    fn cut_off_packets_are_no_problem() {
        let answer = bytes(ANSWER);
        for size in 0..answer.len() {
            let _ = with_address(&answer[..size], SocketAddrV4::new(Ipv4Addr::LOCALHOST, 1), PASSWORD);
        }
    }

    /// The relay below refuses this address the first time.
    const REFUSED_ONCE: Ipv4Addr = Ipv4Addr::new(127, 0, 0, 9);

    /// A relay with one customer, which only signs in with the right password.
    async fn relay(socket: UdpSocket, relayed: UdpSocket) {
        let key = Md5::digest(b"me:home:secret");
        let (mut buffer, mut other) = (vec![0; 2000], vec![0; 2000]);
        let mut customer = None;
        let mut allowed = HashSet::new();
        let mut refused = false;
        loop {
            tokio::select! {
                Ok((size, from)) = socket.recv_from(&mut buffer) => {
                    let packet = &buffer[..size];
                    let (what, said) = (kind(packet).unwrap(), attributes(packet).unwrap());
                    if what == SEND {
                        let to = find(&said, PEER).and_then(read_address).unwrap();
                        if allowed.contains(to.ip()) {
                            relayed.send_to(find(&said, DATA).unwrap(), to).await.unwrap();
                        }
                        continue;
                    }
                    let Some(signature) = find(&said, INTEGRITY) else {
                        let refusal = message(what | 0x0110, &packet[8..20], &[(ERROR_CODE, &[0, 0, 4, 1]), (REALM, b"home"), (NONCE, b"once")]);
                        socket.send_to(&refusal, from).await.unwrap();
                        continue;
                    };
                    signer(&packet[..size - 24], &key).verify_slice(signature).unwrap();
                    customer = Some(from);
                    if let Some(peer) = find(&said, PEER).and_then(read_address) {
                        if *peer.ip() == REFUSED_ONCE && !std::mem::replace(&mut refused, true) {
                            let refusal = message(what | 0x0110, &packet[8..20], &[(ERROR_CODE, &[0, 0, 4, 3])]);
                            socket.send_to(&refusal, from).await.unwrap();
                            continue;
                        }
                        allowed.insert(*peer.ip());
                    }
                    let own = xor_address(v4(relayed.local_addr().unwrap()).unwrap());
                    let seen = xor_address(v4(from).unwrap());
                    socket.send_to(&message(what | SUCCESS, &packet[8..20], &[(RELAYED, &own), (MAPPED, &seen)]), from).await.unwrap();
                }
                Ok((size, from)) = relayed.recv_from(&mut other) => {
                    let peer = xor_address(v4(from).unwrap());
                    let packet = message(DATA_INDICATION, &new_id(), &[(PEER, &peer), (DATA, &other[..size])]);
                    socket.send_to(&packet, customer.unwrap()).await.unwrap();
                }
            }
        }
    }

    async fn local() -> (UdpSocket, SocketAddrV4) {
        let socket = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let address = v4(socket.local_addr().unwrap()).unwrap();
        (socket, address)
    }

    async fn next(socket: &UdpSocket) -> (Vec<u8>, SocketAddrV4) {
        let mut buffer = vec![0; 2000];
        let (size, from) = timeout(Duration::from_secs(5), socket.recv_from(&mut buffer)).await.expect("no packet").unwrap();
        (buffer[..size].to_vec(), v4(from).unwrap())
    }

    #[tokio::test]
    async fn packets_go_both_ways_straight_and_through_the_relay() {
        let ((server, server_at), (relayed, relayed_at)) = (local().await, local().await);
        tokio::spawn(relay(server, relayed));
        let login = Relay { host: String::new(), port: 0, username: "me".into(), credential: "secret".into() };
        let opened = open_from(Ipv4Addr::LOCALHOST, Some(server_at), Some(login)).await.unwrap();
        assert_eq!(opened.relayed, Some(relayed_at));
        let direct = opened.direct.unwrap();

        let ((webkit, webkit_at), (friend, friend_at)) = (local().await, local().await);
        join(opened.id, Ends { webkit: Some(webkit_at.port()), own_password: Some("mine".into()), ..Ends::default() }).await.unwrap();
        let path = PATHS.lock().unwrap()[&opened.id].clone();
        path.allow(vec![*friend_at.ip()]).await;
        let ports = path.reach(friend_at).await;

        for (port, outside) in [(ports[0], direct), (ports[1], relayed_at)] {
            let way = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port.unwrap());
            webkit.send_to(b"hello", way).await.unwrap();
            assert_eq!(next(&friend).await, (b"hello".to_vec(), outside));
            friend.send_to(b"hi", outside).await.unwrap();
            assert_eq!(next(&webkit).await, (b"hi".to_vec(), way));
        }

        // One the relay refuses is still to be told of, until it agrees.
        path.allow(vec![REFUSED_ONCE]).await;
        assert_eq!(path.to_allow(false), [REFUSED_ONCE]);
        path.allow(path.to_allow(false)).await;
        assert!(path.to_allow(false).is_empty());
        assert_eq!(path.to_allow(true).len(), 2);

        // From an address nobody told of: only a check the friend signed gets in.
        let (stranger, _) = local().await;
        stranger.send_to(b"noise", direct).await.unwrap();
        let mut check = message(BINDING, &new_id(), &[]);
        stranger.send_to(&check, direct).await.unwrap();
        let mut forged = check.clone();
        sign(&mut forged, b"");
        stranger.send_to(&forged, direct).await.unwrap();
        sign(&mut check, b"mine");
        stranger.send_to(&check, direct).await.unwrap();
        assert_eq!(next(&webkit).await.0, check);

        close(opened.id).await;
        assert!(join(opened.id, Ends::default()).await.is_err());
        // A `join` that was already on its way leaves nothing running.
        path.reach(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 9)).await;
        sleep(Duration::from_millis(50)).await;
        assert_eq!(Arc::strong_count(&path), 1);
    }

    #[test]
    fn only_public_addresses_need_a_path() {
        assert!(is_public(Ipv4Addr::new(8, 8, 8, 8)));
        for ip in [[192, 168, 1, 2], [100, 107, 2, 3], [127, 0, 0, 1], [10, 0, 0, 1]] {
            assert!(!is_public(ip.into()));
        }
    }
}
