//! A picture of one window, through the Wayland protocols made for it (ext-image-copy-capture).
//! It asks nobody, leaves the clipboard alone, and sees the window even when another one covers it.

use std::io::Read;
use std::os::fd::AsFd;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::Duration;

use image::RgbaImage;
use wayland_client::globals::{registry_queue_init, GlobalListContents};
use wayland_client::protocol::{wl_buffer::WlBuffer, wl_registry::WlRegistry, wl_shm, wl_shm_pool::WlShmPool};
use wayland_client::{delegate_noop, event_created_child, Connection, Dispatch, EventQueue, Proxy, QueueHandle, WEnum};
use wayland_protocols::ext::foreign_toplevel_list::v1::client::{
    ext_foreign_toplevel_handle_v1::{self as toplevel, ExtForeignToplevelHandleV1},
    ext_foreign_toplevel_list_v1::{self as toplevel_list, ExtForeignToplevelListV1},
};
use wayland_protocols::ext::image_capture_source::v1::client::{
    ext_foreign_toplevel_image_capture_source_manager_v1::ExtForeignToplevelImageCaptureSourceManagerV1, ext_image_capture_source_v1::ExtImageCaptureSourceV1,
};
use wayland_protocols::ext::image_copy_capture::v1::client::{
    ext_image_copy_capture_frame_v1::{self as frame, ExtImageCopyCaptureFrameV1},
    ext_image_copy_capture_manager_v1::{ExtImageCopyCaptureManagerV1, Options},
    ext_image_copy_capture_session_v1::{self as session, ExtImageCopyCaptureSessionV1},
};

/// A window that draws nothing never gives a frame.
const TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
struct State {
    windows: Vec<(ExtForeignToplevelHandleV1, String)>,
    size: (u32, u32),
    formats: Vec<wl_shm::Format>,
    described: bool,
    captured: bool,
    failed: bool,
}

/// `identifier` is the window's ext-foreign-toplevel identifier.
pub fn window(identifier: &str) -> Result<RgbaImage, String> {
    let display = std::env::var_os("WAYLAND_DISPLAY").ok_or("this is not a Wayland session")?;
    let runtime = PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR").ok_or("XDG_RUNTIME_DIR is not set")?);
    let socket = UnixStream::connect(runtime.join(display)).map_err(|e| e.to_string())?;
    let guard = socket.try_clone().map_err(|e| e.to_string())?;
    // Reads from the compositor have no timeout of their own; closing the socket ends them.
    let (_finished, waiting) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        if waiting.recv_timeout(TIMEOUT) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            let _ = guard.shutdown(std::net::Shutdown::Both);
        }
    });
    let connection = Connection::from_socket(socket).map_err(|e| e.to_string())?;
    capture(&connection, identifier, &runtime)
}

