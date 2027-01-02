package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/**
 * A slider that stands only at its [stops], the same way apart whatever they say; [at] null: it stands nowhere, and the
 * first press or drag puts it somewhere. A drag moves the thumb from stop to stop and tells [onStop] once, when it is let
 * go; a press goes to the nearest stop; with focus, the arrow keys go one stop. A screen reader hears [label] and
 * [spoken] of the stop it stands at ([nowhere] when it stands at none). Each stop's short words are under it, on lines of their own where the type is too large
 * for them to stand side by side.
 */
@Composable
fun StopSlider(
    label: String,
    stops: List<String>,
    at: Int?,
    onStop: (Int) -> Unit,
    modifier: Modifier = Modifier,
    spoken: (Int) -> String = { stops[it] },
    nowhere: String = "",
    enabled: Boolean = true,
) {
    val c = Atlas.colors
    var held by remember(at) { mutableStateOf<Int?>(null) }
    var focused by remember { mutableStateOf(false) }
    val shown = held ?: at
    val last = stops.lastIndex
    val tell = rememberUpdatedState(onStop)
    val now = rememberUpdatedState(at)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    // Each stop stands in the middle of an equal share of the width, its words under it.
    fun stopAt(x: Float, width: Int): Int = ((if (rtl) width - x else x) / width * stops.size - 0.5f).roundToInt().coerceIn(0, last)
    fun put(i: Int) { if (i != now.value) tell.value(i) }
    Column(modifier.fillMaxWidth().disabledAlpha(enabled), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        val presses = if (!enabled) Modifier else Modifier
            .pointerInput(stops.size, rtl) { detectTapGestures { put(stopAt(it.x, size.width)) } }
            .pointerInput(stops.size, rtl) {
                detectHorizontalDragGestures(
                    onDragStart = { held = stopAt(it.x, size.width) },
                    onDragCancel = { held = null },
                    onDragEnd = { held?.let { h -> held = null; put(h) } },
                ) { change, _ -> change.consume(); held = stopAt(change.position.x, size.width) }
            }
            .onKeyEvent { e ->
                // Up is always more; to the right is more only where reading goes that way.
                val step = when (e.key) {
                    Key.DirectionUp -> 1
                    Key.DirectionDown -> -1
                    Key.DirectionRight -> if (rtl) -1 else 1
                    Key.DirectionLeft -> if (rtl) 1 else -1
                    else -> return@onKeyEvent false
                }
                if (e.type == KeyEventType.KeyDown) put(((now.value ?: -1) + step).coerceIn(0, last))
                true
            }
        Canvas(
            Modifier.fillMaxWidth().height(Atlas.target).focusFrame(focused).then(presses).onFocusChanged { focused = it.isFocused }.focusable(enabled)
                .semantics {
                    contentDescription = label
                    stateDescription = shown?.let(spoken) ?: nowhere
                    progressBarRangeInfo = ProgressBarRangeInfo((shown ?: 0).toFloat(), 0f..last.toFloat(), (last - 1).coerceAtLeast(0))
                    if (!enabled) disabled() else setProgress { v -> put(v.roundToInt().coerceIn(0, last)); true }
                },
        ) {
            val share = size.width / stops.size
            fun x(i: Int) = share * (i + 0.5f).let { if (rtl) stops.size - it else it }
            val y = size.height / 2
            val line = 2.dp.toPx()
            drawLine(c.outlineStrong, Offset(x(0), y), Offset(x(last), y), line)
            if (shown != null) drawLine(c.go, Offset(x(0), y), Offset(x(shown), y), line)
            for (i in 0..last) { val r = 4.dp.toPx(); drawRect(if (shown != null && i <= shown) c.go else c.outlineStrong, Offset(x(i) - r, y - r), Size(r * 2, r * 2)) }
            if (shown != null) { val r = 10.dp.toPx(); drawRect(c.go, Offset(x(shown) - r, y - r), Size(r * 2, r * 2)) }
        }
        UnderStops(stops.size, Modifier.fillMaxWidth().clearAndSetSemantics { }) {
            stops.forEachIndexed { i, s -> Text(s, style = Atlas.type.body.copy(textAlign = TextAlign.Center), color = if (i == shown) c.go else c.second) }
        }
    }
}

/**
 * The words of [count] stops, each under its own and wrapped in its share of the width. Where a word is longer than a
 * share, each keeps to one line in the first row that has room for it there, no further out than the width.
 */
@Composable
private fun UnderStops(count: Int, modifier: Modifier, words: @Composable () -> Unit) = Layout(words, modifier) { ms, cons ->
    val w = cons.maxWidth
    val share = w / count
    if (ms.all { it.minIntrinsicWidth(Constraints.Infinity) <= share }) {
        val placed = ms.map { it.measure(Constraints.fixedWidth(share)) }
        layout(w, placed.maxOfOrNull { it.height } ?: 0) { placed.forEachIndexed { i, p -> p.placeRelative(w * i / count, 0) } }
    } else {
        val placed = ms.map { it.measure(Constraints(maxWidth = w)) }
        val gap = 8.dp.roundToPx()
        // How far each row is taken, from the start.
        val taken = mutableListOf<Int>()
        val at = placed.mapIndexed { i, p ->
            val x = (w * (2 * i + 1) / (2 * count) - p.width / 2).coerceIn(0, w - p.width)
            val row = taken.indexOfFirst { it + gap <= x }.takeIf { it >= 0 } ?: taken.size.also { taken += 0 }
            taken[row] = x + p.width
            x to row
        }
        val high = placed.maxOf { it.height }
        layout(w, high * taken.size) { placed.forEachIndexed { i, p -> p.placeRelative(at[i].first, high * at[i].second) } }
    }
}
