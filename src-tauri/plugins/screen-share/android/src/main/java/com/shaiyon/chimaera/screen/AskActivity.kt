package com.shaiyon.chimaera.screen

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

/**
 * Asks with Android's own dialog, from a task of its own. Asked from the main screen, picking
 * Chimaera itself brings that screen forward and closes the dialog above it, which cancels the share.
 */
class AskActivity : Activity() {
  /** From then on `asked` can be the next request, which is not this one's to refuse. */
  private var answered = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState != null) return
    val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    startActivityForResult(manager.createScreenCaptureIntent(), 0)
  }

  @Deprecated("Deprecated in Java")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    answered = true
    val asked = asked
    Companion.asked = null
    if (resultCode == RESULT_OK && data != null && asked != null) {
      ShareService.next = ShareService.Request(asked.invoke, data, asked.notice, asked.onEvent)
      startService(Intent(this, ShareService::class.java))
    } else {
      asked?.invoke?.reject("Not allowed")
    }
    // Not finishAndRemoveTask: a removed task takes ShareService (stopWithTask) down with it.
    finish()
  }

  override fun onDestroy() {
    // Swept away without an answer. Not while it is only being made again.
    if (isFinishing && !answered) {
      asked?.invoke?.reject("Not allowed")
      asked = null
    }
    super.onDestroy()
  }

  class Asked(val invoke: app.tauri.plugin.Invoke, val notice: String, val onEvent: app.tauri.plugin.Channel)

  companion object {
    /** Set just before this opens. A channel does not fit in an intent. */
    @Volatile var asked: Asked? = null
  }
}
