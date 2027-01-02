package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// Charts: every series differs in its fill pattern, its line's dash and its point's shape as well as its colour, so a
// chart reads without colours. Bars, columns, shares and lines are all drawn here and nowhere else.

/** How one series is told apart: its colour's place, the pattern over its fill, its line's dash, its points' shape. */
data class SeriesLook(val fill: Fill, val dash: Dash, val marker: Marker, val colour: Int) {
    enum class Fill { Solid, Hatch, Dots, Cross, Stripes, Checks }
    enum class Dash { Solid, Dashed, Dotted, DashDot, Long, Double }
    enum class Marker { Circle, Square, Triangle, Diamond, Cross, Bar }

    companion object {
        /** The look of the [i]th series (they come round again after six). */
        fun of(i: Int): SeriesLook {
            val k = i % 6
            return SeriesLook(Fill.entries[k], Dash.entries[k], Marker.entries[k], k)
        }
    }
}

/** The colour of a series, from the look's: main, your turn, words, resting, stop, quiet. */
fun AtlasColors.series(look: SeriesLook): Color = when (look.colour) {
    0 -> go; 1 -> yoursNow; 2 -> words; 3 -> resting; 4 -> stop; else -> quiet
}

/** How strongly a pattern lies on its fill: enough to be told at a glance, and the colour is still seen through it. */
private const val PatternAlpha = 0.75f

/** The rectangle [r] in the series' colour with its pattern over it in the page's; [faded] where another one is chosen. */
fun DrawScope.patterned(r: Rect, c: AtlasColors, look: SeriesLook, faded: Boolean = false) {
    if (r.width <= 0f || r.height <= 0f) return
    val over = c.page.copy(alpha = PatternAlpha)
    val step = 5.dp.toPx()
    val w = 1.2.dp.toPx()
    fun each(from: Float, to: Float, by: Float, draw: (Float) -> Unit) { var v = from; while (v < to) { draw(v); v += by } }
    /** Slanted lines, each as wide as the rectangle is high, so they begin that far before it. */
    fun slanted(by: Float, both: Boolean) = each(r.left - r.height, r.right, by) { x ->
        drawLine(over, Offset(x, r.bottom), Offset(x + r.height, r.top), w)
        if (both) drawLine(over, Offset(x, r.top), Offset(x + r.height, r.bottom), w)
    }
    drawRect(c.series(look).let { if (faded) it.mix(c.page, 0.35f) else it }, r.topLeft, r.size)
    clipRect(r.left, r.top, r.right, r.bottom) {
        when (look.fill) {
            SeriesLook.Fill.Solid -> Unit
            SeriesLook.Fill.Hatch -> slanted(step, both = false)
            SeriesLook.Fill.Cross -> slanted(step * 1.4f, both = true)
            SeriesLook.Fill.Stripes -> each(r.top + step / 2, r.bottom, step) { y -> drawLine(over, Offset(r.left, y), Offset(r.right, y), w) }
            SeriesLook.Fill.Dots -> each(r.top + step / 2, r.bottom, step) { y -> each(r.left + step / 2, r.right, step) { x -> drawCircle(over, w, Offset(x, y)) } }
            SeriesLook.Fill.Checks -> each(r.top, r.bottom, step * 2) { y ->
                each(r.left, r.right, step * 2) { x -> drawRect(over, Offset(x, y), Size(step, step)); drawRect(over, Offset(x + step, y + step), Size(step, step)) }
            }
        }
    }
}

/** The dash of a series' line. */
fun DrawScope.dashOf(look: SeriesLook): PathEffect? = when (look.dash) {
    SeriesLook.Dash.Solid -> null
    SeriesLook.Dash.Dashed -> PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))
    SeriesLook.Dash.Dotted -> PathEffect.dashPathEffect(floatArrayOf(1.5.dp.toPx(), 3.dp.toPx()))
    SeriesLook.Dash.DashDot -> PathEffect.dashPathEffect(floatArrayOf(7.dp.toPx(), 3.dp.toPx(), 1.5.dp.toPx(), 3.dp.toPx()))
    SeriesLook.Dash.Long -> PathEffect.dashPathEffect(floatArrayOf(12.dp.toPx(), 4.dp.toPx()))
    SeriesLook.Dash.Double -> PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.dp.toPx(), 3.dp.toPx(), 6.dp.toPx()))
}

