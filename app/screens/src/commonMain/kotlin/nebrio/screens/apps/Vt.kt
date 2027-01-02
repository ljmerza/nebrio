package nebrio.screens.apps

import nebrio.window.TerminalModes
import nebrio.window.TerminalLinks

/**
 * A terminal's screen, as the computer's own terminal draws it, one for both apps: the whole screen the
 * server sends first ([load]), then what the terminal writes ([feed]), read as an xterm-like terminal reads it: cursor
 * moves, erasing, scrolling regions, inserting and deleting, colours (16, 256 and true colour) and attributes, the
 * alternate screen, line-drawing characters, wide characters, and lines scrolled off kept for looking back.
 *
 * A program that asks the terminal something (where the cursor is, `ESC[6n`; what kind of terminal it is, `ESC[c`) gets no answer from here: the server's
 * own terminal has answered it already, once, however many are looking on (PROTOCOL.md §8). Nothing here is of either app's system.
 */
class Vt(cols: Int = 80, rows: Int = 24, private val keep: Int = KeptRows) {

    class Line(cols: Int) {
        val text: Array<String> = Array(cols) { " " }
        val fg = IntArray(cols) { Default }
        val bg = IntArray(cols) { Default }
        val attr = IntArray(cols)
        /** Where a cell leads, for the links a program writes with their address apart (`ESC ] 8`); null: none on this line. */
        var links: Array<String?>? = null; private set
        fun link(i: Int): String? = links?.getOrNull(i)
        internal fun link(i: Int, to: String?) { if (to == null && links == null) return; (links ?: arrayOfNulls<String>(size).also { links = it })[i] = to }
        /** The line went on into the next one by itself (no line break): copied as one line. */
        var wrapped = false
        val size get() = text.size

        fun clear(from: Int, to: Int, bg: Int) { for (i in from.coerceAtLeast(0) until to.coerceAtMost(size)) { text[i] = " "; fg[i] = Default; this.bg[i] = bg; attr[i] = 0; link(i, null) } }
        /** Cell [from] put at [to] of the same line. */
        internal fun move(from: Int, to: Int) { text[to] = text[from]; fg[to] = fg[from]; bg[to] = bg[from]; attr[to] = attr[from]; link(to, link(from)) }
        fun copyTo(o: Line, from: Int, to: Int, n: Int) { for (k in 0 until n) { o.text[to + k] = text[from + k]; o.fg[to + k] = fg[from + k]; o.bg[to + k] = bg[from + k]; o.attr[to + k] = attr[from + k]; o.link(to + k, link(from + k)) } }
        fun string(): String = text.joinToString("")
        /** Where the character of cell [col] begins in [string] (a cell may hold several chars, or none: the second half of a wide one). */
        fun index(col: Int): Int { var n = 0; for (i in 0 until col.coerceIn(0, size)) n += text[i].length; return n }
        /** The cell that holds char [index] of [string]. */
        fun column(index: Int): Int { var n = 0; for (i in 0 until size) { n += text[i].length; if (index < n) return i }; return size }
    }

    var cols = cols; private set
    var rows = rows; private set
    private var screen = Array(rows) { Line(cols) }
    private var main: Array<Line>? = null
    /** Lines scrolled off the top of the main screen, oldest first. */
    val history = ArrayDeque<Line>()

    var x = 0; private set
    var y = 0; private set
    private var wrapPending = false
    private var fg = Default
    private var bg = Default
    private var attr = 0
    private var top = 0
    private var bottom = rows - 1
    private var saved = Pen()
    private var savedMain = Pen()
    private var tabs = defaultTabs(cols)
    private var g0Graphics = false
    private var g1Graphics = false
    private var shifted = false
    private var lastPrinted: String? = null
    /** The address of the link being written, and what has come of the string that names it. */
    private var link: String? = null
    private val osc = StringBuilder()

