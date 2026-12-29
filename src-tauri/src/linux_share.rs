//! Shares the screen and the sound of other apps from Linux. WebKitGTK's own share takes no
//! sound, and no picture from desktops that only offer tiled buffers (niri on AMD). Chimaera asks
//! the desktop itself (the user still picks in the system's window), shows the picture to the
//! webview as a camera whose name starts with `NAME`, and sends it the sound as `on-screen-sound` events.

use std::collections::HashMap;
use std::io::Read;
use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd, OwnedFd};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use base64::Engine;
use gstreamer as gst;
use gst::prelude::*;
use gtk::gio::prelude::UnixFDListExtManual;
use gtk::gio::{self, Cancellable, DBusCallFlags, DBusConnection, DBusSignalFlags};
use gtk::glib::variant::ObjectPath;
use gtk::glib::{MainContext, ToVariant, Variant, VariantDict};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

/// The renderer tells shared screens from real cameras by this (call-media.ts).
const NAME: &str = "ChimaeraScreen";
const HUB: &str = "chimaera_share_in";
const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const SCREEN_CAST: &str = "org.freedesktop.portal.ScreenCast";
/// 20 ms of 16-bit stereo at 48 kHz.
const SOUND_PIECE: usize = 3840;
const FRAME: Duration = Duration::from_millis(32);
const RELINK: Duration = Duration::from_secs(1);

