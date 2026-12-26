package com.ezauto.apkupdate

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

@InvokeArg
class InstallArgs {
  lateinit var url: String
  lateinit var sha256: String
  var size: Long = 0
  lateinit var onProgress: Channel
}

/** Downloads a new EZCAD APK and opens the Android installer on it (which asks the user, and only accepts an APK signed with the same key). */
@TauriPlugin
class ApkUpdatePlugin(private val activity: Activity) : Plugin(activity) {
  override fun load(webView: WebView) {
    super.load(webView)
    activity.runOnUiThread { keepClearOfSystemBars(activity) }
  }

  // Android rebuilds the screen on some setting changes (display size, navigation mode, DeX):
  // the new one needs it too, and load() is not called again for it
  override fun onResume(activity: AppCompatActivity) {
    super.onResume(activity)
    keepClearOfSystemBars(activity)
  }

  private fun allowed() =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()

  private fun allowedResult() = JSObject().apply { put("allowed", allowed()) }

  @Command
  fun canInstall(invoke: Invoke) = invoke.resolve(allowedResult())

  /** Opens the "install unknown apps" setting of EZCAD; resolves when the user comes back. */
  @Command
  fun allowInstall(invoke: Invoke) {
    if (allowed()) return invoke.resolve(allowedResult())
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
    startActivityForResult(invoke, intent, "allowInstallDone")
  }

  @ActivityCallback
  fun allowInstallDone(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) =
    invoke.resolve(allowedResult())

  @Command
  fun install(invoke: Invoke) {
    val args = invoke.parseArgs(InstallArgs::class.java)
    Thread {
      try {
        val apk = download(args)
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
        val intent = Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        activity.runOnUiThread {
          try {
            activity.startActivity(intent)
            invoke.resolve()
          } catch (e: Exception) {
            invoke.reject(e.message ?: e.toString())
          }
        }
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }.start()
  }

  private fun download(args: InstallArgs): File {
    val dir = File(activity.cacheDir, "update")
    dir.deleteRecursively() // the previous update
    dir.mkdirs()
    val apk = File(dir, "EZCAD.apk")
    val sha = MessageDigest.getInstance("SHA-256")
    val con = URL(args.url).openConnection() as HttpURLConnection
    con.connectTimeout = 15000
    con.readTimeout = 30000
    con.setRequestProperty("Accept-Encoding", "identity")
    try {
      if (con.responseCode != 200) throw Exception("HTTP ${con.responseCode}")
      var got = 0L
      var shown = -1
      con.inputStream.use { input ->
        apk.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            sha.update(buf, 0, n)
            got += n
            val pct = if (args.size > 0) (got * 100 / args.size).toInt().coerceAtMost(100) else 0
            if (pct != shown) {
              shown = pct
              args.onProgress.send(JSObject().apply { put("pct", pct) })
            }
          }
        }
      }
    } finally {
      con.disconnect()
    }
    val hex = sha.digest().joinToString("") { "%02x".format(it) }
    if (!hex.equals(args.sha256, ignoreCase = true)) {
      dir.deleteRecursively()
      throw Exception("내려받은 파일이 손상되었습니다.")
    }
    return apk
  }
}