    var autowrap = true; private set
    var appCursor = false; private set
    var cursorVisible = true; private set
    var bracketedPaste = false; private set
    var insertMode = false; private set
    var originMode = false; private set
    val alternate: Boolean get() = main != null
    /** Grows with every change, so a view knows when to draw again. */
    var version = 0L; private set

    fun line(row: Int): Line = screen[row]

    /** The lines before the first screen, oldest first: put before what is kept. */
    fun earlier(lines: List<String>) {
        history.clear()
        for (words in lines.takeLast(keep)) {
            // Each cell's characters: what joins goes to the last one written, and a wide one leaves an empty cell behind it.
            val cells = ArrayList<String>()
            var written = -1
            var i = 0
            while (i < words.length) {
                val c = codePointAt(words, i); i += charCount(c)
                val w = width(c)
                if (w == 0) { if (written >= 0) cells[written] += fromCodePoint(c); continue }
                written = cells.size
                cells += fromCodePoint(c)
                if (w == 2) cells += ""
            }
            val line = Line(maxOf(cols, cells.size))
            cells.forEachIndexed { n, t -> line.text[n] = t }
            history.addLast(line)
        }
        version++
    }

    /**
     * The server's whole screen: a fresh start at that size, the cursor where it says. [modes]: what the
     * program in it had switched on by then; on the other screen nothing that scrolls off is kept, as nothing of it can be looked
     * back at. [keepOff]: what scrolled off before stays to look back at.
     */
    fun load(cols: Int, rows: Int, lines: List<String>, cursorRow: Int, cursorCol: Int, keepOff: Boolean = false, modes: TerminalModes = TerminalModes()) {
        this.cols = cols.coerceIn(1, ScreenMost); this.rows = rows.coerceIn(1, ScreenMost)
        screen = Array(this.rows) { Line(this.cols) }
        main = if (modes.otherScreen == true) Array(this.rows) { Line(this.cols) } else null; if (!keepOff) history.clear(); link = null; st = St.Ground
        x = 0; y = 0; fg = Default; bg = Default; attr = 0; wrapPending = false; saved = Pen(); savedMain = Pen()
        top = 0; bottom = this.rows - 1; tabs = defaultTabs(this.cols)
        g0Graphics = false; g1Graphics = false; shifted = false
        autowrap = true; appCursor = modes.cursorKeysApp; cursorVisible = modes.cursorShown; bracketedPaste = modes.takesOnePiece == true; insertMode = false; originMode = false
        for ((r, l) in lines.take(this.rows).withIndex()) {
            x = 0; y = r; wrapPending = false
            var i = 0
            while (i < l.length && !wrapPending) {
                val cp = codePointAt(l, i); i += charCount(cp)
                print(cp, wrap = false)
            }
        }
        y = cursorRow.coerceIn(0, this.rows - 1); x = cursorCol.coerceIn(0, this.cols - 1); wrapPending = false
        version++
    }

    // ---- the parser

    private enum class St { Ground, Esc, EscInter, Csi, Osc, OscEsc, Str, StrEsc }
    private var st = St.Ground
    private val params = StringBuilder()
    private var inter = StringBuilder()
    private var privateMark: Char? = null
    private var escInter = ' '

    fun feed(s: String) {
        var i = 0
        while (i < s.length) {
            val cp = codePointAt(s, i); i += charCount(cp)
            step(cp)
        }
        version++
    }

    private fun step(c: Int) {
        // CAN and SUB end any sequence; ESC starts a new one anywhere but in a string's own ESC \.
        if (c == 0x18 || c == 0x1a) { st = St.Ground; return }
        when (st) {
            St.Ground -> ground(c)
            St.Esc -> esc(c)
            St.EscInter -> { designate(escInter, c); st = St.Ground }
            St.Csi -> csiChar(c)
            St.Osc -> when (c) { 0x07 -> oscEnd(); 0x1b -> st = St.OscEsc; else -> if (osc.length < OscMost) osc.append(fromCodePoint(c)) }
            St.OscEsc -> if (c == '\\'.code) oscEnd() else st = St.Osc
            St.Str -> if (c == 0x1b) st = St.StrEsc
            St.StrEsc -> st = if (c == '\\'.code) St.Ground else St.Str
        }
    }

