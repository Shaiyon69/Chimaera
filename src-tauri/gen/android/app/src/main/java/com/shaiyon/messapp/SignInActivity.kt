package com.shaiyon.messapp

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** A store's sign-in page, on its own screen so closing it gives the app back. */
class SignInActivity : TauriActivity() {
  // Back steps through the site's pages, then closes the screen.
  override val handleBackNavigation: Boolean = true

  private var page: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    if (savedInstanceState != null) {
      // Android killed the app and rebuilt this screen first. The app's own page would load in
      // here, so start clean from the main screen instead.
      startActivity(
        Intent(this, MainActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
      )
      Runtime.getRuntime().exit(0)
    }
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
    window.decorView.setBackgroundColor(Color.rgb(0x12, 0x12, 0x12))
  }

  // A closed page would keep running its scripts otherwise.
  override fun onDestroy() {
    super.onDestroy()
    page?.destroy()
  }

  // The site knows nothing about the bars, so the page sits between them and above the keyboard.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    page = webView
    // Steam's store login sets the steamcommunity.com cookie cross-site, which Android blocks by default.
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val room = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      (view.parent as? View)?.setPadding(room.left, room.top, room.right, room.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