struct Share {
    name: String,
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

static SHARE: Mutex<Option<Share>> = Mutex::new(None);

/// Asks for a screen and shares it until `stop`. Gives the camera's name, or none when this
/// computer lacks what it needs; an error when the user picked nothing or it failed.
pub fn start(app: &AppHandle) -> Result<Option<String>, String> {
    let elements = ["pipewiresrc", "pipewiresink", "glupload", "glcolorconvert", "gldownload", "videoscale", "capssetter", "appsrc"];
    if gst::init().is_err() || elements.iter().any(|name| gst::ElementFactory::find(name).is_none()) {
        return Ok(None);
    }
    let (ready, started) = mpsc::channel();
    // A new name each time: WebKitGTK opens a camera it has seen before by its old, dead node, and
    // gets another camera's picture or none.
    let name = format!("{NAME}-{}", token());
    {
        let mut share = SHARE.lock().unwrap();
        end(share.take());
        let stop = Arc::new(AtomicBool::new(false));
        let app = app.clone();
        let flag = stop.clone();
        let camera = name.clone();
        let thread = std::thread::spawn(move || {
            // Signals of the desktop arrive on this thread, not on the window's.
            let context = MainContext::new();
            let result = context.with_thread_default(|| run(&app, &context, &flag, camera, &ready)).unwrap_or_else(|e| Err(e.to_string()));
            if let Err(error) = result {
                // Nobody waits for this once it has started.
                if let Err(late) = ready.send(Err(error)) {
                    eprintln!("[screen-share] {:?}", late.0);
                }
            }
            if !flag.load(Ordering::Relaxed) {
                let _ = app.emit_to("main", "on-screen-share-ended", ());
            }
        });
        *share = Some(Share { name, stop, thread });
    }
    started.recv().map_err(|_| "The screen share stopped".to_string())?.map(Some)
}

/// Ends the share with this camera name. Waits for it, so the next one does not meet its camera.
/// A late stop from an earlier call must not end the share that replaced its own.
pub fn stop(name: &str) {
    let mut share = SHARE.lock().unwrap();
    if share.as_ref().is_some_and(|share| share.name == name) {
        end(share.take());
    }
}

/// Ends whichever share runs, once the page that showed it is gone.
pub fn stop_any() {
    end(SHARE.lock().unwrap().take());
}

fn end(share: Option<Share>) {
    if let Some(share) = share {
        share.stop.store(true, Ordering::Relaxed);
        let _ = share.thread.join();
    }
}

fn run(app: &AppHandle, context: &MainContext, stop: &AtomicBool, name: String, ready: &mpsc::Sender<Result<String, String>>) -> Result<(), String> {
    let portal = Portal::open(context, stop)?;
    let (node, size) = portal.pick()?;
    let fd = portal.pipewire()?;
    let closed = portal.closed();

    let (picture, camera, blank) = show(&name, node, size, Some(&fd))?;
    // The picture alone is still worth sharing.
    let mut sound = Sound::play(app).inspect_err(|e| eprintln!("[screen-share] no sound: {e}")).ok();
    let _ = ready.send(Ok(name));

    let mut linked: Option<Instant> = None;
    let mut warned = false;
    while !stop.load(Ordering::Relaxed) && !closed.load(Ordering::Relaxed) {
        while context.iteration(false) {}
        blank.show();
        picture.check()?;
        camera.check()?;
        // For example a PipeWire whose pw-cat lacks one of the options.
        if let Some(status) = sound.as_mut().and_then(|sound| sound.recorder.try_wait().ok().flatten()) {
            eprintln!("[screen-share] the sound recorder stopped: {status}");
            sound = None;
        }
        if let Some(sound) = sound.as_ref().filter(|_| linked.is_none_or(|at| at.elapsed() > RELINK)) {
            if let Err(error) = link_apps(&sound.hub) {
                if !warned {
                    eprintln!("[screen-share] could not reach other apps' sound: {error}");
                }
                warned = true;
            }
            linked = Some(Instant::now());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

/// Stops with its owner, however that ends.
struct Pipeline(gst::Pipeline);

impl Pipeline {
    fn parse(description: &str) -> Result<Self, String> {
        let element = gst::parse_launch(description).map_err(|e| e.to_string())?;
        Ok(Self(element.downcast::<gst::Pipeline>().map_err(|_| "not a pipeline")?))
    }

    fn play(&self) -> Result<(), String> {
        self.0.set_state(gst::State::Playing).map(|_| ()).map_err(|e| e.to_string())
    }

    fn check(&self) -> Result<(), String> {
        let message = self.0.bus().and_then(|bus| bus.pop_filtered(&[gst::MessageType::Error, gst::MessageType::Eos]));
        match message.as_ref().map(|message| message.view()) {
            Some(gst::MessageView::Error(error)) => Err(error.error().to_string()),
            Some(_) => Err("the picture ended".into()),
            None => Ok(()),
        }
    }
}

impl Drop for Pipeline {
    fn drop(&mut self) {
        let _ = self.0.set_state(gst::State::Null);
    }
}

/// The largest picture of this shape within 1080p, in sizes video formats accept.
fn fit((width, height): (i32, i32)) -> (i32, i32) {
    if width <= 0 || height <= 0 {
        return (1920, 1080);
    }
    let scale = (1920.0 / f64::from(width)).min(1080.0 / f64::from(height));
    let even = |side: i32| (((f64::from(side) * scale / 4.0).round() as i32) * 4).max(16);
    (even(width), even(height))
}

/// Black until the first real picture, so the webview finds a camera that works at once. niri's
/// "Dynamic Cast Target" sends nothing until the user sets a window.
struct Blank {
    seen: Arc<AtomicBool>,
    input: gst::Element,
    sample: gst::Sample,
}

impl Blank {
    fn new(input: gst::Element, caps: &gst::Caps, (width, height): (i32, i32)) -> Self {
        let pixels = (width * height) as usize;
        let mut black = vec![16u8; pixels];
        black.resize(pixels * 3 / 2, 128);
        let sample = gst::Sample::builder().buffer(&gst::Buffer::from_slice(black)).caps(caps).build();
        Self { seen: Arc::default(), input, sample }
    }

    fn show(&self) {
        if !self.seen.load(Ordering::Relaxed) {
            let _ = self.input.emit_by_name::<gst::FlowReturn>("push-sample", &[&self.sample]);
        }
    }
}

/// Shows the picked screen as a camera. Two pipelines, because PipeWire's source and sink stop
/// after one frame when they share one.
fn show(name: &str, node: u32, size: (i32, i32), fd: Option<&OwnedFd>) -> Result<(Pipeline, Pipeline, Blank), String> {
    let camera = Pipeline::parse(&format!(
        "appsrc name=in is-live=true format=time do-timestamp=true max-buffers=2 leaky-type=downstream \
         ! pipewiresink sync=false mode=provide stream-properties=\"p,media.class=Video/Source,media.role=Camera,\
         node.name={name},node.description={name}\""
    ))?;
    let (width, height) = fit(size);
    // Through the graphics card: it is what reads tiled buffers. The size and rate stay fixed, or
    // a resized window would stall the webview. A still screen repeats its picture.
    let picture = Pipeline::parse(&format!(
        "pipewiresrc name=src path={node} do-timestamp=true keepalive-time=100 ! glupload ! glcolorconvert \
         ! video/x-raw(memory:GLMemory),format=NV12 ! gldownload ! videoscale add-borders=true \
         ! video/x-raw,format=NV12,width={width},height={height},pixel-aspect-ratio=1/1 \
         ! capssetter caps=video/x-raw,framerate=30/1 ! fakesink name=out sync=false"
    ))?;

    let source = picture.0.by_name("src").ok_or("no source")?;
    if let Some(fd) = fd {
        source.set_property("fd", fd.as_raw_fd());
    }
    // niri sends as many frames as the monitor shows, up to 240 a second.
    let last = Mutex::new(None::<Instant>);
    source.static_pad("src").ok_or("no pad")?.add_probe(gst::PadProbeType::BUFFER, move |_, _| {
        let mut last = last.lock().unwrap();
        if last.is_some_and(|at| at.elapsed() < FRAME) {
            return gst::PadProbeReturn::Drop;
        }
        *last = Some(Instant::now());
        gst::PadProbeReturn::Ok
    });
    let input = camera.0.by_name("in").ok_or("no input")?;
    // The same for the black and the real picture: a change of format would stall the webview.
    let caps = gst::Caps::builder("video/x-raw")
        .field("format", "NV12")
        .field("width", width)
        .field("height", height)
        .field("framerate", gst::Fraction::new(30, 1))
        .field("pixel-aspect-ratio", gst::Fraction::new(1, 1))
        .field("interlace-mode", "progressive")
        .field("multiview-mode", "mono")
        .build();
    let blank = Blank::new(input.clone(), &caps, (width, height));
    let seen = blank.seen.clone();
    let out = picture.0.by_name("out").and_then(|out| out.static_pad("sink")).ok_or("no output")?;
    out.add_probe(gst::PadProbeType::BUFFER, move |_, info| {
        if let Some(buffer) = info.buffer() {
            seen.store(true, Ordering::Relaxed);
            let sample = gst::Sample::builder().buffer(buffer).caps(&caps).build();
            let _ = input.emit_by_name::<gst::FlowReturn>("push-sample", &[&sample]);
        }
        gst::PadProbeReturn::Ok
    });
    camera.play()?;
    picture.play()?;
    Ok((picture, camera, blank))
}

/// Other apps are linked into this recorder. A process of its own, because GStreamer's PipeWire
/// source blocks until something is linked to it.
struct Sound {
    recorder: Child,
    hub: String,
}

impl Sound {
    fn play(app: &AppHandle) -> Result<Self, String> {
        // One left behind by a crash must not take this one's links.
        let hub = format!("{HUB}_{}", token());
        let mut command = Command::new("pw-cat");
        // Target 0: linked to nothing by itself, or it would record the microphone.
        let mut recorder = crate::proton::use_host_env(&mut command)
            .args(["--record", "--raw", "--target", "0", "--format", "s16", "--rate", "48000", "--channels", "2", "--latency", "20ms"])
            .args(["-P", &serde_json::json!({ "node.name": hub }).to_string(), "-"])
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| format!("pw-cat: {e}"))?;
        let mut samples = recorder.stdout.take().ok_or("no sound output")?;
        let app = app.clone();
        std::thread::spawn(move || {
            let mut piece = [0u8; SOUND_PIECE];
            while samples.read_exact(&mut piece).is_ok() {
                let _ = app.emit_to("main", "on-screen-sound", base64::engine::general_purpose::STANDARD.encode(piece));
            }
        });
        Ok(Self { recorder, hub })
    }
}

impl Drop for Sound {
    fn drop(&mut self) {
        let _ = self.recorder.kill();
        let _ = self.recorder.wait();
    }
}

fn tool(name: &str, args: &[String]) -> Result<Vec<u8>, String> {
    let mut command = Command::new(name);
    let output = crate::proton::use_host_env(&mut command).args(args).output().map_err(|e| format!("{name}: {e}"))?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(format!("{name}: {}", String::from_utf8_lossy(&output.stderr).trim()))
    }
}

fn link_apps(hub: &str) -> Result<(), String> {
    let graph: Vec<Value> = serde_json::from_slice(&tool("pw-dump", &[])?).map_err(|e| e.to_string())?;
    for (from, to) in missing_links(&graph, hub, is_own_sound) {
        // An app can go away in between; the next round sees that.
        if let Err(error) = tool("pw-link", &[from.to_string(), to.to_string()]) {
            eprintln!("[screen-share] {error}");
        }
    }
    Ok(())
}

/// The call plays in this app's web process. Shared back, friends would hear themselves.
fn is_own_sound(pid: u32) -> bool {
    let own = std::process::id();
    if pid == own {
        return true;
    }
    // "pid (name) state parent ...": a game Chimaera started is its child too, but not a web process.
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
    let Some((name, rest)) = stat.rsplit_once(')') else { return false };
    name.contains("(WebKit") && rest.split_whitespace().nth(1).and_then(|parent| parent.parse().ok()) == Some(own)
}

/// Port pairs (app's output, hub's input) still to be linked.
fn missing_links(graph: &[Value], hub: &str, is_own: impl Fn(u32) -> bool) -> Vec<(u64, u64)> {
    let of_type = |kind: &'static str| graph.iter().filter(move |item| item["type"].as_str().is_some_and(|t| t.ends_with(kind)));
    let Some(hub) = of_type(":Node").find(|node| node["info"]["props"]["node.name"] == hub).and_then(|node| node["id"].as_u64()) else {
        return vec![];
    };
    let mut ports: HashMap<u64, Vec<(u64, &str)>> = HashMap::new();
    for port in of_type(":Port") {
        let props = &port["info"]["props"];
        let is_hub = props["node.id"] == hub;
        // A player also has monitor ports, which would double it.
        if port["info"]["direction"] != if is_hub { "input" } else { "output" } || props["port.monitor"] == true {
            continue;
        }
        if let (Some(id), Some(node)) = (port["id"].as_u64(), props["node.id"].as_u64()) {
            ports.entry(node).or_default().push((id, props["audio.channel"].as_str().unwrap_or("MONO")));
        }
    }
    let links: Vec<_> = of_type(":Link").map(|link| &link["info"]).collect();
    let mut missing = vec![];
    for node in of_type(":Node") {
        let props = &node["info"]["props"];
        let Some(id) = node["id"].as_u64() else { continue };
        let pid = props["application.process.id"].as_u64().and_then(|pid| u32::try_from(pid).ok());
        if props["media.class"] != "Stream/Output/Audio" || pid.is_some_and(&is_own) {
            continue;
        }
        // Without a real output to set the pace, the link would halt PipeWire's other sound.
        if !links.iter().any(|link| link["output-node-id"] == id && link["input-node-id"] != hub) {
            continue;
        }
        for (from, channel) in ports.get(&id).into_iter().flatten() {
            for (to, side) in ports.get(&hub).into_iter().flatten() {
                let done = links.iter().any(|link| link["output-port-id"] == *from && link["input-port-id"] == *to);
                if !done && plays_on(channel, side) {
                    missing.push((*from, *to));
                }
            }
        }
    }
    missing
}

/// Whether an app's channel belongs on this side (FL or FR) of the shared stereo.
fn plays_on(channel: &str, side: &str) -> bool {
    match channel {
        "LFE" => false,
        _ if channel.ends_with('L') => side == "FL",
        _ if channel.ends_with('R') => side == "FR",
        _ => true,
    }
}

/// The desktop's own screen picker. The share ends when this closes.
struct Portal<'a> {
    bus: DBusConnection,
    session: String,
    context: &'a MainContext,
    stop: &'a AtomicBool,
}

impl<'a> Portal<'a> {
    fn open(context: &'a MainContext, stop: &'a AtomicBool) -> Result<Self, String> {
        let bus = gio::bus_get_sync(gio::BusType::Session, Cancellable::NONE).map_err(|e| e.to_string())?;
        // GLib's shared connection otherwise ends the process when the bus goes away.
        bus.set_exit_on_close(false);
        let mut portal = Self { bus, session: String::new(), context, stop };
        let options = VariantDict::new(None);
        options.insert("session_handle_token", token());
        let reply = portal.request("CreateSession", options, |options| (options,).to_variant())?;
        portal.session = reply.lookup::<String>("session_handle").ok().flatten().ok_or("no session")?;
        Ok(portal)
    }

