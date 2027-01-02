package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign

/** At which side of its column a cell stands; Start and End turn with the language. */
enum class CellSide { Start, Centre, End }

/** One column: its [heading], where its cells stand, and whether they are [numbers], drawn in the font of code and with their last digits under one another. */
@Immutable
data class TableColumn(val heading: AnnotatedString, val side: CellSide = CellSide.Start, val numbers: Boolean = false) {
    constructor(heading: String, side: CellSide = CellSide.Start, numbers: Boolean = false) : this(AnnotatedString(heading), side, numbers)
}

/**
 * The one table, for a reply, a plan and a page of settings alike. Its cells wrap between words; only when the longest word
 * of each column doesn't fit beside the others does it scroll sideways, so nothing is cut. With no heading in any column
 * there is no row for them. A missing cell is an empty one.
 *
 * [wide]: as wide as the page, what is over goes to the columns of words; else as wide as its words need. [big]: at the
 * size of typed words, as a reply is. [spoken]: what is heard for each row; without it, each cell after its heading.
 */
@Composable
fun Table(columns: List<TableColumn>, rows: List<List<AnnotatedString>>, modifier: Modifier = Modifier, wide: Boolean = false, big: Boolean = false, spoken: List<String>? = null) {
    if (columns.isEmpty()) return
    val c = Atlas.colors
    val words = if (big) Atlas.type.input else Atlas.type.body
    val strong = words.copy(fontWeight = FontWeight.Bold)
    val number = codeStyle(CodeKind.Table, big = big)
    val headed = columns.any { it.heading.isNotBlank() }
    val lines = if (headed) listOf(columns.map { it.heading }) + rows else rows
    fun style(line: Int, k: Int): TextStyle = if (headed && line == 0) strong else if (columns[k].numbers) number else words
    val whole = lines.mapIndexed { i, r -> columns.indices.map { k -> wholeLetters(r.getOrNull(k) ?: AnnotatedString(""), style(i, k)) } }

    val density = LocalDensity.current
    val measurer = rememberTextMeasurer(cacheSize = 0)
    val sides = with(density) { (Metrics.cellPadX * 2).roundToPx() }
    val needs = remember(whole, words, number, density) {
        val word = IntArray(columns.size); val line = IntArray(columns.size)
        whole.forEachIndexed { i, r ->
            r.forEachIndexed { k, cell ->
                // One more than measured: a width is a whole number of pixels, a line of letters isn't.
                val m = measurer.measure(cell, style(i, k), softWrap = false, density = density).multiParagraph
                line[k] = maxOf(line[k], m.maxIntrinsicWidth.toInt() + 1 + sides); word[k] = maxOf(word[k], minOf(m.minIntrinsicWidth, m.maxIntrinsicWidth).toInt() + 1 + sides)
            }
        }
        List(columns.size) { ColumnNeed(word[it], line[it], !columns[it].numbers) }
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val frame = with(density) { Metrics.hairline.roundToPx() * 2 }
        val room = constraints.maxWidth - frame
        val widths = fitColumns(needs, room, with(density) { Metrics.cellWide.roundToPx() }, fill = wide)
        val beyond = widths.sum() > room
        val s = Atlas.strings
        Column((if (beyond) Modifier.semantics { stateDescription = s.moreBeyond }.horizontalScroll(rememberScrollState()) else Modifier).border(Metrics.hairline, c.outline).padding(Metrics.hairline)) {
            whole.forEachIndexed { i, r ->
                val head = headed && i == 0
                val heard = if (head) null else (if (headed) i - 1 else i).let { n -> spoken?.getOrNull(n) ?: heardRow(columns, rows[n]) }
                if (i > 0) Box(Modifier.width(with(density) { widths.sum().toDp() }).height(Metrics.hairline).background(c.outline))
                Row((if (head) Modifier.background(c.box) else Modifier).semantics(mergeDescendants = true) { if (heard != null) contentDescription = heard }) {
                    r.forEachIndexed { k, cell ->
                        val col = columns[k]; val look = style(i, k)
                        val align = when {
                            // By the last digit in every language: a number reads from left to right in all of them.
                            col.numbers -> TextAlign.Right
                            col.side == CellSide.Start -> TextAlign.Start
                            col.side == CellSide.Centre -> TextAlign.Center
                            else -> TextAlign.End
                        }
                        BasicText(cell, Modifier.width(with(density) { widths[k].toDp() }).padding(horizontal = Metrics.cellPadX, vertical = Metrics.cellPadY).seenAs(cell.text, look), style = look.copy(color = c.words, textAlign = align))
                    }
                }
            }
        }
    }
}

private fun heardRow(columns: List<TableColumn>, cells: List<AnnotatedString>): String =
    columns.indices.mapNotNull { k -> listOfNotNull(columns[k].heading.text.takeIf { it.isNotBlank() }, cells.getOrNull(k)?.text?.takeIf { it.isNotBlank() }).takeIf { it.isNotEmpty() }?.joinToString(" ") }.joinToString(", ")

/** What a column needs, its padding with it: for its longest [word], for its longest [line] unbroken; [words]: it holds words, no numbers. */
internal class ColumnNeed(val word: Int, val line: Int, val words: Boolean = true)

/**
 * Shares out [room] among the columns. Think of water rising to one level in all of them: a column stops where its
 * longest line fits, and passes the level only for a word that can't be broken. So "yes" and "no" stay on one line
 * beside a paragraph, and the paragraph gives way.
 * With [fill] and room left the level rises on, for the columns with words in them, the narrowest first. Where even the
 * words don't fit, every column gets what can still be read ([readable]) and the table reaches past the room.
 */
internal fun fitColumns(needs: List<ColumnNeed>, room: Int, readable: Int, fill: Boolean = false): IntArray {
    fun at(width: (ColumnNeed) -> Int) = IntArray(needs.size) { width(needs[it]) }
    if (needs.sumOf { it.word } > room) return at { minOf(it.line, readable).coerceAtLeast(it.word) }
    val spare = needs.sumOf { it.line } <= room
    if (spare && !fill) return at { it.line }
    val raised = needs.any { it.words }
    fun level(l: Int) = if (spare) at { if (it.words || !raised) maxOf(it.line, l) else it.line } else at { l.coerceIn(it.word, it.line) }
    var low = 0; var high = room
    while (low < high) { val l = (low + high + 1) / 2; if (level(l).sum() <= room) low = l else high = l - 1 }
    val widths = level(low); val next = level(low + 1)
    // What one more step of the level would take together is given to those it would raise, a pixel each from the first on.
    var over = room - widths.sum()
    for (k in widths.indices) if (over > 0 && next[k] > widths[k]) { widths[k]++; over-- }
    return widths
}
