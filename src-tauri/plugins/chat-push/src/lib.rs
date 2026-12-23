//! Native FCM push for Friends chat on Android. Everything runs in Kotlin
//! (`android/`): the FCM token, the "messages" channel, and the data of a tapped
//! notification. Off Android the plugin registers and does nothing.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("chat-push")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.shaiyon.chimaera.push", "PushPlugin")?;
            Ok(())
        })
        .build()
}
