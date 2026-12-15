package app.commandcenter

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.text.InputType
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import java.io.File
import java.util.UUID

/** A full-screen WebView on the console page, plus pairing, the file chooser and the update check. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val ui = Handler(Looper.getMainLooper())

    /** The page's file input waiting for files, and the file the camera was asked to write. */
    private var chooser: ValueCallback<Array<Uri>>? = null
    private var photo: File? = null
    private var photoUri: Uri? = null

    private var pairing: AlertDialog? = null

    /** True while the "can't reach the console" page is showing; it retries by itself. */
    private var offline = false
    private var retryIn = 2_000L
    private val retry = Runnable { if (offline) Prefs.base(this)?.let { web.loadUrl("$it/") } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this)
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)

        // Edge-to-edge is forced on Android 15+: keep the page clear of the bars, the notch and the keyboard.
        // The page then sees a plain rectangle, so its own safe-area insets are zero here.
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { v, insets ->
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            }
        }

        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        // window.CCNative: mute, version, update check, clipboard picture. The WebView only loads the paired console.
        web.addJavascriptInterface(Bridge(this), "CCNative")
        CookieManager.getInstance().setAcceptCookie(true)

        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        if (!handlePair(intent)) open()
        if (Prefs.paired(this)) Updater.check(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Opening the app again (from a notification, the launcher) keeps the page as it is: it reconnects by itself.
        if (!handlePair(intent) && Prefs.paired(this) && offline) retryNow()
    }

    override fun onResume() {
        super.onResume()
        if (offline) retryNow()
    }

    override fun onDestroy() {
        ui.removeCallbacks(retry)
        super.onDestroy()
    }

    private fun retryNow() {
        ui.removeCallbacks(retry)
        retry.run()
    }

    /**
     * commandcenter://pair?url=<console link>, or ?reset=1 to forget the pairing. Any web page or app can
     * send such a link, so nothing changes until the owner has read which console it is and said yes.
     */
    private fun handlePair(intent: Intent?): Boolean {
        val data = intent?.data ?: return false
        if (data.scheme != "commandcenter" || data.host != "pair") return false
        val reset = data.getQueryParameter("reset") != null
        val link = data.getQueryParameter("url")
        val to = link?.let { Prefs.parse(it)?.first }
        if (!reset && to == null) return false
        // The page that is already paired stays behind the question. One question at a time.
        if (Prefs.paired(this) && web.url == null) open()
        pairing?.dismiss()
        pairing = AlertDialog.Builder(this)
            .setTitle(if (reset) "Forget this console?" else "Pair with this console?")
            .setMessage(if (reset) "The app is signed out of ${Prefs.base(this) ?: "the console"}." else "$to\n\nSay yes only if this is the address your own computer printed.")
            .setCancelable(false)
            .setPositiveButton(if (reset) "Forget it" else "Pair") { _, _ ->
                if (reset) {
                    Prefs.clear(this)
                    CookieManager.getInstance().removeAllCookies(null)
                    WebStorage.getInstance().deleteAllData()
                    web.loadUrl("about:blank")
                } else Prefs.pair(this, link!!)
                // The service may still be listening to the console before this one.
                WatchService.stop(this)
                offline = false
                open()
            }
            .setNegativeButton("Cancel") { _, _ -> if (!Prefs.paired(this)) askLink() }
            .show()
            // A tap through another app's window does not count.
            .apply { window?.decorView?.filterTouchesWhenObscured = true }
        return true
    }

    private fun open() {
        val base = Prefs.base(this)
        val token = Prefs.token(this)
        if (base == null || token == null) return askLink()
        CookieManager.getInstance().setCookie(base, "cc_token=$token; Path=/; HttpOnly; SameSite=Strict" + if (base.startsWith("https:")) "; Secure" else "")
        CookieManager.getInstance().flush()
        web.loadUrl("$base/")
        WatchService.start(this)
    }

    private fun askLink(error: String? = null) {
        val input = EditText(this).apply {
            hint = "http://192.168.x.x:8420/?token=..."
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(this)
            .setTitle("Pair with your console")
            .setMessage(error ?: "Paste the link from `just phone` on the computer.")
            .setView(input)
            .setCancelable(false)
            .setPositiveButton("Pair") { _, _ ->
                if (Prefs.pair(this, input.text.toString())) open() else askLink("That does not look like a console link. It needs ?token=.")
            }
            .show()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (!offline && web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK) return
        // The camera is done writing.
        photoUri?.let { revokeUriPermission(it, Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        val cb = chooser ?: return
        chooser = null
        // Several picked files come back in the clip data, a single one in the intent; a photo is in the file the
        // camera was given. Only content: links count: a file: one could point into this app's own storage.
        val clip = data?.clipData
        val several = (0 until (clip?.itemCount ?: 0)).mapNotNull { clip?.getItemAt(it)?.uri }
        val picked = several.ifEmpty { listOfNotNull(data?.data) }.filter { it.scheme == "content" }
        val shot = photoUri?.takeIf { (photo?.length() ?: 0) > 0 }
        val result = picked.ifEmpty { listOfNotNull(shot) }
        cb.onReceiveValue(if (resultCode != RESULT_OK || result.isEmpty()) null else result.toTypedArray())
    }

    /**
     * A file input on the page: the files of the types it accepts, one or several as it asks, with the camera beside
     * them when a photo would do, or the camera alone when the input has `capture`.
     */
    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            chooser?.onReceiveValue(null)
            chooser = callback
            val types = acceptTypes(params)
            val photos = types.isEmpty() || types.any { it == "*/*" || it == "image/*" || it == "image/jpeg" }
            photo = null
            photoUri = null
            val camera = if (photos) cameraIntent() else null
            val pictures = types.isNotEmpty() && types.all { it.startsWith("image/") }
            val pick = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.singleOrNull() ?: if (pictures) "image/*" else "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            if (types.size > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
            val intent = when {
                params.isCaptureEnabled && camera != null -> camera
                camera != null -> Intent.createChooser(pick, if (pictures) "Add a picture" else "Add files").putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camera))
                else -> pick
            }
            return try {
                @Suppress("DEPRECATION")
                startActivityForResult(intent, PICK)
                true
            } catch (_: ActivityNotFoundException) {
                chooser = null
                callback.onReceiveValue(null)
                true
            }
        }
    }

    /** The types an input's `accept` names, with endings like `.pdf` turned into types. Empty: any file. */
    private fun acceptTypes(params: WebChromeClient.FileChooserParams): List<String> {
        val names = params.acceptTypes.orEmpty().flatMap { it.split(",") }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }
        val types = names.map { if (it.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1)) else it }
        // An ending Android has no type for cannot be filtered on: show every file instead of hiding the right one.
        return if (types.any { it == null }) emptyList() else types.filterNotNull().distinct()
    }

    /** The camera app, told to write into a file of ours that only it is allowed to open. Null when that file cannot be made. */
    private fun cameraIntent(): Intent? = try {
        val dir = File(cacheDir, "shared").apply { mkdirs() }
        // Photos from earlier picks have been uploaded by now.
        dir.listFiles { f -> f.name.startsWith("photo-") }?.forEach { it.delete() }
        val file = File(dir, "photo-${UUID.randomUUID()}.jpg")
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        photo = file
        photoUri = uri
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("photo", uri)
        // Inside a chooser the grant does not always travel with the intent: give it to the phone's own camera apps
        // by name. Any other app that answers to this intent gets nothing; the grants end in onActivityResult.
        for (r in packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)) {
            if ((r.activityInfo.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) == 0) continue
            grantUriPermission(r.activityInfo.packageName, uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        intent
    } catch (_: Exception) {
        null
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
            val base = Prefs.base(this@MainActivity) ?: return true
            val url = req.url.toString()
            if (url.startsWith("$base/") || url == base) return false
            if (req.url.scheme == "commandcenter") {
                handlePair(Intent(Intent.ACTION_VIEW, req.url))
                return true
            }
            // GitHub links and the like open in the real browser. Other schemes could start any app, so they do nothing.
            if (req.url.scheme != "https" && req.url.scheme != "http") return true
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (_: ActivityNotFoundException) {}
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            val base = Prefs.base(this@MainActivity) ?: return
            if (!offline && url.startsWith("$base/")) retryIn = 2_000L
        }

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            val base = Prefs.base(this@MainActivity) ?: return
            // A new try at the console: until it fails again, this is not the offline page.
            if (url.startsWith("$base/")) offline = false
        }

        override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
            if (!req.isForMainFrame) return
            val base = Prefs.base(this@MainActivity) ?: ""
            val html = """
                <html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
                <body style="background:#0b111c;color:#e4e9f2;font:16px sans-serif;padding:32px;line-height:1.45">
                <h2 style="font-size:20px">Reconnecting&hellip;</h2>
                <p>The console did not answer (${err.description}). Trying again by itself every few seconds.</p>
                <p style="color:#93a0b6">Is the VPN on, and is the computer awake?</p>
                <p><a style="display:inline-block;padding:12px 18px;border-radius:10px;background:#7c9bff;color:#0b1430;font-weight:600;text-decoration:none" href="$base/">Try now</a></p>
                <p style="margin-top:48px"><a style="color:#93a0b6;display:inline-block;padding:12px 0" href="commandcenter://pair?reset=1">Pair with a different console</a></p>
                </body></html>
            """.trimIndent()
            view.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
            // The console restarts in seconds: come back by itself, a little later each time, at most every 10 s.
            offline = true
            ui.removeCallbacks(retry)
            ui.postDelayed(retry, retryIn)
            retryIn = (retryIn * 2).coerceAtMost(10_000L)
        }
    }

    private companion object {
        const val PICK = 7
    }
}