fn capture(connection: &Connection, identifier: &str, runtime: &std::path::Path) -> Result<RgbaImage, String> {
    let unsupported = |e| format!("the desktop cannot capture a window: {e}");
    let (globals, mut queue) = registry_queue_init::<State>(connection).map_err(|e| e.to_string())?;
    let handle = queue.handle();
    let _list: ExtForeignToplevelListV1 = globals.bind(&handle, 1..=1, ()).map_err(unsupported)?;
    let sources: ExtForeignToplevelImageCaptureSourceManagerV1 = globals.bind(&handle, 1..=1, ()).map_err(unsupported)?;
    let captures: ExtImageCopyCaptureManagerV1 = globals.bind(&handle, 1..=1, ()).map_err(unsupported)?;
    let shm: wl_shm::WlShm = globals.bind(&handle, 1..=1, ()).map_err(unsupported)?;

    let mut state = State::default();
    // The first trip brings the windows, the second their identifiers.
    for _ in 0..2 {
        queue.roundtrip(&mut state).map_err(|e| e.to_string())?;
    }
    let window = state.windows.iter().find(|(_, id)| id == identifier).map(|(window, _)| window.clone()).ok_or("the game's window is gone")?;
    let source = sources.create_source(&window, &handle, ());
    let session = captures.create_session(&source, Options::empty(), &handle, ());
    wait(&mut queue, &mut state, |state| state.described)?;

    let (width, height) = state.size;
    let format = *state.formats.iter().find(|format| swaps_red_and_blue(**format).is_some()).ok_or("the desktop offers no known picture format")?;
    let stride = width.checked_mul(4).ok_or("the window is too large")?;
    let bytes = stride.checked_mul(height).and_then(|size| i32::try_from(size).ok()).filter(|size| *size > 0).ok_or("the window has no usable size")?;

    // Memory shared with the compositor: a file without a name in the in-memory runtime folder.
    let path = runtime.join(format!("chimaera-capture-{}", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new().read(true).write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    file.set_len(bytes as u64).map_err(|e| e.to_string())?;
    let pool = shm.create_pool(file.as_fd(), bytes, &handle, ());
    let buffer = pool.create_buffer(0, width as i32, height as i32, stride as i32, format, &handle, ());

    let frame = session.create_frame(&handle, ());
    frame.attach_buffer(&buffer);
    frame.damage_buffer(0, 0, width as i32, height as i32);
    frame.capture();
    wait(&mut queue, &mut state, |state| state.captured)?;

    let mut pixels = Vec::with_capacity(bytes as usize);
    file.read_to_end(&mut pixels).map_err(|e| e.to_string())?;
    let swap = swaps_red_and_blue(format) == Some(true);
    for pixel in pixels.chunks_exact_mut(4) {
        if swap {
            pixel.swap(0, 2);
        }
        pixel[3] = 255;
    }
    RgbaImage::from_raw(width, height, pixels).ok_or_else(|| "the picture is incomplete".to_string())
}

fn wait(queue: &mut EventQueue<State>, state: &mut State, done: impl Fn(&State) -> bool) -> Result<(), String> {
    while !done(state) {
        if state.failed {
            return Err("the desktop could not capture the window".into());
        }
        queue.blocking_dispatch(state).map_err(|e| format!("no picture of the window: {e}"))?;
    }
    Ok(())
}

/// Wayland names a format from the high byte down, so Xrgb is blue first in memory.
/// None for a format this file does not read.
fn swaps_red_and_blue(format: wl_shm::Format) -> Option<bool> {
    match format {
        wl_shm::Format::Xrgb8888 | wl_shm::Format::Argb8888 => Some(true),
        wl_shm::Format::Xbgr8888 | wl_shm::Format::Abgr8888 => Some(false),
        _ => None,
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for State {
    fn event(_: &mut Self, _: &WlRegistry, _: <WlRegistry as Proxy>::Event, _: &GlobalListContents, _: &Connection, _: &QueueHandle<Self>) {}
}

impl Dispatch<ExtForeignToplevelListV1, ()> for State {
    fn event(state: &mut Self, _: &ExtForeignToplevelListV1, event: toplevel_list::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        if let toplevel_list::Event::Toplevel { toplevel } = event {
            state.windows.push((toplevel, String::new()));
        }
    }

    event_created_child!(State, ExtForeignToplevelListV1, [
        toplevel_list::EVT_TOPLEVEL_OPCODE => (ExtForeignToplevelHandleV1, ()),
    ]);
}

impl Dispatch<ExtForeignToplevelHandleV1, ()> for State {
    fn event(state: &mut Self, window: &ExtForeignToplevelHandleV1, event: toplevel::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        if let toplevel::Event::Identifier { identifier } = event {
            if let Some(known) = state.windows.iter_mut().find(|(known, _)| known == window) {
                known.1 = identifier;
            }
        }
    }
}

impl Dispatch<ExtImageCopyCaptureSessionV1, ()> for State {
    fn event(state: &mut Self, _: &ExtImageCopyCaptureSessionV1, event: session::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        match event {
            session::Event::BufferSize { width, height } => state.size = (width, height),
            session::Event::ShmFormat { format: WEnum::Value(format) } => state.formats.push(format),
            session::Event::Done => state.described = true,
            session::Event::Stopped => state.failed = true,
            _ => {}
        }
    }
}

impl Dispatch<ExtImageCopyCaptureFrameV1, ()> for State {
    fn event(state: &mut Self, _: &ExtImageCopyCaptureFrameV1, event: frame::Event, _: &(), _: &Connection, _: &QueueHandle<Self>) {
        match event {
            frame::Event::Ready => state.captured = true,
            frame::Event::Failed { .. } => state.failed = true,
            _ => {}
        }
    }
}

delegate_noop!(State: ExtForeignToplevelImageCaptureSourceManagerV1);
delegate_noop!(State: ExtImageCaptureSourceV1);
delegate_noop!(State: ExtImageCopyCaptureManagerV1);
delegate_noop!(State: WlShmPool);
delegate_noop!(State: ignore wl_shm::WlShm);
delegate_noop!(State: ignore WlBuffer);

#[cfg(test)]
mod tests {
    /// Needs a desktop: `CAPTURE_WINDOW=<identifier> CAPTURE_TO=<file.png> cargo test captures_a_window -- --ignored`.
    #[test]
    #[ignore]
    fn captures_a_window() {
        let image = super::window(&std::env::var("CAPTURE_WINDOW").unwrap()).unwrap();
        image.save(std::env::var("CAPTURE_TO").unwrap()).unwrap();
        assert_eq!(super::window("no such window").unwrap_err(), "the game's window is gone");
    }
}
