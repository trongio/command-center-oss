package app.commandcenter

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The "Mute 1 h" button on a notification, and "Unmute" on the connection one. Not exported: only this app can send it. */
class MuteReceiver : BroadcastReceiver() {
    companion object {
        private const val ACTION = "app.commandcenter.MUTE"
        private const val MS = "ms"

        /** A button that mutes for `ms` from the moment it is pressed; 0 turns alerts back on. */
        fun intent(c: Context, ms: Long): PendingIntent = PendingIntent.getBroadcast(
            c, if (ms == 0L) 1 else 2,
            Intent(c, MuteReceiver::class.java).setAction(ACTION).putExtra(MS, ms),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    override fun onReceive(c: Context, intent: Intent) {
        if (intent.action != ACTION) return
        val ms = intent.getLongExtra(MS, 0L)
        Prefs.setMute(c, if (ms > 0) System.currentTimeMillis() + ms else 0L)
        // What is already showing goes quiet too; the service redraws its own line.
        if (ms > 0) c.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.id != WatchService.STATUS_ID }.forEach { c.getSystemService(NotificationManager::class.java).cancel(it.id) }
        if (Prefs.paired(c)) WatchService.start(c)
    }
}
