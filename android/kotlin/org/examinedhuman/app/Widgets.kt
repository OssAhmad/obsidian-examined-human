package org.examinedhuman.app

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.datastore.preferences.core.longPreferencesKey
import kotlinx.coroutines.CancellationException
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.LocalSize
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.currentState
import androidx.glance.state.PreferencesGlanceStateDefinition
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxHeight
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import java.time.LocalDate
import java.time.format.TextStyle as DayStyle
import java.util.Locale

/** Everything a widget shows, derived for today from the stored snapshot. */
data class WidgetModel(
    val hasData: Boolean, val coach: Coach, val coachId: String, val line: Line, val examined: Examined,
    val commitments: List<Commitment>, val route: String,
) {
    companion object {
        fun load(c: Context): WidgetModel {
            val today = LocalDate.now()
            val coachId = CoachStore.coach(c)
            val snapshot = CoachStore.snapshot(c)
            val examined = CoachContent.examined(CoachContent.validated(snapshot), today)
            val private = CoachContent.isPrivate(c)
            val all = snapshot?.let { CoachContent.commitments(it, today) } ?: emptyList()
            val (situation, vars) = CoachContent.situation(examined, all, private)
            val commitments = if (private) CoachContent.redacted(all) else all
            val line = if (snapshot == null) Line("Open Examined Human and I will light your lamp.", "sleepy")
                else CoachContent.line(c, coachId, situation, today.toString(), vars)
            val route = examined.rescue?.let { "daily:${it.first}" } ?: "practice"
            return WidgetModel(snapshot != null, CoachContent.coach(c, coachId), coachId, line, examined, commitments, route)
        }
    }
}

/** Bumped on every refresh; widgets reload their model when it changes (a live Glance session would otherwise keep stale data). */
private val VERSION = longPreferencesKey("model-version")

object Widgets {
    suspend fun updateAll(c: Context) {
        val manager = GlanceAppWidgetManager(c)
        val stamp = System.currentTimeMillis()
        for (widget in listOf(CoachWidget(), StreakBoardWidget(), QuickLogWidget())) {
            for (id in manager.getGlanceIds(widget.javaClass)) {
                // One widget that cannot refresh (removed mid-update, storage error) must not stop the others.
                try {
                    updateAppWidgetState(c, id) { it[VERSION] = stamp }
                    widget.update(c, id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w("Widgets", "Refresh failed for $id", e)
                }
            }
        }
        publishPreviews(c)
    }

    /**
     * Android 15+ widget pickers show generated previews: the person's own coach and streaks instead
     * of the stock image. The system rate-limits this, so republish only when the coach, the day or
     * the screen-lock privacy changed since the last successful publish.
     */
    private suspend fun publishPreviews(c: Context) {
        if (Build.VERSION.SDK_INT < 35) return
        val prefs = c.getSharedPreferences("coach", Context.MODE_PRIVATE)
        val stamp = CoachStore.coach(c) + "@" + LocalDate.now() + if (CoachContent.isPrivate(c)) "#private" else ""
        if (CoachStore.snapshot(c) == null || prefs.getString("previewStamp", null) == stamp) return
        val manager = GlanceAppWidgetManager(c)
        var published = true
        for (receiver in listOf(CoachWidgetReceiver::class, StreakBoardWidgetReceiver::class)) {
            try {
                if (manager.setWidgetPreviews(receiver) != GlanceAppWidgetManager.SET_WIDGET_PREVIEWS_RESULT_SUCCESS) published = false
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                published = false
                Log.w("Widgets", "Preview publish failed", e)
            }
        }
        if (published) prefs.edit().putString("previewStamp", stamp).apply()
    }
}

private val Cream = Color(0xFFFFF8F0)
private val Ink = Color(0xFF2A2018)
private val Amber = Color(0xFFFFB347)
private val Muted = Color(0xCCF3E6D8)
private fun cp(color: Color) = ColorProvider(color)
private fun cp(argb: Int) = ColorProvider(Color(argb))
/** The coach colour darkened for small text on the cream bubble (matches --coach-dark in the app). */
private fun darker(argb: Int, factor: Float = 0.55f) = android.graphics.Color.rgb(
    (android.graphics.Color.red(argb) * factor).toInt(), (android.graphics.Color.green(argb) * factor).toInt(), (android.graphics.Color.blue(argb) * factor).toInt())
private fun openApp(c: Context, route: String) = actionStartActivity(
    Intent(c, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra(MainActivity.EXTRA_ROUTE, route))

private fun boardCaption(e: Examined) = when {
    e.rescue != null -> "Examined days · rescue yesterday"
    e.todayDone -> "Examined days · today is lit"
    e.streak > 0 -> "Examined days · today open"
    else -> "Examine today to begin"
}
private fun streakCaption(e: Examined) = when {
    e.rescue != null -> "rescue yesterday"
    e.todayDone -> "day streak"
    e.streak > 0 -> "days · today open"
    else -> "start today"
}

class CoachWidget : GlanceAppWidget() {
    // Exact: the coach is sized from the real cell size, so he fills the widget at every size.
    override val sizeMode = SizeMode.Exact
    override val stateDefinition = PreferencesGlanceStateDefinition
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val version = currentState(VERSION) ?: 0L
            val model = remember(version) { WidgetModel.load(context) }
            CoachLayout(context, model)
        }
    }
    // Android 15+ pickers: a 4×2 preview with the person's own coach (see Widgets.publishPreviews).
    override val previewSizeMode = SizeMode.Responsive(setOf(DpSize(300.dp, 150.dp)))
    override suspend fun providePreview(context: Context, widgetCategory: Int) {
        val model = WidgetModel.load(context)
        provideContent { CoachLayout(context, model) }
    }
}
class CoachWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = CoachWidget() }

