//! The screenshot and overlay hotkeys on Windows, which work while a game has the focus. The keys
//! are taken from every other app, so they are only held while a game runs. Wayland has no such
//! thing for apps: there the user binds `chimaera --screenshot` and `chimaera --overlay` in their
//! desktop's own settings.

use serde_json::Value;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

use crate::store::Store;

/// Two modifiers or an F key, so that they do not take a key a game uses.
const SCREENSHOT: &str = "Ctrl+F10";
const OVERLAY: &str = "Ctrl+F9";

/// Registers the keys in the `screenshotHotkey` and `overlayHotkey` preferences; an empty one means
/// no hotkey. With no game running it only checks that the keys are free, so a new choice is
/// reported at once.
pub fn apply(app: &AppHandle) {
    let preferences = app.state::<Store>().get("", "userPreferences").unwrap_or_default();
    let key = |name: &str, default: &str| preferences.get(name).and_then(Value::as_str).unwrap_or(default).to_string();
    release(app);
    register(app, &key("screenshotHotkey", SCREENSHOT), "screenshot_hotkey_taken", crate::screenshots::capture_focused);
    register(app, &key("overlayHotkey", OVERLAY), "overlay_hotkey_taken", crate::overlay::toggle);
    if app.state::<crate::watcher::Sessions>().is_empty() {
        release(app);
    }
}

fn register(app: &AppHandle, hotkey: &str, taken: &str, action: fn(&AppHandle)) {
    // Missing when the plugin could not start; `global_shortcut()` would panic.
    let Some(shortcuts) = app.try_state::<GlobalShortcut<Wry>>() else { return };
    if hotkey.is_empty() {
        return;
    }
    let registered = shortcuts.on_shortcut(hotkey, move |app, _, event| {
        if event.state == ShortcutState::Pressed {
            action(app);
        }
    });
    if let Err(error) = registered {
        eprintln!("[hotkey] {hotkey} is not available: {error}");
        let text = |key: &str| crate::i18n::t(&app.state::<Store>(), "notifications", key, &[("hotkey", hotkey)]);
        crate::notifications::toast(app, &text(&format!("{taken}_title")), &text(taken));
    }
}

pub fn release(app: &AppHandle) {
    let Some(shortcuts) = app.try_state::<GlobalShortcut<Wry>>() else { return };
    if let Err(error) = shortcuts.unregister_all() {
        eprintln!("[hotkey] could not release the keys: {error}");
    }
}
