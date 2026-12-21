package org.examinedhuman.app

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.drawable.Icon
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

/**
 * Anti-fatigue rules, in order. A nudge is posted only if ALL hold:
 * 1. Nudges are switched on by the person, and this kind of nudge is on.
 * 2. They are not paused (three unanswered nudges in a row pause them).
 * 3. Today's cap (1 by default, 2 at most) is not used up, and it is not quiet hours.
 * 4. A streak the person chose to guard is actually at risk right now (re-checked against the database).
 *    The weekly letter needs at least one examined day in the last seven instead.
 * Otherwise nothing happens, silently.
 */
object Nudges {
    const val CHANNEL_STREAKS = "streak-nudges"
    const val CHANNEL_LETTERS = "weekly-letters"
    private const val KIND = "kind"
    private val KINDS = listOf("evening", "rescue", "weekly")
    private const val MIDNIGHT = "midnight"
    private const val NOTIFICATION_ID = 7001

    private fun json(o: JSONObject, key: String) = o.optJSONObject(key) ?: JSONObject()
    private fun time(text: String?): LocalTime = runCatching { LocalTime.parse(text) }.getOrDefault(LocalTime.of(20, 30))

    fun canNotify(c: Context): Boolean = Build.VERSION.SDK_INT < 33 ||
        c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun pending(c: Context, kind: String, flags: Int = PendingIntent.FLAG_UPDATE_CURRENT): PendingIntent? =
        PendingIntent.getBroadcast(c, kind.hashCode(), Intent(c, NudgeReceiver::class.java).setAction("org.examinedhuman.app.NUDGE").putExtra(KIND, kind),
            flags or PendingIntent.FLAG_IMMUTABLE)

    /** Next local time for a nudge kind, or null when it is switched off. */
    fun nextTime(settings: JSONObject, kind: String, now: LocalDateTime): LocalDateTime? {
        val s = json(settings, kind)
        if (!settings.optBoolean("enabled") || !s.optBoolean("on")) return null
        val at = time(s.optString("time"))
        val days: Set<Int> = when (kind) {
            "evening" -> s.optJSONArray("days")?.let { a -> (0 until a.length()).map { a.getInt(it) }.toSet() } ?: (0..6).toSet()
            "weekly" -> setOf(s.optInt("day", 0))
            else -> (0..6).toSet()
        }
        if (days.isEmpty()) return null
        for (offset in 0..7) {
            val candidate = now.toLocalDate().plusDays(offset.toLong()).atTime(at)
            val jsDay = candidate.dayOfWeek.value % 7 // JS getDay(): Sunday = 0
            if (candidate.isAfter(now) && jsDay in days) return candidate
        }
        return null
    }

    fun reschedule(c: Context) {
        val alarms = c.getSystemService(AlarmManager::class.java)
        val settings = CoachStore.nudges(c)
        val now = LocalDateTime.now()
        val zone = ZoneId.systemDefault()
        for (kind in KINDS) {
            pending(c, kind)?.let(alarms::cancel)
            if (CoachStore.paused(c)) continue
            val next = nextTime(settings, kind, now) ?: continue
            // Inexact on purpose: a ten-minute window is gentler on the battery and needs no exact-alarm permission.
            alarms.setWindow(AlarmManager.RTC_WAKEUP, next.atZone(zone).toInstant().toEpochMilli(), 10 * 60_000L, pending(c, kind)!!)
        }
        // Widgets roll over at midnight even if the app is never opened (non-waking; runs when the phone next wakes).
        val midnight = LocalDate.now().plusDays(1).atStartOfDay().plusMinutes(1).atZone(zone).toInstant().toEpochMilli()
        alarms.set(AlarmManager.RTC, midnight, pending(c, MIDNIGHT)!!)
    }