    private fun ground(c: Int) {
        when (c) {
            0x1b -> { st = St.Esc }
            0x07, 0x00, 0x7f -> Unit
            0x08 -> { if (x > 0) x--; wrapPending = false }
            0x09 -> tab(1)
            0x0a, 0x0b, 0x0c -> lineFeed()
            0x0d -> { x = 0; wrapPending = false }
            0x0e -> shifted = true
            0x0f -> shifted = false
            in 0x01..0x1f, in 0x80..0x9f -> Unit
            else -> print(c, wrap = autowrap)
        }
    }

    private fun esc(c: Int) {
        st = St.Ground
        when (c.toChar()) {
            '[' -> { st = St.Csi; params.setLength(0); inter = StringBuilder(); privateMark = null }
            ']' -> { osc.setLength(0); st = St.Osc }
            'P', 'X', '^', '_' -> st = St.Str
            '(', ')', '*', '+', '#', '%', ' ' -> { escInter = c.toChar(); st = St.EscInter }
            '7' -> saveCursor()
            '8' -> restoreCursor()
            'D' -> lineFeed()
            'E' -> { x = 0; lineFeed() }
            'M' -> reverseIndex()
            'H' -> if (x < cols) tabs[x] = true
            'c' -> load(cols, rows, emptyList(), 0, 0)
            else -> Unit   // keypad modes and the rest change nothing drawn
        }
    }

    /** Of the strings for the terminal itself only a link's address changes what is drawn; titles, the clipboard and the rest do nothing here (TS-28). */
    private fun oscEnd() {
        st = St.Ground
        val s = osc.toString(); osc.setLength(0)
        if (s.startsWith("8;")) link = s.removePrefix("8;").substringAfter(';', "").takeIf(TerminalLinks::web)
    }

    private fun designate(set: Char, c: Int) {
        val graphics = c == '0'.code
        when (set) { '(' -> g0Graphics = graphics; ')' -> g1Graphics = graphics; else -> Unit }
    }

    private fun csiChar(c: Int) {
        when {
            c in '0'.code..'9'.code || c == ';'.code || c == ':'.code -> params.append(c.toChar())
            c == '?'.code || c == '>'.code || c == '='.code || c == '<'.code -> if (params.isEmpty()) privateMark = c.toChar()
            c in 0x20..0x2f -> inter.append(c.toChar())
            c in 0x40..0x7e -> { st = St.Ground; csi(c.toChar()) }
            c == 0x1b -> st = St.Esc
            else -> Unit
        }
    }

    /** Parameters: each a list (its `:` parts); an empty one is null. */
    private fun parsed(): List<List<Int?>> = if (params.isEmpty()) emptyList() else params.split(';').map { p -> p.split(':').map { d -> d.toIntOrNull()?.coerceAtMost(100_000) ?: if (d.isNotEmpty()) 100_000 else null } }
    private fun p(ps: List<List<Int?>>, i: Int, def: Int): Int = ps.getOrNull(i)?.firstOrNull()?.takeIf { it != 0 } ?: def

