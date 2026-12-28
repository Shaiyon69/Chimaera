package com.shaiyon.chimaera.screen

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.util.Base64
import android.util.DisplayMetrics
import android.util.Log
import android.view.Display
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import app.tauri.plugin.Channel
import app.tauri.plugin.JSObject
import kotlin.concurrent.thread

/** The call encodes the picture again, and phones do 720p well. */
private const val SHORT_SIDE = 720
private const val BITS_PER_SECOND = 6_000_000
private const val FRAMES_PER_SECOND = 30
private const val SOUND_RATE = 48_000
/** 20 ms of 16-bit stereo. Bigger pieces take a slower way to the page. */
private const val SOUND_PIECE = SOUND_RATE / 50 * 4

/** The screen as H.264 and what the other apps play as PCM, sent to the page. */
internal class ScreenCapture(
  private val context: Context,
  private val projection: MediaProjection,
  private val onEvent: Channel,
  private val onEnd: (ScreenCapture) -> Unit,
) {
  private val worker = HandlerThread("screen-share").apply { start() }
  private val handler = Handler(worker.looper)
  private val displays = context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
  private var encoder: MediaCodec? = null
  private var display: VirtualDisplay? = null
  private var size = 0 to 0
  @Volatile private var stopped = false

  private val rotation = object : DisplayManager.DisplayListener {
    override fun onDisplayAdded(id: Int) {}
    override fun onDisplayRemoved(id: Int) {}
    override fun onDisplayChanged(id: Int) {
      if (id != Display.DEFAULT_DISPLAY) return
      val screen = screen()
      resize(screen.widthPixels, screen.heightPixels)
    }
  }

  fun start() {
    projection.registerCallback(object : MediaProjection.Callback() {
      // Android's own stop button, or another app that starts to capture.
      override fun onStop() = stop()
      // Android 14: also knows the size of a single shared app.
      override fun onCapturedContentResize(width: Int, height: Int) = resize(width, height)
    }, handler)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) displays.registerDisplayListener(rotation, handler)
    val screen = screen()
    size = fit(screen.widthPixels, screen.heightPixels)
    val encoder = openEncoder()
    this.encoder = encoder
    display = projection.createVirtualDisplay(
      "Chimaera", size.first, size.second, screen.densityDpi,
      DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, encoder.createInputSurface(), null, handler,
    )
    encoder.start()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) listen()
  }

  fun stop() {
    if (stopped) return
    stopped = true
    // On its own thread, so nothing is still using the encoder.
    handler.post {
      displays.unregisterDisplayListener(rotation)
      display?.release()
      encoder?.release()
      projection.stop()
      onEvent.send(JSObject().put("type", "ended"))
      onEnd(this)
      worker.quitSafely()
    }
  }

  @Suppress("DEPRECATION")
  private fun screen() = DisplayMetrics().also { displays.getDisplay(Display.DEFAULT_DISPLAY).getRealMetrics(it) }

  /** Encoders want sides in steps of 16. */
  private fun fit(width: Int, height: Int): Pair<Int, Int> {
    val scale = minOf(1f, SHORT_SIDE / minOf(width, height).toFloat())
    fun side(pixels: Int) = ((pixels * scale).toInt() / 16 * 16).coerceAtLeast(16)
    return side(width) to side(height)
  }

  private fun resize(width: Int, height: Int) {
    val next = fit(width, height)
    val display = display
    if (stopped || display == null || next == size) return
    size = next
    val old = encoder
    try {
      val encoder = openEncoder()
      this.encoder = encoder
      display.resize(size.first, size.second, screen().densityDpi)
      display.surface = encoder.createInputSurface()
      encoder.start()
    } catch (e: Exception) {
      Log.w("ScreenShare", "Could not turn the picture", e)
      stop()
    }
    old?.release()
  }

  private fun openEncoder(): MediaCodec {
    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.first, size.second).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, BITS_PER_SECOND)
      setInteger(MediaFormat.KEY_FRAME_RATE, FRAMES_PER_SECOND)
      setFloat("max-fps-to-encoder", FRAMES_PER_SECOND.toFloat())
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
      // Pushes the last picture out when the screen stands still.
      setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000)
    }
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    encoder.setCallback(Output(), handler)
    encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    return encoder
  }

  private inner class Output : MediaCodec.Callback() {
    /** Size and format; the page needs them before each full picture. */
    private var header = ByteArray(0)

    override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {}
    override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {}

    override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
      // Left over from before the screen turned.
      if (stopped || codec !== encoder) return
      val bytes = ByteArray(info.size)
      codec.getOutputBuffer(index)?.apply {
        position(info.offset)
        get(bytes)
      }
      codec.releaseOutputBuffer(index, false)
      if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
        header = bytes
        return
      }
      val full = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
      send(if (full) "full" else "change", if (full) header + bytes else bytes)
    }

    override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
      if (codec !== encoder) return
      Log.w("ScreenShare", "The encoder failed", e)
      stop()
    }
  }

  private fun send(type: String, bytes: ByteArray) =
    onEvent.send(JSObject().put("type", type).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))

  /** Not this app's own sound, or the others would hear themselves. */
  @RequiresApi(Build.VERSION_CODES.Q)
  @SuppressLint("MissingPermission")
  private fun listen() {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
    val record = try {
      AudioRecord.Builder()
        .setAudioPlaybackCaptureConfig(
          AudioPlaybackCaptureConfiguration.Builder(projection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .excludeUid(Process.myUid())
            .build()
        )
        .setAudioFormat(
          AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SOUND_RATE)
            .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
            .build()
        )
        .setBufferSizeInBytes(SOUND_PIECE * 10)
        .build()
        .apply { startRecording() }
    } catch (e: Exception) {
      Log.w("ScreenShare", "Sharing without sound", e)
      return
    }
    thread(name = "screen-share-sound") {
      val piece = ByteArray(SOUND_PIECE)
      while (!stopped && record.read(piece, 0, piece.size) == piece.size) {
        if (piece.any { it != 0.toByte() }) send("sound", piece)
      }
      record.release()
    }
  }
}
