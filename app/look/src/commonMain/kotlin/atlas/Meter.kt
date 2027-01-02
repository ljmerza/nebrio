package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/**
 * Where every meter warns, an allowance's and a session's memory alike, so that a colour means the same everywhere.
 * Each point stands where what the person can do changes. [High], a quarter left: they can still choose, what is finished first and what waits, a tidying-up, a
 * summary at a moment of their own. [NearlyGone], a tenth left: enough to bring what runs to its end, and too little to begin anything. The core warns at the
 * same two points.
 */
object MeterPoints {
    const val High = 0.75f
    const val NearlyGone = 0.90f
}

/** How full something is: under the first point, from there, from the second, or spent. */
enum class MeterLevel { Fine, High, NearlyGone, Spent }

fun meterLevel(used: Float): MeterLevel = when {
    used >= 1f -> MeterLevel.Spent
    used >= MeterPoints.NearlyGone -> MeterLevel.NearlyGone
    used >= MeterPoints.High -> MeterLevel.High
    else -> MeterLevel.Fine
}

@Composable
fun meterColor(level: MeterLevel): Color = when (level) {
    MeterLevel.Fine -> Atlas.colors.go
    MeterLevel.High -> Atlas.colors.yoursNow
    MeterLevel.NearlyGone, MeterLevel.Spent -> Atlas.colors.stop
}

/**
 * A meter for an allowance or a session's memory: [used] 0..1 (how full) and [time] 0..1 (where the time of it has got to, drawn
 * as a tick across the track). Amber and red from the [MeterPoints], with a ■ when spent; the figure beside
 * it changes too, so colour never says it alone. Read aloud in words via [AtlasStrings.meter].
 */
@Composable
fun Meter(label: String, used: Float, modifier: Modifier = Modifier, time: Float? = null, figure: String = "${(used * 100).roundToInt()}%") {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    val level = meterLevel(used)
    val col = meterColor(level)
    val spoken = s.meter(label, (used * 100).roundToInt(), time?.let { (it * 100).roundToInt() }, level == MeterLevel.Spent)
    Column(
        modifier.fillMaxWidth().clearAndSetSemantics {
            contentDescription = spoken
            progressBarRangeInfo = ProgressBarRangeInfo(used.coerceIn(0f, 1f), 0f..1f)
        },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = t.input, color = c.words)
            Text(if (level == MeterLevel.Spent) "■ $figure" else figure, Modifier.padding(start = 8.dp), style = t.body, color = if (level == MeterLevel.Fine) c.words else col)
        }
        MeterBar(used, time = time)
    }
}

/** The bar of a meter by itself, [Metrics.meterBar] high over the whole width, for a place that words its figures its own way. Silent: those words say it. */
@Composable
fun MeterBar(used: Float, modifier: Modifier = Modifier, time: Float? = null) {
    val c = Atlas.colors
    val col = meterColor(meterLevel(used))
    val track = c.track
    val tick = c.words
    Canvas(modifier.clearAndSetSemantics { }.fillMaxWidth().height(if (time == null) Metrics.meterBar else Metrics.meterBar + 4.dp)) {
        val h = Metrics.meterBar.toPx()
        val y = (size.height - h) / 2
        val rtl = layoutDirection == LayoutDirection.Rtl
        drawRect(track, Offset(0f, y), Size(size.width, h))
        val w = size.width * used.coerceIn(0f, 1f)
        drawRect(col, Offset(if (rtl) size.width - w else 0f, y), Size(w, h))
        if (time != null) {
            val x = size.width * time.coerceIn(0f, 1f)
            val tx = if (rtl) size.width - x else x
            drawRect(tick, Offset((tx - 1.dp.toPx()).coerceIn(0f, size.width - 2.dp.toPx()), 0f), Size(2.dp.toPx(), size.height))
        }
    }
}
