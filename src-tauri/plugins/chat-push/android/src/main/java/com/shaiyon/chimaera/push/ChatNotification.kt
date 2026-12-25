package com.shaiyon.chimaera.push

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/** One id for every chat notification; the room is the tag. */
const val CHAT_NOTIFICATION = 1
private const val EXPIRES_AT = "expires_at"
private const val MUTED = "muted"
private const val BLOCKED = "blocked"
/** Stands for all chats: Do Not Disturb (messapp/push.ts). */
private const val EVERY_CHAT = "*"
private const val PICTURE_SIZE = 192
private const val PICTURE_MAX_BYTES = 6 * 1024 * 1024

/** The chat a push belongs to: a DM or group room, or a server's channel. */
private fun roomOf(data: Map<String, String>) = data["dm_room_id"] ?: data["channel_id"]

/** A channel looks like a group: a name on top, and people writing in it. */
private fun hasGroupName(data: Map<String, String>) = data["is_group"] == "true" || data["type"] == "channel_message"

/** The notification of one chat, for a push and for a message that arrives while the app is open. */
internal object ChatNotification {
  /**
   * `data` has the fields of a chat push. Downloads pictures, so never call it on the main
   * thread. `wanted` is asked once they are in.
   */
  fun show(context: Context, data: Map<String, String>, text: String, sentAt: Long, expires: Long?, wanted: () -> Boolean) {
    val room = roomOf(data) ?: return
    val isGroup = hasGroupName(data)
    val name = data["sender_name"].orEmpty().ifBlank { context.getString(R.string.chat_push_new) }
    val title = data["group_name"]?.takeIf { isGroup && it.isNotBlank() } ?: name
    val senderPicture = picture(data["sender_picture"]) ?: letter(name)
    val chatPicture = (if (isGroup) picture(data["group_picture"]) else null) ?: senderPicture
    if (!wanted()) return
    val now = System.currentTimeMillis()
    // A push can arrive after its message disappeared.
    if (expires != null && expires <= now) return

    val sender = Person.Builder()
      .setKey(data["sender_id"])
      .setName(name)
      .setIcon(IconCompat.createWithBitmap(senderPicture))
      .build()

    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    // Earlier unread messages of this chat stay above the new one.
    val shown = manager.activeNotifications.find { it.id == CHAT_NOTIFICATION && it.tag == room }
    val style = shown?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it.notification) }
      ?: NotificationCompat.MessagingStyle(Person.Builder().setName(context.getString(R.string.chat_push_you)).build())
    style.isGroupConversation = isGroup
    if (isGroup) style.conversationTitle = title
    style.messages.removeAll { it.extras.getLong(EXPIRES_AT, Long.MAX_VALUE) <= now }
    val added = NotificationCompat.MessagingStyle.Message(text, sentAt, sender)
    expires?.let { added.extras.putLong(EXPIRES_AT, it) }
    style.addMessage(added)
    // shortcut: the chat's whole notification goes when its first message disappears; repost it
    // without that one if people miss the others. Android 7 has no timeout and keeps it.
    val expiresAt = style.messages.minOf { it.extras.getLong(EXPIRES_AT, Long.MAX_VALUE) }

    val builder = NotificationCompat.Builder(context, "messages")
      .setSmallIcon(R.drawable.ic_chat_push)
      .setStyle(style)
      .setLargeIcon(chatPicture)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setWhen(sentAt)
      .setAutoCancel(true)
    openApp(context, "chat.$room", data)?.let { intent ->
      builder.setContentIntent(PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
      linkShortcut(context, builder, room, title, sender, chatPicture, intent)
    }
    if (expiresAt != Long.MAX_VALUE) builder.setTimeoutAfter(expiresAt - now)
    manager.notify(room, CHAT_NOTIFICATION, builder.build())
  }

  /** On sign-out: chat names must not stay on the phone's home screen or in its notifications. */
  fun forgetAll(context: Context) {
    clear(context)
    CallNotification.clear(context)
    ShortcutManagerCompat.removeAllDynamicShortcuts(context)
    setMuted(context, emptySet(), emptySet())
  }

  private fun settings(context: Context) = context.getSharedPreferences("chat_push", Context.MODE_PRIVATE)

  fun setMuted(context: Context, chats: Set<String>, blocked: Set<String>?) {
    val edit = settings(context).edit().putStringSet(MUTED, chats)
    blocked?.let { edit.putStringSet(BLOCKED, it) }
    edit.apply()
  }

  /** A group is muted by its room, a DM by its sender: the ids of messapp/muted-chats.ts. A blocked sender is quiet in all. The server already left out who muted a channel. */
  fun isMuted(context: Context, data: Map<String, String>): Boolean {
    val chat = if (hasGroupName(data)) roomOf(data) else data["sender_id"]
    val muted = settings(context).getStringSet(MUTED, null).orEmpty()
    val blocked = settings(context).getStringSet(BLOCKED, null).orEmpty()
    return EVERY_CHAT in muted || chat in muted || data["sender_id"] in blocked
  }

  fun clear(context: Context) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    for (shown in manager.activeNotifications) {
      if (shown.id == CHAT_NOTIFICATION) manager.cancel(shown.tag, shown.id)
    }
  }

  /** Android 11 and later put a chat's picture where the app's icon goes only if it has a shortcut. */
  private fun linkShortcut(context: Context, builder: NotificationCompat.Builder, room: String, title: String, sender: Person, picture: Bitmap, intent: Intent) {
    try {
      val shortcut = ShortcutInfoCompat.Builder(context, room)
        .setLongLived(true)
        .setShortLabel(title)
        .setPerson(sender)
        .setIcon(IconCompat.createWithBitmap(picture))
        .setIntent(intent)
        .build()
      ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
      builder.setShortcutId(room)
    } catch (e: Exception) {
      // The message still shows, just with the app's icon.
      Log.w("ChatPush", "Chat shortcut was not made: ${e.javaClass.simpleName}")
    }
  }

  /** The same extras a tapped FCM notification brings, for PushPlugin.pushData. */
  fun openApp(context: Context, action: String, data: Map<String, String>): Intent? {
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    // Extras do not tell two intents apart, the action does.
    intent.action = action
    intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    for (key in listOf("type", "sender_id", "dm_room_id", "is_group", "channel_id", "call_id", "video", "answer")) data[key]?.let { intent.putExtra(key, it) }
    return intent
  }

  /** The picture as a circle, or null: a missing picture must never cost the message. */
  fun picture(url: String?): Bitmap? {
    if (url.isNullOrEmpty()) return null
    return try {
      val connection = URL(url).openConnection() as HttpsURLConnection
      connection.connectTimeout = 4000
      connection.readTimeout = 4000
      val bytes = try {
        connection.inputStream.use { input ->
          val out = java.io.ByteArrayOutputStream()
          val buffer = ByteArray(16 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            out.write(buffer, 0, read)
            if (out.size() > PICTURE_MAX_BYTES) return null
          }
          out.toByteArray()
        }
      } finally {
        connection.disconnect()
      }
      val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
      val options = BitmapFactory.Options().apply { inSampleSize = maxOf(1, minOf(size.outWidth, size.outHeight) / PICTURE_SIZE) }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.let(::circle)
    } catch (e: Exception) {
      Log.w("ChatPush", "Chat picture did not load: ${e.javaClass.simpleName}")
      null
    }
  }

  private fun circle(source: Bitmap): Bitmap {
    val result = Bitmap.createBitmap(PICTURE_SIZE, PICTURE_SIZE, Bitmap.Config.ARGB_8888)
    val scale = PICTURE_SIZE.toFloat() / minOf(source.width, source.height)
    val shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    shader.setLocalMatrix(Matrix().apply {
      setScale(scale, scale)
      postTranslate((PICTURE_SIZE - source.width * scale) / 2, (PICTURE_SIZE - source.height * scale) / 2)
    })
    val radius = PICTURE_SIZE / 2f
    Canvas(result).drawCircle(radius, radius, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { this.shader = shader })
    return result
  }

  /** Stands in for a missing picture, so the app's icon never does. */
  fun letter(name: String): Bitmap {
    val result = Bitmap.createBitmap(PICTURE_SIZE, PICTURE_SIZE, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(result)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val radius = PICTURE_SIZE / 2f
    paint.color = Color.rgb(0xad, 0xc6, 0xff)
    canvas.drawCircle(radius, radius, radius, paint)
    paint.color = Color.rgb(0x12, 0x12, 0x12)
    paint.textSize = radius
    paint.textAlign = Paint.Align.CENTER
    // A whole code point: an emoji name must not be cut in half.
    val first = String(Character.toChars(name.codePointAt(0))).uppercase()
    canvas.drawText(first, radius, radius - (paint.ascent() + paint.descent()) / 2, paint)
    return result
  }
}
