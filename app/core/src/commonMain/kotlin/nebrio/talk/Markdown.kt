package nebrio.talk

import nebrio.platform.*
import androidx.compose.runtime.Immutable

/**
 * Markdown as typed parts a screen can draw: headings, lists, quotations, code, diffs,
 * diagrams, links and tables, the way GitHub writes them. Text still being written ([Md.parse] with `writing`) never
 * flickers: an unclosed code fence is an open code block, an unclosed `**` or `[` hides its marker until it closes, and a
 * table's first lines wait until the table is recognisable.
 */
sealed interface Span {
    data class Text(val text: String) : Span
    data class Strong(val spans: List<Span>) : Span
    data class Emphasis(val spans: List<Span>) : Span
    data class Strike(val spans: List<Span>) : Span
    data class Code(val text: String) : Span
    /** A link: [label] is what the agent wrote, [url] where it really goes; opening shows the whole [url] first (VS-28). */
    data class Link(val label: String, val url: String) : Span {
        /** The label claims to be an address but names another site than the link: worth saying plainly. */
        val labelMisleads: Boolean get() = label != url && Regex("""\b[\w-]+(\.[\w-]+)+\b""").containsMatchIn(label) &&
            !label.contains(Links.registrable(hostOf(url)), ignoreCase = true)
    }
    data object Break : Span
}

private fun hostOf(url: String): String = url.substringAfter("://", "").substringBefore('/').substringAfterLast('@').substringBefore(':').lowercase()

enum class Align { Left, Right, Centre }

sealed interface Block {
    /**
     * [depth]: under how many headings of the same text it stands. An agent begins at any level it likes, so what counts is which stands under which; and as only
     * what came before it says so, a heading that still arrives below changes none above.
     */
    data class Heading(val level: Int, val spans: List<Span>, val depth: Int = 0) : Block
    data class Paragraph(val spans: List<Span>) : Block
    data class Bullets(val ordered: Boolean, val start: Int, val items: List<Item>) : Block {
        @Immutable data class Item(val blocks: List<Block>, val checked: Boolean?)
    }
    data class Quote(val blocks: List<Block>) : Block
    /** [open]: the fence isn't closed yet (still being written). */
    data class Code(val language: String?, val text: String, val open: Boolean) : Block
    /** A ```diff block, line by line. */
    data class Diff(val lines: List<DiffLine>, val open: Boolean) : Block
    /** A Mermaid diagram: drawn only when [complete]; until then, and when it can't be drawn, shown as its text. */
    data class Diagram(val text: String, val complete: Boolean) : Block
    data class Table(val header: List<List<Span>>, val rows: List<List<List<Span>>>, val align: List<Align>) : Block {
        val columns: Int get() = header.size
        /** The whole table as text: tab-separated, header first (copying a whole table). */
        val copyText: String get() = (listOf(header) + rows).joinToString("\n") { r -> r.joinToString("\t") { Md.plain(it) } }
        /** A screen reader hears it row by row with its headings. */
        val spoken: List<String> get() = rows.mapIndexed { i, r ->
            "Row ${i + 1}: " + r.mapIndexed { c, cell -> "${header.getOrNull(c)?.let { Md.plain(it) }.orEmpty()}, ${Md.plain(cell)}" }.joinToString("; ") + "."
        }
    }
    data object Rule : Block
}

@Immutable
data class DiffLine(val kind: Kind, val text: String) {
    enum class Kind { Added, Removed, Context, Header }
    companion object {
        /** A line of a change as the contract gives it: its mark, then the line. The kind says the mark from then on. */
        fun of(line: String): DiffLine = when (line.firstOrNull()) {
            '+' -> DiffLine(Kind.Added, line.drop(1))
            '-' -> DiffLine(Kind.Removed, line.drop(1))
            else -> if (line.startsWith("@@")) DiffLine(Kind.Header, line) else DiffLine(Kind.Context, line.removePrefix(" "))
        }
    }
}

object Md {
    fun plain(spans: List<Span>): String = buildString {
        for (s in spans) when (s) {
            is Span.Text -> append(s.text)
            is Span.Strong -> append(plain(s.spans))
            is Span.Emphasis -> append(plain(s.spans))
            is Span.Strike -> append(plain(s.spans))
            is Span.Code -> append(s.text)
            is Span.Link -> append(s.label)
            Span.Break -> append('\n')
        }
    }

