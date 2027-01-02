package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

// The lines a running record is made of (a conversation, a log, a file): led by a dot or a prompt, boxed, quoted,
// numbered, changed. They know nothing of what the record is about.

/** The round mark in front of a line of a record. */
@Composable
fun Dot(color: Color, modifier: Modifier = Modifier, size: Dp = 7.dp) {
    Canvas(modifier.size(size).clearAndSetSemantics { }) { drawCircle(color) }
}

/** A line led by a prompt (`>` for the person's own words), on the box's ground across the whole width. */
@Composable
fun PromptRow(
    modifier: Modifier = Modifier,
    prompt: String = ">",
    promptColor: Color = Atlas.colors.yoursNow,
    ground: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) {
    val c = Atlas.colors
    Row(
        modifier.fillMaxWidth().then(if (ground) Modifier.background(c.box) else Modifier)
            .padding(horizontal = Metrics.screenEdge, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(prompt, Modifier.clearAndSetSemantics { }, style = Atlas.type.codeInput, color = promptColor)
        content()
    }
}

/** A mark-led line: the dot, level with the first line of text at any size, then what was said or done. */
@Composable
fun MarkRow(color: Color, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val line = with(LocalDensity.current) { Atlas.type.input.lineHeight.toDp() }
    Row(modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 3.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.height(line), contentAlignment = Alignment.Center) { Dot(color) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
    }
}

/** A boxed block in a record (a step with its output, a change): the box's ground and its outline. */
@Composable
fun BlockBox(modifier: Modifier = Modifier, outline: Color? = null, content: @Composable () -> Unit) {
    val c = Atlas.colors
    Column(
        modifier.fillMaxWidth().background(c.box).border(1.dp, if (outline != null) c.accentLine(outline) else c.outline)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) { content() }
}

/** A small floating label (the day and time while scrolling). */
@Composable
fun FloatLabel(text: String, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    Box(modifier.background(c.boxSeen).border(1.dp, c.outlineStrong).padding(horizontal = 10.dp, vertical = 4.dp)) {
        Text(text, style = Atlas.type.body, color = c.words)
    }
}

/** A quotation: the thin bar at its start, then what is quoted. */
@Composable
fun QuoteBar(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val c = Atlas.colors
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Box(Modifier.width(Metrics.accentBar).fillMaxHeight().background(c.outlineStrong))
        Column(Modifier.weight(1f).padding(start = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) { content() }
    }
}

/** What one line of a change is. */
enum class DiffKind { Added, Removed, Header, Context }

/** One line of a change. [marked]: the stretch of it that differs from the line it stands in for, or that stands in for it. [spoken]: how it is heard; null: as it stands. */
data class DiffEntry(val kind: DiffKind, val text: String, val marked: IntRange? = null, val spoken: String? = null)

/** What was written into a file and what was taken out, line under line ([ChangedLine]). */
@Composable
fun ChangedLines(lines: List<DiffEntry>, modifier: Modifier = Modifier, style: TextStyle = Atlas.type.code) {
    val drawn = remember(lines) { lines.marked() }
    Column(modifier.fillMaxWidth()) { for (l in drawn) ChangedLine(l, style = style) }
}

/**
 * One line of a change, for somebody who reads it on a phone and has to say yes to it. They have few letters to a row, so nothing stands before the
 * words but a bar as thin as can be seen; a [number], where a page gives one, is of the file as it is now. They have to tell *what will stand there*
 * from *what goes*, by more than colour: what stands is filled and has a whole bar, what goes is empty and its bar is broken, and the rest
 * steps back. In a long line the one word that matters is hard to find, so a line that takes another's place is marked as on paper: struck out in the
 * old one, underlined in the new. And a line too long for its row goes on further in than it began, so that it isn't taken for the next.
 */
@Composable
fun ChangedLine(l: DiffEntry, modifier: Modifier = Modifier, number: String? = null, digits: Int = 0, style: TextStyle = Atlas.type.code) {
    val c = Atlas.colors
    val color = when (l.kind) { DiffKind.Added -> c.words; DiffKind.Removed -> c.second; DiffKind.Header, DiffKind.Context -> c.quiet }
    val ground = when (l.kind) { DiffKind.Added -> c.addedGround; DiffKind.Header -> c.commandBox; DiffKind.Removed, DiffKind.Context -> Color.Transparent }
    // A letter of the mono font is 0.6 of its size wide.
    val letter = style.fontSize * 0.6f
    val within = l.text.takeWhile { it == ' ' }.length.coerceAtMost(DeepestWrap) + 2
    val said = if (l.spoken == null) Modifier else Modifier.semantics(mergeDescendants = true) { contentDescription = l.spoken }
    FromTheLeft {
        Row(
            modifier.fillMaxWidth().then(said).background(ground).drawBehind {
                val wide = Metrics.accentBar.toPx()
                if (l.kind == DiffKind.Added) drawRect(c.go, size = Size(wide, size.height))
                if (l.kind == DiffKind.Removed) {
                    // As many pieces as fit whole, so the bars of lines under one another run on evenly.
                    val pieces = (size.height / (2 * Broken.toPx())).roundToInt().coerceAtLeast(1)
                    val step = size.height / pieces
                    for (n in 0 until pieces) drawRect(c.stop, Offset(0f, step * (n + 0.25f)), Size(wide, step / 2))
                }
            }.padding(start = Metrics.accentBar + 8.dp, end = 8.dp, top = 1.dp, bottom = 1.dp),
        ) {
            if (digits > 0) Letters(number.orEmpty().padStart(digits), Modifier.padding(end = 8.dp).clearAndSetSemantics { }, style = style.copy(color = c.quiet), softWrap = false)
            val whole = buildAnnotatedString {
                append(l.text)
                l.marked?.let { addStyle(if (l.kind == DiffKind.Removed) SpanStyle(textDecoration = TextDecoration.LineThrough) else SpanStyle(fontWeight = FontWeight.Bold, textDecoration = TextDecoration.Underline), it.first, it.last + 1) }
            }
            BasicText(wholeLetters(whole, style), Modifier.weight(1f).asWritten(whole).seenAs(l.text, style), style = style.copy(color = color, textIndent = TextIndent(restLine = letter * within)))
        }
    }
}

/** How long each piece of a broken bar is, and the room after it. */
private val Broken = 3.dp

/** So many letters in, at most, a long line goes on, however deep it began: a third of what a small phone has. */
private const val DeepestWrap = 12

/** More pairs than this in one place aren't compared: whoever rewrote that much changed no single word. */
private const val PairsLookedAt = 10_000

/** The same lines, with what differs marked in each that takes the place of one much like it. */
fun List<DiffEntry>.marked(): List<DiffEntry> {
    val out = toMutableList()
    var i = 0
    while (i < size) {
        if (this[i].kind != DiffKind.Removed) { i++; continue }
        var gone = i; while (gone < size && this[gone].kind == DiffKind.Removed) gone++
        var come = gone; while (come < size && this[come].kind == DiffKind.Added) come++
        // Each old line's successor is the first after the last one's that is more like it than not; the order of a file is kept.
        var from = gone
        if ((gone - i).toLong() * (come - gone) <= PairsLookedAt) for (o in i until gone) {
            for (n in from until come) {
                val (old, new) = apart(this[o].text, this[n].text) ?: continue
                out[o] = this[o].copy(marked = old); out[n] = this[n].copy(marked = new); from = n + 1
                break
            }
        }
        i = come
    }
    return out
}

/** Where two lines differ, in whole words, each with its own stretch (null: nothing of its own there). Null altogether: they have less than half in common. */
internal fun apart(old: String, new: String): Pair<IntRange?, IntRange?>? {
    val least = minOf(old.length, new.length)
    var start = 0; while (start < least && old[start] == new[start]) start++
    var end = 0; while (end < least - start && old[old.length - 1 - end] == new[new.length - 1 - end]) end++
    val common = (old.take(start) + old.takeLast(end)).count { !it.isWhitespace() }
    if (common * 2 < maxOf(old.count { !it.isWhitespace() }, new.count { !it.isWhitespace() }) || common == 0) return null
    fun word(c: Char?) = c != null && (c.isLetterOrDigit() || c == '_' || c.isSurrogate())
    // Back to where the word begins, and on to where it ends.
    while (start > 0 && word(old[start - 1]) && (word(old.getOrNull(start)) || word(new.getOrNull(start)))) start--
    while (end > 0 && word(old[old.length - end]) && (word(old.getOrNull(old.length - end - 1)) || word(new.getOrNull(new.length - end - 1)))) end--
    fun stretch(t: String): IntRange? = (start until t.length - end).takeIf { r -> r.any { !t[it].isWhitespace() } }
    return stretch(old) to stretch(new)
}

/** One numbered line of a text: the number set apart (and not read aloud with every line), then the line. */
@Composable
fun NumberedLine(number: Int, digits: Int, line: String, style: TextStyle, wrap: Boolean, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    Box(modifier.semantics(mergeDescendants = true) { }, propagateMinConstraints = true) {
        FromTheLeft {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Letters(number.toString().padStart(digits), Modifier.clearAndSetSemantics { }, style = style.copy(color = c.quiet), softWrap = false)
                Letters(line, (if (wrap) Modifier.weight(1f) else Modifier).seenAs(line, style), style = style.copy(color = c.words), softWrap = wrap)
            }
        }
    }
}

