package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/** The ground and outline every row shares; [chosen] marks a chosen row. */
@Composable
private fun Modifier.rowBox(held: Float, chosen: Boolean = false): Modifier {
    val c = Atlas.colors
    return this.fillMaxWidth().heightIn(min = Atlas.target)
        .background(if (chosen) c.chosen.mix(c.boxHeld, held * 0.5f) else c.box.mix(c.boxHeld, held))
        .border(1.dp, if (chosen) c.accentLine(c.go) else c.outline)
}

@Composable
private fun RowWords(title: String, subtitle: String?, titleColor: Color, modifier: Modifier, subtitlePath: Boolean = false) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(modifier, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        Text(title, style = t.strong, color = titleColor)
        // What the title says isn't said again under it.
        notAgain(subtitle, title)?.let { Text(it, style = if (subtitlePath) codeStyle(CodeKind.Path) else t.body, color = c.second) }
    }
}

/** A toggle (switch, tick) gets the same focus ring and buzz as a press. */
@Composable
private fun Modifier.switchedByRow(value: Boolean, enabled: Boolean, role: Role, source: MutableInteractionSource, focused: Boolean, onChange: (Boolean) -> Unit): Modifier {
    val haptics = Atlas.platform.haptics
    return this.focusFrame(focused).toggleable(value, source, null, enabled, role) { haptics.perform(HapticKind.Press); onChange(it) }
}

/**
 * A row's title with its value: at the end of the same line, or under the title. A list is read by its titles, so the value never
 * costs the title a line: it stands beside as long as the title breaks into no more lines there than it does by itself, and goes
 * under it otherwise. The row is no higher for it, since the line the title is spared is the one the value takes.
 */
@Composable
private fun TitleAndValue(title: @Composable () -> Unit, value: @Composable () -> Unit) {
    Layout({ title(); value() }, Modifier.fillMaxWidth()) { (name, says), cons ->
        val w = cons.maxWidth
        val valueW = minOf(says.maxIntrinsicWidth(Constraints.Infinity), w)
        val left = w - valueW - Metrics.factGap.roundToPx()
        val beside = left > 0 && name.minIntrinsicHeight(left) <= name.minIntrinsicHeight(w)
        val t = name.measure(Constraints(maxWidth = if (beside) left else w))
        val v = says.measure(Constraints(maxWidth = if (beside) valueW else w))
        if (beside) maxOf(t.height, v.height).let { h -> layout(w, h) { t.placeRelative(0, (h - t.height) / 2); v.placeRelative(w - v.width, (h - v.height) / 2) } }
        else layout(w, t.height + v.height) { t.placeRelative(0, 0); v.placeRelative(0, t.height) }
    }
}

/** A row that opens something: a title, words under it, an optional icon at the start and a value before the chevron. */
@Composable
fun LinkRow(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    value: String? = null,
    icon: AtlasIcon? = null,
    iconTint: Color? = null,
    titleColor: Color? = null,
    trailing: (@Composable RowScope.() -> Unit)? = null,
    chevron: Boolean = true,
    enabled: Boolean = true,
    /** [subtitle] is a path: drawn as code. */
    subtitlePath: Boolean = false,
    /** What it is set to, drawn instead of said by [value]: at the end, or under the title where both don't fit. */
    shown: (@Composable () -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    val held by heldness(press)
    Row(
        modifier.disabledAlpha(enabled).rowBox(held).pressable(source, press, enabled, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (icon != null) Icon(icon, tint = iconTint ?: c.words, size = 18.dp)
        if (value == null && shown == null) RowWords(title, subtitle, titleColor ?: c.words, Modifier.weight(1f), subtitlePath)
        else Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            TitleAndValue({ Text(title, style = t.strong, color = titleColor ?: c.words) }, shown ?: { Text(value.orEmpty(), style = t.body, color = c.quiet) })
            notAgain(subtitle, title, value)?.let { Text(it, style = if (subtitlePath) codeStyle(CodeKind.Path) else t.body, color = c.second) }
        }
        trailing?.invoke(this)
        if (chevron) Icon(AtlasIcon.ChevronEnd, tint = c.second, size = 16.dp)
    }
}

/** The switch's face: a square track with a square thumb that slides. */
@Composable
fun SwitchFace(on: Boolean, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val k by animateOnClock(if (on) 1f else 0f, Durations.press)
    Box(
        modifier.size(40.dp, 22.dp).background(c.page.mix(c.trackOn, k))
            .border(1.dp, c.outlineStrong.mix(c.go, k)).clearAndSetSemantics { },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(Modifier.offset(x = 4.dp + 18.dp * k).size(14.dp).background(c.quiet.mix(c.go, k)))
    }
}

/** A row with a switch. The whole row is the target; a screen reader hears a switch, on or off. */
@Composable
fun SwitchRow(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    enabled: Boolean = true,
) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val held by heldness(press)
    Row(
        modifier.disabledAlpha(enabled).rowBox(held)
            .switchedByRow(checked, enabled, Role.Switch, source, press.focused, onCheckedChange)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RowWords(title, subtitle, c.words, Modifier.weight(1f))
        SwitchFace(checked)
    }
}

