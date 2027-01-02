package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * A button that says the present choice and opens its picker: an outline, an optional icon, an optional quiet
 * [label], the [value] strong, and a chevron down at its end; words too long for it are cut before that, and heard whole. A screen reader hears [spoken] (by default the label, then the
 * value) and, as its press, [opens].
 */
@Composable
fun PickButton(
    value: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    icon: AtlasIcon? = null,
    iconTint: Color? = null,
    spoken: String = listOfNotNull(label, value).joinToString(": "),
    enabled: Boolean = true,
    opens: String? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    Row(
        modifier
            .defaultMinSize(minWidth = Atlas.target, minHeight = Atlas.target)
            .disabledAlpha(enabled)
            .background(if (press.pressed) c.boxHeld else c.box)
            .border(1.dp, if (press.pressed) c.outlineStrong else c.outline)
            .pressable(source, press, enabled, onClickLabel = opens, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = spoken; if (!enabled) disabled() }
            .padding(start = 10.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, Modifier.padding(end = 6.dp), tint = iconTint ?: c.second, size = 16.dp)
        if (label != null) Text(label, Modifier.padding(end = 4.dp), style = t.strong, color = c.second, maxLines = 1)
        Text(value, Modifier.weight(1f), style = t.strong, color = iconTint ?: c.words, maxLines = 1)
        Icon(AtlasIcon.ChevronDown, Modifier.padding(start = 2.dp).clearAndSetSemantics { }, tint = c.second, size = 14.dp)
    }
}

/** Pick buttons in two equal columns, in one where the letters are so large that half the width is too little; one in [wholeRow] has a row of its own. */
@Composable
fun PickPairs(modifier: Modifier = Modifier, content: @Composable () -> Unit) = EqualGrid(modifier, least = Metrics.pickLeast, most = 2, content = content)

private object WholeRow
/** In an [EqualGrid]: over all columns. */
fun Modifier.wholeRow(): Modifier = layoutId(WholeRow)

/**
 * Boxes on one grid: columns of equal width, rows of equal height, the first and last at the edges. As many columns as have room for the widest
 * box, or for [least] (which grows with the letters) where that is said, [most] at most. Where a row has fewer boxes than columns they
 * share its width, so that no gap stays; with [cells] each keeps to its column, and grids under one another line up.
 */
@Composable
fun EqualGrid(modifier: Modifier = Modifier, gap: Dp = Metrics.rowGap, least: Dp? = null, most: Int = Int.MAX_VALUE, cells: Boolean = false, content: @Composable () -> Unit) {
    Layout(content, modifier) { ms, cons ->
        if (ms.isEmpty()) return@Layout layout(cons.minWidth, cons.minHeight) { }
        val w = cons.maxWidth
        val g = gap.roundToPx()
        val cell = least?.let { (it.toPx() * fontScale).toInt() } ?: ms.maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }
        val fit = ((w + g) / (cell + g).coerceAtLeast(1)).coerceIn(1, most)
        // Five where four fit are three and two, not four and one.
        val loose = ms.count { it.layoutId != WholeRow }.coerceAtLeast(1)
        val columns = if (cells) fit else ceilDiv(loose, ceilDiv(loose, minOf(fit, loose)))
        val rows = mutableListOf<List<Measurable>>()
        var row = mutableListOf<Measurable>()
        fun end() { if (row.isNotEmpty()) rows += row; row = mutableListOf() }
        for (m in ms) if (m.layoutId == WholeRow) { end(); rows += listOf(m) } else { row += m; if (row.size == columns) end() }
        end()
        fun widths(r: List<Measurable>): List<Int> {
            val n = if (cells && r[0].layoutId != WholeRow) columns else r.size
            // What rounding leaves over goes to the first ones, so the last ends at the edge.
            val room = w - g * (n - 1); return List(r.size) { i -> room / n + if (i < room % n) 1 else 0 }
        }
        val wide = rows.map(::widths)
        val high = rows.zip(wide).maxOf { (r, ws) -> r.zip(ws).maxOf { (m, x) -> m.maxIntrinsicHeight(x) } }
        val placed = rows.zip(wide).map { (r, ws) -> r.zip(ws).map { (m, x) -> m.measure(Constraints.fixed(x, high)) } }
        layout(w, high * rows.size + g * (rows.size - 1)) {
            placed.forEachIndexed { y, r -> var x = 0; for (box in r) { box.placeRelative(x, y * (high + g)); x += box.width + g } }
        }
    }
}
private fun ceilDiv(a: Int, b: Int) = (a + b - 1) / b

/**
 * A body that scrolls above a foot that doesn't, so the foot (the main button, attaching, speaking) stays in reach
 * whatever is scrolled. [room] is the height the two may take together; the body takes what the foot leaves.
 */
@Composable
fun FootedColumn(room: Dp, modifier: Modifier = Modifier, gap: Dp = Metrics.rowGap, body: @Composable () -> Unit, foot: @Composable () -> Unit) {
    val scroll = rememberScrollState()
    Layout({
        Column(Modifier.scrollbar(scroll).verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(gap)) { body() }
        Column(verticalArrangement = Arrangement.spacedBy(gap)) { foot() }
    }, modifier) { ms, cons ->
        val w = cons.maxWidth
        val all = room.roundToPx().coerceAtLeast(0)
        val g = gap.roundToPx()
        val f = ms[1].measure(Constraints(maxWidth = w))
        val b = ms[0].measure(Constraints(maxWidth = w, maxHeight = (all - f.height - g).coerceAtLeast(0)))
        layout(w, b.height + g + f.height) {
            b.placeRelative(0, 0)
            f.placeRelative(0, b.height + g)
        }
    }
}

/**
 * Square keys and one main button after them, all equally high and on the edges of what is above. The button takes the width that is left,
 * and goes under the keys where it doesn't fit beside them; [atEnd]: it is as wide as its words, and all stand at the end.
 */
@Composable
fun KeysAndMain(modifier: Modifier = Modifier, gap: Dp = Metrics.rowGap, atEnd: Boolean = false, keys: @Composable () -> Unit, main: @Composable () -> Unit) {
    Layout(listOf(keys, main), modifier) { (ks, mains), cons ->
        val w = cons.maxWidth
        val g = gap.roundToPx()
        val m = mains.firstOrNull()
        val natural = m?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val target = ks.maxOfOrNull { it.minIntrinsicHeight(Constraints.Infinity) } ?: 0
        fun left(key: Int) = w - ks.size * (key + g)
        val high = maxOf(target, m?.maxIntrinsicHeight(maxOf(minOf(natural, w), left(target))) ?: 0)
        val beside = natural <= left(high)
        val key = if (beside) high else target
        val k = ks.map { it.measure(Constraints.fixed(key, key)) }
        val b = m?.measure(if (!beside) Constraints.fixedWidth(w) else Constraints.fixed(if (atEnd) natural else left(high), high))
        val start = if (atEnd) w - ks.size * (key + g) - (if (beside) natural else -g) else 0
        layout(w, key + if (beside || b == null) 0 else g + b.height) {
            k.forEachIndexed { i, p -> p.placeRelative(start + i * (key + g), 0) }
            if (beside) b?.placeRelative(start + k.size * (key + g), 0) else b?.placeRelative(0, if (k.isEmpty()) 0 else key + g)
        }
    }
}
