package com.shaiyon.chimaera.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat

/** One id for calls that ring; the room is the tag. */
private const val CALL_NOTIFICATION = 2
private const val CHANNEL = "calls"
/** The caller gives up after this (RING_MS in messapp/call-session.ts). */
private const val RING_MS = 30_000L
private const val STOPPED = "stopped_call"
private const val ROOM = "room"

/** A call that rings while the app is closed or in the background. */
internal object CallNotification {
  /** Downloads a picture, so never call it on the main thread. */
  fun show(context: Context, data: Map<String, String>, wanted: () -> Boolean) {
    val room = data["dm_room_id"] ?: return
    val call = data["call_id"] ?: return
    val name = data["sender_name"].orEmpty().ifBlank { context.getString(R.string.chat_push_call) }
    val group = data["group_name"]?.takeIf { data["is_group"] == "true" && it.isNotBlank() }
    val picture = ChatNotification.picture(data["sender_picture"]) ?: ChatNotification.letter(name)
    // The push that stops it can overtake this one.
    if (!wanted() || settings(context).getString(STOPPED, null) == call) return

    val manager = manager(context)
    createChannel(context, manager)
    val text = context.getString(if (data["video"] == "true") R.string.chat_push_calls_video else R.string.chat_push_calls)
    val ignore = Intent(context, IgnoreCall::class.java).setAction("ignore.$call").putExtra(ROOM, room)
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_chat_push)
      .setContentTitle(name)
      .setContentText(text)
      .setSubText(group)
      .setLargeIcon(picture)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setOngoing(true)
      .setTimeoutAfter(RING_MS)
      // Before Android 8 there is no channel to bring the sound.
      .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      // The app cannot tell the caller from here, so this only silences the phone.
      .addAction(0, context.getString(R.string.chat_push_ignore), PendingIntent.getBroadcast(context, 0, ignore, FLAGS))
    ChatNotification.openApp(context, "answer.$call", data + ("answer" to "true"))?.let {
      builder.addAction(0, context.getString(R.string.chat_push_answer), PendingIntent.getActivity(context, 0, it, FLAGS))
    }
    ChatNotification.openApp(context, "call.$call", data)?.let {
      builder.setContentIntent(PendingIntent.getActivity(context, 0, it, FLAGS))
    }
    // Rings again and again until it goes.
    val notification = builder.build().apply { flags = flags or android.app.Notification.FLAG_INSISTENT }
    manager.notify(room, CALL_NOTIFICATION, notification)
  }

  /** The caller stopped, or someone answered. */
  fun stop(context: Context, data: Map<String, String>) {
    settings(context).edit().putString(STOPPED, data["call_id"]).apply()
    data["dm_room_id"]?.let { cancel(context, it) }
  }

  fun cancel(context: Context, room: String) = manager(context).cancel(room, CALL_NOTIFICATION)

  fun clear(context: Context) {
    val manager = manager(context)
    for (shown in manager.activeNotifications) {
      if (shown.id == CALL_NOTIFICATION) manager.cancel(shown.tag, shown.id)
    }
  }

  private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  private fun manager(context: Context) = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun settings(context: Context) = context.getSharedPreferences("chat_push", Context.MODE_PRIVATE)

  private fun createChannel(context: Context, manager: NotificationManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel = NotificationChannel(CHANNEL, context.getString(R.string.chat_push_calls_channel), NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
      )
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 1000, 1000)
      lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
    }
    manager.createNotificationChannel(channel)
  }
}

/** The notification's Ignore button. */
class IgnoreCall : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    intent.getStringExtra(ROOM)?.let { CallNotification.cancel(context, it) }
  }
}
