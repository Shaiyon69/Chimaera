//! Screen sharing in calls on Android, whose webview has no screen picker. Everything runs in
//! Kotlin (`android/`). Off Android the plugin registers and does nothing.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("screen-share")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.shaiyon.chimaera.screen", "ScreenPlugin")?;
            Ok(())
        })
        .build()
}
