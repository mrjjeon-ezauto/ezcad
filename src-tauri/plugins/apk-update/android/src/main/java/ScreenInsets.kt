package com.ezauto.apkupdate

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

private val BAR_COLOR = Color.parseColor("#2b323b") // same as #topbar / #statusbar in src/style.css

/**
 * Android draws the app under the status bar and the taskbar (edge to edge, which Android 15 forces).
 * Keep the web page between them, and above the on-screen keyboard, so no part of the UI is covered.
 */
internal fun keepClearOfSystemBars(activity: Activity) {
  val content = activity.findViewById<View>(android.R.id.content)
  content.setBackgroundColor(BAR_COLOR)
  WindowCompat.getInsetsController(activity.window, content).apply {
    isAppearanceLightStatusBars = false
    isAppearanceLightNavigationBars = false
  }
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) activity.window.isNavigationBarContrastEnforced = false
  ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
    val i = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or
        WindowInsetsCompat.Type.ime()
    )
    view.setPadding(i.left, i.top, i.right, i.bottom)
    WindowInsetsCompat.CONSUMED // the web view must not apply them a second time
  }
  ViewCompat.requestApplyInsets(content)
}
