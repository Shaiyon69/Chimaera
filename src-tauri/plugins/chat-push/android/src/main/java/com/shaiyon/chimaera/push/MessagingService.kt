package com.shaiyon.chimaera.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * A chat message arrives as data only, still encrypted, and becomes a notification here.
 * So does a channel message, which names the server and channel but never has the text.
 * A call rings (CallNotification) until a second push says that it stopped.
 * Other pushes (friend requests) carry a notification that Android shows by itself.
 * While the app is open nothing is shown: the inbox (use-dm-inbox.ts) already announces.
 */
class MessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    PushPlugin.instance?.onToken(token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    when (data["type"]) {
      "call" -> {
        if (!PushPlugin.visible && !ChatNotification.isMuted(this, data)) CallNotification.show(this, data) { !PushPlugin.visible }
        return
      }
      "call_ended", "missed_call" -> CallNotification.stop(this, data)
    }
    val isMissedCall = data["type"] == "missed_call"
    val isChannel = data["type"] == "channel_message"
    if (message.notification != null || !(isChannel || isMissedCall || data["type"] == "dm_message") || PushPlugin.visible) return
    // shortcut: a mention in a muted group is silent here, until the reader reports mentions.
    if (ChatNotification.isMuted(this, data)) return
    val opened = if (isChannel || isMissedCall) null else MessageReader.open(this, data)
    val kind = if (isMissedCall) "missed_call" else if (isChannel) channelKind(data) else opened?.kind
    val text = getString(
      when (kind) {
        "mention" -> R.string.chat_push_mention
        "missed_call" -> R.string.chat_push_missed_call
        "photo" -> R.string.chat_push_photo
        "gif" -> R.string.chat_push_gif
        "file" -> R.string.chat_push_file
        "attachment" -> R.string.chat_push_attachment
        else -> R.string.chat_push_message
      }
    )
    // The picture downloads take a moment; the app may have been opened meanwhile.
    ChatNotification.show(this, data, text, message.sentTime, opened?.expiresAt) { !PushPlugin.visible }
  }

  /** The same words the open app uses (channelAction in messapp/push-core.ts). */
  private fun channelKind(data: Map<String, String>): String? {
    if (data["mentioned"] == "true") return "mention"
    val kind = data["attachment_kind"] ?: return null
    return if (kind in listOf("photo", "gif", "file")) kind else "attachment"
  }
}