    /// The picked PipeWire node and its size.
    fn pick(&self) -> Result<(u32, (i32, i32)), String> {
        let session = ObjectPath::try_from(self.session.as_str()).map_err(|e| e.to_string())?;
        let options = VariantDict::new(None);
        // Monitors and windows, with the pointer in the picture.
        options.insert("types", 3u32);
        options.insert("cursor_mode", 2u32);
        self.request("SelectSources", options, |options| (session.clone(), options).to_variant())?;
        let reply = self.request("Start", VariantDict::new(None), |options| (session.clone(), "", options).to_variant())?;
        let streams = reply.lookup_value("streams", None).ok_or("nothing was picked")?;
        let stream = streams.iter().next().ok_or("nothing was picked")?;
        let node = stream.child_value(0).get::<u32>().ok_or("no picture")?;
        let size = VariantDict::new(Some(&stream.child_value(1))).lookup::<(i32, i32)>("size").ok().flatten();
        Ok((node, size.unwrap_or_default()))
    }

    fn pipewire(&self) -> Result<OwnedFd, String> {
        let session = ObjectPath::try_from(self.session.as_str()).map_err(|e| e.to_string())?;
        let args = (session, VariantDict::new(None)).to_variant();
        let (_, fds) = self
            .bus
            .call_with_unix_fd_list_sync(Some(PORTAL), PORTAL_PATH, SCREEN_CAST, "OpenPipeWireRemote", Some(&args), None, DBusCallFlags::NONE, 5000, gio::UnixFDList::NONE, Cancellable::NONE)
            .map_err(|e| e.to_string())?;
        fds.get(0).map(|fd| unsafe { OwnedFd::from_raw_fd(fd.into_raw_fd()) }).map_err(|e| e.to_string())
    }

