package com.shaiyon.chimaera.push

import android.content.Context
import android.util.Log
import org.json.JSONObject

/**
 * Opens the encrypted message inside a push with this phone's own keys, in Rust
 * (src-tauri/src/chat/peek.rs). The name is part of the JNI symbol: keep them in step.
 */
object MessageReader {
  /** `kind` is what `files::kind` in Rust calls it; `expiresAt` (epoch ms) is set on a disappearing message. */
  class Opened(val kind: String, val expiresAt: Long?)

  /** JSON with `kind` and maybe `expires_at`, or null when this phone cannot read the message. */
  private external fun read(dir: String, push: String): String?

  fun open(context: Context, data: Map<String, String>): Opened? = try {
    // Loaded already when the app runs; a push can also start the process by itself.
    System.loadLibrary("chimaera_lib")
    // Rust keeps the chat in Tauri's app data folder, which is this one.
    read(context.applicationInfo.dataDir, JSONObject(data).toString())?.let {
      val message = JSONObject(it)
      Opened(message.getString("kind"), if (message.has("expires_at")) message.getLong("expires_at") else null)
    }
  } catch (e: Throwable) {
    // Also UnsatisfiedLinkError. Never log the push: it holds the message.
    Log.w("ChatPush", "Message could not be opened: ${e.javaClass.simpleName}")
    null
  }
}
