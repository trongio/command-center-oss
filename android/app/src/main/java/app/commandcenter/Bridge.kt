package app.commandcenter

import android.content.ClipboardManager
import android.util.Base64
import android.webkit.JavascriptInterface
import java.io.ByteArrayOutputStream

/**
 * `window.CCNative` for the console page (web/src/lib/native.ts): mute, the app's version, the
 * update check and the clipboard's picture. Nothing else is exposed, and the WebView only ever
 * loads the paired console. Numbers cross as strings; these run on the WebView's bridge thread.
 */
class Bridge(private val activity: MainActivity) {
    private companion object {
        const val MAX = 12 * 1024 * 1024
    }

    @JavascriptInterface
    fun getMute(): String = Prefs.muteUntil(activity).toString()

    @JavascriptInterface
    fun setMute(until: String) {
        val v = until.toLongOrNull() ?: return
        if (v < Prefs.FOREVER) return
        Prefs.setMute(activity, v)
        // The service redraws its line ("Muted until 14:20") right away.
        if (Prefs.paired(activity)) WatchService.start(activity)
    }

    @JavascriptInterface
    fun appVersion(): String = Updater.versionName(activity)

    @JavascriptInterface
    fun checkUpdate() = activity.runOnUiThread { Updater.check(activity, manual = true) }

    /** The picture on the clipboard as a data: URL, or "" when there is none or it is over 12 MB. */
    @JavascriptInterface
    fun clipboardImage(): String = try {
        val clip = activity.getSystemService(ClipboardManager::class.java).primaryClip
        val uri = (0 until (clip?.itemCount ?: 0)).firstNotNullOfOrNull { clip?.getItemAt(it)?.uri }
        val type = uri?.let { activity.contentResolver.getType(it) }
        if (uri == null || type == null || !type.startsWith("image/")) ""
        else activity.contentResolver.openInputStream(uri)?.use { input ->
            // Read up to the limit only: the size is whatever the app that owns the clip says.
            val out = ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            while (out.size() <= MAX) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
            }
            val bytes = out.toByteArray()
            if (bytes.size > MAX) "" else "data:$type;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        } ?: ""
    } catch (_: Exception) {
        ""
    }
}
