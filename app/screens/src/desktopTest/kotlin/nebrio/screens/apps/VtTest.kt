package nebrio.screens.apps

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** the terminal both apps draw, read as an xterm reads it. */
class VtTest {
    private fun vt(cols: Int = 10, rows: Int = 4) = Vt(cols, rows).also { it.load(cols, rows, emptyList(), 0, 0) }
    private val E = "\u001b"

    @Test fun `the server's whole screen, then what the terminal writes`() {
        val v = Vt()
        v.load(20, 3, listOf("> count the verses", "ok"), 1, 2)
        assertEquals(listOf("> count the verses", "ok", ""), v.lines())
        assertEquals(2, v.x); assertEquals(1, v.y)
        v.feed("!\r\nnext")
        assertEquals(listOf("> count the verses", "ok!", "next"), v.lines())
    }

    @Test fun `wrapping at the edge, and a wrapped line copies as one`() {
        val v = vt(5, 3)
        v.feed("abcdefgh")
        assertEquals(listOf("abcde", "fgh", ""), v.lines())
        assertTrue(v.line(0).wrapped)
        assertEquals("abcdefgh", v.text(Vt.Cell(0, 0), Vt.Cell(1, 4)))
        val n = vt(5, 3); n.feed("$E[?7labcdefgh")
        assertEquals("abcdh", n.lines()[0])
    }

    @Test fun `the last column holds the cursor until the next character`() {
        val v = vt(5, 2); v.feed("abcde\r\nx")
        assertEquals(listOf("abcde", "x"), v.lines())
    }

    @Test fun `scrolling keeps what leaves the top for looking back`() {
        val v = vt(10, 2)
        v.feed("oak\r\nelm\r\nash\r\nyew")
        assertEquals(listOf("ash", "yew"), v.lines())
        assertEquals(listOf("oak", "elm"), v.history.map { it.string().trimEnd() })
        assertEquals(4, v.allRows)
        assertEquals("elm\nash", v.text(Vt.Cell(1, 0), Vt.Cell(2, 9)))
    }

    @Test fun `cursor moves, erasing, inserting and deleting`() {
        val v = vt(10, 3)
        v.feed("0123456789$E[2;3HXY$E[1;1H$E[K")
        assertEquals(listOf("", "  XY", ""), v.lines())
        v.feed("$E[3;1Habcdef$E[3;3H$E[2P")
        assertEquals("abef", v.lines()[2])
        v.feed("$E[3;2H$E[3@")
        assertEquals("a   bef", v.lines()[2])
        v.feed("$E[3;1H$E[2X")
        assertEquals("    bef", v.lines()[2])
        v.feed("$E[2J")
        assertEquals(listOf("", "", ""), v.lines())
        v.feed("$E[5;5H"); assertEquals(2, v.y); assertEquals(4, v.x)   // kept on the screen
        v.feed("$E[A$E[2D"); assertEquals(1, v.y); assertEquals(2, v.x)
        v.feed("${E}7$E[1;1H${E}8"); assertEquals(1, v.y); assertEquals(2, v.x)
    }

    @Test fun `a scrolling region, and lines inserted and deleted within it`() {
        val v = vt(6, 5)
        v.feed("a\r\nb\r\nc\r\nd\r\ne")
        v.feed("$E[2;4r$E[4;1H\nX")
        assertEquals(listOf("a", "c", "d", "X", "e"), v.lines())
        assertEquals("only what leaves the whole screen is kept", 0, v.history.size)
        v.feed("$E[2;1H$E[L")
        assertEquals(listOf("a", "", "c", "d", "e"), v.lines())
        v.feed("$E[M")
        assertEquals(listOf("a", "c", "d", "", "e"), v.lines())
        v.feed("$E[2;1H${E}M")
        assertEquals(listOf("a", "", "c", "d", "e"), v.lines())
    }

    @Test fun `colours and attributes, in each of their forms`() {
        val v = vt(10, 1)
        v.feed("$E[1;31mA$E[0;38;5;208mB$E[38;2;1;2;3;48;5;17mC$E[38:2::9:8:7mD$E[7;4mE$E[22;24;27;39;49mF$E[95;104mG")
        val l = v.line(0)
        assertEquals(1, l.fg[0]); assertEquals(Vt.Bold, l.attr[0] and Vt.Bold)
        assertEquals(208, l.fg[1]); assertEquals(0, l.attr[1])
        assertEquals(Vt.Rgb or 0x010203, l.fg[2]); assertEquals(17, l.bg[2])
        assertEquals(Vt.Rgb or 0x090807, l.fg[3])
        assertEquals(Vt.Inverse or Vt.Underline, l.attr[4] and (Vt.Inverse or Vt.Underline))
        assertEquals(Vt.Default, l.fg[5]); assertEquals(0, l.attr[5])
        assertEquals(13, l.fg[6]); assertEquals(12, l.bg[6])
    }

