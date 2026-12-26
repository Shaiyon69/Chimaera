package com.shaiyon.messapp

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // The app is always dark: light status and gesture bar icons, even when the phone is in light mode.
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
  }

  // Android can keep this activity after killing the app. A notification tap then arrives here,
  // before Tauri loads the push plugin, which reads activity.intent (PushPlugin.kt).
  override fun onNewIntent(intent: Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
  }

  private var insetsJs = ""

  // Insets can arrive before the page does, and the navigation then drops them: try until it is there.
  private fun sendInsets(view: WebView, js: String) {
    if (js != insetsJs) return
    view.evaluateJavascript(js) { sent ->
      if (sent != "true") view.postDelayed({ sendInsets(view, js) }, 100)
    }
  }

  // WebView before M144 reports 0 for env(safe-area-inset-*), so the real bar sizes go to the
  // page as --android-inset-* (app.scss). The keyboard pads the WebView's parent instead, since
  // edge-to-edge stops adjustResize from shrinking the page under it.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      // Read each time: the display size setting can change while the app runs.
      val density = view.resources.displayMetrics.density
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val parent = view.parent as? View
      if (parent != null && parent.paddingBottom != ime) parent.setPadding(0, 0, 0, ime)
      // The gesture bar sits under the keyboard while it is open: no bottom inset then.
      val bottom = if (ime > 0) 0 else bars.bottom
      insetsJs = "(()=>{if(!document.body||location.href==='about:blank')return false;" +
        "const s=document.documentElement.style;" +
        "s.setProperty('--android-inset-top','${bars.top / density}px');" +
        "s.setProperty('--android-inset-bottom','${bottom / density}px');" +
        "s.setProperty('--android-inset-left','${bars.left / density}px');" +
        "s.setProperty('--android-inset-right','${bars.right / density}px');return true;})()"
      val js = insetsJs
      view.post { sendInsets(view as WebView, js) }
      // Pass the bars on, so WebView's own inset handling (M136+) still runs, but not the
      // keyboard: the parent padding already made room, and WebView M139+ would shrink again.
      val withoutIme = WindowInsetsCompat.Builder(insets)
        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
        .build()
      ViewCompat.onApplyWindowInsets(view, withoutIme)
    }
  }
}