    private fun ensureChannels(c: Context) {
        val manager = c.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_STREAKS, "Streak nudges", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Only when a streak you chose to guard is at risk. Configure them in Practice → Nudges."
        })
        manager.createNotificationChannel(NotificationChannel(CHANNEL_LETTERS, "Weekly letters", NotificationManager.IMPORTANCE_LOW).apply {
            description = "A short weekly reflection from your coach, if you turned it on."
        })
    }

    private fun voice(c: Context, settings: JSONObject, today: LocalDate): String {
        val chosen = settings.optString("voice", "rotate")
        return if (chosen in CoachStore.COACHES) chosen else if (chosen == "rotate") CoachStore.COACHES[today.dayOfYear % CoachStore.COACHES.size] else CoachStore.coach(c)
    }

    /** Decide and post. `preview` skips every rule (used by "Preview a nudge"). Returns true if something was posted. */
    fun fire(c: Context, kind: String, preview: Boolean = false): Boolean {
        val settings = CoachStore.nudges(c)
        val today = LocalDate.now()
        if (!preview) {
            if (!settings.optBoolean("enabled") || !json(settings, kind).optBoolean("on") || CoachStore.paused(c)) return false
            if (CoachStore.firedToday(c, today) >= settings.optInt("maxPerDay", 1).coerceIn(1, 2)) return false
            val quiet = json(settings, "quiet")
            if (inQuiet(LocalTime.now(), time(quiet.optString("start", "22:00")), time(quiet.optString("end", "08:00")))) return false
        }
        if (!canNotify(c)) return false
        // Refresh validated days from the database itself when it is safe to read.
        DbProbe.validatedDates(c)?.let { CoachStore.replaceValidated(c, it) }
        val snapshot = CoachStore.snapshot(c)
        val examined = CoachContent.examined(CoachContent.validated(snapshot), today)
        val commitments = snapshot?.let { CoachContent.commitments(it, today) } ?: emptyList()
        val coach = voice(c, settings, today)
        val vars = mutableMapOf<String, Any>("streak" to examined.streak, "days" to examined.week.count { it.second }, "next" to examined.streak + 1,
            "name" to "today’s examination")
        var route = "practice"
        val situation: String
        val title: String
        when (kind) {
            "evening" -> {
                val guard = json(settings, "evening").optJSONArray("guard")?.let { a -> (0 until a.length()).map { a.get(it).toString() } } ?: listOf("examined")
                val examinedAtRisk = "examined" in guard && !examined.todayDone && examined.streak > 0
                val dueCommitments = commitments.filter { it.id.toString() in guard && it.status == "due" && it.streak > 0 }
                if (!preview && !examinedAtRisk && dueCommitments.isEmpty()) return false
                dueCommitments.maxByOrNull { it.streak }?.let {
                    vars["name"] = if (CoachContent.isPrivate(c)) CoachContent.PRIVATE_NAME else it.name
                    if (!examinedAtRisk) vars["streak"] = it.streak
                }
                situation = "evening"
                title = "${vars["streak"]}-day streak on the line"
            }
            "rescue" -> {
                val rescue = examined.rescue
                if (!preview && rescue == null) return false
                rescue?.let { vars["streak"] = it.second; route = "daily:${it.first}" }
                situation = "morningAfter"
                title = "Yesterday can still be saved"
            }
            else -> {
                // A letter about an empty week reads as a reproach to someone who has drifted away: stay silent.
                if (!preview && examined.week.none { it.second }) return false
                situation = "weekly"
                title = "A letter for your week"
            }
        }
        if (!preview) {
            CoachStore.noteUnanswered(c)
            if (CoachStore.paused(c)) { reschedule(c); return false }
        }
        val line = CoachContent.line(c, coach, situation, today.toString() + kind, vars)
        post(c, coach, line, title, route, if (kind == "weekly") CHANNEL_LETTERS else CHANNEL_STREAKS)
        if (!preview) CoachStore.recordFired(c, today)
        return true
    }

    fun inQuiet(now: LocalTime, start: LocalTime, end: LocalTime): Boolean = when {
        start == end -> false
        start < end -> !now.isBefore(start) && now.isBefore(end)
        else -> !now.isBefore(start) || now.isBefore(end)
    }

    private fun post(c: Context, coachId: String, line: Line, title: String, route: String, channel: String) {
        ensureChannels(c)
        val coach = CoachContent.coach(c, coachId)
        val open = PendingIntent.getActivity(c, route.hashCode(), Intent(c, MainActivity::class.java)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(MainActivity.EXTRA_ROUTE, route).putExtra(MainActivity.EXTRA_FROM_NUDGE, true),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val later = PendingIntent.getBroadcast(c, 41, Intent(c, NudgeReceiver::class.java).setAction("org.examinedhuman.app.NUDGE_LATER"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = android.app.Notification.Builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_lamp)
            .setLargeIcon(portrait(c, coachId, line.mood, coach.tint))
            .setColor(coach.accent)
            .setContentTitle("${coach.short} · $title")
            .setContentText(line.text)
            .setStyle(android.app.Notification.BigTextStyle().bigText(line.text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setCategory(android.app.Notification.CATEGORY_REMINDER)
            // A lock screen set to hide sensitive content shows only this, never the line itself.
            .setVisibility(android.app.Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(android.app.Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_stat_lamp).setColor(coach.accent)
                .setContentTitle("${coach.short} has a note for you").setContentIntent(open).setAutoCancel(true).build())
            .addAction(android.app.Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_stat_lamp), "Open", open).build())
            .addAction(android.app.Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_stat_lamp), "Not now", later).build())
            .build()
        c.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }

    fun cancelPosted(c: Context) = c.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)

    /** Coach face on a round tinted disc, for the notification's large icon. */
    fun portrait(c: Context, coach: String, mood: String, tint: Int, size: Int = 192): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = tint })
        val drawable = c.getDrawable(CoachContent.coachDrawable(c, coach, mood))!!
        val save = canvas.save()
        val path = android.graphics.Path().apply { addCircle(size / 2f, size / 2f, size / 2f, android.graphics.Path.Direction.CW) }
        canvas.clipPath(path)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(canvas)
        canvas.restoreToCount(save)
        return bitmap
    }
}

/** Alarms, notification actions and system time changes. Not exported: only our own PendingIntents reach it. */
class NudgeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val result = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (intent.action) {
                    "org.examinedhuman.app.NUDGE_LATER" -> { CoachStore.acknowledge(context); Nudges.cancelPosted(context) }
                    else -> {
                        val kind = intent.getStringExtra("kind")
                        if (kind != null && kind != "midnight") Nudges.fire(context, kind)
                        Nudges.reschedule(context)
                        Widgets.updateAll(context)
                    }
                }
            } finally { result.finish() }
        }
    }
}

/** Protected system broadcasts only (boot, clock and time zone changes, app update). */
class SystemEventsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val result = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try { Nudges.reschedule(context); Widgets.updateAll(context) } finally { result.finish() }
        }
    }
}