/** The tick's face: an empty square, or filled in the main colour with a tick. */
@Composable
fun TickFace(checked: Boolean, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    Box(
        modifier.size(18.dp).then(if (checked) Modifier.background(c.go) else Modifier.border(1.5.dp, c.edge))
            .clearAndSetSemantics { },
        contentAlignment = Alignment.Center,
    ) { if (checked) Icon(AtlasIcon.Check, tint = c.onFill, size = 16.dp) }
}

/** A row with a tick. */
@Composable
fun TickRow(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    enabled: Boolean = true,
) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val held by heldness(press)
    Row(
        modifier.disabledAlpha(enabled).rowBox(held)
            .switchedByRow(checked, enabled, Role.Checkbox, source, press.focused, onCheckedChange)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RowWords(title, subtitle, c.words, Modifier.weight(1f))
        TickFace(checked)
    }
}

/**
 * One of several: chosen, it takes the main colour's tint and outline, its title in the main colour and a tick.
 * Put several in a [ChoiceGroup] so a screen reader knows they belong together.
 */
@Composable
fun OneOfRow(
    title: String,
    selected: Boolean,
    onSelect: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: AtlasIcon? = null,
    iconTint: Color? = null,
    titleColor: Color? = null,
    enabled: Boolean = true,
) {
    val c = Atlas.colors
    OneOf(selected, onSelect, modifier, enabled) {
        if (icon != null) {
            val tint = iconTint ?: if (selected) c.go else c.second
            Box(Modifier.size(30.dp).border(1.dp, c.accentLine(tint).copy(alpha = 0.8f)), contentAlignment = Alignment.Center) {
                Icon(icon, tint = tint, size = 18.dp)
            }
        }
        RowWords(title, subtitle, titleColor ?: if (selected) c.go else c.words, Modifier.weight(1f))
        if (selected) Icon(AtlasIcon.Check, tint = c.go, size = 18.dp)
    }
}

