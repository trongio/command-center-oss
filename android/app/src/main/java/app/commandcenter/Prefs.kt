package app.commandcenter

import android.content.Context
import android.net.Uri

/** Where the console lives, the token that unlocks it, and until when alerts are muted. */
object Prefs {
    /** Muted until the owner turns alerts back on. */
    const val FOREVER = -1L

    private fun sp(c: Context) = c.getSharedPreferences("cc", Context.MODE_PRIVATE)

    fun base(c: Context): String? = sp(c).getString("base", null)
    fun token(c: Context): String? = sp(c).getString("token", null)
    fun paired(c: Context) = base(c) != null && token(c) != null

    fun clear(c: Context) = sp(c).edit().clear().apply()

    /** 0 is not muted, FOREVER is until turned back on, anything else the time (ms since 1970) it ends. */
    fun muteUntil(c: Context): Long = sp(c).getLong("mute", 0L)
    fun setMute(c: Context, until: Long) = sp(c).edit().putLong("mute", until).apply()
    fun muted(c: Context): Boolean = muteUntil(c).let { it == FOREVER || it > System.currentTimeMillis() }

    /**
     * Accepts the link the console prints (`http://host:port/?token=...`).
     * Returns false if it does not look like one.
     */
    fun pair(c: Context, link: String): Boolean {
        val (base, token) = parse(link) ?: return false
        sp(c).edit().putString("base", base).putString("token", token).apply()
        return true
    }

    /** The console's address and the token in a link, or null when it is not one. */
    fun parse(link: String): Pair<String, String>? {
        val u = Uri.parse(link.trim())
        if (!u.isHierarchical) return null
        val token = u.getQueryParameter("token") ?: return null
        if (u.scheme != "http" && u.scheme != "https") return null
        val host = u.host ?: return null
        if (!host.matches(Regex("[A-Za-z0-9.-]+")) || !token.matches(Regex("[a-f0-9]{16,}"))) return null
        return Pair("${u.scheme}://$host" + (if (u.port > 0) ":${u.port}" else ""), token)
    }
}
