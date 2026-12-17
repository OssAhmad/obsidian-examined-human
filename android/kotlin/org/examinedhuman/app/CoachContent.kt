package org.examinedhuman.app

import android.content.Context
import org.json.JSONObject
import java.time.LocalDate

/** Streak state re-derived for "now", even when the stored snapshot was taken days ago. */
data class Examined(
    val streak: Int, val longest: Int, val todayDone: Boolean, val rescue: Pair<LocalDate, Int>?,
    val week: List<Pair<LocalDate, Boolean>>,
)
data class Commitment(
    val id: Int, val name: String, val emoji: String?, val color: String?, val unit: String,
    val streak: Int, val status: String, val progress: Double,
)
data class Line(val text: String, val mood: String)
data class Coach(val id: String, val name: String, val short: String, val title: String, val accent: Int, val tint: Int)

/** Kotlin mirror of web/practice.ts (examinedStreak) and web/coach-lines.ts (situationFor, pickLine). */
object CoachContent {
    @Volatile private var cache: JSONObject? = null
    private fun data(c: Context): JSONObject = cache ?: c.assets.open("coach-lines.json").bufferedReader().use { JSONObject(it.readText()) }.also { cache = it }

    fun coach(c: Context, id: String): Coach {
        val o = data(c).getJSONObject("coaches").getJSONObject(id)
        return Coach(id, o.getString("name"), o.getString("short"), o.getString("title"),
            android.graphics.Color.parseColor(o.getString("accent")), android.graphics.Color.parseColor(o.getString("tint")))
    }

    fun examined(validated: Collection<String>, today: LocalDate): Examined {
        val days = validated.mapNotNull { runCatching { LocalDate.parse(it) }.getOrNull() }.filter { !it.isAfter(today) }.toSet()
        fun run(from: LocalDate): Int { var n = 0; var d = from; while (d in days) { n++; d = d.minusDays(1) }; return n }
        val yesterday = today.minusDays(1)
        val todayDone = today in days
        val streak = if (todayDone) run(today) else run(yesterday)
        var rescue: Pair<LocalDate, Int>? = null
        if (!todayDone && yesterday !in days) {
            val before = run(yesterday.minusDays(1))
            if (before > 0) rescue = yesterday to before + 1
        }
        var longest = 0; var current = 0; var previous: LocalDate? = null
        for (day in days.sorted()) {
            current = if (previous != null && previous.plusDays(1) == day) current + 1 else 1
            longest = maxOf(longest, current); previous = day
        }
        val week = (6 downTo 0).map { today.minusDays(it.toLong()).let { d -> d to (d in days) } }
        return Examined(streak, longest, todayDone, rescue, week)
    }

    /** Commitment statuses are only trustworthy on the day they were computed. */
    fun commitments(snapshot: JSONObject, today: LocalDate): List<Commitment> {
        val fresh = snapshot.optString("today") == today.toString()
        val list = snapshot.optJSONArray("commitments") ?: return emptyList()
        return (0 until list.length()).map { i ->
            val o = list.getJSONObject(i)
            Commitment(o.getInt("id"), o.getString("name"), o.optString("emoji").ifEmpty { null }?.takeIf { it != "null" },
                o.optString("color").ifEmpty { null }?.takeIf { it != "null" }, o.optString("unit", "day"), o.optInt("streak"),
                if (fresh) o.optString("status", "open") else "unknown", if (fresh) o.optDouble("progress", 0.0) else 0.0)
        }
    }

    fun validated(snapshot: JSONObject?): List<String> {
        val list = snapshot?.optJSONArray("validated") ?: return emptyList()
        return (0 until list.length()).map { list.getString(it) }
    }

    /**
     * Opt-in (Settings → Privacy and notifications, off by default): nothing outside the app names a commitment. Widgets
     * and nudges say "today’s promise" or "Daily promise" instead, and keep only streaks and statuses.
     */
    fun isPrivate(c: Context) = c.getSharedPreferences("device", Context.MODE_PRIVATE).getBoolean("hideNames", false)
    const val PRIVATE_NAME = "today’s promise"
    private val UNIT_LABELS = mapOf("day" to "Daily promise", "week" to "Weekly promise", "month" to "Monthly promise",
        "season" to "Seasonal promise", "year" to "Yearly promise")
    fun redacted(list: List<Commitment>) = list.map { it.copy(name = UNIT_LABELS[it.unit] ?: "Promise", emoji = null) }

    fun situation(e: Examined, commitments: List<Commitment>, private: Boolean = false): Pair<String, Map<String, Any>> {
        val due = commitments.firstOrNull { it.status == "due" && it.streak > 0 } ?: commitments.firstOrNull { it.status == "due" }
        val name = when { due == null -> "today’s examination"; private -> PRIVATE_NAME; else -> due.name }
        val vars = mutableMapOf<String, Any>("streak" to e.streak, "next" to e.streak + 1, "days" to e.week.count { it.second },
            "name" to name)
        return when {
            e.rescue != null -> "rescue" to vars.apply { put("streak", e.rescue.second) }
            e.todayDone -> (if (e.streak in MILESTONES) "milestone" else "done") to vars
            e.streak > 0 -> "due" to vars
            e.longest > 0 -> "comeback" to vars
            else -> "fresh" to vars
        }
    }

    fun line(c: Context, coach: String, situation: String, seed: String, vars: Map<String, Any>): Line {
        val options = data(c).getJSONObject("lines").getJSONObject(coach).getJSONArray(situation)
        val pick = options.getJSONObject((hash(coach + situation + seed) % options.length()).toInt())
        val text = Regex("""\{(\w+)\}""").replace(pick.getString("text")) { vars[it.groupValues[1]]?.toString() ?: "" }
        return Line(text, pick.getString("mood"))
    }

    /** FNV-1a over UTF-16 code units, identical to hash() in coach-lines.ts. */
    fun hash(text: String): Long {
        var h = 2166136261L.toInt()
        for (ch in text) { h = h xor ch.code; h *= 16777619 }
        return h.toLong() and 0xFFFFFFFFL
    }

    val MILESTONES = setOf(3, 7, 14, 30, 50, 100, 150, 200, 365, 500, 730, 1000)
    fun nextMilestone(streak: Int) = MILESTONES.sorted().firstOrNull { it > streak }

    fun coachDrawable(c: Context, coach: String, mood: String): Int =
        c.resources.getIdentifier("coach_${coach}_$mood", "drawable", c.packageName).takeIf { it != 0 } ?: R.drawable.coach_marcus_calm
    fun lampDrawable(state: String): Int = when (state) { "lit" -> R.drawable.lamp_lit; "ember" -> R.drawable.lamp_ember; else -> R.drawable.lamp_out }
    fun lampState(e: Examined) = if (e.todayDone) "lit" else if (e.streak > 0 || e.rescue != null) "ember" else "out"
}
