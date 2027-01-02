package nebrio.speaking

import androidx.compose.runtime.Immutable

/** Where the cursor stands in a box's text, or what is selected there. */
@Immutable data class TextPlace(val start: Int, val end: Int) {
    constructor(at: Int) : this(at, at)
    /** The same place in a text of [length] characters, its ends in order. */
    fun within(length: Int): TextPlace = TextPlace(minOf(start, end).coerceIn(0, length), maxOf(start, end).coerceIn(0, length))
}

/**
 * How spoken words stand in a box (DESIGN.md §10.6): at the cursor, in place of what was selected, as one piece that goes as one.
 * Pure: text in, text out.
 */
internal object InTheBox {
    /** [text] with a take's words in it. [start] to [end]: the words themselves, without the blanks set beside them. */
    data class Put(val text: String, val start: Int, val end: Int, val lead: Boolean = false, val trail: Boolean = false)

    /** [words] at [at] in [box], in place of what is selected there; without any the box stays as it is. */
    fun put(box: String, at: TextPlace, words: String): Put {
        val p = at.within(box.length); val w = words.trim()
        if (w.isEmpty()) return Put(box, p.end, p.end)
        val left = box.substring(0, p.start); val right = box.substring(p.end)
        val before = if (left.isNotEmpty() && touches(left.last(), w.first())) " " else ""
        val after = if (right.isNotEmpty() && touches(w.last(), right.first())) " " else ""
        val start = left.length + before.length
        return Put(left + before + w + after + right, start, start + w.length, before.isNotEmpty(), after.isNotEmpty())
    }

    /** Words said one after the other, as one run of words. */
    fun joined(a: String, b: String): String { val x = a.trimEnd(); val y = b.trimStart(); return if (x.isEmpty()) y else if (y.isEmpty()) x else if (touches(x.last(), y.first())) "$x $y" else x + y }

    /** [text] without the piece at [piece], with [replaced] where it was. [lead] and [trail]: a blank was set beside it, and goes too. */
    fun without(text: String, piece: TextPlace, replaced: String, lead: Boolean, trail: Boolean): Put {
        val p = piece.within(text.length)
        val left = text.substring(0, p.start).let { if (lead && it.endsWith(' ')) it.dropLast(1) else it }
        val right = text.substring(p.end).let { if (trail && it.startsWith(' ')) it.drop(1) else it }
        return Put(left + replaced + right, left.length, left.length + replaced.length)
    }

    /** Whether [a] followed at once by [b] would run two words together: not beside a blank, after an opening mark or before a closing one. */
    private fun touches(a: Char, b: Char) = !a.isWhitespace() && !b.isWhitespace() && a !in OPENS && b !in CLOSES

    private const val OPENS = "([{<\u201C\u2018\u201E\u201A\u00AB/@#"
    private const val CLOSES = ")]}>\u201D\u2019\u00BB,.;:!?\u2026"

    /** What the person's change left: the box's text, and where the piece is now; [piece] null: they changed the words themselves. */
    data class Changed(val text: String, val piece: TextPlace?)

    /**
     * [now] is what the person made of [was], where the spoken words stand at [piece]. What was typed into the piece goes behind it, so that
     * it stays whole; whoever changes or takes away words of it has made them their own.
     */
    fun changed(was: String, piece: TextPlace, now: String): Changed {
        val most = minOf(was.length, now.length)
        fun head(upTo: Int): Int { var n = 0; while (n < upTo && was[n] == now[n]) n++; return n }
        fun tail(upTo: Int): Int { var n = 0; while (n < upTo && was[was.length - 1 - n] == now[now.length - 1 - n]) n++; return n }
        // A letter beside one like it can be read as typed at either side of it: taken as outside the piece wherever that is possible.
        val late = head(most)
        val earlyTail = tail(most); val early = head(most - earlyTail); val earlyEnd = was.length - earlyTail
        val by = now.length - was.length
        return when {
            late >= piece.end -> Changed(now, piece)
            earlyEnd <= piece.start -> Changed(now, TextPlace(piece.start + by, piece.end + by))
            early == earlyEnd -> { val typed = now.substring(late, late + by); Changed(was.substring(0, piece.end) + typed + was.substring(piece.end), piece) }
            // Changed at both sides at once: the piece is where it stands whole, if that is one place.
            else -> { val words = was.substring(piece.start, piece.end); val at = if (words.isEmpty()) -1 else now.indexOf(words); Changed(now, if (at >= 0 && now.indexOf(words, at + 1) < 0) TextPlace(at, at + words.length) else null) }
        }
    }
}
