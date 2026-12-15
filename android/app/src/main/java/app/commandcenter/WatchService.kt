package app.commandcenter

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.DateFormat
import java.util.Date

/**
 * Holds the console's /events stream open and raises a notification when a
 * session starts needing you (permission prompt or input), clearing it once
 * the session moves on. While alerts are muted (the page's bell, or "Mute 1 h" on a
 * notification) it keeps watching and stays quiet. It reconnects by itself: 1 s after the
 * stream ends (a server restart), with a pause that grows to 15 s while the console cannot be
 * reached, and at once when the phone gets a network back.
 */
class WatchService : Service() {
    @Volatile private var running = false
    private var worker: Thread? = null
    private var conn: HttpURLConnection? = null
    private val notified = HashSet<String>()
    private lateinit var nm: NotificationManager
    private val wake = Object()
    private var lastStatus = "Connecting"
    private val network = object : ConnectivityManager.NetworkCallback() {
        // A new network: the old stream is dead even if it has not noticed, and there is no reason to wait.
        override fun onAvailable(n: Network) = retryNow()
    }

    companion object {
        const val STATUS_ID = 1
        private const val HOUR = 3_600_000L
        fun start(c: Context) {
            val i = Intent(c, WatchService::class.java)
            // Android can refuse a start from the background; the running service then simply keeps its old line.
            try {
                if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
            } catch (_: Exception) {}
        }
        fun stop(c: Context) = c.stopService(Intent(c, WatchService::class.java))
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("alerts", "Needs you", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "A session is waiting for a permission or for input"
        })
        nm.createNotificationChannel(NotificationChannel("status", "Connection", NotificationManager.IMPORTANCE_MIN).apply {
            description = "Shown while the app keeps a live connection to the console"
            setShowBadge(false)
        })
        try {
            getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        } catch (_: Exception) {}
    }

    private fun retryNow() {
        try { conn?.disconnect() } catch (_: Exception) {}
        synchronized(wake) { wake.notifyAll() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Also how the page and the mute buttons ask for the line to be drawn again.
        val n = status(lastStatus)
        if (Build.VERSION.SDK_INT >= 34) startForeground(STATUS_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(STATUS_ID, n)
        if (!Prefs.paired(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (worker?.isAlive != true) {
            running = true
            worker = Thread(::loop, "cc-watch").apply { isDaemon = true; start() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        try {
            getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        } catch (_: Exception) {}
        conn?.disconnect()
        worker?.interrupt()
        super.onDestroy()
    }

    private fun openApp(): PendingIntent = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun mutedWords(): String? {
        val until = Prefs.muteUntil(this)
        if (!Prefs.muted(this)) return null
        return if (until == Prefs.FOREVER) "Muted" else "Muted until " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(until))
    }

    private fun status(text: String): Notification {
        val muted = mutedWords()
        return Notification.Builder(this, "status")
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Command Center")
            .setContentText(if (muted != null) "$muted. $text" else text)
            .setOngoing(true)
            .setContentIntent(openApp())
            .addAction(
                if (muted != null) Notification.Action.Builder(null, "Unmute", MuteReceiver.intent(this, 0)).build()
                else Notification.Action.Builder(null, "Mute 1 h", MuteReceiver.intent(this, HOUR)).build(),
            )
            .build()
    }

    private fun setStatus(text: String) {
        lastStatus = text
        nm.notify(STATUS_ID, status(text))
    }

    private fun loop() {
        var backoff = 1_000L
        while (running) {
            try {
                stream()
                // The stream ended cleanly: the server restarted. It is back within seconds.
                backoff = 1_000L
                if (running) setStatus("Reconnecting")
            } catch (_: InterruptedException) {
                return
            } catch (e: Exception) {
                if (!running) return
                setStatus("Offline, retrying (${e.javaClass.simpleName})")
            }
            try {
                synchronized(wake) { wake.wait(backoff) }
            } catch (_: InterruptedException) {
                return
            }
            backoff = (backoff * 2).coerceAtMost(15_000L)
        }
    }

    private fun stream() {
        val base = Prefs.base(this) ?: return
        val token = Prefs.token(this) ?: return
        val c = URL("$base/events").openConnection() as HttpURLConnection
        conn = c
        c.connectTimeout = 10_000
        c.readTimeout = 25_000 // the server sends a ping every 8 s: three missed means the stream is dead
        c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Accept", "text/event-stream")
        try {
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            var event = "message"
            val data = StringBuilder()
            c.inputStream.bufferedReader().useLines { lines ->
                for (line in lines) {
                    if (!running) break
                    when {
                        line.isEmpty() -> {
                            if (data.isNotEmpty()) dispatch(event, data.toString())
                            event = "message"; data.setLength(0)
                        }
                        line.startsWith("event:") -> event = line.substring(6).trim()
                        line.startsWith("data:") -> data.append(line.substring(5).trimStart())
                    }
                }
            }
        } finally {
            c.disconnect()
        }
    }

    private fun dispatch(event: String, data: String) {
        if (event != "state") return
        val st = JSONObject(data)
        val sessions = st.optJSONArray("sessions") ?: return
        val waiting = LinkedHashMap<String, JSONObject>()
        var working = 0
        for (i in 0 until sessions.length()) {
            val s = sessions.getJSONObject(i)
            if (s.optBoolean("needsYou")) {
                val key = s.optString("account") + ":" + s.optString("id").ifEmpty { s.optString("name").ifEmpty { s.optString("cwd") } }
                waiting[key] = s
            } else if (s.optString("status") == "busy") working++
        }

        for ((key, s) in waiting) {
            if (key in notified) continue
            notified += key
            // Muted: remembered as told, so nothing bursts out when the mute ends. The count stays on the status line.
            if (Prefs.muted(this)) continue
            val repo = s.optString("cwd").substringAfterLast('/')
            val name = s.optString("name").ifEmpty { repo }
            val why = s.optString("waitingFor").ifEmpty { "waiting for you" }
            nm.notify(key.hashCode(), Notification.Builder(this, "alerts")
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("$name needs you")
                .setContentText(if (repo.isNotEmpty() && repo != name) "$repo: $why" else why)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(openApp())
                .addAction(Notification.Action.Builder(null, "Mute 1 h", MuteReceiver.intent(this, HOUR)).build())
                .build())
        }
        val cleared = notified.filter { it !in waiting }
        for (key in cleared) {
            notified -= key
            nm.cancel(key.hashCode())
        }

        val parts = mutableListOf<String>()
        if (waiting.isNotEmpty()) parts += "${waiting.size} need you"
        parts += "$working working"
        setStatus("Live: " + parts.joinToString(", "))
    }
}
