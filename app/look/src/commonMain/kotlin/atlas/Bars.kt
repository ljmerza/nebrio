package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/**
 * A screen's top bar: an optional back key, the title with a line under it, and keys at the end.
 * When the title has no room beside the keys it goes under them, across the whole width: it is never squeezed, broken
 * within a word or cut, and the keys never shrink. Keys too many for one line wrap.
 * [leading] stands before the title, or in its place where there is none, and then goes where a title goes (a name that
 * can be pressed, the app's mark). [endsInKey] is false where the last of [keys] isn't an
 * [IconKey] (a button, a chip, words): its own edge then stands on the screen's edge.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TopBar(
    modifier: Modifier = Modifier,
    title: String? = null,
    subtitle: String? = null,
    /** [subtitle] is a path: drawn as code. */
    subtitlePath: Boolean = false,
    onBack: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null,
    oneLine: Boolean = false,
    endsInKey: Boolean = true,
    keys: (@Composable RowScope.() -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    val hang = keyHang()
    Layout(
        modifier = modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 4.dp),
        content = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (onBack != null) IconKey(AtlasIcon.Back, onBack, label = s.back)
                if (title != null) leading?.invoke()
            }
            if (title == null) Box { leading?.invoke() } else Column(Modifier.semantics(mergeDescendants = true) { heading() }) {
                Text(title, style = t.title, color = c.words)
                // The line under the title only where it says something the title hasn't.
                notAgain(subtitle, title)?.let { Text(it, style = if (subtitlePath) codeStyle(CodeKind.Path) else t.body, color = c.second) }
            }
            // One line: every key on it, centred on one another; a key given a weight (Home's server) gives way first.
            // Under a finger each key is a 48dp box round a 36dp face, so the faces stand 12dp apart already: no more
            // gap, and at 320dp a server's chip still has its whole 48dp beside five keys.
            if (oneLine) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (Atlas.pointing == Pointing.Touch) 0.dp else 4.dp, Alignment.End)) {
                keys?.invoke(this)
            } else FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                keys?.invoke(this)
            }
        },
    ) { (leadM, titleM, keysM), cons ->
        val w = cons.maxWidth
        val gap = 8.dp.roundToPx()
        // The back key's and the last key's faces stand on the screen's edge, as the cards under the bar do; the rest
        // of their targets reaches into the margin.
        val before = if (onBack != null) hang.roundToPx() else 0
        val after = if (endsInKey) hang.roundToPx() else 0
        val lead = leadM.measure(Constraints(maxWidth = w))
        val titleAt = if (lead.width == 0) 0 else lead.width + 10.dp.roundToPx()
        // Beside the keys only with room for the start of a title at the size it is read in, and for its longest word.
        val start = (Metrics.titleLeast.toPx() * fontScale.coerceAtLeast(1f)).roundToInt()
        // Keys on one line give way to one another, so only keys that may wrap are asked how wide they would like to be.
        val keysLine = if (oneLine) null else keysM.maxIntrinsicWidth(Constraints.Infinity)
        val word = titleM.minIntrinsicWidth(Constraints.Infinity)
        // A word longer than the bar breaks on a line of its own as well, so without keys to keep clear of it gains nothing there.
        val longest = if (word > w && keysLine == 0) 0 else minOf(word, w)
        val need = if (oneLine || title == null && leading == null) lead.width
            else titleAt + maxOf(minOf(titleM.maxIntrinsicWidth(Constraints.Infinity), start), longest)
        val beside = keysLine == null || need + (if (need > 0 && keysLine > 0) gap else 0) + keysLine <= w
        if (beside) {
            val keysP = keysM.measure(Constraints(maxWidth = if (oneLine && need > 0) (w - need - gap).coerceAtLeast(0) else w))
            val titleP = titleM.measure(Constraints(maxWidth = (w - titleAt - (if (keysP.width > 0) keysP.width + gap else 0)).coerceAtLeast(0)))
            val h = maxOf(lead.height, titleP.height, keysP.height)
            layout(w, h) {
                // The back key and the title are centred on one another as a row does it, and that row beside the keys.
                val pair = maxOf(lead.height, titleP.height)
                val pairY = (h - pair) / 2
                lead.placeRelative(-before, pairY + Alignment.CenterVertically.align(lead.height, pair))
                titleP.placeRelative(titleAt - before, pairY + Alignment.CenterVertically.align(titleP.height, pair))
                keysP.placeRelative(w - keysP.width + after, (h - keysP.height) / 2)
            }
        } else {
            // The keys beside the back key, on a line of their own only when a word on one of them would break there; the title under them all.
            val left = w - (if (lead.width > 0) lead.width + gap else 0)
            val apart = lead.width > 0 && keysM.minIntrinsicWidth(Constraints.Infinity) > left
            val keysP = keysM.measure(Constraints(maxWidth = if (apart) w else left))
            val titleP = titleM.measure(Constraints(maxWidth = w))
            val gapV = 4.dp.roundToPx()
            val keysY = if (apart) lead.height + gapV else 0
            val row = maxOf(lead.height, if (keysP.height > 0) keysY + keysP.height else 0)
            val titleY = if (row > 0 && titleP.height > 0) row + gapV else row
            layout(w, titleY + titleP.height) {
                lead.placeRelative(-before, 0)
                keysP.placeRelative(w - keysP.width + after, keysY)
                titleP.placeRelative(0, titleY)
            }
        }
    }
}

