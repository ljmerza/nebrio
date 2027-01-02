package nebrio.screens.apps

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.model.common.Limits
import nebrio.talk.TerminalPicture
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What both apps' terminal views share: selecting, looking back, taking a screen, keys, and how a cell is drawn. */
class TermLookingTest {
    private class Link : TerminalWire {
        val typed = mutableListOf<String>()
        override val picture = MutableStateFlow<TerminalPicture>(TerminalPicture.Closed)
        override val output = MutableSharedFlow<String>()
        override fun type(keys: String) { typed += keys }
        override fun resize(cols: Int, rows: Int) = Unit
        val pasted = mutableListOf<String>()
        override fun paste(text: String) { pasted += text }
    }
    private val link = Link()
    private val look = TermLooking()

    @Test fun `a press selects nothing until it is dragged, either way, and a word whole`() {
        look.vt.feed("git status -s")
        look.anchor = Vt.Cell(0, 4)
        assertNull(look.selectedText())
        look.head = Vt.Cell(0, 9)
        assertEquals("status", look.selectedText())
        look.head = Vt.Cell(0, 0)
        assertEquals("git s", look.selectedText(), "dragged back past where it began")
        assertTrue(look.isSelected(Vt.Cell(0, 2))); assertFalse(look.isSelected(Vt.Cell(0, 5)))
        look.selectWord(Vt.Cell(0, 6))
        assertEquals("status", look.selectedText())
        look.selectAll()
        assertTrue(look.selectedText()!!.startsWith("git status -s"))
    }

    @Test fun `looking back stops at the oldest and the newest, and typing returns to the newest`() {
        repeat(look.vt.rows + 5) { look.vt.feed("line $it\r\n") }
        val all = look.vt.history.size
        assertTrue(all > 0)
        look.lookBack(3); assertEquals(3, look.back); assertEquals(all - 3, look.firstShown)
        look.lookBack(10_000); assertEquals(all, look.back)
        look.lookBack(-10_000); assertEquals(0, look.back)
        look.lookBack(2); look.selectWord(Vt.Cell(0, 0))
        assertTrue(look.key(KeyPress(null, 'x'.code), link, {}, {}))
        assertEquals(listOf("x"), link.typed); assertEquals(0, look.back); assertNull(look.selected)
        look.vt.feed("\u001b[?1049h")
        look.lookBack(3); assertEquals(0, look.back, "a program with the whole screen has no history to look at")
    }

    @Test fun `copying, pasting, finding and giving the keys back are the view's, and what is pasted goes through the core`() {
        var copied = 0; var pasted = 0
        look.key(KeyPress(null, 'C'.code, ctrl = true, shift = true), link, { copied++ }, { pasted++ })
        look.key(KeyPress(null, 'V'.code, ctrl = true, shift = true), link, { copied++ }, { pasted++ })
        assertEquals(1 to 1, copied to pasted); assertEquals(emptyList(), link.typed)
        look.paste("a\nb", link); look.paste("", link); look.paste(null, link)
        assertEquals(listOf("a\nb"), link.pasted); assertEquals(emptyList(), link.typed, "never typed past the core's question")
        var found = 0; var left = 0
        assertTrue(look.key(KeyPress(null, 'F'.code, ctrl = true, shift = true), link, {}, {}, { found++ }, { left++ }))
        assertTrue(look.key(KeyPress(null, 'K'.code, ctrl = true, shift = true), link, {}, {}, { found++ }, { left++ }))
        assertEquals(1 to 1, found to left); assertEquals(emptyList(), link.typed)
        look.key(KeyPress(null, 'k'.code, ctrl = true), link, {}, {}); assertEquals(listOf("\u000b"), link.typed, "without Shift it is the program's")
    }

    private fun screen(lines: List<String>, cols: Int = 40, rows: Int = 10, before: List<String> = emptyList(), row: Int = 0) =
        TerminalPicture.Open(cols, rows, lines, row, 0, "", 0, 0, before = before)

    @Test fun `the earlier lines are there to look back at, and stay when the screen comes anew`() {
        val before = (1..30).map { "earlier $it" }
        look.take(screen(listOf("now"), before = before))
        assertEquals(30, look.vt.history.size); assertEquals("earlier 30", look.vt.row(29)!!.string().trimEnd())
        look.vt.feed("\u001b[10;1Hlast\r\nmore")
        assertEquals(31, look.vt.history.size)
        look.take(screen(listOf("anew"), before = before))
        assertEquals(31, look.vt.history.size, "nothing read again, nothing lost"); assertEquals("anew", look.vt.lines()[0])
        look.take(TerminalPicture.Closed); look.take(screen(listOf("another"), before = listOf("one")))
        assertEquals(1, look.vt.history.size, "another terminal's own")
    }

