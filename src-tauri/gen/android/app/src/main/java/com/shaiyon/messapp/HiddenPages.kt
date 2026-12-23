package com.shaiyon.messapp

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Web pages that load without being shown, so a store can renew its login cookies.
 * Rust calls these on the main thread (src-tauri/src/phone_web.rs).
 */
object HiddenPages {
  private class Page(val view: WebView) {
    var loaded = ""
  }

  private val pages = HashMap<String, Page>()

  @SuppressLint("SetJavaScriptEnabled")
  @JvmStatic
  fun load(activity: Activity, key: String, url: String, userAgent: String) {
    val page = pages.getOrPut(key) {
      Page(WebView(activity.applicationContext)).also { page ->
        page.view.settings.javaScriptEnabled = true
        page.view.settings.domStorageEnabled = true
        page.view.settings.userAgentString = userAgent
        // Logins renew across a store's sites, which Android blocks by default.
        CookieManager.getInstance().setAcceptThirdPartyCookies(page.view, true)
        page.view.webViewClient = object : WebViewClient() {
          override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            page.loaded = ""
          }

          override fun onPageFinished(view: WebView, url: String) {
            page.loaded = url
          }
        }
      }
    }
    page.loaded = ""
    page.view.loadUrl(url)
  }

  /** The address of the finished page, or "" while one is loading. */
  @JvmStatic
  fun loaded(key: String): String = pages[key]?.loaded ?: ""

  @JvmStatic
  fun close(key: String) {
    pages.remove(key)?.view?.destroy()
    CookieManager.getInstance().flush()
  }

  @JvmStatic
  fun cookies(url: String): String = CookieManager.getInstance().getCookie(url) ?: ""

  /** Signs one site out. All sites share one cookie store, so clearing all of it would sign out the others. */
  @JvmStatic
  fun clearCookies(url: String) {
    val manager = CookieManager.getInstance()
    val host = android.net.Uri.parse(url).host ?: return
    val site = host.split(".").takeLast(2).joinToString(".")
    for (cookie in cookies(url).split("; ")) {
      val name = cookie.substringBefore("=")
      if (name.isEmpty()) continue
      // A cookie only goes when the domain matches the one it was set with.
      for (domain in listOf("", "; Domain=$host", "; Domain=$site")) {
        manager.setCookie(url, "$name=; Max-Age=0; Path=/; Secure$domain")
      }
    }
    manager.flush()
  }
}
