package nebrio.screens.parts

import androidx.compose.ui.graphics.Color
import nebrio.changes.DiffLine
import nebrio.changes.WordsChanges
import nebrio.talk.WordsTalkFrame
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.CodeBlock
import atlas.Divider
import atlas.IconKey
import atlas.CellSide
import atlas.Table
import atlas.Text
import atlas.asWritten
import atlas.wholeLetters
import atlas.TickFace
import atlas.ChangedLines
import atlas.QuoteBar
import nebrio.talk.Align
import nebrio.talk.Block
import nebrio.talk.Links
import nebrio.talk.Span

/** What a block of a reply can do: links ask first (VS-28), blocks can be copied whole, and so can a diagram's text ([copyText]), wherever it stands. */
class MdActions(val link: (String) -> Unit, val copyBlock: ((Int) -> Unit)?, val copyText: ((String) -> Unit)? = null)

// The one drawing of the core's formatted text (nebrio.talk.Block, parsed by the core): a reply, a plan, a side answer,
// a Markdown file read as a page. Its pieces are the look's (QuoteBar, ChangedLines, CodeBlock, TickFace).

/** A reply, a plan or a side answer: the core's typed blocks. */
@Composable
fun Blocks(blocks: List<Block>, actions: MdActions, modifier: Modifier = Modifier, scale: Float = 1f) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEachIndexed { i, b -> BlockView(b, i, actions, scale) }
    }
}

/** One block, for a long text drawn lazily block by block; [scale] makes its words larger or smaller. */
@Composable
fun BlockView(b: Block, index: Int, a: MdActions, scale: Float = 1f) {
    if (scale == 1f) { BlockAt(b, index, a); return }
    // The words grow as they would with the system's text size, so every style keeps its proportions.
    val d = LocalDensity.current
    androidx.compose.runtime.CompositionLocalProvider(LocalDensity provides androidx.compose.ui.unit.Density(d.density, d.fontScale * scale)) { BlockAt(b, index, a) }
}

@Composable
private fun BlockAt(b: Block, index: Int, a: MdActions) {
    val c = Atlas.colors
    val t = Atlas.type
    when (b) {
        is Block.Heading -> SpanText(b.spans, a, if (b.depth == 0) t.title else t.strong, Modifier.semantics { heading() }, color = if (b.depth <= 1) c.words else c.second)
        is Block.Paragraph -> SpanText(b.spans, a, t.body.copy(fontSize = t.input.fontSize, lineHeight = t.input.lineHeight))
        is Block.Bullets -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            b.items.forEachIndexed { k, item ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    when {
                        item.checked != null -> Box(Modifier.padding(top = 2.dp)) { TickFace(item.checked == true) }
                        b.ordered -> Text("${b.start + k}.", style = t.body, color = c.quiet)
                        else -> Text("-", style = t.body, color = c.quiet)
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) { item.blocks.forEachIndexed { j, ib -> BlockAt(ib, -1 - j, MdActions(a.link, null, a.copyText)) } }
                }
            }
        }
        is Block.Quote -> QuoteBar { b.blocks.forEachIndexed { j, ib -> BlockAt(ib, -1 - j, MdActions(a.link, null, a.copyText)) } }
        is Block.Code -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Box(Modifier.fillMaxWidth()) {
                CodeBlock(b.text.ifEmpty { " " }, Modifier.fillMaxWidth(), label = b.language)
            }
            if (a.copyBlock != null && index >= 0 && !b.open) CopyKey(WordsTalkFrame.copyCode) { a.copyBlock.invoke(index) }
        }
        is Block.Diff -> Column(Modifier.fillMaxWidth().background(c.box).border(1.dp, c.outline).padding(vertical = 6.dp)) { ChangedLines(b.lines.rows()) }
        is Block.Diagram -> DiagramView(b, a)
        is Block.Table -> TableView(b, index, a)
        Block.Rule -> Divider()
    }
}

@Composable
private fun CopyKey(label: String, onCopy: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        IconKey(AtlasIcon.Copy, onCopy, label = label, small = true, bare = true, iconSize = 16.dp, tint = Atlas.colors.second)
    }
}

/**
 * The figures of a table in letters of equal width (DESIGN.md §10.28), wherever they stand in a cell: so amounts under one another
 * compare digit by digit, and nobody has to judge which columns hold numbers. A figure that belongs to a name ("v2") stays with it.
 */
