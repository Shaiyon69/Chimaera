//! Store pages on Android. The phone has one app screen, and a second Tauri window would replace
//! the app's own page for good. So sign-in opens `SignInActivity` (mobile_shim's `parent`), and
//! pages that only renew cookies load in `HiddenPages.kt`, which never shows them.
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use jni::objects::{JClass, JObject, JString, JValue};
use jni::JNIEnv;
use tauri::webview::Cookie;
use tauri::{AppHandle, Manager, WebviewWindow};

/// Closes a sign-in screen. Tauri's `destroy` would leave it standing.
pub fn close_sign_in(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        webview.jni_handle().exec(|env, activity, _| {
            if env.call_method(activity, "finish", "()V", &[]).is_err() {
                let _ = env.exception_clear();
            }
        });
    });
}

type Answer = tokio::sync::oneshot::Receiver<Result<String, String>>;

/// Queues one `HiddenPages` function for the Android main thread. Calls run in the order they are queued.
fn queue(app: &AppHandle, method: &'static str, args: Vec<String>, returns_text: bool) -> Result<Answer, String> {
    let main = app.get_webview_window("main").ok_or("no main window")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    main.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, activity, _| {
            let result = invoke(env, activity, method, &args, returns_text);
            if result.is_err() {
                // A pending Java exception would crash the next call.
                let _ = env.exception_clear();
            }
            let _ = tx.send(result.map_err(|e| format!("{method}: {e}")));
        });
    })
    .map_err(|e| e.to_string())?;
    Ok(rx)
}

/// Runs one `HiddenPages` function and returns its text, if any.
async fn call(app: &AppHandle, method: &'static str, args: Vec<String>, returns_text: bool) -> Result<String, String> {
    let rx = queue(app, method, args, returns_text)?;
    tokio::time::timeout(Duration::from_secs(10), rx).await.map_err(|_| format!("{method}: no answer"))?.map_err(|e| e.to_string())?
}

fn invoke(env: &mut JNIEnv, activity: &JObject, method: &str, args: &[String], returns_text: bool) -> jni::errors::Result<String> {
    // FindClass sees only system classes on this thread, so the app's class loader finds it.
    let name = env.new_string("com.shaiyon.messapp.HiddenPages")?;
    let class: JClass = env.call_method(activity, "getAppClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?.into();
    let texts = args.iter().map(|a| env.new_string(a)).collect::<jni::errors::Result<Vec<_>>>()?;
    // Only `load` needs the activity.
    let with_activity = method == "load";
    let mut values: Vec<JValue> = Vec::new();
    if with_activity {
        values.push(JValue::Object(activity));
    }
    values.extend(texts.iter().map(|t| JValue::Object(t)));
    let signature = format!(
        "({}{}){}",
        if with_activity { "Landroid/app/Activity;" } else { "" },
        "Ljava/lang/String;".repeat(args.len()),
        if returns_text { "Ljava/lang/String;" } else { "V" }
    );
    let value = env.call_static_method(class, method, signature, &values)?;
    if !returns_text {
        return Ok(String::new());
    }
    let text: JString = value.l()?.into();
    let text = env.get_string(&text)?.into();
    Ok(text)
}

pub async fn cookies(app: &AppHandle, url: &str) -> Result<Vec<Cookie<'static>>, String> {
    let header = call(app, "cookies", vec![url.into()], true).await?;
    Ok(header.split("; ").filter_map(|c| Cookie::parse(c.to_string()).ok()).collect())
}

/// Signs the given sites out, and leaves the other stores signed in.
pub async fn clear_cookies(app: &AppHandle, urls: &[&str]) {
    for url in urls {
        if let Err(e) = call(app, "clearCookies", vec![url.to_string()], false).await {
            eprintln!("[phone-web] failed to clear cookies: {e}");
        }
    }
}

/// A page nobody sees. It closes when dropped.
pub struct HiddenPage {
    app: AppHandle,
    key: &'static str,
    user_agent: &'static str,
}

impl HiddenPage {
    pub fn new(app: &AppHandle, key: &'static str, user_agent: &'static str) -> Self {
        Self { app: app.clone(), key, user_agent }
    }

    /// Loads `url` and waits up to 30 s for a finished page that `arrived` accepts.
    /// None on a timeout or a cancel.
    pub async fn load(&self, url: &str, cancel: &AtomicBool, arrived: impl Fn(&url::Url) -> bool) -> Result<Option<url::Url>, String> {
        call(&self.app, "load", vec![self.key.into(), url.into(), self.user_agent.into()], false).await?;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        while tokio::time::Instant::now() < deadline && !cancel.load(Ordering::Relaxed) {
            let loaded = call(&self.app, "loaded", vec![self.key.into()], true).await?;
            if let Some(url) = loaded.parse().ok().filter(|u| arrived(u)) {
                return Ok(Some(url));
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        Ok(None)
    }
}

impl Drop for HiddenPage {
    fn drop(&mut self) {
        // Queued here, not in a task: a later `load` with the same key must not run before this close.
        let _ = queue(&self.app, "close", vec![self.key.into()], false);
    }
}
