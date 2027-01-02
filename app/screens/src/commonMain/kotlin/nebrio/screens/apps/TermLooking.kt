package nebrio.screens.apps

import nebrio.model.common.Limits
import nebrio.window.TerminalFind
import nebrio.talk.TerminalPicture

/**
 * A person looking at a terminal, for both apps' views: the emulator, what is selected, how far back they look, and what a
 * key does here. The views only draw it and hand it presses and touches, each in its own system's way; [mac] is whose keys
 * copy and paste (⌘ on macOS).
 */
class TermLooking(var mac: Boolean = false) {
    val vt = Vt()
    /** Where a selection began, and where it has got to: nothing is selected until both are there. */
    var anchor: Vt.Cell? = null
    var head: Vt.Cell? = null
    /** Rows looked back from the newest (0: the screen as it is). */
    var back = 0; private set
    /** Columns looked to the end side, where the terminal is wider than its place. */
    var side = 0; private set
    /** How many columns and rows the place has; null: not known yet, as many as the terminal. */
    var room: Pair<Int, Int>? = null
        set(v) { field = v; lookBack(0); lookSide(0) }
    /** The screen last taken whole (a new one starts afresh). */
    private var loaded: List<String>? = null

    /** What is selected, first cell first. */
    val selected: Pair<Vt.Cell, Vt.Cell>? get() {
        val a = anchor ?: return null; val h = head ?: return null
        return if (a <= h) a to h else h to a
    }
    fun isSelected(at: Vt.Cell): Boolean = selected?.let { (a, b) -> at >= a && at <= b } == true
    fun selectedText(): String? = selected?.let { (a, b) -> vt.text(a, b) }?.takeIf { it.isNotEmpty() }
    fun clearSelection() { anchor = null; head = null }
    fun selectWord(at: Vt.Cell) { val (a, b) = vt.word(at); anchor = a; head = b }
    fun selectAll() { anchor = Vt.Cell(0, 0); head = Vt.Cell(vt.allRows - 1, vt.cols - 1) }

    /** Rows drawn: as many as the place has. */
    val rowsShown: Int get() = room?.second ?: vt.rows
    val colsShown: Int get() = room?.first ?: vt.cols
    /** Rows of the screen above the place's top when the terminal is taller than it: the lines written last stay in sight. */
    private val over: Int get() {
        val lastWritten = (0 until vt.rows).lastOrNull { r -> vt.line(r).text.any { it.isNotBlank() } } ?: 0
        return (maxOf(vt.y, lastWritten) + 1 - rowsShown).coerceAtLeast(0)
    }
    /** A program with the whole screen has nothing before it to look back at, only what the place is too small for. */
    private val most: Int get() = over + if (vt.alternate) 0 else vt.history.size

    /** The first row shown, counted as [Vt.row] counts. */
    val firstShown: Int get() = (vt.history.size + over - back).coerceAtLeast(0)

    /** Looks [rows] further back (negative: towards the newest). */
    fun lookBack(rows: Int) { back = (back + rows).coerceIn(0, most) }
    /** Looks [cols] further to the end side (negative: to the start). */
    fun lookSide(cols: Int) { side = (side + cols).coerceIn(0, (vt.cols - colsShown).coerceAtLeast(0)) }
    /** Brings a cell into sight, in the middle of the place when it wasn't. */
    fun lookAt(at: Vt.Cell) {
        if (at.row !in firstShown until firstShown + rowsShown) back = (vt.history.size + over - (at.row - rowsShown / 2)).coerceIn(0, most)
        if (at.col !in side until side + colsShown) { side = 0; lookSide(at.col - colsShown / 2) }
    }

    /** The cell under a point, where a cell is [cw] by [ch]. */
    fun cellAt(x: Float, y: Float, cw: Float, ch: Float): Vt.Cell =
        Vt.Cell(firstShown + (y / ch).toInt().coerceIn(0, rowsShown - 1), (side + (x / cw).toInt()).coerceIn(0, vt.cols - 1))
    /** The row of the screen as it is now at [at], for the program's mouse; null: a line that scrolled off. */
    fun rowOnScreen(at: Vt.Cell): Int? = (at.row - vt.history.size).takeIf { it in 0 until vt.rows }

    /** The core's whole screen: a new one starts afresh (true), after the lines before the first; the same again changes nothing. */
    fun take(p: TerminalPicture): Boolean {
        // Closed or lost: what comes next is another terminal's first screen.
        if (p !is TerminalPicture.Open) { loaded = null; return false }
        if (p.lines === loaded) return false
        val again = loaded != null
        vt.load(p.cols, p.rows, p.lines, p.cursorRow, p.cursorCol, keepOff = again, modes = p.modes)
        if (!again && p.before.isNotEmpty()) vt.earlier(p.before)
        loaded = p.lines; back = 0; side = 0; clearSelection()
        return true
    }

    // ---- finding