@Composable
private fun withEvenFigures(cell: AnnotatedString): AnnotatedString {
    val even = atlas.codeStyle(atlas.CodeKind.Table, big = true)
    return remember(cell, even) {
        buildAnnotatedString {
            append(cell)
            for (m in Figures.findAll(cell.text)) addStyle(SpanStyle(fontFamily = even.fontFamily, fontSize = even.fontSize), m.range.first, m.range.last + 1)
        }
    }
}
private val Figures = Regex("(?<![\\p{L}\\d])\\d+(?:[.,]\\d+)*")

/** A table: the look's one, with the way to copy it whole. Read row by row with its headings. */
@Composable
private fun TableView(b: Block.Table, index: Int, a: MdActions) {
    val columns = b.header.mapIndexed { k, head ->
        atlas.TableColumn(spanText(head, a), when (b.align.getOrNull(k)) { Align.Right -> CellSide.End; Align.Centre -> CellSide.Centre; else -> CellSide.Start })
    }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Table(columns, b.rows.map { r -> r.map { withEvenFigures(spanText(it, a)) } }, big = true, spoken = b.spoken)
        if (a.copyBlock != null && index >= 0) CopyKey(WordsTalkFrame.copyTable) { a.copyBlock.invoke(index) }
    }
}

/** Spans as one text ([spanText]), with a letter the person's font lacks from the look's own. */
@Composable
fun SpanText(spans: List<Span>, a: MdActions, style: TextStyle, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Start, color: Color = Atlas.colors.words) =
    spanText(spans, a).let { BasicText(wholeLetters(it, style), modifier.asWritten(it), style = style.copy(color = color, textAlign = align)) }

/** Strong, emphasis, struck, code, and links that ask before they open (bare addresses too). */
@Composable
private fun spanText(spans: List<Span>, a: MdActions): AnnotatedString {
    val c = Atlas.colors
    val mono = Atlas.type.mono
    val linkLooks = TextLinkStyles(SpanStyle(color = c.go, textDecoration = TextDecoration.Underline))
    return remember(spans, c, mono) {
        buildAnnotatedString {
            fun plainWithLinks(s: String) {
                var at = 0
                for (r in Links.findIn(s)) {
                    append(s.substring(at, r.first))
                    val url = s.substring(r.first, r.last + 1)
                    withLink(LinkAnnotation.Clickable(url, linkLooks) { a.link(url) }) { append(url) }
                    at = r.last + 1
                }
                append(s.substring(at))
            }
            fun add(list: List<Span>) {
                for (s in list) when (s) {
                    is Span.Text -> plainWithLinks(s.text)
                    is Span.Strong -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { add(s.spans) }
                    is Span.Emphasis -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { add(s.spans) }
                    is Span.Strike -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { add(s.spans) }
                    is Span.Code -> withStyle(SpanStyle(fontFamily = mono, color = c.go)) { append(s.text) }
                    is Span.Link -> {
                        withLink(LinkAnnotation.Clickable(s.url, linkLooks) { a.link(s.url) }) { append(s.label) }
                        // A label that names another site than the link's says where it really goes.
                        if (s.labelMisleads) withStyle(SpanStyle(color = c.quiet)) { append(" (" + s.url.substringAfter("://").substringBefore('/') + ")") }
                    }
                    Span.Break -> append('\n')
                }
            }
            add(spans)
        }
    }
}

/** The core's lines of a change as the look's: a place in the file is named by the line it begins at now, and each line is heard with what became of it. */
fun List<nebrio.talk.DiffLine>.rows(): List<atlas.DiffEntry> = map {
    when (it.kind) {
        nebrio.talk.DiffLine.Kind.Added -> atlas.DiffEntry(atlas.DiffKind.Added, it.text, spoken = WordsChanges.lineSpoken(DiffLine.Kind.Added, null, it.text))
        nebrio.talk.DiffLine.Kind.Removed -> atlas.DiffEntry(atlas.DiffKind.Removed, it.text, spoken = WordsChanges.lineSpoken(DiffLine.Kind.Removed, null, it.text))
        nebrio.talk.DiffLine.Kind.Header -> atlas.DiffEntry(atlas.DiffKind.Header, WordsChanges.place(it.text))
        nebrio.talk.DiffLine.Kind.Context -> atlas.DiffEntry(atlas.DiffKind.Context, it.text)
    }
}