    private fun csi(f: Char) {
        val ps = parsed()
        val n = p(ps, 0, 1)
        if (inter.isNotEmpty()) return  // cursor style and the like: nothing drawn changes
        if (privateMark == '?') { if (f == 'h' || f == 'l') privateModes(ps, f == 'h'); return }
        if (privateMark != null) return
        when (f) {
            'A' -> { y = maxOf(if (y >= top) top else 0, y - n); wrapPending = false }
            'B' -> { y = minOf(if (y <= bottom) bottom else rows - 1, y + n); wrapPending = false }
            'C', 'a' -> { x = minOf(cols - 1, x + n); wrapPending = false }
            'D' -> { x = maxOf(0, minOf(x, cols - 1) - n); wrapPending = false }
            'E' -> { x = 0; y = minOf(if (y <= bottom) bottom else rows - 1, y + n); wrapPending = false }
            'F' -> { x = 0; y = maxOf(if (y >= top) top else 0, y - n); wrapPending = false }
            'G', '`' -> { x = (n - 1).coerceIn(0, cols - 1); wrapPending = false }
            'H', 'f' -> moveTo(p(ps, 0, 1) - 1, p(ps, 1, 1) - 1)
            'd' -> moveTo(n - 1, x)
            'e' -> moveTo((if (originMode) y - top else y) + n, x)
            'J' -> eraseDisplay(ps.getOrNull(0)?.firstOrNull() ?: 0)
            'K' -> eraseLine(ps.getOrNull(0)?.firstOrNull() ?: 0)
            'X' -> screen[y].clear(x, x + n, bg)
            '@' -> insertChars(n)
            'P' -> deleteChars(n)
            'L' -> if (y in top..bottom) { scrollDown(n, y); x = 0 }
            'M' -> if (y in top..bottom) { scrollUp(n, y, keepOff = false); x = 0 }
            'S' -> scrollUp(n, top, keepOff = top == 0)
            'T' -> if (ps.size <= 1) scrollDown(n, top)
            'r' -> {
                val t = p(ps, 0, 1) - 1; val b = p(ps, 1, rows) - 1
                if (t < b && b < rows) { top = t; bottom = b; moveTo(0, 0) }
            }
            's' -> if (ps.isEmpty()) saveCursor()
            'u' -> restoreCursor()
            'm' -> sgr(ps)
            'h', 'l' -> for (m in ps) when (m.firstOrNull()) { 4 -> insertMode = f == 'h' }
            'I' -> tab(n)
            'Z' -> repeat(n) { x = (x - 1 downTo 0).firstOrNull { tabs[it] } ?: 0 }
            'g' -> when (ps.getOrNull(0)?.firstOrNull() ?: 0) { 0 -> if (x < cols) tabs[x] = false; 3 -> tabs.fill(false) }
            'b' -> lastPrinted?.let { l -> repeat(minOf(n, 10_000)) { print(codePointAt(l, 0), autowrap) } }
            else -> Unit  // window operations and questions: nothing drawn changes
        }
    }

    private fun privateModes(ps: List<List<Int?>>, on: Boolean) {
        for (m in ps) when (m.firstOrNull()) {
            1 -> appCursor = on
            6 -> { originMode = on; moveTo(0, 0) }
            7 -> autowrap = on
            25 -> cursorVisible = on
            47, 1047 -> alternateScreen(on, saveCursor = false)
            1049 -> alternateScreen(on, saveCursor = true)
            2004 -> bracketedPaste = on
        }
    }

    private fun alternateScreen(on: Boolean, saveCursor: Boolean) {
        if (on == alternate) return
        if (on) {
            if (saveCursor) { saveCursor(); savedMain = saved }
            main = screen
            screen = Array(rows) { Line(cols) }
        } else {
            screen = main!!; main = null
            if (saveCursor) { saved = savedMain; restoreCursor() }
        }
        wrapPending = false
    }

