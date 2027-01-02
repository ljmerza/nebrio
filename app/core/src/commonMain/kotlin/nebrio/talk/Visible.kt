package nebrio.talk

/**
 * Shows by its number what would let a command read as another than it is (VS-2): what isn't seen, what turns the reading round, and marks piled up until
 * they cover the letters around. An accent or a vowel sign hides nothing, however it is put together, and stays as it is. The set is that of the server's
 * guard (`server/conversations/src/guard.ts`), through which a [nebrio.model.common.ShortText] has already been. This one is for what the app gets whole:
 * an ask's action, a link's address.
 */
object Visible {
    data class Shown(val text: String, val found: Boolean)

    /**
     * What a program may leave undrawn (Unicode's `Default_Ignorable_Code_Point`: joiners, fillers, tags, every sign of direction) but the sixteen
     * selectors ordinary emoji are written with, and the signs of notes between the lines. By number, since Java has no name for that property.
     */
    private val unseen = listOf(
        0x00AD..0x00AD, 0x034F..0x034F, 0x061C..0x061C, 0x115F..0x1160, 0x17B4..0x17B5, 0x180B..0x180F, 0x200B..0x200F, 0x202A..0x202E, 0x2060..0x206F,
        0x3164..0x3164, 0xFEFF..0xFEFF, 0xFFA0..0xFFA0, 0xFFF0..0xFFFB, 0x1BCA0..0x1BCA3, 0x1D173..0x1D17A, 0xE0000..0xE0FFF,
    )
    /** The marks that go on any letter: the blocks of combining marks. */
    private val general = listOf(0x0300..0x036F, 0x1AB0..0x1AFF, 0x1DC0..0x1DFF, 0x20D0..0x20FF, 0xFE20..0xFE2F)
    /** So many in a row are writing (the server's guard says of which); the next is a pile. */
    private const val MOST_GENERAL = 2
    private const val MOST = 4

    /** Not seen, or turning the reading round, by itself. Tab and line break are for each place to treat. */
    fun hidden(cp: Int): Boolean = when (Character.getType(cp)) {
        Character.CONTROL.toInt() -> cp != '\n'.code && cp != '\t'.code
        // Half of a character: what a byte of a file's name that is no UTF-8 is kept as.
        Character.SURROGATE.toInt() -> true
        else -> unseen.any { cp in it }
    }

    private fun mark(cp: Int): Boolean = when (Character.getType(cp)) {
        Character.NON_SPACING_MARK.toInt(), Character.ENCLOSING_MARK.toInt(), Character.COMBINING_SPACING_MARK.toInt() -> true
        else -> false
    }

    /** Each such character shown as `⟨U+202E⟩`, the one sign there is for it (PROTOCOL.md §11.17); [Shown.found] says whether there were any. */
    fun reveal(text: String): Shown {
        val b = StringBuilder(text.length + 16)
        var found = false
        each(text) { cp, misleads, _ -> if (misleads) { found = true; b.append("⟨U+").append("%04X".format(cp)).append('⟩') } else b.appendCodePoint(cp) }
        return if (found) Shown(b.toString(), true) else Shown(text, false)
    }

    /**
     * A name somebody else gave, on one line and at most [max] characters long: what [reveal] would show by its number is left out here, since a name is
     * only read and nobody has to find out what was in it. Every blank, of whatever width, is one space. A letter is never cut off from its marks.
     */
    fun name(text: String, max: Int): String {
        val b = StringBuilder(minOf(text.length, max * 2))
        var count = 0
        var letter = 0
        var full = false
        each(text) { cp, misleads, isMark ->
            when {
                full -> Unit
                blank(cp) -> if (b.isNotEmpty() && b.last() != ' ') { if (count == max) full = true else { letter = b.length; b.append(' '); count++ } }
                misleads -> Unit
                // The name ends before the letter whose marks don't all fit.
                count == max -> { if (isMark) b.setLength(letter); full = true }
                else -> { if (!isMark) letter = b.length; b.appendCodePoint(cp); count++ }
            }
        }
        return b.trimEnd().toString()
    }

    /** What breaks a line or only leaves room; the Braille cell without a dot is drawn like that too. */
    private fun blank(cp: Int): Boolean = Character.isWhitespace(cp) || Character.isSpaceChar(cp) || cp == 0x0085 || cp == 0x2800

    private inline fun each(text: String, see: (cp: Int, misleads: Boolean, isMark: Boolean) -> Unit) {
        var marks = 0; var generals = 0
        var at = 0
        while (at < text.length) {
            val cp = text.codePointAt(at)
            at += Character.charCount(cp)
            val isMark = mark(cp)
            marks = if (isMark) marks + 1 else 0
            generals = if (general.any { cp in it }) generals + 1 else 0
            see(cp, hidden(cp) || marks > MOST || generals > MOST_GENERAL, isMark)
        }
    }

    /** One line for a label: hidden characters revealed, line breaks as spaces. */
    fun line(text: String): String = reveal(text.replace('\n', ' ').replace('\r', ' ')).text
}