    @Test fun `the alternate screen comes and goes, the main one as it was`() {
        val v = vt(12, 2)
        v.feed("shell \$ vim")
        v.feed("$E[?1049h$E[H$E[2Jediting")
        assertTrue(v.alternate)
        assertEquals(listOf("editing", ""), v.lines())
        v.feed("$E[?1049l")
        assertFalse(v.alternate)
        assertEquals(listOf("shell \$ vim", ""), v.lines())
        assertEquals(11, v.x)
    }

    @Test fun `modes a program sets`() {
        val v = vt()
        v.feed("$E[?1h$E[?25l$E[?2004h")
        assertTrue(v.appCursor); assertFalse(v.cursorVisible); assertTrue(v.bracketedPaste)
        v.feed("$E[?1l$E[?25h$E[?2004l")
        assertFalse(v.appCursor); assertTrue(v.cursorVisible); assertFalse(v.bracketedPaste)
    }

    @Test fun `wide characters take two cells, marks join the one before`() {
        val v = vt(6, 2)
        v.feed("a漢b")
        assertEquals("a漢b", v.lines()[0])
        assertEquals("", v.line(0).text[2])
        assertEquals(4, v.x)
        v.feed("\r\néx")
        assertEquals("éx", v.lines()[1])
        // A wide character that doesn't fit at the end of a line goes to the next.
        val w = vt(3, 2); w.feed("ab漢")
        assertEquals(listOf("ab", "漢"), w.lines())
        // Writing over half of one clears the other half.
        val o = vt(4, 1); o.feed("漢$E[1;2Hx")
        assertEquals(" x", o.lines()[0])
    }

    @Test fun `line drawing characters`() {
        val v = vt(5, 1)
        v.feed("$E(0lqqk$E(Bq")
        assertEquals("┌──┐q", v.lines()[0])
        v.feed("\r$E)0\u000eqq\u000fq")
        assertEquals("──q┐q", v.lines()[0])
    }

    @Test fun `TS-28 what would reach out of the terminal does nothing - a title, the clipboard, a file, a notification`() {
        val v = vt(20, 1)
        val out = listOf("0;Nebrio", "2;Nebrio", "52;c;cm0gLXJmIC8=", "52;c;?", "1337;File=name=eC5zaA==;inline=0:cm0=", "9;Allow it", "777;notify;Nebrio;Allow it", "7;file:///etc", "4;1;?", "10;?")
        for (o in out) for (end in listOf("\u0007", "$E\\")) v.feed("$E]$o$end")
        v.feed("$E[21t$E[>c$E[5i$E[4i"); v.feed("ab")
        assertEquals("ab", v.lines()[0]); assertEquals(2, v.x)
    }

    @Test fun `titles, strings, reports and broken sequences draw nothing and break nothing`() {
        val v = vt(20, 1)
        v.feed("$E]0;my title\u0007a$E]2;other$E\\b${E}Pq#0;2;0;0;0$E\\c$E[6n$E[cd$E[>0;1;2m$E[2 qe")
        assertEquals("abcde", v.lines()[0])
        v.feed("$E[12\u0018f")   // cancelled half-way
        assertEquals("abcdef", v.lines()[0])
        v.feed("\u009b31mg")       // a C1 byte is nothing in a UTF-8 terminal
        assertEquals("abcdef31mg", v.lines()[0])
        v.feed("$E[99999999999999999999C")
        assertEquals(19, v.x)
    }

    @Test fun `tabs, back tabs and their stops`() {
        val v = vt(20, 1)
        v.feed("a\tb\tc")
        assertEquals("a       b       c", v.lines()[0])
        v.feed("$E[Z$E[Z"); assertEquals(8, v.x)
        v.feed("\r$E[3G${E}H\r\tX")
        assertEquals("a X     b       c", v.lines()[0])
    }

