package com.shaiyon.chimaera.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * A chat message arrives as data only, still encrypted, and becomes a notification here.
 * Other pushes (friend requests) carry a notification that Android shows by itself.
 * While the app is open nothing is shown: the inbox (use-dm-inbox.ts) already announces.
 */
class MessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    PushPlugin.instance?.onToken(token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    if (message.notification != null || data["type"] != "dm_message" || PushPlugin.visible) return
    // shortcut: a mention in a muted group is silent here, until the reader reports mentions.
    if (ChatNotification.isMuted(this, data)) return
    val opened = MessageReader.open(this, data)
    val text = getString(
      when (opened?.kind) {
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
}
