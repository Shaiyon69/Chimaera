//! Puts a GTK window on the Wayland overlay layer, the only one compositors draw above a
//! fullscreen game. gtk-layer-shell is opened at run time: where it is missing, and on X11
//! or GNOME (no layer-shell protocol), the window stays a normal one.

use std::ffi::{c_char, c_int};
use std::sync::OnceLock;

use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use libloading::Library;

type Window = *mut gtk::ffi::GtkWindow;

// GtkLayerShellLayer / GtkLayerShellEdge values.
const OVERLAY: c_int = 3;
const LEFT: c_int = 0;
const RIGHT: c_int = 1;
const TOP: c_int = 2;
const BOTTOM: c_int = 3;

// The card sits inside its window; these pull it to 12 px from the screen edge.
const MARGIN_X: c_int = -20;
const MARGIN_Y: c_int = -30;

fn library() -> Option<&'static Library> {
    static LIBRARY: OnceLock<Option<Library>> = OnceLock::new();
    LIBRARY
        .get_or_init(|| {
            // SAFETY: a plain GTK helper library with no load-time side effects.
            unsafe { Library::new("libgtk-layer-shell.so.0") }.map_err(|e| eprintln!("[layer-shell] not available: {e}")).ok()
        })
        .as_ref()
}

/// Call on the GTK thread, before the window is first shown.
pub fn init_overlay(window: &gtk::ApplicationWindow, size: (i32, i32)) {
    let Some(lib) = library() else { return };
    let ptr: Window = window.upcast_ref::<gtk::Window>().to_glib_none().0;
    // SAFETY: signatures match gtk-layer-shell.h; `ptr` is a live window on the GTK thread.
    let result = unsafe {
        (|| -> Result<bool, libloading::Error> {
            if lib.get::<unsafe extern "C" fn() -> c_int>(b"gtk_layer_is_supported\0")?() == 0 {
                return Ok(false);
            }
            lib.get::<unsafe extern "C" fn(Window)>(b"gtk_layer_init_for_window\0")?(ptr);
            lib.get::<unsafe extern "C" fn(Window, c_int)>(b"gtk_layer_set_layer\0")?(ptr, OVERLAY);
            lib.get::<unsafe extern "C" fn(Window, *const c_char)>(b"gtk_layer_set_namespace\0")?(ptr, c"chimaera-achievement".as_ptr());
            Ok(true)
        })()
    };
    match result {
        // A layer surface takes the size its content asks for, and a webview asks for none.
        Ok(true) => window.set_size_request(size.0, size.1),
        Ok(false) => eprintln!("[layer-shell] not supported by this desktop"),
        Err(error) => eprintln!("[layer-shell] {error}"),
    }
}

/// (edge, margin) pairs for "top-left" ... "bottom-right"; no side edge centres the window.
fn edges(position: &str) -> Vec<(c_int, c_int)> {
    let mut edges = vec![(if position.starts_with("bottom") { BOTTOM } else { TOP }, MARGIN_Y)];
    if position.ends_with("left") {
        edges.push((LEFT, MARGIN_X));
    } else if position.ends_with("right") {
        edges.push((RIGHT, MARGIN_X));
    }
    edges
}

/// Anchors a window `init_overlay` converted; does nothing to others.
pub fn place(window: &gtk::ApplicationWindow, position: &str) {
    let Some(lib) = library() else { return };
    let ptr: Window = window.upcast_ref::<gtk::Window>().to_glib_none().0;
    // SAFETY: as in init_overlay.
    let result = unsafe {
        (|| -> Result<(), libloading::Error> {
            if lib.get::<unsafe extern "C" fn(Window) -> c_int>(b"gtk_layer_is_layer_window\0")?(ptr) == 0 {
                return Ok(());
            }
            let anchor = lib.get::<unsafe extern "C" fn(Window, c_int, c_int)>(b"gtk_layer_set_anchor\0")?;
            let margin = lib.get::<unsafe extern "C" fn(Window, c_int, c_int)>(b"gtk_layer_set_margin\0")?;
            let edges = edges(position);
            for edge in [LEFT, RIGHT, TOP, BOTTOM] {
                let chosen = edges.iter().find(|(e, _)| *e == edge);
                anchor(ptr, edge, chosen.is_some().into());
                margin(ptr, edge, chosen.map_or(0, |(_, m)| *m));
            }
            Ok(())
        })()
    };
    if let Err(error) = result {
        eprintln!("[layer-shell] {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anchors_follow_the_position_setting() {
        assert_eq!(edges("top-right"), [(TOP, MARGIN_Y), (RIGHT, MARGIN_X)]);
        assert_eq!(edges("bottom-left"), [(BOTTOM, MARGIN_Y), (LEFT, MARGIN_X)]);
        assert_eq!(edges("top-center"), [(TOP, MARGIN_Y)]);
    }
}