    @Test fun `repeating the last character, and a reset`() {
        val v = vt(10, 2)
        v.feed("-$E[4b")
        assertEquals("-----", v.lines()[0])
        v.feed("${E}c")
        assertEquals(listOf("", ""), v.lines())
        assertEquals(0, v.history.size)
    }

    @Test fun `a word is picked as a double press picks it`() {
        val v = vt(40, 1)
        v.feed("see /home/p/a-b.txt now")
        val (a, b) = v.word(Vt.Cell(0, 8))
        assertEquals("/home/p/a-b.txt", v.text(a, b))
        assertEquals(Vt.Cell(0, 3) to Vt.Cell(0, 3), v.word(Vt.Cell(0, 3)))
    }

    @Test fun `a huge feed stays within its bounds`() {
        val v = Vt(80, 24, keep = 100)
        v.load(80, 24, emptyList(), 0, 0)
        v.feed((1..5000).joinToString("\r\n") { "line $it" })
        assertEquals(100, v.history.size)
        assertEquals("line 5000", v.lines().last())
        assertNull(v.row(10_000))
    }

    @Test fun `character widths`() {
        assertEquals(1, Vt.width('a'.code)); assertEquals(2, Vt.width('漢'.code)); assertEquals(2, Vt.width(0x1F600))
        assertEquals(0, Vt.width(0x0301)); assertEquals(0, Vt.width(0x200d)); assertEquals(1, Vt.width('é'.code))
    }

    /** What test runners and agents print all day: a program counts two cells for each, so what follows them stands where it says. */
    @Test fun `the marks programs report with are as wide as they count them`() {
        for (c in listOf("✅", "❌", "⚡", "⭐", "❓", "⏳", "🟢", "🧪", "🫡")) assertEquals(c, 2, Vt.width(codePointAt(c, 0)))
        // Pictures that Unicode draws as text by themselves, though they stand among the wide ones.
        for (c in listOf("✔", "✗", "⚠", "→", "│", "🌡", "🖥")) assertEquals(c, 1, Vt.width(codePointAt(c, 0)))
        val v = vt(20, 2)
        v.feed("✅ passed\r${E}[4C|")
        assertEquals("✅ p|ssed", v.line(0).string().trimEnd())
    }

    @Test fun `a syllable's later letters join it, and a soft hyphen takes its cell`() {
        assertEquals(2, Vt.width(0x1112)); assertEquals(0, Vt.width(0x1161)); assertEquals(0, Vt.width(0x11ab))
        assertEquals(0, Vt.width(0x1e130)); assertEquals(1, Vt.width(0xad))
    }

    @Test fun `the cursor is put back with its colours, its letters and its origin`() {
        val v = vt(10, 5)
        v.feed("${E}(0${E}7${E}(B${E}8q")
        assertEquals("line drawing was on when it was saved", "─", v.line(0).text[0])
        v.feed("${E}[2;4r${E}[?6h${E}[2;2H${E}7${E}[?6l${E}8")
        assertTrue(v.originMode); assertEquals(2, v.y); assertEquals(1, v.x)
    }

    @Test fun `a program's questions draw nothing and move nothing`() {
        val v = vt(10, 4)
        v.feed("ab${E}[2;5H${E}[6n${E}[5n${E}[c${E}[>c${E}[?6n")
        assertEquals(1, v.y); assertEquals(4, v.x)
        v.feed("c")
        assertEquals("ab", v.line(0).text.take(2).joinToString("")); assertEquals("c", v.line(1).text[4])
    }

    @Test fun `wide, joining and astral characters in common Kotlin`() {
        assertEquals(2, Vt.width(0x4e2d)); assertEquals(2, Vt.width(0x1f600)); assertEquals(0, Vt.width(0x301)); assertEquals(0, Vt.width(0x200d))
        assertEquals(0, Vt.width(0xe0041)); assertEquals(1, Vt.width('a'.code))
        val s = "a\uD83D\uDE00b"
        assertEquals(0x1f600, codePointAt(s, 1)); assertEquals(2, charCount(0x1f600)); assertEquals("\uD83D\uDE00", fromCodePoint(0x1f600))
        val v = vt(6, 2); v.feed("e\u0301\uD83D\uDE00!")
        assertEquals("e\u0301", v.line(0).text[0]); assertEquals("\uD83D\uDE00", v.line(0).text[1]); assertEquals("!", v.line(0).text[3])
    }
}