@Composable
private fun CoachLayout(c: Context, m: WidgetModel) {
    val size = LocalSize.current
    Box(GlanceModifier.fillMaxSize().background(cp(m.coach.tint)).cornerRadius(26.dp).clickable(openApp(c, m.route)),
        contentAlignment = Alignment.BottomStart) {
        when {
            size.width < 200.dp -> Box(GlanceModifier.fillMaxSize().padding(10.dp), contentAlignment = Alignment.Center) { SmallCoach(c, m) }
            size.height < 200.dp -> MediumCoach(c, m, minOf(size.height.value - 4f, size.width.value * 0.4f, 160f), fill = true)
            else -> {
                val rows = ((size.height.value - 250f) / 47f).toInt().coerceIn(0, 4)
                Column(GlanceModifier.fillMaxSize()) {
                    MediumCoach(c, m, minOf(size.width.value * 0.42f, size.height.value - 64f - rows * 47f, 180f))
                    Column(GlanceModifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 4.dp)) {
                        WeekRow(m.examined)
                        if (rows > 0) Spacer(GlanceModifier.height(8.dp))
                        CommitmentList(m.commitments.sortedByDescending { it.streak }.take(rows), m.coach.accent)
                    }
                }
            }
        }
    }
}

@Composable
private fun SmallCoach(c: Context, m: WidgetModel) {
    Column(GlanceModifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalAlignment = Alignment.CenterVertically) {
        Image(ImageProvider(CoachContent.coachDrawable(c, m.coachId, m.line.mood)), m.coach.name, GlanceModifier.size(64.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(ImageProvider(CoachContent.lampDrawable(CoachContent.lampState(m.examined))), null, GlanceModifier.size(26.dp))
            Spacer(GlanceModifier.width(4.dp))
            Text((m.examined.rescue?.second ?: m.examined.streak).toString(), style = TextStyle(color = cp(Amber), fontSize = 24.sp, fontWeight = FontWeight.Bold))
        }
        Text(streakCaption(m.examined), style = TextStyle(color = cp(Muted), fontSize = 11.sp, textAlign = TextAlign.Center))
    }
}

/** The coach stands on the widget's bottom edge, like a mascot peeking in, with a speech bubble beside him. */
@Composable
private fun MediumCoach(c: Context, m: WidgetModel, coachSize: Float, fill: Boolean = false) {
    Row(if (fill) GlanceModifier.fillMaxSize() else GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        Image(ImageProvider(CoachContent.coachDrawable(c, m.coachId, m.line.mood)), m.coach.name, GlanceModifier.size(coachSize.dp))
        Column((if (fill) GlanceModifier.defaultWeight().fillMaxHeight() else GlanceModifier.defaultWeight()).padding(top = 12.dp, end = 12.dp, bottom = 10.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                Box(GlanceModifier.padding(top = 18.dp)) { Image(ImageProvider(R.drawable.bubble_tail), null, GlanceModifier.width(9.dp).height(16.dp)) }
                Box(GlanceModifier.defaultWeight().background(cp(Cream)).cornerRadius(16.dp).padding(horizontal = 11.dp, vertical = 8.dp)) {
                    Column {
                        Text(m.coach.short.uppercase(Locale.ROOT), style = TextStyle(color = cp(darker(m.coach.accent)), fontSize = 10.sp, fontWeight = FontWeight.Bold))
                        Text(m.line.text, maxLines = 4, style = TextStyle(color = cp(Ink), fontSize = 13.sp))
                    }
                }
            }
            Spacer(GlanceModifier.height(6.dp))
            Row(GlanceModifier.padding(start = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                Image(ImageProvider(CoachContent.lampDrawable(CoachContent.lampState(m.examined))), null, GlanceModifier.size(26.dp))
                Spacer(GlanceModifier.width(5.dp))
                Text((m.examined.rescue?.second ?: m.examined.streak).toString(), style = TextStyle(color = cp(Amber), fontSize = 22.sp, fontWeight = FontWeight.Bold))
                Spacer(GlanceModifier.width(5.dp))
                Text(streakCaption(m.examined), maxLines = 1, style = TextStyle(color = cp(Muted), fontSize = 12.sp))
            }
        }
    }
}

/** Glance keeps at most ten children per container, so rows carry their own spacing inside one column. */
@Composable
private fun CommitmentList(items: List<Commitment>, accent: Int) {
    Column(GlanceModifier.fillMaxWidth()) {
        items.forEach { Box(GlanceModifier.fillMaxWidth().padding(bottom = 5.dp)) { CommitmentRow(it, accent) } }
    }
}

@Composable
private fun WeekRow(e: Examined) {
    Row(GlanceModifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        e.week.forEach { (day, done) ->
            Column(GlanceModifier.defaultWeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(day.dayOfWeek.getDisplayName(DayStyle.NARROW, Locale.getDefault()), style = TextStyle(color = cp(Muted), fontSize = 10.sp))
                if (done) Image(ImageProvider(R.drawable.lamp_lit), null, GlanceModifier.size(20.dp))
                else Box(GlanceModifier.size(20.dp), contentAlignment = Alignment.Center) {
                    Box(GlanceModifier.size(10.dp).background(cp(0x33FFFFFF)).cornerRadius(5.dp)) {}
                }
            }
        }
    }
}

private fun statusText(status: String) = when (status) {
    "done" -> "kept"; "pending" -> "kept · validate"; "due" -> "due today"; "open" -> "in progress"; "rest" -> "rest day"; "missed" -> "start again"; else -> ""
}
private fun badgeColor(color: String?, accent: Int): Color =
    (color?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() } ?: Color(accent)).copy(alpha = 0.6f)
private fun statusColor(status: String) = when (status) {
    "done", "pending" -> Color(0xFF5FD38D); "due" -> Amber; "open" -> Color(0xFF8AB4FF); "missed" -> Color(0xFFFF8C9C); else -> Muted
}

@Composable
private fun CommitmentRow(item: Commitment, accent: Int) {
    Row(GlanceModifier.fillMaxWidth().background(cp(0x14FFFFFF)).cornerRadius(12.dp).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(GlanceModifier.size(26.dp).background(cp(badgeColor(item.color, accent))).cornerRadius(13.dp), contentAlignment = Alignment.Center) {
            Text(item.emoji ?: item.name.take(1).uppercase(), style = TextStyle(color = cp(Cream), fontSize = if (item.emoji != null) 14.sp else 12.sp, fontWeight = FontWeight.Bold))
        }
        Spacer(GlanceModifier.width(9.dp))
        Column(GlanceModifier.defaultWeight()) {
            Text(item.name, maxLines = 1, style = TextStyle(color = cp(Cream), fontSize = 13.sp, fontWeight = FontWeight.Medium))
            val status = statusText(item.status)
            if (status.isNotEmpty()) Text(status, style = TextStyle(color = cp(statusColor(item.status)), fontSize = 11.sp))
        }
        val lit = item.status == "done" || item.status == "pending"
        Image(ImageProvider(CoachContent.lampDrawable(if (lit) "lit" else if (item.streak > 0) "ember" else "out")), null, GlanceModifier.size(20.dp))
        Spacer(GlanceModifier.width(4.dp))
        Text(item.streak.toString(), style = TextStyle(color = cp(Amber), fontSize = 16.sp, fontWeight = FontWeight.Bold))
    }
}

/** Quick log: one tap opens the app with the coach's message box ready. Shows the chosen coach only. */
class QuickLogWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact
    override val stateDefinition = PreferencesGlanceStateDefinition
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val version = currentState(VERSION) ?: 0L
            val coachId = remember(version) { CoachStore.coach(context) }
            QuickLog(context, coachId)
        }
    }
}
class QuickLogWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = QuickLogWidget() }

