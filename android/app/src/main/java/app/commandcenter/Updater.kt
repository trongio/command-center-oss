package app.commandcenter

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlin.concurrent.thread

/**
 * Updates the app from the paired console: `GET /api/mobile/version` says which build the
 * computer has; a newer one is offered, downloaded from `/api/mobile/apk` and handed to
 * Android's installer. Android asks the owner before installing and refuses an APK that is
 * not signed with the key of the installed app, so the console cannot swap in another app.
 */
object Updater {
    private const val MAX_APK = 64L * 1024 * 1024

    fun versionName(a: Activity): String = try {
        a.packageManager.getPackageInfo(a.packageName, 0).versionName ?: "?"
    } catch (_: Exception) {
        "?"
    }

    private fun versionCode(a: Activity): Long = try {
        val i = a.packageManager.getPackageInfo(a.packageName, 0)
        if (Build.VERSION.SDK_INT >= 28) i.longVersionCode else @Suppress("DEPRECATION") i.versionCode.toLong()
    } catch (_: Exception) {
        Long.MAX_VALUE
    }

    private fun open(a: Activity, path: String): HttpURLConnection? {
        val base = Prefs.base(a) ?: return null
        val token = Prefs.token(a) ?: return null
        return (URL("$base$path").openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 30_000
            setRequestProperty("Authorization", "Bearer $token")
        }
    }

    private fun say(a: Activity, text: String) = a.runOnUiThread { Toast.makeText(a, text, Toast.LENGTH_LONG).show() }

    /** Looks for a newer build. Quiet unless there is one, or `manual` (the button in Settings). */
    fun check(a: Activity, manual: Boolean = false) {
        thread(name = "cc-update-check", isDaemon = true) {
            try {
                val c = open(a, "/api/mobile/version") ?: return@thread
                val body = try {
                    if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
                    c.inputStream.bufferedReader().readText()
                } finally {
                    c.disconnect()
                }
                val v = JSONObject(body)
                val code = v.optLong("versionCode", 0)
                val name = v.optString("versionName")
                if (!v.optBoolean("available") || code <= versionCode(a)) {
                    if (manual) say(a, "This is the newest version (${versionName(a)}).")
                    return@thread
                }
                a.runOnUiThread {
                    if (a.isFinishing || a.isDestroyed) return@runOnUiThread
                    AlertDialog.Builder(a)
                        .setTitle("Update available")
                        .setMessage("Version $name is on your computer. This is ${versionName(a)}.")
                        .setPositiveButton("Update") { _, _ -> download(a, code) }
                        .setNegativeButton("Later", null)
                        .show()
                }
            } catch (e: Exception) {
                if (manual) say(a, "Could not check for an update (${e.message ?: e.javaClass.simpleName}).")
            }
        }
    }

    private fun download(a: Activity, code: Long) {
        // Android asks once whether this app may install apps. Send the owner there, then they tap Update again.
        if (Build.VERSION.SDK_INT >= 26 && !a.packageManager.canRequestPackageInstalls()) {
            say(a, "Allow Command Center to install updates, then open the app again.")
            a.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${a.packageName}")))
            return
        }
        val wait = AlertDialog.Builder(a).setTitle("Downloading the update").setMessage("One moment.").setCancelable(false).show()
        thread(name = "cc-update", isDaemon = true) {
            try {
                val dir = File(a.cacheDir, "shared").apply { mkdirs() }
                // A file of its own per download, so nothing can swap it between the check and the installer.
                dir.listFiles { f -> f.name.endsWith(".apk") }?.forEach { it.delete() }
                val apk = File(dir, "command-center-${UUID.randomUUID()}.apk")
                val c = open(a, "/api/mobile/apk") ?: throw IllegalStateException("not paired")
                try {
                    if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
                    c.inputStream.use { input ->
                        apk.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            var total = 0L
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                total += n
                                if (total > MAX_APK) throw IllegalStateException("the download is too large")
                                out.write(buf, 0, n)
                            }
                        }
                    }
                } finally {
                    c.disconnect()
                }
                // Only this app, and only a newer build: anything else is not an update.
                val info = a.packageManager.getPackageArchiveInfo(apk.path, 0)
                val got = info?.let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode else @Suppress("DEPRECATION") it.versionCode.toLong() } ?: 0
                if (info?.packageName != a.packageName || got < code) {
                    apk.delete()
                    throw IllegalStateException("the download is not the update")
                }
                val uri = FileProvider.getUriForFile(a, "${a.packageName}.files", apk)
                a.runOnUiThread {
                    wait.dismiss()
                    a.startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
                    )
                }
            } catch (e: Exception) {
                a.runOnUiThread { wait.dismiss() }
                say(a, "The update did not download (${e.message ?: e.javaClass.simpleName}).")
            }
        }
    }
}
