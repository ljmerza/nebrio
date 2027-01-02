package nebrio.phone

import nebrio.screens.apps.KeyPress
import nebrio.screens.apps.TermColours
import nebrio.screens.apps.TerminalWire
import nebrio.screens.apps.Vt
import android.content.ClipboardManager
import android.graphics.Typeface
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.screens.apps.KeyPress.Named
import nebrio.talk.TerminalPicture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The terminal's cells, its size, keys and composed letters from the keyboard, selecting and copying. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
@org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
class TerminalTest {
    private class Link : TerminalWire {
        override val picture = MutableStateFlow<TerminalPicture>(TerminalPicture.Opening)
        override val output = MutableSharedFlow<String>()
        val typed = mutableListOf<String>()
        val sizes = mutableListOf<Pair<Int, Int>>()
        override fun type(keys: String) { typed += keys }
        override fun resize(cols: Int, rows: Int) { sizes += cols to rows }
        val pasted = mutableListOf<String>()
        override fun paste(text: String) { pasted += text }
        val opened = mutableListOf<String>()
        override fun link(address: String): Boolean { opened += address; return true }
        var modes = nebrio.window.TerminalModes()
        val mice = mutableListOf<String>()
        override fun mouse(does: nebrio.window.MouseDoes, button: nebrio.window.MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean, ctrl: Boolean): Boolean =
            nebrio.window.TerminalMice.bytes(modes, does, button, col, row, shift, alt, ctrl)?.also { mice += it } != null
    }

    private val link = Link()
    private val clipboard = PhoneClipboard(Kit.context)
    private val sight = nebrio.screens.TermSight(link)
    private val view = TerminalCanvasView(Kit.context, sight, clipboard, Typeface.MONOSPACE to Typeface.DEFAULT_BOLD)

    private fun open(lines: List<String>, row: Int = 0, col: Int = 0) =
        view.take(TerminalPicture.Open(40, 6, lines, row, col, "phone", 0, 0))

    @Test fun `the server's screen, then what the terminal writes, with colours kept`() {
        open(listOf("$ make", "ok"), 1, 2)
        assertEquals(listOf("$ make", "ok", "", "", "", ""), view.vt.lines())
        view.feed("\r\n\u001b[31mfailed\u001b[0m")
        assertEquals("failed", view.vt.lines()[2])
        assertEquals(1, view.vt.line(2).fg[0])
        assertEquals(TermColours.Ansi[1], TermColours.of(1, 0))
        assertEquals(0xff123456.toInt(), TermColours.of(Vt.Rgb or 0x123456, 0))
        assertTrue(view.contentDescription.toString().contains("failed"))
        // The same screen again changes nothing; drawing doesn't fail.
        view.measure(800, 400); view.layout(0, 0, 800, 400)
        view.draw(android.graphics.Canvas(android.graphics.Bitmap.createBitmap(800, 400, android.graphics.Bitmap.Config.ARGB_8888)))
    }

    @Test fun `sized to the space it has, told once per change, within the core's limits`() {
        view.tellSize(800, 400)
        val (cols, rows) = link.sizes.single()
        assertEquals((800 / view.cellSpan).toInt().coerceIn(nebrio.model.common.Limits.TERMINAL_COLS_MIN, nebrio.model.common.Limits.TERMINAL_COLS_MAX), cols)
        assertEquals((400 / view.cellHeight).toInt().coerceIn(nebrio.model.common.Limits.TERMINAL_ROWS_MIN, nebrio.model.common.Limits.TERMINAL_ROWS_MAX), rows)
        view.tellSize(800, 400)
        assertEquals(1, link.sizes.size)
        view.tellSize(1, 1)
        assertEquals(nebrio.model.common.Limits.TERMINAL_COLS_MIN to nebrio.model.common.Limits.TERMINAL_ROWS_MIN, link.sizes.last())
    }