/**
 * The band of state under a chat's bar. It scrolls sideways and fades at an edge with more beyond it.
 * A screen reader hears it whole, in order, as one line.
 */
@Composable
fun StatusBand(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    val c = Atlas.colors
    val s = Atlas.strings
    val scroll = rememberScrollState()
    val ground = c.boxSeen
    val more = scroll.canScrollForward || scroll.canScrollBackward
    Box(
        modifier.fillMaxWidth().background(c.box)
            .drawWithContent {
                drawContent()
                val fade = 32.dp.toPx()
                val rtl = layoutDirection == LayoutDirection.Rtl
                val endMore = scroll.canScrollForward
                val startMore = scroll.canScrollBackward
                fun fadeAt(left: Boolean) {
                    val x0 = if (left) 0f else size.width - fade
                    val brush = if (left) Brush.horizontalGradient(listOf(ground, ground.copy(alpha = 0f)), x0, x0 + fade)
                    else Brush.horizontalGradient(listOf(ground.copy(alpha = 0f), ground), x0, x0 + fade)
                    drawRect(brush, Offset(x0, 0f), Size(fade, size.height - 1.dp.toPx()))
                }
                if (endMore) fadeAt(left = rtl)
                if (startMore) fadeAt(left = !rtl)
                drawRect(c.outline, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
            }
            .semantics(mergeDescendants = true) { if (more) stateDescription = s.moreBeyond },
        contentAlignment = Alignment.CenterStart,
    ) {
        Row(
            Modifier.horizontalScroll(scroll).heightIn(min = 40.dp).padding(horizontal = Metrics.screenEdge, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            content = content,
        )
    }
}

/** A key and value in the band: "Memory 58%"; [code] for a value that is code (a folder's path). */
@Composable
fun BandFact(key: String?, value: String, modifier: Modifier = Modifier, valueColor: Color? = null, code: Boolean = false) {
    val c = Atlas.colors
    val t = Atlas.type
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        // Words in the person's font; only a value that is code (a folder) in mono.
        if (key != null) Text(key, style = t.input, color = c.quiet, softWrap = false)
        Text(value, style = if (code) t.codeInput else t.input, color = valueColor ?: c.words, softWrap = false)
    }
}

/** The hairline between band facts. */
@Composable
fun BandDivider() = Divider(vertical = true, length = 18.dp)