    /** What is looked for; empty: nothing. */
    var query = ""; private set
    var matches: List<Match> = emptyList(); private set
    /** The match looked at, of [matches]; -1: none. */
    var match = -1; private set
    /** A match's cells: its row as [Vt.row] counts, and its columns, the last one left out. */
    data class Match(val row: Int, val from: Int, val until: Int)

    /** Looks for [words] in every line there is; the newest match is looked at first. */
    fun find(words: String) { query = words; search(); if (matches.isNotEmpty()) { match = matches.size - 1; lookThere() } }
    /** The next match, or the one before, round. */
    fun findStep(by: Int) { if (matches.isEmpty()) return; match = Math.floorMod(match + by, matches.size); lookThere() }
    /** Found anew after something was written. */
    fun search() {
        val rows = if (query.isEmpty()) emptyList() else (0 until vt.allRows).map { vt.row(it)!! }
        matches = TerminalFind.all(rows.map { it.string() }, query).map { m -> Match(m.line, rows[m.line].column(m.from), rows[m.line].column(m.until - 1) + 1) }
        match = if (matches.isEmpty()) -1 else match.coerceIn(0, matches.size - 1)
    }
    private fun lookThere() { matches.getOrNull(match)?.let { lookAt(Vt.Cell(it.row, it.from)) } }
    /** Whether a cell is in a match (true: the one looked at). */
    fun found(at: Vt.Cell): Boolean? {
        // Asked for every cell drawn, so it is looked up: the matches stand in reading order.
        val i = matches.binarySearch { m -> if (m.row != at.row) m.row.compareTo(at.row) else if (at.col < m.from) 1 else if (at.col >= m.until) -1 else 0 }
        return if (i < 0) null else i == match
    }

    /** Keys sent: the newest is shown again and nothing stays selected. */
    fun send(bytes: String, link: TerminalWire) {
        if (bytes.isEmpty()) return
        link.type(bytes)
        back = 0; clearSelection()
    }

    /** Words pasted in: the core's to clean, to ask about and to send. */
    fun paste(words: String?, link: TerminalWire) {
        if (!words.isNullOrEmpty()) link.paste(words)
        back = 0
    }

    /** What a key does here: sent, or the view's own [copy] and [paste]; false when it isn't the terminal's. */
    fun key(k: KeyPress, link: TerminalWire, copy: () -> Unit, paste: () -> Unit, find: () -> Unit = {}, leave: () -> Unit = {}): Boolean = when (val d = TerminalKeys.of(k, vt.appCursor, mac)) {
        null -> false
        KeyDoes.Copy -> { copy(); true }
        KeyDoes.Paste -> { paste(); true }
        KeyDoes.Find -> { find(); true }
        KeyDoes.Leave -> { leave(); true }
        is KeyDoes.Send -> { send(d.bytes, link); true }
    }

    companion object {
        /**
         * How tall a row is for letters of [size] pixels: what the face of code (Cascadia Mono) gives itself from the highest letter to the lowest
         * tail (1,900 and 480 of its 2,048 units), in whole pixels. Its upright lines and its full block are drawn to reach over just this height, and a
         * computer that fits letters to its pixels cuts them down to it: a row one pixel higher tears a frame apart, a lower one cuts tails.
         */
        fun rowOfText(size: Float): Float = kotlin.math.round(size * (1900 + 480) / 2048)
        /** Whether [letters] hold a line or a block that fills its cell (Unicode's box drawing and block elements): it reaches past the row, and is cut there. */
        fun fillsItsCell(letters: String): Boolean = letters.any { it in '\u2500'..'\u259F' }

        /** The size of a terminal in a view [w] by [h] whose cells are [cw] by [ch], within what a server takes (contract/ts/frames.ts, `terminal.resize`); null while the view has no room. */
        fun fits(w: Int, h: Int, cw: Float, ch: Float): Pair<Int, Int>? =
            if (w <= 0 || h <= 0 || cw <= 0f || ch <= 0f) null
            else (w / cw).toInt().coerceIn(Limits.TERMINAL_COLS_MIN, Limits.TERMINAL_COLS_MAX) to (h / ch).toInt().coerceIn(Limits.TERMINAL_ROWS_MIN, Limits.TERMINAL_ROWS_MAX)
    }
}

/** How a cell is drawn: its words' colour, whether they are faded, and its ground (null: the terminal's own). */
data class CellLook(val words: Int, val faded: Boolean, val ground: Int?) {
    companion object {
        /** From the emulator's numbers and [attr]ibutes, over the view's default [words] and [ground] (all ARGB). */
        fun of(fg: Int, bg: Int, attr: Int, words: Int, ground: Int): CellLook {
            // Bold brightens the first eight colours, as xterm does.
            val f = TermColours.of(if (fg in 0..7 && attr and Vt.Bold != 0) fg + 8 else fg, words)
            val b = if (bg == Vt.Default) null else TermColours.of(bg, ground)
            val faded = attr and Vt.Dim != 0
            return if (attr and Vt.Inverse != 0) CellLook(b ?: ground, faded, f) else CellLook(f, faded, b)
        }
    }
}