    private fun sgr(ps: List<List<Int?>>) {
        if (ps.isEmpty()) { fg = Default; bg = Default; attr = 0; return }
        var i = 0
        while (i < ps.size) {
            val m = ps[i]
            when (val v = m.firstOrNull() ?: 0) {
                0 -> { fg = Default; bg = Default; attr = 0 }
                1 -> attr = attr or Bold
                2 -> attr = attr or Dim
                3 -> attr = attr or Italic
                4 -> attr = if (m.getOrNull(1) == 0) attr and Underline.inv() else attr or Underline
                7 -> attr = attr or Inverse
                8 -> attr = attr or Hidden
                9 -> attr = attr or Strike
                21 -> attr = attr or Underline
                22 -> attr = attr and (Bold or Dim).inv()
                23 -> attr = attr and Italic.inv()
                24 -> attr = attr and Underline.inv()
                27 -> attr = attr and Inverse.inv()
                28 -> attr = attr and Hidden.inv()
                29 -> attr = attr and Strike.inv()
                in 30..37 -> fg = v - 30
                39 -> fg = Default
                in 40..47 -> bg = v - 40
                49 -> bg = Default
                in 90..97 -> fg = v - 90 + 8
                in 100..107 -> bg = v - 100 + 8
                // In a `:` list of its own (38:5:n, 38:2::r:g:b), or over the parameters that follow it (38;5;n, 38;2;r;g;b).
                38, 48 -> {
                    val list = m.size > 1
                    val rest = if (list) m.drop(1) else ps.drop(i + 1).map { it.firstOrNull() }
                    extended(rest, list)?.let { if (v == 38) fg = it else bg = it }
                    if (!list) i += when (rest.firstOrNull()) { 5 -> 2; 2 -> 4; else -> 0 }
                }
                else -> Unit
            }
            i++
        }
    }

    /** One of the 256 (`5`), or red, green and blue (`2`): in a `:` list the number of a colour space may stand before them. Null: none that can be read. */
    private fun extended(rest: List<Int?>, list: Boolean): Int? = when (rest.firstOrNull()) {
        5 -> rest.getOrNull(1)?.takeIf { it in 0..255 }
        2 -> {
            val first = if (list && rest.size >= 5) 2 else 1
            (first..first + 2).fold(0) { rgb, k -> (rgb shl 8) or (rest.getOrNull(k) ?: 0).coerceIn(0, 255) } or Rgb
        }
        else -> null
    }

    // ---- what the parser does

    private fun print(c0: Int, wrap: Boolean) {
        val c = if ((if (shifted) g1Graphics else g0Graphics) && c0 in 0x5f..0x7e) LineDrawing[c0 - 0x5f].code else c0
        val w = width(c)
        val s = fromCodePoint(c)
        if (w == 0) {
            // A combining mark joins the cell before it.
            val px = if (wrapPending) x else x - 1
            if (px >= 0) { val l = screen[y]; var k = px; if (l.text[k].isEmpty() && k > 0) k--; l.text[k] = l.text[k] + s }
            return
        }
        if (wrapPending) {
            // Without wrapping, the last column is written over (as xterm does).
            if (wrap) { screen[y].wrapped = true; x = 0; lineFeed() }
            wrapPending = false
        }
        if (w == 2 && x == cols - 1) {
            if (!wrap) return
            screen[y].clear(x, x + 1, bg); screen[y].wrapped = true; x = 0; lineFeed()
        }
        val l = screen[y]
        if (insertMode) shiftRight(l, x, w)
        unsplit(l, x); if (w == 2) unsplit(l, x + 1)
        set(l, x, s)
        if (w == 2 && x + 1 < cols) set(l, x + 1, "")
        lastPrinted = s
        x += w
        if (x >= cols) { x = cols - 1; wrapPending = true }
    }

    private fun set(l: Line, i: Int, s: String) { l.text[i] = s; l.fg[i] = fg; l.bg[i] = bg; l.attr[i] = attr; l.link(i, link) }

    /** Writing over half of a wide character clears its other half. */
    private fun unsplit(l: Line, i: Int) {
        if (i >= cols) return
        if (l.text[i].isEmpty() && i > 0) l.clear(i - 1, i, l.bg[i - 1])
        if (i + 1 < cols && l.text[i + 1].isEmpty() && l.text[i].isNotEmpty()) l.clear(i + 1, i + 2, l.bg[i + 1])
    }

    private fun shiftRight(l: Line, at: Int, n: Int) {
        for (i in cols - 1 downTo at + n) l.move(i - n, i)
    }