/** The width the longest of [lines] takes in [style], so a list of unwrapped lines can scroll sideways as one. */
@Composable
fun longestWidth(lines: List<String>, style: TextStyle): Dp {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val longest = remember(lines) { lines.maxByOrNull { it.length } ?: "" }
    val whole = wholeLetters(AnnotatedString(longest.ifEmpty { " " }), style)
    return remember(whole, style, density) {
        with(density) { measurer.measure(whole, style, softWrap = false).size.width.toDp() + 8.dp }
    }
}

/** Words with some stretches marked (a search's match): marked words bold, in the main colour and underlined. */
@Composable
fun MarkedText(text: String, marks: List<IntRange>, modifier: Modifier = Modifier, style: TextStyle = Atlas.type.body) {
    val c = Atlas.colors
    val s = buildAnnotatedString {
        var at = 0
        for (r in marks.sortedBy { it.first }) {
            val a = r.first.coerceIn(at, text.length)
            val b = (r.last + 1).coerceIn(a, text.length)
            append(text.substring(at, a))
            withStyle(SpanStyle(color = c.go, fontWeight = FontWeight.Bold, textDecoration = TextDecoration.Underline)) { append(text.substring(a, b)) }
            at = b
        }
        append(text.substring(at))
    }
    BasicText(wholeLetters(s, style), modifier.asWritten(s).seenAs(text, style), style = style.copy(color = c.second))
}