/** A point of a series, in its own shape. */
fun DrawScope.marker(at: Offset, look: SeriesLook, color: Color, r: Float = 3.5.dp.toPx()) {
    when (look.marker) {
        SeriesLook.Marker.Circle -> drawCircle(color, r, at)
        SeriesLook.Marker.Square -> drawRect(color, Offset(at.x - r, at.y - r), Size(r * 2, r * 2))
        SeriesLook.Marker.Triangle -> drawPath(Path().apply { moveTo(at.x, at.y - r * 1.2f); lineTo(at.x + r * 1.1f, at.y + r * 0.9f); lineTo(at.x - r * 1.1f, at.y + r * 0.9f); close() }, color)
        SeriesLook.Marker.Diamond -> drawPath(Path().apply { moveTo(at.x, at.y - r * 1.3f); lineTo(at.x + r, at.y); lineTo(at.x, at.y + r * 1.3f); lineTo(at.x - r, at.y); close() }, color)
        SeriesLook.Marker.Cross -> { drawLine(color, Offset(at.x - r, at.y - r), Offset(at.x + r, at.y + r), 1.8.dp.toPx()); drawLine(color, Offset(at.x - r, at.y + r), Offset(at.x + r, at.y - r), 1.8.dp.toPx()) }
        SeriesLook.Marker.Bar -> drawRect(color, Offset(at.x - r * 0.45f, at.y - r * 1.3f), Size(r * 0.9f, r * 2.6f))
    }
}

/** A series' line through [points], dashed and marked as its look says. */
fun DrawScope.seriesLine(points: List<Offset>, look: SeriesLook, color: Color) {
    if (points.isEmpty()) return
    val path = Path().apply { moveTo(points[0].x, points[0].y); for (p in points.drop(1)) lineTo(p.x, p.y) }
    drawPath(path, color, style = Stroke(1.8.dp.toPx(), pathEffect = dashOf(look)))
    for (p in points) marker(p, look, color)
}

/** A legend's sample: the series' fill pattern, or its line with a point when [line]. Silent: the name beside it speaks. */
@Composable
fun Swatch(look: SeriesLook, line: Boolean = false, size: Dp = 14.dp) {
    val c = Atlas.colors
    val color = c.series(look)
    Canvas(Modifier.size(if (line) size * 2 else size, size).clearAndSetSemantics { }) {
        if (line) {
            drawLine(color, Offset(0f, this.size.height / 2), Offset(this.size.width, this.size.height / 2), 1.8.dp.toPx(), pathEffect = dashOf(look))
            marker(Offset(this.size.width / 2, this.size.height / 2), look, color)
        } else patterned(Rect(Offset.Zero, this.size), c, look)
    }
}

/**
 * A bar across: [fraction] of the width filled in the series' look over the track. Silent: the words beside it
 * speak. With [look] null the fill is plain (a share of a whole, a download).
 */
@Composable
fun BarLine(fraction: Float, modifier: Modifier = Modifier, look: SeriesLook? = null, height: Dp = 6.dp, track: Boolean = true) {
    val c = Atlas.colors
    Canvas(modifier.fillMaxWidth().height(height).clearAndSetSemantics { }) {
        if (track) drawRect(c.track)
        val w = size.width * fraction.coerceIn(0f, 1f)
        if (look == null) drawRect(c.go, Offset.Zero, Size(w, size.height))
        else patterned(Rect(0f, 0f, w.coerceAtLeast(1f), size.height), c, look)
    }
}

/**
 * Columns side by side: for each place along, a part of the height (0..1) for each series, stacked or side by side.
 * [chosen] draws one column in full colour with an outline (so it doesn't rest on colour alone).
 */