    fun plainBlocks(blocks: List<Block>): String = blocks.joinToString("\n\n") { b ->
        when (b) {
            is Block.Heading -> plain(b.spans)
            is Block.Paragraph -> plain(b.spans)
            is Block.Bullets -> b.items.mapIndexed { i, it -> (if (b.ordered) "${b.start + i}. " else "• ") + plainBlocks(it.blocks) }.joinToString("\n")
            is Block.Quote -> plainBlocks(b.blocks).lines().joinToString("\n") { "> $it" }
            is Block.Code -> b.text
            is Block.Diff -> b.lines.joinToString("\n") { it.text }
            is Block.Diagram -> b.text
            is Block.Table -> b.copyText
            Block.Rule -> "—"
        }
    }

    /** Parses [markdown]; [writing] = the reply is still arriving. */
    fun parse(markdown: String, writing: Boolean = false): List<Block> {
        var lines = markdown.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        if (writing) lines = holdBack(lines)
        return blocks(lines, writing)
    }

    /** While writing: an unfinished last line that starts a table row, and table lines not yet followed by their delimiter row, wait. */
    private fun holdBack(lines: List<String>): List<String> {
        var end = lines.size
        if (end > 0 && lines[end - 1].trimStart().startsWith("|")) end--
        var k = end
        while (k > 0 && lines[k - 1].trimStart().startsWith("|")) k--
        if (k < end) {
            val run = lines.subList(k, end)
            val recognised = run.size >= 2 && delimiter(run[1]) != null
            if (!recognised) end = k
        }
        return lines.subList(0, end)
    }

    private val fence = Regex("""^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)?.*$""")
    private val heading = Regex("""^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$""")
    private val rule = Regex("""^ {0,3}([-*_])(\s*\1){2,}\s*$""")
    private val bullet = Regex("""^( {0,3})([-*+]|(\d{1,9})[.)])(\s+|$)(.*)$""")