@Composable
private fun QuickLog(c: Context, coachId: String) {
    val coach = CoachContent.coach(c, coachId)
    val size = LocalSize.current
    val wide = size.width >= 150.dp
    val face = minOf(size.height.value - 8f, 56f).coerceAtLeast(32f)
    Row(GlanceModifier.fillMaxSize().background(cp(coach.tint)).cornerRadius(26.dp).clickable(openApp(c, "coach")).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalAlignment = if (wide) Alignment.Start else Alignment.CenterHorizontally) {
        Image(ImageProvider(CoachContent.coachDrawable(c, coachId, "calm")), "Log with " + coach.short, GlanceModifier.size(face.dp))
        if (wide) {
            Spacer(GlanceModifier.width(6.dp))
            Box(GlanceModifier.defaultWeight().background(cp(Cream)).cornerRadius(20.dp).padding(horizontal = 14.dp, vertical = 10.dp)) {
                Text("Log with " + coach.short + "…", maxLines = 1, style = TextStyle(color = cp(Ink), fontSize = 14.sp, fontWeight = FontWeight.Medium))
            }
        }
    }
}

class StreakBoardWidget : GlanceAppWidget() {
    override val sizeMode = SizeMode.Exact
    override val stateDefinition = PreferencesGlanceStateDefinition
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            val version = currentState(VERSION) ?: 0L
            val model = remember(version) { WidgetModel.load(context) }
            StreakBoard(context, model)
        }
    }
    override val previewSizeMode = SizeMode.Responsive(setOf(DpSize(300.dp, 260.dp)))
    override suspend fun providePreview(context: Context, widgetCategory: Int) {
        val model = WidgetModel.load(context)
        provideContent { StreakBoard(context, model) }
    }
}
class StreakBoardWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = StreakBoardWidget() }