/** A chosen-or-not row whose content is the caller's own. */
@Composable
fun OneOf(
    selected: Boolean,
    onSelect: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) {
    val haptics = Atlas.platform.haptics
    val (source, press) = rememberPress()
    val held by heldness(press)
    Row(
        modifier.disabledAlpha(enabled).rowBox(held, chosen = selected)
            .focusFrame(press.focused)
            .selectable(selected, source, null, enabled, Role.RadioButton) { haptics.perform(HapticKind.Press); onSelect() }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

/** Holds rows that are one-of-several, [Metrics.rowGap] apart, as one group for a screen reader. */
@Composable
fun ChoiceGroup(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) { content() }
}

/** A row that holds anything the caller likes, in a row's box. */
@Composable
fun ContentRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    Row(
        modifier.rowBox(0f).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

/** How a short choice reads to a screen reader. */
enum class ChoiceRole { Segment, Tab }

/** One short choice: chosen, it is the words' colour solid with the page's colour on it. */
@Composable
private fun ShortChoice(text: String, chosen: Boolean, enabled: Boolean, role: ChoiceRole, modifier: Modifier, padX: Dp = 12.dp,
    marked: Boolean = false, oneLine: Boolean = false, onClick: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    val haptics = Atlas.platform.haptics
    val (source, press) = rememberPress()
    val held by heldness(press)
    val yoursNow = Atlas.strings.mark(Mark.YoursNow)
    Box(
        modifier.defaultMinSize(minWidth = Atlas.target, minHeight = Atlas.target).disabledAlpha(enabled)
            .background(if (chosen) c.words else c.box.mix(c.boxHeld, held))
            .border(1.dp, if (chosen) c.words else c.outline)
            .focusFrame(press.focused)
            .selectable(chosen, source, null, enabled, if (role == ChoiceRole.Tab) Role.Tab else Role.RadioButton) {
                haptics.perform(HapticKind.Press); onClick()
            }
            .then(if (marked) Modifier.semantics { stateDescription = yoursNow }.drawWithContent {
                drawContent()
                val r = 3.dp.toPx()
                val x = if (layoutDirection == LayoutDirection.Rtl) r + 3.dp.toPx() else size.width - r - 3.dp.toPx()
                drawCircle(c.yoursNow, r, Offset(x, r + 3.dp.toPx()))
            } else Modifier)
            .padding(horizontal = padX, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = t.strong, color = if (chosen) c.onFill else c.second, align = TextAlign.Center, maxLines = if (oneLine) 1 else Int.MAX_VALUE, softWrap = !oneLine)
    }
}

/**
 * Tabs in one row that never wraps: they share the width when they fit at their own widths, and otherwise the row
 * scrolls sideways (the chosen one is brought into view). [marked] tabs carry a small mark in the colour of [AtlasColors.yoursNow],
 * and a screen reader hears that they need the person.
 */
@Composable
fun TabStrip(titles: List<String>, selected: Int?, onSelect: (Int) -> Unit, modifier: Modifier = Modifier, marked: (Int) -> Boolean = { false }) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val room = constraints.maxWidth
        val scroll = rememberScrollState()
        // Where each tab stands in the row (start, end), as last laid out.
        val places = remember { mutableStateOf<List<IntRange>>(emptyList()) }
        LaunchedEffect(selected, places.value, room) {
            val p = selected?.let(places.value::getOrNull) ?: return@LaunchedEffect
            val end = p.last - room
            if (p.first < scroll.value) scroll.scrollTo(p.first) else if (end > scroll.value) scroll.scrollTo(end)
        }
        Layout({
            titles.forEachIndexed { i, o -> ShortChoice(o, i == selected, true, ChoiceRole.Tab, Modifier, padX = 8.dp, marked = marked(i), oneLine = true) { onSelect(i) } }
        }, Modifier.horizontalScroll(scroll).selectableGroup()) { ms, _ ->
            val g = 4.dp.roundToPx()
            val widths = widened(ms.map { it.maxIntrinsicWidth(Constraints.Infinity) }, room - g * (ms.size - 1))
            val h = ms.mapIndexed { i, m -> m.maxIntrinsicHeight(widths[i]) }.maxOrNull() ?: 0
            val placed = ms.mapIndexed { i, m -> m.measure(Constraints.fixed(widths[i], h)) }
            val total = widths.sum() + g * (ms.size - 1).coerceAtLeast(0)
            layout(total, h) {
                var x = 0
                val at = ArrayList<IntRange>()
                placed.forEach { it.placeRelative(x, 0); at += x..(x + it.width); x += it.width + g }
                if (places.value != at) places.value = at
            }
        }
    }
}

/**
 * Short choices side by side in equal boxes, on further lines where they need them, each line filling the width.
 * [selected] null means none chosen. [enabled] says which can be chosen (all by default).
 */
@Composable
fun Segments(
    options: List<String>,
    selected: Int?,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    enabled: (Int) -> Boolean = { true },
    role: ChoiceRole = ChoiceRole.Segment,
    marked: (Int) -> Boolean = { false },
) {
    val boxes = @Composable { options.forEachIndexed { i, o -> ShortChoice(o, i == selected, enabled(i), role, Modifier, marked = marked(i)) { onSelect(i) } } }
    val all = modifier.fillMaxWidth().selectableGroup()
    // Tabs stay as close as they can; choices stand on a grid.
    if (role == ChoiceRole.Tab) FillFlow(all, gap = 8.dp, content = boxes) else EqualGrid(all, content = boxes)
}

/**
 * Lays its children side by side at no less than their natural widths, wrapping onto further lines,
 * and widens each line's children to fill the line: equally when they fit equal, else by sharing the room left.
 * Words are never squeezed into breaking.
 */
@Composable
fun FillFlow(modifier: Modifier = Modifier, gap: Dp = 8.dp, content: @Composable () -> Unit) {
    Layout(content, modifier) { ms, cons ->
        val w = cons.maxWidth
        val g = gap.roundToPx()
        val natural = ms.map { minOf(it.maxIntrinsicWidth(Constraints.Infinity), w) }
        // Each line: its children's boxes, all as high as the highest, so they line up.
        val lines = linesOf(natural, w, g).map { line ->
            val room = w - g * (line.count() - 1)
            val equal = widened(line.map { 0 }, room)
            val widths = if (line.map { natural[it] }.zip(equal).all { (own, share) -> own <= share }) equal else widened(line.map { natural[it] }, room)
            val high = line.zip(widths).maxOf { (i, wide) -> ms[i].maxIntrinsicHeight(wide) }
            line.zip(widths).map { (i, wide) -> ms[i].measure(Constraints.fixed(wide, high)) }
        }
        layout(w, lines.sumOf { it.first().height } + g * (lines.size - 1).coerceAtLeast(0)) {
            var y = 0
            for (line in lines) {
                var x = 0
                for (box in line) { box.placeRelative(x, y); x += box.width + g }
                y += line.first().height + g
            }
        }
    }
}

