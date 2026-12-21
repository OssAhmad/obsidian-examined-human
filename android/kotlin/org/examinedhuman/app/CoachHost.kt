package org.examinedhuman.app

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** Message-port actions from the WebView (see web/coach-host.ts). Called on MainActivity's IO thread. */
object CoachHost {
    private val TIME = Regex("""^([01]\d|2[0-3]):[0-5]\d$""")
    private const val SNAPSHOT_LIMIT = 1_000_000

    @JvmStatic
    fun state(c: Context): JSONObject = JSONObject()
        .put("coach", CoachStore.coach(c))
        .put("nudges", CoachStore.nudges(c))
        .put("status", JSONObject().put("paused", CoachStore.paused(c)).put("ignored", CoachStore.ignored(c))
            .put("permission", permission(c)).put("lastNudge", CoachStore.lastNudge(c) ?: JSONObject.NULL))

    private fun permission(c: Context): String {
        val enabled = c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        if (Nudges.canNotify(c) && enabled) return "granted"
        val asked = c.getSharedPreferences("coach", Context.MODE_PRIVATE).getBoolean("askedPermission", false)
        return if (asked || (Build.VERSION.SDK_INT < 33 && !enabled)) "denied" else "prompt"
    }
    @JvmStatic
    fun markPermissionAsked(c: Context) { c.getSharedPreferences("coach", Context.MODE_PRIVATE).edit().putBoolean("askedPermission", true).apply() }

    @JvmStatic
    fun handle(c: Context, action: String, msg: JSONObject): Any = when (action) {
        "coach" -> state(c)
        "coach-launch" -> CoachStore.takeLaunchRoute(c) ?: JSONObject.NULL
        "coach-set" -> {
            msg.optString("coach").takeIf { it in CoachStore.COACHES }?.let { CoachStore.setCoach(c, it) }
            msg.optJSONObject("nudges")?.let { CoachStore.setNudges(c, sanitize(it)) }
            if (msg.optBoolean("resume")) CoachStore.resume(c)
            Nudges.reschedule(c)
            refreshWidgets(c)
            state(c)
        }
        "coach-snapshot" -> {
            val snapshot = msg.getJSONObject("snapshot")
            require(snapshot.optInt("version") == 1 && snapshot.toString().length < SNAPSHOT_LIMIT) { "Unsupported snapshot." }
            CoachStore.setSnapshot(c, snapshot)
            Nudges.reschedule(c)
            refreshWidgets(c)
            true
        }
        "coach-test" -> Nudges.fire(c, msg.optString("kind").takeIf { it in setOf("evening", "rescue", "weekly") } ?: "evening", preview = true)
        else -> throw IllegalArgumentException("Unknown host action.")
    }

    /** Never trust the page: clamp every field to the documented ranges. */
    private fun sanitize(input: JSONObject): JSONObject {
        fun time(o: JSONObject?, fallback: String) = o?.optString("time")?.takeIf { TIME.matches(it) } ?: fallback
        val quiet = input.optJSONObject("quiet")
        val evening = input.optJSONObject("evening")
        val rescue = input.optJSONObject("rescue")
        val weekly = input.optJSONObject("weekly")
        val days = JSONArray(); evening?.optJSONArray("days")?.let { a -> (0 until a.length()).map { a.optInt(it, -1) }.filter { it in 0..6 }.distinct().forEach(days::put) }
        val guard = JSONArray(); evening?.optJSONArray("guard")?.let { a ->
            (0 until minOf(a.length(), 50)).map { a.get(it) }.forEach { if (it == "examined" || it is Int) guard.put(it) }
        }
        return JSONObject()
            .put("enabled", input.optBoolean("enabled"))
            .put("voice", input.optString("voice").takeIf { it == "rotate" || it in CoachStore.COACHES } ?: "rotate")
            .put("maxPerDay", input.optInt("maxPerDay", 1).coerceIn(1, 2))
            .put("quiet", JSONObject().put("start", quiet?.optString("start")?.takeIf { TIME.matches(it) } ?: "22:00")
                .put("end", quiet?.optString("end")?.takeIf { TIME.matches(it) } ?: "08:00"))
            .put("evening", JSONObject().put("on", evening?.optBoolean("on") ?: false).put("time", time(evening, "20:30")).put("days", days).put("guard", guard))
            .put("rescue", JSONObject().put("on", rescue?.optBoolean("on") ?: false).put("time", time(rescue, "09:30")))
            .put("weekly", JSONObject().put("on", weekly?.optBoolean("on") ?: false).put("day", (weekly?.optInt("day") ?: 0).coerceIn(0, 6)).put("time", time(weekly, "18:00")))
    }

    @JvmStatic
    fun appOpened(c: Context) { CoachStore.acknowledge(c) }

    @JvmStatic
    fun refreshWidgets(c: Context) { CoroutineScope(Dispatchers.Default).launch { Widgets.updateAll(c.applicationContext) } }
}