    private fun moveTo(row: Int, col: Int) {
        val r = if (originMode) (row + top).coerceIn(top, bottom) else row.coerceIn(0, rows - 1)
        y = r; x = col.coerceIn(0, cols - 1); wrapPending = false
    }

    private fun lineFeed() {
        wrapPending = false
        if (y == bottom) scrollUp(1, top, keepOff = top == 0) else if (y < rows - 1) y++
    }

    private fun reverseIndex() { wrapPending = false; if (y == top) scrollDown(1, top) else if (y > 0) y-- }

    private fun tab(n: Int) { repeat(n) { x = (x + 1 until cols).firstOrNull { tabs[it] } ?: (cols - 1) }; wrapPending = false }

    /** Lines [from]..bottom move up [n]; those leaving the top of the main screen are kept for looking back. */
    private fun scrollUp(n: Int, from: Int, keepOff: Boolean) {
        val k = n.coerceIn(0, bottom - from + 1)
        repeat(k) {
            val gone = screen[from]
            for (r in from until bottom) screen[r] = screen[r + 1]
            screen[bottom] = Line(cols).also { it.clear(0, cols, bg) }
            if (keepOff && !alternate) { history.addLast(gone); while (history.size > keep) history.removeFirst() }
        }
    }

    private fun scrollDown(n: Int, from: Int) {
        val k = n.coerceIn(0, bottom - from + 1)
        repeat(k) {
            for (r in bottom downTo from + 1) screen[r] = screen[r - 1]
            screen[from] = Line(cols).also { it.clear(0, cols, bg) }
        }
    }

    private fun eraseDisplay(m: Int) {
        when (m) {
            0 -> { screen[y].clear(x, cols, bg); for (r in y + 1 until rows) screen[r].clear(0, cols, bg) }
            1 -> { screen[y].clear(0, x + 1, bg); for (r in 0 until y) screen[r].clear(0, cols, bg) }
            2 -> for (r in 0 until rows) { screen[r].clear(0, cols, bg); screen[r].wrapped = false }
            3 -> { for (r in 0 until rows) screen[r].clear(0, cols, bg); history.clear() }
        }
    }

    private fun eraseLine(m: Int) {
        when (m) {
            0 -> { screen[y].clear(x, cols, bg); screen[y].wrapped = false }
            1 -> screen[y].clear(0, x + 1, bg)
            2 -> { screen[y].clear(0, cols, bg); screen[y].wrapped = false }
        }
    }

    private fun insertChars(n: Int) {
        val l = screen[y]; val k = minOf(n, cols - x)
        shiftRight(l, x, k); l.clear(x, x + k, bg)
    }

    private fun deleteChars(n: Int) {
        val l = screen[y]; val k = minOf(n, cols - x)
        for (i in x until cols - k) l.move(i + k, i)
        l.clear(cols - k, cols, bg)
    }

    /** What DECSC keeps (the VT510's manual): where the cursor is, how it writes, with which letters, and from where rows are counted. */
    private data class Pen(val x: Int = 0, val y: Int = 0, val fg: Int = Default, val bg: Int = Default, val attr: Int = 0,
        val g0Graphics: Boolean = false, val g1Graphics: Boolean = false, val shifted: Boolean = false, val originMode: Boolean = false)

    private fun saveCursor() { saved = Pen(x, y, fg, bg, attr, g0Graphics, g1Graphics, shifted, originMode) }

    private fun restoreCursor() {
        val p = saved
        x = p.x.coerceIn(0, cols - 1); y = p.y.coerceIn(0, rows - 1); wrapPending = false
        fg = p.fg; bg = p.bg; attr = p.attr
        g0Graphics = p.g0Graphics; g1Graphics = p.g1Graphics; shifted = p.shifted
        originMode = p.originMode
    }

    // ---- reading

    /** The screen's text, line by line, without the spaces at their ends. */
    fun lines(): List<String> = (0 until rows).map { screen[it].string().trimEnd() }