    private fun blocks(lines: List<String>, writing: Boolean): List<Block> {
        val out = ArrayList<Block>()
        val over = ArrayDeque<Int>()   // the levels of the headings the text stands under
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            if (line.isBlank()) { i++; continue }
            fence.matchEntire(line)?.let { m ->
                val marker = m.groupValues[1]
                val lang = m.groupValues[2].takeIf { it.isNotEmpty() }?.lowercase()
                val body = ArrayList<String>()
                var j = i + 1
                var closed = false
                while (j < lines.size) {
                    val t = lines[j].trim()
                    if (t.startsWith(marker[0].toString().repeat(marker.length)) && t.all { it == marker[0] }) { closed = true; break }
                    body += lines[j]; j++
                }
                val text = body.joinToString("\n")
                val open = !closed && writing
                out += when (lang) {
                    "mermaid" -> Block.Diagram(text, complete = closed)
                    "diff", "patch" -> Block.Diff(diff(body), open)
                    else -> Block.Code(lang, text, open)
                }
                i = if (closed) j + 1 else j
                return@let
            } ?: run {
                val h = heading.matchEntire(line)
                when {
                    h != null -> {
                        val level = h.groupValues[1].length
                        while (over.isNotEmpty() && over.last() >= level) over.removeLast()
                        out += Block.Heading(level, inline(h.groupValues[2], writing), over.size); over.addLast(level); i++
                    }
                    rule.matches(line) -> { out += Block.Rule; i++ }
                    line.trimStart().startsWith(">") -> {
                        val q = ArrayList<String>()
                        while (i < lines.size && lines[i].isNotBlank() && (lines[i].trimStart().startsWith(">") || q.isNotEmpty() && !opensBlock(lines[i]))) {
                            q += lines[i].trimStart().removePrefix(">").removePrefix(" "); i++
                        }
                        out += Block.Quote(blocks(q, writing))
                    }
                    bullet.matches(line) -> { val (b, next) = list(lines, i, writing); out += b; i = next }
                    headedByRule(lines, i) -> { val (t, next) = table(lines, i, writing); out += t; i = next }
                    else -> {
                        val p = ArrayList<String>()
                        while (i < lines.size && lines[i].isNotBlank() && (p.isEmpty() || !opensBlock(lines[i]) && !headedByRule(lines, i))) {
                            p += lines[i]; i++
                        }
                        out += Block.Paragraph(paragraph(p, writing))
                    }
                }
            }
        }
        return out
    }

    private fun opensBlock(line: String): Boolean =
        fence.matches(line) || heading.matches(line) || rule.matches(line) || line.trimStart().startsWith(">") || bullet.matches(line)

    private fun paragraph(lines: List<String>, writing: Boolean): List<Span> {
        val out = ArrayList<Span>()
        lines.forEachIndexed { k, l ->
            val hard = l.endsWith("  ") || l.endsWith("\\")
            out += inline(l.trimEnd().removeSuffix("\\").let { if (k > 0) it.trimStart() else it }, writing)
            if (k < lines.size - 1) out += if (hard) Span.Break else Span.Text(" ")
        }
        return merge(out)
    }

    private fun list(lines: List<String>, from: Int, writing: Boolean): Pair<Block.Bullets, Int> {
        val first = bullet.matchEntire(lines[from])!!
        val ordered = first.groupValues[3].isNotEmpty()
        val start = first.groupValues[3].toIntOrNull() ?: 1
        val baseIndent = first.groupValues[1].length
        val items = ArrayList<Block.Bullets.Item>()
        var i = from
        while (i < lines.size) {
            val m = bullet.matchEntire(lines[i]) ?: break
            if (m.groupValues[1].length != baseIndent || (m.groupValues[3].isNotEmpty()) != ordered) break
            val contentIndent = m.groupValues[1].length + m.groupValues[2].length + m.groupValues[4].length.coerceAtLeast(1)
            val body = ArrayList<String>()
            var text = m.groupValues[5]
            var checked: Boolean? = null
            Regex("""^\[([ xX])]\s+(.*)$""").matchEntire(text)?.let { t -> checked = t.groupValues[1] != " "; text = t.groupValues[2] }
            body += text
            i++
            while (i < lines.size) {
                val l = lines[i]
                if (l.isBlank()) {
                    val next = lines.getOrNull(i + 1)
                    if (next != null && indentOf(next) >= contentIndent) { body += ""; i++; continue }
                    break
                }
                val ind = indentOf(l)
                if (ind >= contentIndent.coerceAtMost(baseIndent + 2)) { body += l.drop(minOf(ind, contentIndent)); i++; continue }
                if (bullet.matches(l) || opensBlock(l)) break
                body += l.trim(); i++   // a lazy continuation of the item's paragraph
            }
            items += Block.Bullets.Item(blocks(body, writing), checked)
            if (i < lines.size && lines[i].isBlank()) {
                val next = lines.getOrNull(i + 1)
                if (next != null && bullet.matchEntire(next)?.groupValues?.get(1)?.length == baseIndent) { i++; continue }
                break
            }
        }
        return Block.Bullets(ordered, start, items) to i
    }

    private fun indentOf(l: String): Int = l.takeWhile { it == ' ' || it == '\t' }.sumOf { if (it == '\t') 4L else 1L }.toInt()

    /**
     * A row's cells, as GitHub Flavored Markdown has them ("Tables (extension)"): every bar parts two cells, in code too, unless a
     * backslash stands before it. The backslash belongs to the row and not to the words, so in code as well it is taken away.
     */
    private fun betweenBars(line: String): List<String> {
        val row = line.trim()
        val cells = ArrayList<String>()
        val cell = StringBuilder()
        var k = 0
        while (k < row.length) {
            val c = row[k]
            val next = row.getOrNull(k + 1)
            when {
                c == '\\' && next == '|' -> { cell.append('|'); k += 2 }
                c == '\\' && next == '\\' -> { cell.append("\\\\"); k += 2 }
                // The bars at a row's two ends are its border.
                c == '|' -> { if (k > 0) cells += cell.toString().trim(); cell.clear(); k++ }
                else -> { cell.append(c); k++ }
            }
        }
        if (cell.isNotBlank() || cells.isEmpty()) cells += cell.toString().trim()
        return cells
    }

    /** Headings and the line under them, with as many cells the one as the other: anything else is words with bars in them. */
    private fun headedByRule(lines: List<String>, i: Int): Boolean =
        i + 1 < lines.size && lines[i].contains('|') && delimiter(lines[i + 1])?.size == betweenBars(lines[i]).size

    /**
     * The line under a table's headings: in every cell dashes and nothing else, but for a colon at either end that says where the column stands. It has a
     * bar, also where there is one column: dashes alone are the rule across a page. null: another kind of line.
     */
    private fun delimiter(line: String): List<Align>? {
        if ('|' !in line) return null
        return betweenBars(line).map { c ->
            if (!UnderAHeading.matches(c)) return null
            when {
                c.startsWith(":") && c.endsWith(":") -> Align.Centre
                c.endsWith(":") -> Align.Right
                else -> Align.Left
            }
        }
    }
    private val UnderAHeading = Regex(":?-+:?")

    /**
     * A table goes on until an empty line or until another block begins; a line without any bar is still a row, with one cell.
     * Where the cells of a column stand is what the line under the headings says, and that alone: nothing is guessed from what is in them.
     */
    private fun table(lines: List<String>, from: Int, writing: Boolean): Pair<Block.Table, Int> {
        val header = betweenBars(lines[from])
        val delimited = delimiter(lines[from + 1])!!
        val n = header.size
        val rows = ArrayList<List<String>>()
        var i = from + 2
        while (i < lines.size && lines[i].isNotBlank() && !opensBlock(lines[i])) {
            val r = betweenBars(lines[i])
            rows += (r + List(maxOf(0, n - r.size)) { "" }).take(n)
            i++
        }
        val align = List(n) { delimited.getOrNull(it) ?: Align.Left }
        return Block.Table(header.map { inline(it, writing) }, rows.map { r -> r.map { inline(it, writing) } }, align) to i
    }

    private fun diff(lines: List<String>): List<DiffLine> = lines.map { l ->
        when {
            l.startsWith("@@") || l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") -> DiffLine(DiffLine.Kind.Header, l)
            l.startsWith("+") -> DiffLine(DiffLine.Kind.Added, l)
            l.startsWith("-") -> DiffLine(DiffLine.Kind.Removed, l)
            else -> DiffLine(DiffLine.Kind.Context, l)
        }
    }

    // ---- inline

    fun inline(text: String, writing: Boolean = false): List<Span> = merge(Inline(text, writing).run(0, text.length))

    private fun merge(spans: List<Span>): List<Span> {
        val out = ArrayList<Span>()
        for (s in spans) {
            val last = out.lastOrNull()
            if (s is Span.Text && last is Span.Text) out[out.size - 1] = Span.Text(last.text + s.text)
            else if (!(s is Span.Text && s.text.isEmpty())) out += s
        }
        return out
    }

    private class Inline(val t: String, val writing: Boolean) {
        fun run(from: Int, to: Int): List<Span> {
            val out = ArrayList<Span>()
            val buf = StringBuilder()
            fun flush() { if (buf.isNotEmpty()) { out += Span.Text(buf.toString()); buf.clear() } }
            var i = from
            while (i < to) {
                val c = t[i]
                when {
                    c == '\\' && i + 1 < to && t[i + 1] in "\\`*_{}[]()#+-.!|~<>" -> { buf.append(t[i + 1]); i += 2 }
                    c == '`' -> {
                        val n = run(i, '`', to)
                        val close = find(t.substring(i, i + n), i + n, to)
                        if (close >= 0) {
                            flush(); out += Span.Code(t.substring(i + n, close).let { if (it.length > 2 && it.startsWith(" ") && it.endsWith(" ")) it.substring(1, it.length - 1) else it }); i = close + n
                        } else if (writing && to == t.length) {
                            flush(); out += Span.Code(t.substring(i + n, to)); i = to
                        } else { buf.append(t, i, i + n); i += n }
                    }
                    // A picture's words lead to it, as a link's do: nothing of an address is fetched by itself.
                    c == '!' && i + 1 < to && t[i + 1] == '[' && matching(i + 1, to).let { if (it < 0) writing && to == t.length else it + 1 < to && t[it + 1] == '(' } -> i++
                    c == '[' -> {
                        val close = matching(i, to)
                        if (close >= 0 && close + 1 < to && t[close + 1] == '(') {
                            val there = address(close + 2, to)
                            if (there != null) {
                                val (url, after) = there
                                flush(); out += Span.Link(Md.plain(Md.inline(t.substring(i + 1, close), writing)).ifEmpty { url }, url); i = after
                            } else if (writing && to == t.length) { buf.append(t, i + 1, close); i = to }
                            else { buf.append(c); i++ }
                        } else if (close < 0 && writing && to == t.length) { i++ }   // an unfinished label: its bracket waits
                        else { buf.append(c); i++ }
                    }
                    c == '<' && t.startsWith("http", i + 1) -> {
                        val end = t.indexOf('>', i)
                        if (end in 0 until to) { flush(); val u = t.substring(i + 1, end); out += Span.Link(u, u); i = end + 1 } else { buf.append(c); i++ }
                    }
                    (c == 'h' && (t.startsWith("http://", i) || t.startsWith("https://", i))) && (i == 0 || !t[i - 1].isLetterOrDigit()) -> {
                        val r = Links.findIn(t.substring(i, to)).firstOrNull()
                        if (r != null && r.first == 0) { flush(); val u = t.substring(i, i + r.last + 1); out += Span.Link(u, u); i += r.last + 1 } else { buf.append(c); i++ }
                    }
                    c == '~' && t.startsWith("~~", i) -> i = delimited(i, to, "~~", out, buf, ::flush) { Span.Strike(it) }
                    c == '*' || c == '_' -> {
                        val two = i + 1 < to && t[i + 1] == c
                        val marker = if (two) "$c$c" else "$c"
                        val wordy = c == '_' && i > 0 && t[i - 1].isLetterOrDigit()
                        if (wordy) { buf.append(c); i++ }
                        else i = delimited(i, to, marker, out, buf, ::flush) { if (two) Span.Strong(it) else Span.Emphasis(it) }
                    }
                    else -> { buf.append(c); i++ }
                }
            }
            flush()
            return out
        }

        /**
         * The address in a link's brackets, from [from] on, and where the link ends; null when it doesn't. Brackets within an address belong to it as
         * long as they pair up, and between `<` and `>` anything does; what follows it after a space is a title, and isn't shown.
         */
        private fun address(from: Int, to: Int): Pair<String, Int>? {
            var i = from
            while (i < to && t[i].isWhitespace()) i++
            val url: String
            if (i < to && t[i] == '<') {
                val end = t.indexOf('>', i).takeIf { it in 0 until to } ?: return null
                url = t.substring(i + 1, end); i = end + 1
            } else {
                val start = i; var open = 0
                while (i < to && !t[i].isWhitespace()) {
                    if (t[i] == '\\' && i + 1 < to && t[i + 1] in "()") { i += 2; continue }
                    if (t[i] == '(') open++ else if (t[i] == ')' && open-- == 0) break
                    i++
                }
                url = t.substring(start, i).replace("\\(", "(").replace("\\)", ")")
            }
            while (i < to && t[i].isWhitespace()) i++
            if (i < to && t[i] in "\"'(") {
                val mark = if (t[i] == '(') ')' else t[i]
                i = t.indexOf(mark, i + 1).takeIf { it in 0 until to }?.plus(1) ?: return null
                while (i < to && t[i].isWhitespace()) i++
            }
            return if (i < to && t[i] == ')') url to i + 1 else null
        }

        /** A run of [marker]...[marker]; unclosed: literal when finished, hidden while still being written. */
        private fun delimited(i: Int, to: Int, marker: String, out: MutableList<Span>, buf: StringBuilder, flush: () -> Unit, make: (List<Span>) -> Span): Int {
            val start = i + marker.length
            if (start >= to || t[start].isWhitespace()) {
                if (writing && start >= to && to == t.length) return to
                buf.append(marker); return start
            }
            var j = start
            while (true) {
                val k = t.indexOf(marker, j)
                if (k < 0 || k >= to) break
                val okClose = !t[k - 1].isWhitespace() && (marker[0] != '_' || k + marker.length >= to || !t[k + marker.length].isLetterOrDigit()) &&
                    !(marker.length == 1 && k + 1 < to && t[k + 1] == marker[0])
                if (okClose && k > start) { flush(); out += make(Inline(t, writing).run(start, k)); return k + marker.length }
                j = k + marker.length
            }
            if (writing && to == t.length) return start   // its pair hasn't arrived yet: the marker waits, unseen
            buf.append(marker); return start
        }

        private fun run(i: Int, c: Char, to: Int): Int { var n = 0; while (i + n < to && t[i + n] == c) n++; return n }
        private fun find(marker: String, from: Int, to: Int): Int {
            var k = t.indexOf(marker, from)
            while (k in 0 until to) {
                val after = k + marker.length
                if (after >= t.length || t[after] != '`') return k
                k = t.indexOf(marker, after + 1)
            }
            return -1
        }
        private fun matching(i: Int, to: Int): Int {
            var depth = 0
            var k = i
            while (k < to) {
                when (t[k]) { '\\' -> k++; '[' -> depth++; ']' -> { depth--; if (depth == 0) return k } }
                k++
            }
            return -1
        }
    }
}
