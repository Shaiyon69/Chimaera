package com.shaiyon.chimaera.push

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import android.webkit.WebView
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.firebase.messaging.FirebaseMessaging
import kotlin.concurrent.thread

private const val ALIAS = "receive"

@InvokeArg
class ChannelArgs {
  lateinit var id: String
  lateinit var name: String
  var description: String? = null
}

@InvokeArg
class MessageArgs {
  lateinit var text: String
  /** The fields of a chat push. */
  lateinit var data: Map<String, String>
}

@InvokeArg
class MutedArgs {
  lateinit var chats: List<String>
  /** Null while the app does not know yet: the saved list stays. */
  var blocked: List<String>? = null
}

/**
 * FCM for the Friends chat: hands JS the device token, creates the "messages" channel and
 * passes on the data of a tapped notification (messapp/push.ts routes it).
 * Tokens are credentials: never log them.
 */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = ALIAS)])
class PushPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    @Volatile var instance: PushPlugin? = null

    /** The app is on screen, so it announces messages itself. */
    @Volatile var visible = false
      private set

    /** The data keys of a chat push, if the intent came from tapping one. */
    fun pushData(intent: Intent?): JSObject? {
      // Reopened from Recents, Android passes the first intent on again.
      if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
      val extras = intent.extras ?: return null
      if (extras.getString("type") == null) return null
      val data = JSObject()
      for (key in extras.keySet()) {
        // FCM adds its own google.* and gcm.* keys; the app only sends string values.
        if (key.startsWith("google.") || key.startsWith("gcm.")) continue
        extras.getString(key)?.let { data.put(key, it) }
      }
      return data
    }
  }

  // A tap that started the app arrives before JS listens, so it waits here.
  private var launchAction: JSObject? = null
  private var jsListens = false

  override fun load(webView: WebView) {
    super.load(webView)
    instance = this
    launchAction = pushData(activity.intent)
    // A rebuilt activity gets the same intent; the tap counts once.
    activity.intent?.removeExtra("type")
    // On a cold start the activity resumes before Tauri loads plugins, so onResume was missed.
    activity.runOnUiThread {
      if ((activity as LifecycleOwner).lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) onResume()
    }
  }

  // The unread badges take over once the app is open.
  override fun onResume() {
    visible = true
    ChatNotification.clear(activity)
    // The open app rings by itself (messapp/call-ring.ts).
    CallNotification.clear(activity)
  }

  override fun onPause() {
    visible = false
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    val data = pushData(intent) ?: return
    // MainActivity keeps this intent for a rebuilt activity; the tap counts once.
    intent.removeExtra("type")
    if (jsListens) trigger("action", data) else launchAction = data
  }

  fun onToken(token: String) {
    trigger("token", JSObject().put("token", token))
  }

  private fun state(): String =
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      // Before Android 13 there is no runtime permission, only the app's notification switch.
      if (NotificationManagerCompat.from(activity).areNotificationsEnabled()) "granted" else "denied"
    } else {
      when (getPermissionState(ALIAS)) {
        PermissionState.GRANTED -> "granted"
        PermissionState.DENIED -> "denied"
        else -> "prompt"
      }
    }

  private fun stateResult() = JSObject().put("receive", state())

  @Command
  fun permissionState(invoke: Invoke) {
    invoke.resolve(stateResult())
  }

  @Command
  fun requestPermission(invoke: Invoke) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState(ALIAS) != PermissionState.GRANTED) {
      requestPermissionForAlias(ALIAS, invoke, "permissionCallback")
    } else {
      invoke.resolve(stateResult())
    }
  }

  @PermissionCallback
  private fun permissionCallback(invoke: Invoke) {
    invoke.resolve(stateResult())
  }

  @Command
  fun register(invoke: Invoke) {
    FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
      if (task.isSuccessful && task.result != null) {
        invoke.resolve(JSObject().put("token", task.result))
      } else {
        // The token itself is a credential; only the failure is logged.
        Log.w("ChatPush", "FCM token request failed", task.exception)
        invoke.reject(task.exception?.message ?: "FCM token unavailable")
      }
    }
  }

  @Command
  fun createChannel(invoke: Invoke) {
    val args = invoke.parseArgs(ChannelArgs::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(args.id, args.name, NotificationManager.IMPORTANCE_HIGH).apply {
        description = args.description
        enableVibration(true)
        lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
      }
      (activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
    }
    invoke.resolve()
  }

  /** A message that arrived while the app is open; the inbox (use-dm-inbox.ts) calls this. */
  @Command
  fun showMessage(invoke: Invoke) {
    val args = invoke.parseArgs(MessageArgs::class.java)
    val context = activity.applicationContext
    thread {
      try {
        ChatNotification.show(context, args.data, args.text, System.currentTimeMillis(), null) { true }
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject("Notification failed: ${e.javaClass.simpleName}")
      }
    }
  }

  /** The chats that stay quiet while the app is closed; the inbox handles the open app. */
  @Command
  fun setMuted(invoke: Invoke) {
    val args = invoke.parseArgs(MutedArgs::class.java)
    ChatNotification.setMuted(activity.applicationContext, args.chats.toSet(), args.blocked?.toSet())
    invoke.resolve()
  }

  @Command
  fun forgetChats(invoke: Invoke) {
    ChatNotification.forgetAll(activity.applicationContext)
    invoke.resolve()
  }

  @Command
  fun takeLaunchAction(invoke: Invoke) {
    val action = launchAction
    launchAction = null
    jsListens = true
    invoke.resolve(JSObject().put("data", action))
  }
}
