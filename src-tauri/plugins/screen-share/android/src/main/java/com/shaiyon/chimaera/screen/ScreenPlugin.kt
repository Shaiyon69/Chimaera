package com.shaiyon.chimaera.screen

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class StartArgs {
  /** What the notification says while the screen is shared. */
  lateinit var notice: String
  /** Gets the picture, the sound and the end (messapp/phone-screen.ts). */
  lateinit var onEvent: Channel
}

/** Android's webview has no screen picker, so the app captures the screen and hands it to the page. */
@TauriPlugin
class ScreenPlugin(private val activity: Activity) : Plugin(activity) {
  /** Asks first, with Android's own dialog. */
  @Command
  fun start(invoke: Invoke) {
    val args = invoke.parseArgs(StartArgs::class.java)
    AskActivity.asked?.invoke?.reject("Not allowed")
    AskActivity.asked = AskActivity.Asked(invoke, args.notice, args.onEvent)
    activity.startActivity(Intent(activity, AskActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  @Command
  fun stop(invoke: Invoke) {
    activity.stopService(Intent(activity, ShareService::class.java))
    invoke.resolve()
  }
}
