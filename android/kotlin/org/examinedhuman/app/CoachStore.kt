package org.examinedhuman.app

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

/** Device-local coach state. Holds only derived streak numbers and dates, never journal text. */
object CoachStore {
    private const val FILE = "coach"
    // Mirrors DEFAULT_NUDGES in web/coach-host.ts.
    private const val DEFAULT_NUDGES = """{"enabled":false,"voice":"rotate","maxPerDay":1,"quiet":{"start":"22:00","end":"08:00"},
        "evening":{"on":true,"time":"20:30","days":[0,1,2,3,4,5,6],"guard":["examined"]},
        "rescue":{"on":false,"time":"09:30"},"weekly":{"on":false,"day":0,"time":"18:00"}}"""
    val COACHES = listOf("marcus", "seneca", "epictetus", "porcia")

    private fun prefs(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun coach(c: Context): String = prefs(c).getString("coach", null)?.takeIf { it in COACHES } ?: "marcus"
    fun setCoach(c: Context, id: String) { if (id in COACHES) prefs(c).edit().putString("coach", id).apply() }

    fun nudges(c: Context): JSONObject {
        val base = JSONObject(DEFAULT_NUDGES)
        val saved = prefs(c).getString("nudges", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return base
        for (key in saved.keys()) base.put(key, saved.get(key))
        return base
    }
    fun setNudges(c: Context, value: JSONObject) { prefs(c).edit().putString("nudges", value.toString()).apply() }

    fun snapshot(c: Context): JSONObject? = prefs(c).getString("snapshot", null)?.let { runCatching { JSONObject(it) }.getOrNull() }
    fun setSnapshot(c: Context, value: JSONObject) { prefs(c).edit().putString("snapshot", value.toString()).apply() }
    fun replaceValidated(c: Context, dates: List<String>) {
        val snap = snapshot(c) ?: return
        snap.put("validated", JSONArray(dates))
        setSnapshot(c, snap)
    }

    // Nudge bookkeeping: unanswered nudges, auto-pause and the daily cap.
    fun paused(c: Context) = prefs(c).getBoolean("paused", false)
    fun ignored(c: Context) = prefs(c).getInt("ignored", 0)
    fun lastNudge(c: Context): String? = prefs(c).getString("lastNudge", null)
    fun firedToday(c: Context, today: LocalDate): Int =
        if (prefs(c).getString("firedDate", null) == today.toString()) prefs(c).getInt("firedCount", 0) else 0
    fun recordFired(c: Context, today: LocalDate) {
        val count = firedToday(c, today) + 1
        prefs(c).edit().putString("firedDate", today.toString()).putInt("firedCount", count)
            .putBoolean("pendingAck", true).putString("lastNudge", today.toString()).apply()
    }
    /** Called before posting a new nudge: an earlier one that was never opened counts as ignored. */
    fun noteUnanswered(c: Context): Int {
        val p = prefs(c)
        if (!p.getBoolean("pendingAck", false)) return p.getInt("ignored", 0)
        val ignored = p.getInt("ignored", 0) + 1
        p.edit().putInt("ignored", ignored).putBoolean("pendingAck", false).putBoolean("paused", ignored >= 3).apply()
        return ignored
    }
    /** The person opened the app or answered a nudge: they are engaged, reset the back-off. */
    fun acknowledge(c: Context) { prefs(c).edit().putBoolean("pendingAck", false).putInt("ignored", 0).apply() }
    fun resume(c: Context) { prefs(c).edit().putBoolean("paused", false).putInt("ignored", 0).putBoolean("pendingAck", false).apply() }

    fun setLaunchRoute(c: Context, route: String?) { prefs(c).edit().putString("launch", route).apply() }
    fun takeLaunchRoute(c: Context): String? {
        val route = prefs(c).getString("launch", null)
        if (route != null) prefs(c).edit().remove("launch").apply()
        return route
    }
}