    @Test fun `the on-screen keyboard, committed text sent, composed letters sent once when finished`() {
        open(listOf(""))
        val info = EditorInfo()
        val ic = view.onCreateInputConnection(info)
        assertTrue("no suggestions", info.inputType and android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS != 0)
        assertTrue("no learning", info.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0)
        ic.commitText("ls -la\n", 1)
        assertEquals("ls -la\r", link.typed.last())
        ic.setComposingText("e", 1)
        ic.setComposingText("é", 1)
        assertEquals("é", view.composing)
        assertEquals(1, link.typed.size)
        ic.finishComposingText()
        assertEquals("é", link.typed.last())
        // What is still being composed isn't in the text yet: deleting around it leaves it alone, and the word put in takes its place.
        ic.setComposingText("ab", 1)
        ic.deleteSurroundingText(1, 0)
        assertEquals("the é goes", "\u007f", link.typed.last())
        assertEquals("ab", view.composing)
        ic.commitText("a", 1)
        assertEquals("a", link.typed.last())
        ic.deleteSurroundingText(2, 0)
        assertEquals(listOf("\u007f", "\u007f"), link.typed.takeLast(2))
        ic.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
        assertEquals("\r", link.typed.last())
    }

    private fun press(code: Int, meta: Int = 0) = view.key(KeyEvent(0, 0, KeyEvent.ACTION_DOWN, code, 0, meta))

