package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/**
 * The head of the page one starts from: one row over its list. The app's mark at the start, then [keys] ([HeadKey]s) evenly spread, and
 * [end], wider, which takes the room the keys leave. Where that is too little for it the mark is drawn smaller and the first key's target
 * reaches under it; only then is [end] cut, and never does a key shrink.
 */
@Composable
fun PageHead(modifier: Modifier = Modifier, keys: @Composable () -> Unit, end: (@Composable () -> Unit)? = null) {
    Layout({
        Box(Modifier.size(Metrics.headMark), contentAlignment = Alignment.Center) { SpiralMark(size = Metrics.headMark) }
        keys()
        Box { end?.invoke() }
    }, modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 4.dp)) { ms, cons ->
        val w = cons.maxWidth
        val row = ms.subList(1, ms.size - 1).map { it.measure(Constraints()) }
        val keysWide = row.sumOf { it.width }
        val full = Metrics.headMark.roundToPx()
        val small = ms.last().maxIntrinsicWidth(Constraints.Infinity) > w - full - keysWide
        // On the narrowest screens the mark makes way: the key at the end needs a finger's room, and the mark only decorates.
        val gone = w - full - keysWide < Metrics.target.roundToPx()
        val mark = ms.first().measure(Constraints.fixed(full, full))
        // What the mark takes: drawn small, as much less as the first key's target is wider than the key, but for the room between the two.
        val beside = if (row.isEmpty()) 0 else ((row.first().width - Metrics.headKey.roundToPx()) / 2 - Metrics.headMarkApart.roundToPx()).coerceAtLeast(0)
        val markWide = if (gone) 0 else if (small) Metrics.headMarkSmall.roundToPx() - beside else full
        val taken = markWide + keysWide
        val last = ms.last().measure(Constraints(maxWidth = (w - taken).coerceAtLeast(0).coerceAtMost(maxOf(w * 2 / 5, w - taken - 4 * 8.dp.roundToPx()).coerceAtLeast(0))))
        // What is over goes evenly between the keys, no further apart than a key is wide: on a wide page they stay together.
        val gaps = row.size + 1
        val gap = ((w - taken - last.width).coerceAtLeast(0) / gaps).coerceAtMost(Metrics.headKey.roundToPx())
        val h = maxOf(full, last.height, row.maxOfOrNull { it.height } ?: 0)
        layout(w, h) {
            val drawn = if (small) Metrics.headMarkSmall / Metrics.headMark else 1f
            if (!gone) mark.placeRelativeWithLayer(-((1 - drawn) * full / 2).roundToInt(), (h - full) / 2) { scaleX = drawn; scaleY = drawn }
            var x = markWide + gap
            for (k in row) { k.placeRelative(x, (h - k.height) / 2); x += k.width + gap }
            last.placeRelative(w - last.width, (h - last.height) / 2)
        }
    }
}

/**
 * A key of a [PageHead]: a square with a thin dark line and no fill. [changed]: what it opens isn't at its usual, so it has the line and a
 * faint fill in the main colour and a small square on its upper end corner; a screen reader hears [changedSays] with [label].
 */
@Composable
fun HeadKey(icon: AtlasIcon, onClick: () -> Unit, label: String, modifier: Modifier = Modifier, changed: Boolean = false, changedSays: String? = null, tint: Color? = null, shortcut: String? = null) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val held by heldness(press)
    Box(
        modifier.size(maxOf(Atlas.target, Metrics.headKey)).tip(label, shortcut).pressable(source, press, onClick = onClick)
            .semantics { contentDescription = label; if (changed && changedSays != null) stateDescription = changedSays },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(Metrics.headKey).background((if (changed) c.chosen else c.box.copy(alpha = 0f)).mix(c.boxHeld, held)).border(1.dp, if (changed) c.accentLine(c.go) else c.outline), contentAlignment = Alignment.Center) {
            Icon(icon, tint = tint ?: if (changed) c.go else c.words, size = 18.dp)
        }
        if (changed) Box(Modifier.align(Alignment.Center).offset(x = Metrics.headKey / 2 - 1.dp, y = -Metrics.headKey / 2 + 1.dp).size(7.dp).background(c.go))
    }
}