@Composable
fun Columns(values: List<List<Float>>, modifier: Modifier = Modifier, stacked: Boolean = false, chosen: Int? = null, height: Dp = 120.dp, lines: Boolean = true) {
    val c = Atlas.colors
    Canvas(modifier.fillMaxWidth().height(height)) {
        if (lines) drawLine(c.outline, Offset(0f, 0f), Offset(size.width, 0f), 1f)
        drawLine(c.track, Offset(0f, size.height - 1f), Offset(size.width, size.height - 1f), 2f)
        val slot = size.width / values.size
        values.forEachIndexed { i, parts ->
            // One bar a place stands close to the next; several beside or on one another need the room to be told as a group.
            val wide = if (stacked || values.any { it.size > 1 }) slot * 0.7f else slot - (slot * 0.25f).coerceAtMost(4.dp.toPx())
            val left = i * slot + (slot - wide) / 2
            val each = if (stacked) wide else wide / parts.size
            var foot = size.height
            parts.forEachIndexed { k, part ->
                val high = size.height * part.coerceIn(0f, 1f)
                val x = if (stacked) left else left + k * each
                val apart = if (!stacked && parts.size > 1) 1f else 0f
                patterned(Rect(x, foot - high, x + each - apart, foot), c, SeriesLook.of(k), faded = chosen != null && chosen != i)
                if (stacked) foot -= high
            }
            if (chosen == i) drawRect(c.words, Offset(left - 1f, 0f), Size(wide + 2f, size.height), style = Stroke(1.5f))
        }
    }
}

/** One bar of a [BarChart]: its height (0..1) and what it says when chosen. */
data class Bar(val fill: Float, val spoken: String)

/**
 * Bars side by side (a day each) that can be read one by one. The whole chart is one target: pressing a bar, or
 * the arrow keys once it has focus, writes that bar's words under it; a screen reader hears [summary] and steps
 * from bar to bar with its actions [next] and [previous]. The chosen bar is outlined as well as coloured.
 */
@Composable
fun BarChart(title: String, bars: List<Bar>, summary: String, next: String, previous: String, modifier: Modifier = Modifier, startLabel: String? = null, endLabel: String? = null) {
    val c = Atlas.colors
    var chosen by remember(bars.size) { mutableStateOf<Int?>(null) }
    var focused by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = Atlas.type.strong, heading = true)
        val step = { d: Int -> if (bars.isNotEmpty()) chosen = ((chosen ?: if (d > 0) -1 else bars.size) + d).coerceIn(0, bars.size - 1) }
        Columns(
            bars.map { listOf(it.fill) },
            Modifier.focusFrame(focused).onFocusChanged { focused = it.isFocused }
                .pointerInput(bars) { detectTapGestures { p -> if (bars.isNotEmpty()) chosen = (p.x / (size.width.toFloat() / bars.size)).toInt().coerceIn(0, bars.size - 1) } }
                .onKeyEvent { e ->
                    if (e.type != KeyEventType.KeyDown) false
                    else when (e.key) { Key.DirectionRight -> { step(1); true }; Key.DirectionLeft -> { step(-1); true }; else -> false }
                }
                .focusable()
                .semantics {
                    contentDescription = summary
                    chosen?.let { stateDescription = bars[it].spoken }
                    customActions = listOf(
                        CustomAccessibilityAction(next) { step(1); true },
                        CustomAccessibilityAction(previous) { step(-1); true },
                    )
                },
            chosen = chosen, height = 96.dp, lines = false,
        )
        if (startLabel != null || endLabel != null) Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
            Text(startLabel ?: "", Modifier.weight(1f), color = c.second)
            Text(endLabel ?: "", color = c.second)
        }
        val said = chosen?.let { bars.getOrNull(it)?.spoken }
        if (said != null) Text(said, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Atlas.type.strong)
    }
}

/** A share of a whole: its words and number on one line, its bar under them. Heard as one. */
@Composable
fun ShareLine(label: String, value: String, fill: Float, modifier: Modifier = Modifier, look: SeriesLook? = null) {
    Column(modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text(label, Modifier.weight(1f), style = Atlas.type.body)
            Text(value, style = Atlas.type.code)
        }
        BarLine(fill, look = look)
    }
}

/**
 * How far something has come that the person waits for. It never turns red as it fills, as a meter does: full is what is
 * wanted here. [fraction] null: it goes on, and nobody can say how long.
 */
@Composable
fun HowFarLine(fraction: Double?, modifier: Modifier = Modifier, spoken: String? = null) {
    val c = Atlas.colors
    Box(
        modifier.fillMaxWidth().height(4.dp).background(c.track).semantics {
            progressBarRangeInfo = if (fraction == null) ProgressBarRangeInfo.Indeterminate else ProgressBarRangeInfo(fraction.toFloat().coerceIn(0f, 1f), 0f..1f)
            if (spoken != null) stateDescription = spoken
        },
    ) {
        if (fraction != null) Box(Modifier.fillMaxWidth(fraction.toFloat().coerceIn(0f, 1f)).height(4.dp).background(c.go))
    }
}
