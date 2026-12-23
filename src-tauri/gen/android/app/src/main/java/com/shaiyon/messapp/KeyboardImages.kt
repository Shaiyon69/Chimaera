package com.shaiyon.messapp

import android.text.InputType
import android.util.Base64
import android.util.Log
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.webkit.WebView
import androidx.core.view.inputmethod.EditorInfoCompat
import androidx.core.view.inputmethod.InputConnectionCompat
import androidx.core.view.inputmethod.InputContentInfoCompat
import kotlin.concurrent.thread

/**
 * GIFs and stickers from the keyboard. WebView refuses them, so the app takes them and hands each
 * one to the page as a `keyboard-image` event (chat-panel.tsx).
 * RustWebView calls this; the call is added in .cargo/config.toml.
 */
object KeyboardImages {
  private val TYPES = arrayOf("image/gif", "image/webp", "image/png", "image/jpeg")
  // The most a chat image may hold (MAX_IMAGE_BYTES in attachments.ts).
  private const val MAX_BYTES = 10 * 1024 * 1024

  @JvmStatic
  fun connect(view: WebView, connection: InputConnection?, info: EditorInfo): InputConnection? {
    // Only a text area can be the message box; a search field has no use for a GIF.
    if (connection == null || info.inputType and InputType.TYPE_TEXT_FLAG_MULTI_LINE == 0) {
      return connection
    }
    EditorInfoCompat.setContentMimeTypes(info, TYPES)
    @Suppress("DEPRECATION")
    return InputConnectionCompat.createWrapper(connection, info) { content, flags, _ ->
      val type = TYPES.firstOrNull { content.description.hasMimeType(it) }
      if (type == null || !allowed(content, flags)) {
        false
      } else {
        thread { send(view, content, type) }
        true
      }
    }
  }

  private fun allowed(content: InputContentInfoCompat, flags: Int): Boolean {
    if (flags and InputConnectionCompat.INPUT_CONTENT_GRANT_READ_URI_PERMISSION == 0) return true
    return runCatching { content.requestPermission() }.isSuccess
  }

  private fun send(view: WebView, content: InputContentInfoCompat, type: String) {
    // Empty data tells the page that the image could not be read.
    val data = try {
      view.context.contentResolver.openInputStream(content.contentUri)?.use { input ->
        val bytes = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (bytes.size() <= MAX_BYTES) {
          val read = input.read(buffer)
          if (read < 0) break
          bytes.write(buffer, 0, read)
        }
        if (bytes.size() > MAX_BYTES) "" else Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
      } ?: ""
    } catch (e: Exception) {
      Log.w("KeyboardImages", "Could not read the keyboard's image", e)
      ""
    } finally {
      content.releasePermission()
    }
    view.post {
      view.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('keyboard-image',{detail:{type:'$type',data:'$data'}}))",
        null,
      )
    }
  }
}