/** The wider key at the end of a [PageHead]: a [mark], and words that are cut to the room there is; drawn narrow, so that on a phone 360 wide about eight letters stand whole. */
@Composable
fun HeadWord(words: String, mark: Mark, onClick: () -> Unit, spoken: String, modifier: Modifier = Modifier, onLongClick: (() -> Unit)? = null) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val held by heldness(press)
    Box(modifier.heightIn(min = maxOf(Atlas.target, Metrics.headKey)).widthIn(min = Atlas.target).pressable(source, press, onLongClick = onLongClick, onClick = onClick).semantics(mergeDescendants = true) { contentDescription = spoken }, contentAlignment = Alignment.Center) {
        Row(Modifier.heightIn(min = Metrics.headKey).widthIn(min = Atlas.target).background(c.box.copy(alpha = 0f).mix(c.boxHeld, held)).border(1.dp, c.outline).padding(horizontal = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally)) {
            StateMark(mark, size = 10.dp, label = "")
            Text(words, Modifier.weight(1f, fill = false).nearlyFits(), style = Atlas.type.strong, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** A line a little wider than its room is drawn smaller, whole, down to the smallest letters there are (a tag's 11 of these 12); a longer one is cut at its own size. */
private fun Modifier.nearlyFits() = layout { line, cons ->
    val whole = line.maxIntrinsicWidth(Constraints.Infinity)
    val small = if (cons.hasBoundedWidth && whole > cons.maxWidth) cons.maxWidth / whole.toFloat() else 1f
    val p = line.measure(if (small in SmallestName..<1f) Constraints() else cons)
    val drawn = if (small in SmallestName..<1f) small else 1f
    layout((p.width * drawn).roundToInt(), p.height) { p.placeRelativeWithLayer(0, 0) { scaleX = drawn; scaleY = drawn; transformOrigin = TransformOrigin(if (layoutDirection == LayoutDirection.Ltr) 0f else 1f, 0.5f) } }
}
private const val SmallestName = 11f / 12f

/** The keys at the foot of the app's main pages: of one width, the page that is open in the words' colour with the page's on it. */
@Composable
fun PageKeys(pages: List<String>, open: Int, onOpen: (Int) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 6.dp).selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        pages.forEachIndexed { i, page -> PageKey(page, i == open) { onOpen(i) } }
    }
}

@Composable
private fun RowScope.PageKey(page: String, open: Boolean, onOpen: () -> Unit) {
    val c = Atlas.colors
    val haptics = Atlas.platform.haptics
    val (source, press) = rememberPress()
    val held by heldness(press)
    Box(
        Modifier.weight(1f).heightIn(min = Metrics.pageKey).background(if (open) c.words else c.box.mix(c.boxHeld, held)).border(1.dp, if (open) c.words else c.outline)
            .focusFrame(press.focused).selectable(open, source, null, true, Role.Tab) { haptics.perform(HapticKind.Press); onOpen() }.padding(horizontal = 4.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) { OneLine(page, if (open) c.onFill else c.second) }
}

/** One line, whole: where the letters are so large that it doesn't fit, they shrink to the room rather than break inside a word. */
@Composable
private fun OneLine(words: String, color: Color) {
    val style = Atlas.type.button
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(contentAlignment = Alignment.Center) {
        val wide = measurer.measure(words, style, softWrap = false, maxLines = 1).size.width
        val fit = (constraints.maxWidth.toFloat() / (wide + 1)).coerceAtMost(1f)
        Text(words, style = if (fit < 1f) style.copy(fontSize = style.fontSize * fit, lineHeight = style.lineHeight * fit) else style, color = color, maxLines = 1, softWrap = false)
    }
}

/** What scrolls runs out at an edge that has more beyond it, instead of being cut there. */
fun Modifier.fadesOut(top: () -> Boolean, bottom: () -> Boolean): Modifier = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    val f = Metrics.fades.toPx().coerceAtMost(size.height / 2)
    if (top()) drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black), 0f, f), size = Size(size.width, f), blendMode = BlendMode.DstIn)
    if (bottom()) drawRect(Brush.verticalGradient(listOf(Color.Black, Color.Transparent), size.height - f, size.height), Offset(0f, size.height - f), Size(size.width, f), blendMode = BlendMode.DstIn)
}

/**
 * The answers to one question, in one row wherever they are: [no] at the start and [yes] at the end, of equal width and height, told
 * apart by colour and sign, [Metrics.answersApart] between them, so that no thumb meets the wrong one. With [further], a yes that reaches
 * further than this once, there are three of a size, it in the middle. Words too wide for their key leave their sign out and are drawn a little
 * smaller before they wrap between words; only where a single word wouldn't fit do they stand one above the other, and then the yes is above and the
 * no at the foot.
 */
@Composable
fun AnswerRow(modifier: Modifier = Modifier, no: @Composable () -> Unit, further: (@Composable () -> Unit)? = null, yes: @Composable () -> Unit) {
    Layout({
        CompositionLocalProvider(LocalAnswering provides true) {
            for (key in listOfNotNull(no, further, yes)) Box(propagateMinConstraints = true) { key() }
        }
    }, modifier.fillMaxWidth()) { keys, cons ->
        val w = cons.maxWidth
        val gap = Metrics.answersApart.roundToPx()
        val wide = (w - gap * (keys.size - 1)) / keys.size
        if (keys.all { it.minIntrinsicWidth(Constraints.Infinity) <= wide }) {
            val h = keys.maxOf { it.maxIntrinsicHeight(wide) }
            val drawn = keys.map { it.measure(Constraints(minWidth = wide, maxWidth = wide, minHeight = h)) }
            // What rounding leaves over goes between them, so the last one ends at the edge.
            layout(w, drawn.maxOf { it.height }) { drawn.forEachIndexed { i, d -> d.placeRelative(if (i == drawn.lastIndex) w - wide else i * (wide + gap), 0) } }
        } else {
            val drawn = keys.map { it.measure(Constraints(minWidth = w, maxWidth = w)) }.reversed()
            layout(w, drawn.sumOf { it.height } + gap * (drawn.size - 1)) { var y = 0; for (d in drawn) { d.placeRelative(0, y); y += d.height + gap } }
        }
    }
}