/** Which of boxes so [wide] stand on which line of [room], [gap] apart: each as many as fit. */
private fun linesOf(wide: List<Int>, room: Int, gap: Int): List<IntRange> = buildList {
    var first = 0
    while (first < wide.size) {
        var used = wide[first]
        var next = first + 1
        while (next < wide.size && used + gap + wide[next] <= room) used += gap + wide[next++]
        add(first until next)
        first = next
    }
}

/** [wide], each made wider by an equal part of what is left of [room]; the pixels that can't be shared go one each to the first. */
private fun widened(wide: List<Int>, room: Int): List<Int> {
    if (wide.isEmpty()) return wide
    val left = (room - wide.sum()).coerceAtLeast(0)
    return wide.mapIndexed { i, w -> w + left / wide.size + if (i < left % wide.size) 1 else 0 }
}

/** Tabs: the same look as [Segments], read as tabs, in as many rows as they need. [marked] as in [TabStrip]. */
@Composable
fun Tabs(titles: List<String>, selected: Int?, onSelect: (Int) -> Unit, modifier: Modifier = Modifier, marked: (Int) -> Boolean = { false }) =
    Segments(titles, selected, onSelect, modifier, role = ChoiceRole.Tab, marked = marked)

/** Choices that can each be on or off (a filter), on a grid: of their widest, or of [least], so that several such lists under one another line up. */
@Composable
fun Chips(options: List<String>, chosen: Set<Int>, onToggle: (Int) -> Unit, modifier: Modifier = Modifier, tick: Boolean = true, least: Dp? = null) {
    val c = Atlas.colors
    val t = Atlas.type
    EqualGrid(modifier.fillMaxWidth(), least = least, cells = true) {
        options.forEachIndexed { i, o ->
            val on = i in chosen
            val (source, press) = rememberPress()
            val held by heldness(press)
            Row(
                Modifier.defaultMinSize(minHeight = Atlas.target)
                    .background(if (on) c.chosen else c.box.mix(c.boxHeld, held))
                    .border(1.dp, if (on) c.accentLine(c.go) else c.outline)
                    .switchedByRow(on, true, Role.Checkbox, source, press.focused) { onToggle(i) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (on && tick) Icon(AtlasIcon.Check, tint = c.go, size = 16.dp)
                Text(o, style = t.body.copy(fontSize = t.input.fontSize, lineHeight = t.input.lineHeight), color = if (on) c.go else c.second)
            }
        }
    }
}

/**
 * [main] between [lead] and [tail], [gap] apart, on one line for as long as its longest word fits there. When it doesn't,
 * [lead] and [tail] keep the line, at its two ends, and [main] has the whole width under them: a word is never broken to
 * save a line.
 */
@Composable
internal fun Between(lead: @Composable () -> Unit, main: @Composable () -> Unit, tail: @Composable () -> Unit, modifier: Modifier = Modifier,
    gap: Dp = 0.dp, align: Alignment.Vertical = Alignment.CenterVertically) {
    @Composable fun side(what: @Composable () -> Unit) = Row(verticalAlignment = align, horizontalArrangement = Arrangement.spacedBy(gap)) { what() }
    Layout({ side(lead); Box(propagateMinConstraints = true) { main() }; side(tail) }, modifier) { (leadM, mainM, tailM), cons ->
        val w = cons.maxWidth
        val g = gap.roundToPx()
        val loose = Constraints(maxWidth = w)
        val tailP = tailM.measure(loose)
        val leadP = leadM.measure(loose)
        val before = if (leadP.width > 0) leadP.width + g else 0
        val room = w - before - (if (tailP.width > 0) tailP.width + g else 0)
        if (room > 0 && mainM.minIntrinsicWidth(Constraints.Infinity) <= room) {
            val mainP = mainM.measure(Constraints.fixedWidth(room))
            val h = maxOf(leadP.height, mainP.height, tailP.height)
            layout(w, h) {
                leadP.placeRelative(0, align.align(leadP.height, h))
                mainP.placeRelative(before, align.align(mainP.height, h))
                tailP.placeRelative(w - tailP.width, align.align(tailP.height, h))
            }
        } else {
            val mainP = mainM.measure(Constraints.fixedWidth(w))
            val line = maxOf(leadP.height, tailP.height)
            layout(w, line + mainP.height) {
                leadP.placeRelative(0, align.align(leadP.height, line))
                tailP.placeRelative(w - tailP.width, align.align(tailP.height, line))
                mainP.placeRelative(0, line)
            }
        }
    }
}