@Composable
private fun StreakBoard(c: Context, m: WidgetModel) {
    val rows = ((LocalSize.current.height.value - 70) / 47).toInt().coerceIn(1, 6)
    Column(GlanceModifier.fillMaxSize().background(cp(m.coach.tint)).cornerRadius(26.dp).clickable(openApp(c, "practice")).padding(12.dp)) {
        Row(GlanceModifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Image(ImageProvider(CoachContent.coachDrawable(c, m.coachId, m.line.mood)), m.coach.name, GlanceModifier.size(34.dp))
            Spacer(GlanceModifier.width(8.dp))
            Column(GlanceModifier.defaultWeight()) {
                Text("Streaks", style = TextStyle(color = cp(Cream), fontSize = 15.sp, fontWeight = FontWeight.Bold))
                Text(boardCaption(m.examined), style = TextStyle(color = cp(Muted), fontSize = 11.sp))
            }
            Image(ImageProvider(CoachContent.lampDrawable(CoachContent.lampState(m.examined))), null, GlanceModifier.size(26.dp))
            Spacer(GlanceModifier.width(4.dp))
            Text((m.examined.rescue?.second ?: m.examined.streak).toString(), style = TextStyle(color = cp(Amber), fontSize = 22.sp, fontWeight = FontWeight.Bold))
        }
        Spacer(GlanceModifier.height(8.dp))
        if (!m.hasData) Text(m.line.text, style = TextStyle(color = cp(Muted), fontSize = 12.sp))
        else if (m.commitments.isEmpty()) Text("No recurring commitments yet.", style = TextStyle(color = cp(Muted), fontSize = 12.sp))
        val order = mapOf("due" to 0, "open" to 1, "missed" to 2, "pending" to 3, "done" to 4, "rest" to 5)
        CommitmentList(m.commitments.sortedWith(compareBy<Commitment> { order[it.status] ?: 6 }.thenByDescending { it.streak }).take(rows), m.coach.accent)
    }
}
