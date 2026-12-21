//! No-op stand-ins for Tauri's desktop-only window calls, so the shared code compiles on
//! Android. A phone has one full-screen window: nothing to minimize, decorate or parent.
use tauri::webview::NewWindowFeatures;
use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::FileDialogBuilder;

pub trait DesktopWindow {
    fn minimize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn unminimize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn maximize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn unmaximize(&self) -> tauri::Result<()> {
        Ok(())
    }
    fn set_ignore_cursor_events(&self, _: bool) -> tauri::Result<()> {
        Ok(())
    }
}
impl<R: Runtime> DesktopWindow for WebviewWindow<R> {}

pub trait DesktopWindowBuilder<R: Runtime>: Sized {
    fn decorations(self, _: bool) -> Self {
        self
    }
    fn maximizable(self, _: bool) -> Self {
        self
    }
    fn minimizable(self, _: bool) -> Self {
        self
    }
    fn fullscreen(self, _: bool) -> Self {
        self
    }
    fn shadow(self, _: bool) -> Self {
        self
    }
    fn skip_taskbar(self, _: bool) -> Self {
        self
    }
    fn always_on_top(self, _: bool) -> Self {
        self
    }
    fn center(self) -> Self {
        self
    }
    fn focused(self, _: bool) -> Self {
        self
    }
    fn window_features(self, _: NewWindowFeatures) -> Self {
        self
    }
    fn parent(self, _: &WebviewWindow<R>) -> tauri::Result<Self> {
        Ok(self)
    }
}
impl<R: Runtime, M: Manager<R>> DesktopWindowBuilder<R> for WebviewWindowBuilder<'_, R, M> {}

pub trait DesktopDialog: Sized {
    fn set_parent<W>(self, _: &W) -> Self {
        self
    }
}
impl<R: Runtime> DesktopDialog for FileDialogBuilder<R> {}