    /// Turns true when the user stops the share from the desktop.
    fn closed(&self) -> Arc<AtomicBool> {
        let closed = Arc::new(AtomicBool::new(false));
        let flag = closed.clone();
        self.bus.signal_subscribe(Some(PORTAL), Some("org.freedesktop.portal.Session"), Some("Closed"), Some(&self.session), None, DBusSignalFlags::NONE, move |_, _, _, _, _, _| {
            flag.store(true, Ordering::Relaxed);
        });
        closed
    }

    /// Calls the portal and waits for its answer, which the user may take long to give.
    fn request(&self, method: &str, options: VariantDict, args: impl FnOnce(VariantDict) -> Variant) -> Result<VariantDict, String> {
        let token = token();
        options.insert("handle_token", &token);
        let sender = self.bus.unique_name().unwrap_or_default().trim_start_matches(':').replace('.', "_");
        let path = format!("{PORTAL_PATH}/request/{sender}/{token}");
        let (send, answers) = mpsc::channel();
        let signal = self.bus.signal_subscribe(Some(PORTAL), Some("org.freedesktop.portal.Request"), Some("Response"), Some(&path), None, DBusSignalFlags::NONE, move |_, _, _, _, _, answer| {
            let _ = send.send(answer.clone());
        });
        let called = self.bus.call_sync(Some(PORTAL), PORTAL_PATH, SCREEN_CAST, method, Some(&args(options)), None, DBusCallFlags::NONE, 5000, Cancellable::NONE);
        let answer = called.map_err(|e| e.to_string()).and_then(|_| loop {
            while self.context.iteration(false) {}
            if let Ok(answer) = answers.try_recv() {
                break Ok(answer);
            }
            if self.stop.load(Ordering::Relaxed) {
                break Err("stopped".to_string());
            }
            std::thread::sleep(Duration::from_millis(20));
        });
        self.bus.signal_unsubscribe(signal);
        let answer = answer?;
        match answer.child_value(0).get::<u32>() {
            Some(0) => Ok(VariantDict::new(Some(&answer.child_value(1)))),
            Some(1) => Err("nothing was picked".into()),
            _ => Err(format!("{method} failed")),
        }
    }
}

impl Drop for Portal<'_> {
    fn drop(&mut self) {
        if !self.session.is_empty() {
            let _ = self.bus.call_sync(Some(PORTAL), &self.session, "org.freedesktop.portal.Session", "Close", None, None, DBusCallFlags::NONE, 2000, Cancellable::NONE);
        }
    }
}

