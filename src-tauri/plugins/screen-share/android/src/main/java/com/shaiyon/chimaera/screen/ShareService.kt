package com.shaiyon.chimaera.screen

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke

private const val CHANNEL = "screen-share"
/** 1 and 2 belong to the chat push plugin. */
private const val NOTIFICATION = 3

/** Android captures the screen only for a service with a notification. It also keeps the call alive. */
class ShareService : Service() {
  class Request(val invoke: Invoke, val consent: Intent, val notice: String, val onEvent: Channel)

  companion object {
    /** Set just before the service starts. A channel does not fit in an intent. */
    @Volatile var next: Request? = null
  }

  private var capture: ScreenCapture? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val request = next
    next = null
    if (request == null) {
      if (capture == null) stopSelf()
      return START_NOT_STICKY
    }
    capture?.stop()
    capture = null
    try {
      goForeground(request.notice)
      val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val projection = manager.getMediaProjection(Activity.RESULT_OK, request.consent)
        ?: throw IllegalStateException("No projection")
      val capture = ScreenCapture(this, projection, request.onEvent) { ended ->
        if (this.capture === ended) stopSelf()
      }
      // Before it starts, so a failed start is cleaned up too.
      this.capture = capture
      capture.start()
      request.invoke.resolve()
    } catch (e: Exception) {
      Log.w("ScreenShare", "Could not share the screen", e)
      request.invoke.reject("Screen share failed: ${e.javaClass.simpleName}")
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    capture?.stop()
    capture = null
    super.onDestroy()
  }

  private fun goForeground(notice: String) {
    val notification = notification(notice)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return startForeground(NOTIFICATION, notification)
    val screen = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
    val hears = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hears) {
      try {
        return startForeground(NOTIFICATION, notification, screen or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      } catch (e: SecurityException) {
        // The screen alone still works; the others just stop hearing me while the app is away.
        Log.w("ScreenShare", "No microphone in the background", e)
      }
    }
    startForeground(NOTIFICATION, notification, screen)
  }

  private fun notification(notice: String): Notification {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL, notice, NotificationManager.IMPORTANCE_LOW)
      (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(channel)
    }
    val builder = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_screen_share)
      .setContentTitle(notice)
      .setOngoing(true)
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE))
    }
    return builder.build()
  }
}