    /** Row [r] counted from the oldest line kept (history first, then the screen). */
    fun row(r: Int): Line? = if (r < history.size) history.elementAtOrNull(r) else screen.getOrNull(r - history.size)
    val allRows: Int get() = history.size + rows

    /** The text between two cells (rows counted as in [row]), inclusive, in reading order: as copied. */
    fun text(start: Cell, end: Cell): String {
        val (a, b) = if (start <= end) Pair(start, end) else Pair(end, start)
        val out = StringBuilder()
        for (r in a.row..b.row) {
            val l = row(r) ?: continue
            val start = if (r == a.row) a.col else 0
            val end = if (r == b.row) b.col else l.size - 1
            val part = (start.coerceAtLeast(0)..end.coerceAtMost(l.size - 1)).joinToString("") { l.text[it] }
            out.append(if (l.wrapped && r != b.row) part else part.trimEnd())
            if (r != b.row && !l.wrapped) out.append('\n')
        }
        return out.toString()
    }

    /** The web address at a cell: one the program wrote with its words, or one that can be read there, also over a line's end. Null: none. */
    fun address(at: Cell): String? {
        val l = row(at.row) ?: return null
        l.link(at.col)?.let { return it }
        // As many rows either way as the longest address takes at this width.
        val reach = AddressMost / cols + 1
        var from = at.row
        while (from > maxOf(0, at.row - reach) && row(from - 1)?.wrapped == true) from--
        var to = at.row
        while (to < minOf(allRows - 1, at.row + reach) && row(to)?.wrapped == true) to++
        val before = (from until at.row).sumOf { row(it)!!.string().length }
        return TerminalLinks.at((from..to).joinToString("") { row(it)!!.string() }, before + l.index(at.col))
    }

    /** The word under a cell (letters, digits and the characters of paths and addresses), as a double press picks it. */
    fun word(at: Cell): Pair<Cell, Cell> {
        val l = row(at.row) ?: return at to at
        fun part(i: Int) = l.text.getOrNull(i)?.let { t -> t.isNotEmpty() && t.isNotBlank() && t.all { it.isLetterOrDigit() || it in "-_./~:@%+=?&#" } } == true
        if (!part(at.col)) return at to at
        var s = at.col; while (s > 0 && part(s - 1)) s--
        var e = at.col; while (e < l.size - 1 && part(e + 1)) e++
        return Cell(at.row, s) to Cell(at.row, e)
    }

    data class Cell(val row: Int, val col: Int) : Comparable<Cell> {
        override fun compareTo(other: Cell) = compareValuesBy(this, other, { it.row }, { it.col })
    }

    companion object {
        /** Rows kept to look back at: a long test run or build. At a terminal's usual width some 20 MB, which a phone has to spare for the one it shows. */
        const val KeptRows = 6_000
        /** Columns or rows of a screen at most (contract/ts/frames.ts, `screen`): a terminal somebody else opened may be larger than any an app asks for. */
        const val ScreenMost = 1_000
        /** The longest address that is taken for one ([TerminalLinks.web]). */
        private const val AddressMost = 2_000
        /** Of a string for the terminal itself only a link's address is of use, and before it stands at most its name (`8;id=…;`). */
        private const val OscMost = AddressMost + 200

        const val Default = -1
        /** A true colour: this bit, then 0xRRGGBB. */
        const val Rgb = 1 shl 24
        const val Bold = 1; const val Dim = 2; const val Italic = 4; const val Underline = 8; const val Inverse = 16; const val Hidden = 32; const val Strike = 64

        /** DEC's line-drawing set, for 0x5f..0x7e. */
        private const val LineDrawing = " ◆▒␉␌␍␊°±␤␋┘┐┌└┼⎺⎻─⎼⎽├┤┴┬│≤≥π≠£·"

        private fun defaultTabs(cols: Int) = BooleanArray(cols) { it > 0 && it % 8 == 0 }

        /** Cells a character takes ([cellsOf]). */
        fun width(c: Int): Int = cellsOf(c)
    }
}