fn token() -> String {
    format!("chimaera{}", fastrand::u32(..))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_late_stop_leaves_the_share_that_came_after() {
        let flag = Arc::new(AtomicBool::new(false));
        let thread = std::thread::spawn(|| {});
        *SHARE.lock().unwrap() = Some(Share { name: "second".into(), stop: flag.clone(), thread });
        stop("first");
        assert!(!flag.load(Ordering::Relaxed) && SHARE.lock().unwrap().is_some());
        stop("second");
        assert!(flag.load(Ordering::Relaxed) && SHARE.lock().unwrap().is_none());
    }

    /// Needs PipeWire and the GStreamer tools: `cargo test --lib linux_share -- --ignored`.
    #[test]
    #[ignore]
    fn a_source_without_pictures_still_makes_a_working_camera() {
        gst::init().unwrap();
        // Connects like niri's "Dynamic Cast Target" and never sends a picture.
        let silent = Pipeline::parse(
            "videotestsrc is-live=true ! video/x-raw,width=640,height=360 ! identity drop-probability=1 \
             ! pipewiresink mode=provide stream-properties=\"p,media.class=Video/Source,node.name=chimaera-silent\"",
        )
        .unwrap();
        silent.play().unwrap();
        let find = |name: &str| {
            (0..50).find_map(|_| {
                std::thread::sleep(Duration::from_millis(100));
                let dump = Command::new("pw-dump").output().unwrap().stdout;
                let nodes: Vec<Value> = serde_json::from_slice(&dump).unwrap_or_default();
                nodes.iter().find(|n| n["info"]["props"]["node.name"] == name)?["id"].as_u64()
            })
        };
        let node = find("chimaera-silent").expect("the silent source did not start");
        let (_picture, _camera, blank) = show("chimaera-blank-test", node as u32, (640, 360), None).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let feed = std::thread::spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                blank.show();
                std::thread::sleep(Duration::from_millis(50));
            }
            blank.seen.load(Ordering::Relaxed)
        });
        assert!(find("chimaera-blank-test").is_some(), "the camera did not start");
        let watched = Command::new("timeout")
            .args(["10", "gst-launch-1.0", "-q", "pipewiresrc", "target-object=chimaera-blank-test", "num-buffers=20", "!", "video/x-raw,format=NV12", "!", "fakesink"])
            .status()
            .unwrap();
        stop.store(true, Ordering::Relaxed);
        assert!(!feed.join().unwrap(), "the silent source sent a picture");
        assert!(watched.success(), "no black pictures came");
    }

    #[test]
    fn keeps_the_shape_of_the_screen() {
        assert_eq!(fit((2560, 1440)), (1920, 1080));
        assert_eq!(fit((1536, 864)), (1920, 1080));
        assert_eq!(fit((1080, 1920)), (608, 1080));
        assert_eq!(fit((0, 0)), (1920, 1080));
    }

    fn node(id: u64, class: &str, name: &str, pid: u32) -> Value {
        json!({ "id": id, "type": "PipeWire:Interface:Node", "info": { "props": { "media.class": class, "node.name": name, "application.process.id": pid } } })
    }
    fn port(id: u64, node: u64, direction: &str, channel: &str) -> Value {
        json!({ "id": id, "type": "PipeWire:Interface:Port", "info": { "direction": direction, "props": { "node.id": node, "audio.channel": channel } } })
    }
    fn link(from: (u64, u64), to: (u64, u64)) -> Value {
        json!({ "id": 900, "type": "PipeWire:Interface:Link", "info": { "output-node-id": from.0, "output-port-id": from.1, "input-node-id": to.0, "input-port-id": to.1 } })
    }

    #[test]
    fn links_only_other_apps_that_play_somewhere() {
        let mut graph = vec![
            node(1, "Stream/Input/Audio", HUB, 5),
            port(11, 1, "input", "FL"),
            port(12, 1, "input", "FR"),
            node(2, "Stream/Output/Audio", "game", 20),
            port(21, 2, "output", "FL"),
            port(22, 2, "output", "FR"),
            node(3, "Stream/Output/Audio", "the call", 30),
            port(31, 3, "output", "FL"),
            node(4, "Stream/Output/Audio", "mono", 40),
            port(41, 4, "output", "MONO"),
            node(5, "Stream/Output/Audio", "no speakers", 50),
            port(51, 5, "output", "FL"),
            node(6, "Audio/Source", "microphone", 60),
            port(61, 6, "output", "MONO"),
            link((2, 21), (9, 91)),
            link((3, 31), (9, 91)),
            link((4, 41), (9, 91)),
            link((6, 61), (9, 91)),
        ];
        let own = |pid| pid == 30;
        assert_eq!(missing_links(&graph, HUB, own), [(21, 11), (22, 12), (41, 11), (41, 12)]);
        graph.push(link((2, 21), (1, 11)));
        assert_eq!(missing_links(&graph, HUB, own), [(22, 12), (41, 11), (41, 12)]);
        assert!(missing_links(&graph[1..], HUB, own).is_empty());
    }
}