    @Test fun `a keyboard's keys as an xterm sends them`() {
        open(listOf(""))
        press(KeyEvent.KEYCODE_C, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        assertEquals("\u0003", link.typed.last())
        press(KeyEvent.KEYCODE_DPAD_UP)
        assertEquals("\u001b[A", link.typed.last())
        view.feed("\u001b[?1h")   // the program asks for application cursor keys
        press(KeyEvent.KEYCODE_DPAD_UP)
        assertEquals("\u001bOA", link.typed.last())
        press(KeyEvent.KEYCODE_TAB, KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        assertEquals("\u001b[Z", link.typed.last())
        press(KeyEvent.KEYCODE_ESCAPE)
        assertEquals("\u001b", link.typed.last())
        press(KeyEvent.KEYCODE_F5)
        assertEquals("\u001b[15~", link.typed.last())
        press(KeyEvent.KEYCODE_DEL)
        assertEquals("\u007f", link.typed.last())
        press(KeyEvent.KEYCODE_B, KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON)
        assertEquals("\u001bb", link.typed.last())
        // The system's own keys aren't the terminal's.
        val before = link.typed.size
        assertTrue(!press(KeyEvent.KEYCODE_VOLUME_UP))
        assertEquals(before, link.typed.size)
        assertEquals(KeyPress(Named.F1), TerminalCanvasView.pressOf(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_F1)))
    }

    @Test fun `selected words are copied marked sensitive, and pasted as the program asked`() {
        open(listOf("export CHOIR_PITCH=442", "next"))
        view.look.selectWord(Vt.Cell(0, 0))
        assertEquals("export", view.look.selectedText())
        view.look.head = Vt.Cell(0, 21)
        assertEquals("export CHOIR_PITCH=442", view.look.selectedText())
        view.copySelection()
        val cm = Kit.context.getSystemService(ClipboardManager::class.java)
        assertEquals("export CHOIR_PITCH=442", cm.primaryClip!!.getItemAt(0).text)
        assertTrue(cm.primaryClip!!.description.extras!!.getBoolean(PhoneClipboard.ExtraIsSensitive))
        assertNull("the selection goes once copied", view.look.selected)
        // Ctrl+Shift+V pastes.
        clipboard.copy("echo hi\n", sensitive = false)
        press(KeyEvent.KEYCODE_V, KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
        assertEquals("the core cleans, asks and sends it", listOf("echo hi\n"), link.pasted)
        assertTrue(link.typed.isEmpty())
    }

    /** The computer's own screen answers them, once, however many look on. */
    @Test fun `a program's questions to its terminal get no answer from here, watched or typed into`() {
        open(listOf("ab"), row = 0, col = 2)
        val activity = org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
        activity.setContentView(view)
        assertTrue(view.requestFocus())
        view.feed("\u001b[6n\u001b[c")
        assertTrue(link.typed.isEmpty() && link.pasted.isEmpty())
        assertEquals("and they aren't drawn", "ab", view.look.vt.lines()[0])
    }

    private fun touch(vararg at: Pair<Float, Float>, gap: Long = 20) {
        val t0 = android.os.SystemClock.uptimeMillis()
        at.forEachIndexed { i, (x, y) ->
            val what = when (i) { 0 -> android.view.MotionEvent.ACTION_DOWN; at.size - 1 -> android.view.MotionEvent.ACTION_UP; else -> android.view.MotionEvent.ACTION_MOVE }
            view.dispatchTouchEvent(android.view.MotionEvent.obtain(t0, t0 + i * gap, what, x, y, 0))
        }
    }
    private fun placed(w: Int = 800, h: Int = 400) { view.measure(android.view.View.MeasureSpec.makeMeasureSpec(w, android.view.View.MeasureSpec.EXACTLY), android.view.View.MeasureSpec.makeMeasureSpec(h, android.view.View.MeasureSpec.EXACTLY)); view.layout(0, 0, w, h) }

    @Test fun `several lines from the keyboard's own clipboard are pasted, so the core asks`() {
        open(listOf("")); val ic = view.onCreateInputConnection(EditorInfo())
        ic.commitText("cd /tmp\nrm x\n", 1)
        assertEquals(listOf("cd /tmp\nrm x\n"), link.pasted); assertTrue(link.typed.isEmpty())
    }

    @Test fun `an address is asked about when pressed, elsewhere the keyboard comes`() {
        placed(); open(listOf("see https://example.org/x now"))
        touch(view.cellSpan * 8.5f to view.cellHeight * 0.5f, view.cellSpan * 8.5f to view.cellHeight * 0.5f)
        assertEquals(listOf("https://example.org/x"), link.opened)
        touch(view.cellSpan * 1.5f to view.cellHeight * 0.5f, view.cellSpan * 1.5f to view.cellHeight * 0.5f)
        assertEquals(1, link.opened.size)
    }

    @Test fun `a drag looks back and sideways, or turns the wheel of a program that asked for the mouse`() {
        placed(300, 200)
        view.take(TerminalPicture.Open(120, 30, (1..30).map { "row $it " + "x".repeat(100) }, 29, 0, "", 0, 0, before = (1..50).map { "earlier $it" }))
        val cw = view.cellSpan; val ch = view.cellHeight
        val first = view.look.firstShown
        assertTrue("the last row is in sight", first + view.look.rowsShown == 80)
        touch(100f to 60f, 100f to 60f + 3 * ch, 100f to 60f + 6 * ch, 100f to 60f + 6 * ch)
        assertTrue("${view.look.firstShown} of $first", view.look.firstShown in first - 6..first - 3)
        touch(280f to 100f, 280f - 5 * cw to 100f, 280f - 9 * cw to 100f, 280f - 9 * cw to 100f)
        assertTrue("side ${view.look.side}", view.look.side in 5..9)
        view.look.lookBack(-1000)
        link.modes = nebrio.window.TerminalModes(true, nebrio.window.TerminalMouse.Press, mouseSgr = true)
        touch(100f to 60f, 100f to 60f + 3 * ch, 100f to 60f + 5 * ch, 100f to 60f + 5 * ch)
        assertTrue(link.mice.isNotEmpty() && link.mice.all { it.startsWith("\u001b[<64;") }); assertEquals(0, view.look.back)
    }

    @Test fun `another size of its text is another size of terminal`() {
        placed(); val was = link.sizes.last()
        view.textSize(20); assertTrue("${link.sizes.last()} of $was", link.sizes.last().first < was.first && link.sizes.last().second < was.second)
    }
}