    @Test fun `a program with a screen of its own has nothing before it, and its modes are the drawing's from the first`() {
        val modes = nebrio.window.TerminalModes(cursorKeysApp = true, otherScreen = true, cursorShown = false, takesOnePiece = true)
        look.take(screen(listOf("~ editor ~"), before = emptyList()).copy(modes = modes))
        assertTrue(look.vt.history.isEmpty()); assertTrue(look.vt.appCursor); assertTrue(look.vt.bracketedPaste); assertEquals(false, look.vt.cursorVisible)
        look.vt.feed("\u001b[10;1Hlast\r\nmore\r\nmore"); assertTrue(look.vt.history.isEmpty(), "what leaves an editor's screen isn't kept to look back at")
        look.vt.feed("\u001b[?1049l"); assertTrue(look.vt.lines().none { "editor" in it }, "left again: its screen goes")
    }

    @Test fun `found from the newest up, round, in wide letters too, and brought into sight`() {
        look.take(screen(listOf("日本 Importer ok", "nothing"), before = (1..50).map { if (it == 3) "the importer began" else "line $it" }))
        look.room = 40 to 10
        look.find("importer")
        assertEquals(2, look.matches.size); assertEquals(TermLooking.Match(50, 5, 13), look.matches[1], "counted in cells: a wide letter takes two")
        assertEquals(1, look.match); assertEquals(0, look.back)
        look.findStep(-1); assertEquals(0, look.match); assertTrue(2 in look.firstShown until look.firstShown + 10)
        look.findStep(-1); assertEquals(1, look.match, "round")
        assertEquals(true, look.found(Vt.Cell(50, 5))); assertEquals(false, look.found(Vt.Cell(2, 4))); assertNull(look.found(Vt.Cell(50, 4)))
        look.find("no such"); assertEquals(-1, look.match)
        look.find(""); assertTrue(look.matches.isEmpty())
    }

    @Test fun `a terminal larger than its place shows what was written last, and the rest by looking`() {
        look.take(screen((1..24).map { "row $it" }, cols = 100, rows = 24, row = 23)); look.room = 50 to 10
        assertEquals(14, look.firstShown); assertEquals(10, look.rowsShown)
        look.lookBack(100); assertEquals(0, look.firstShown)
        look.lookSide(1000); assertEquals(50, look.side); assertEquals(Vt.Cell(0, 50), look.cellAt(0f, 0f, 8f, 16f))
        look.room = 200 to 60; assertEquals(0, look.side); assertEquals(0, look.firstShown)
    }

    @Test fun `an address is found under a press, over a line's end too, and one a program wrote apart`() {
        look.take(screen(listOf("see https://example.org/a."), cols = 40))
        assertEquals("https://example.org/a", look.vt.address(Vt.Cell(0, 10))); assertNull(look.vt.address(Vt.Cell(0, 1)))
        look.take(screen(emptyList(), cols = 20)); look.vt.feed("go https://example.org/quite/long there")
        assertEquals("https://example.org/quite/long", look.vt.address(Vt.Cell(1, 2)))
        look.vt.feed("\r\n\u001b]8;;https://example.org/docs\u001b\\the docs\u001b]8;;\u001b\\ end")
        val r = look.vt.y
        assertEquals("https://example.org/docs", look.vt.address(Vt.Cell(r, 4))); assertNull(look.vt.address(Vt.Cell(r, 10)))
        look.vt.feed("\r\n\u001b]8;;file:///etc/passwd\u0007here\u001b]8;;\u0007")
        assertNull(look.vt.address(Vt.Cell(look.vt.y, 1)), "only the web")
    }

    @Test fun `a cell's colours follow its attributes, and a view without room has no size`() {
        val words = 0xfff0e8d8.toInt(); val ground = 0xff05070f.toInt()
        assertEquals(CellLook(words, false, null), CellLook.of(Vt.Default, Vt.Default, 0, words, ground))
        assertEquals(CellLook(TermColours.Ansi[9], false, null), CellLook.of(1, Vt.Default, Vt.Bold, words, ground), "bold brightens")
        assertEquals(CellLook(ground, false, words), CellLook.of(Vt.Default, Vt.Default, Vt.Inverse, words, ground))
        assertEquals(CellLook(TermColours.Ansi[4], true, TermColours.Ansi[2]), CellLook.of(2, 4, Vt.Inverse or Vt.Dim, words, ground))
        assertNull(TermLooking.fits(0, 100, 8f, 16f))
        assertEquals(80 to 24, TermLooking.fits(640, 384, 8f, 16f))
        assertEquals(Limits.TERMINAL_COLS_MIN to Limits.TERMINAL_ROWS_MIN, TermLooking.fits(20, 20, 8f, 16f), "never smaller than the server takes")
        assertEquals(Limits.TERMINAL_COLS_MAX to Limits.TERMINAL_ROWS_MAX, TermLooking.fits(20_000, 20_000, 8f, 16f), "nor larger")
    }
}
