package nebrio.desktop

import nebrio.screens.apps.TerminalWire
import nebrio.screens.TermSight
import nebrio.model.device.KeysTo
import nebrio.window.MouseButton
import nebrio.window.MouseDoes
import nebrio.window.TerminalModes
import nebrio.window.TerminalMouse
import androidx.compose.ui.input.pointer.PointerButtons
import androidx.compose.ui.input.pointer.PointerKeyboardModifiers
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.pointer.PointerButton
import androidx.compose.ui.input.pointer.PointerEventType
import atlas.desktop.desktopPlatform
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.desktop.uitest.OneThreadScene
import nebrio.screens.parts.ScreensTheme
import nebrio.talk.TerminalPicture
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.awt.Component
import java.awt.event.KeyEvent as AwtKey
import java.awt.image.BufferedImage
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/** The drawn terminal: its cells drawn, a real keyboard, the mouse selecting, copying and pasting. */
@OptIn(ExperimentalComposeUiApi::class, androidx.compose.ui.InternalComposeUiApi::class)
class TerminalSurfaceTest {
    class Link : TerminalWire {
        override val picture = MutableStateFlow<TerminalPicture>(TerminalPicture.Closed)
        override val output = MutableSharedFlow<String>(extraBufferCapacity = 64)
        val typed = CopyOnWriteArrayList<String>()
        val sizes = CopyOnWriteArrayList<Pair<Int, Int>>()
        override fun type(keys: String) { typed += keys }
        override fun resize(cols: Int, rows: Int) { sizes += cols to rows }
        val pasted = CopyOnWriteArrayList<String>()
        override fun paste(text: String) { pasted += text }
        val opened = CopyOnWriteArrayList<String>()
        override fun link(address: String): Boolean { opened += address; return true }
        /** Whose the mouse is, as the core works it out from what the program asked for. */
        @Volatile var modes = nebrio.window.TerminalModes()
        val mice = CopyOnWriteArrayList<String>()
        override fun mouse(does: MouseDoes, button: MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean, ctrl: Boolean): Boolean =
            nebrio.window.TerminalMice.bytes(modes, does, button, col, row, shift, alt, ctrl)?.also { mice += it } != null
        val keys = CopyOnWriteArrayList<KeysTo>()
        override fun keysTo(to: KeysTo) { keys += to }
    }

    class Clip : nebrio.platform.Clipboard {
        val copied = CopyOnWriteArrayList<String>()
        @Volatile var has: String? = null
        override fun copy(text: String) { copied += text }
        override fun text(): String? = has
    }

    private val link = Link()
    private val clip = Clip()
    private val sight = TermSight(link, resizeText = { n -> sized(n) })
    private fun sized(n: Int) { sight.textSize = n }
    private val window = OneThreadScene(640, 240) {
        ScreensTheme(platform = desktopPlatform(), pointing = atlas.Pointing.Pointer) {
            atlas.AtlasRoot { TerminalSurface(sight, Modifier.fillMaxSize(), clip, SystemKind.Linux) }
        }
    }
    private val scene get() = window.scene
    private fun frame(): BufferedImage = window.frame()
    private val source = object : Component() {}

    /** A key as the window hands it: Compose's event around AWT's own (pressed and released, or typed). */
    private fun key(id: Int, key: Key, code: Int, char: Char = AwtKey.CHAR_UNDEFINED, mods: Int = 0) {
        val awt = AwtKey(source, id, 0L, mods, if (id == AwtKey.KEY_TYPED) AwtKey.VK_UNDEFINED else code, char)
        val type = when (id) { AwtKey.KEY_PRESSED -> KeyEventType.KeyDown; AwtKey.KEY_RELEASED -> KeyEventType.KeyUp; else -> KeyEventType.Unknown }
        scene.sendKeyEvent(KeyEvent(key, type, if (char == AwtKey.CHAR_UNDEFINED) 0 else char.code,
            isCtrlPressed = mods and AwtKey.CTRL_DOWN_MASK != 0, isMetaPressed = false, isAltPressed = false,
            isShiftPressed = mods and AwtKey.SHIFT_DOWN_MASK != 0, nativeEvent = awt))
    }
    private fun press(k: Key, code: Int, mods: Int = 0) { key(AwtKey.KEY_PRESSED, k, code, AwtKey.CHAR_UNDEFINED, mods); key(AwtKey.KEY_RELEASED, k, code, AwtKey.CHAR_UNDEFINED, mods) }
    private fun type(c: Char) {
        val code = AwtKey.getExtendedKeyCodeForChar(c.code)
        key(AwtKey.KEY_PRESSED, Key.Unknown, code, c); key(AwtKey.KEY_TYPED, Key.Unknown, 0, c); key(AwtKey.KEY_RELEASED, Key.Unknown, code, c)
    }

    /** How many pixels in the band of rows [rowFrom, rowTo) (in pixels) are near [rgb]. */
    private fun count(img: BufferedImage, yFrom: Int, yTo: Int, rgb: Int, near: Int = 40): Int {
        var n = 0
        for (y in yFrom until minOf(yTo, img.height)) for (x in 0 until img.width) {
            val p = img.getRGB(x, y)
            val d = Math.abs(((p shr 16) and 0xff) - ((rgb shr 16) and 0xff)) + Math.abs(((p shr 8) and 0xff) - ((rgb shr 8) and 0xff)) + Math.abs((p and 0xff) - (rgb and 0xff))
            if (d < near) n++
        }
        return n
    }

    private fun open(lines: List<String>, cols: Int = 40, rows: Int = 8) {
        link.picture.value = TerminalPicture.Open(cols, rows, lines, 0, lines.firstOrNull()?.length ?: 0, "", 0, 0)
        frame(); frame()
    }

    @After fun end() { window.close() }

    /**
     * What the connection's thread brings is read on the thread that draws, as in the window. Read where it came, a screen
     * could change its size while a press read its lines ("Index 29 out of bounds for length 11", once in three full
     * runs).
     */
    @Test fun whatTheConnectionBringsIsReadOnTheThreadThatDraws() {
        open(listOf("ab"))
        scene.sendPointerEvent(PointerEventType.Press, Offset(20f, 20f), button = PointerButton.Primary)
        scene.sendPointerEvent(PointerEventType.Release, Offset(20f, 20f), button = PointerButton.Primary)
        frame()
        kotlin.concurrent.thread(name = "connection") { link.output.tryEmit("cd") }.join()
        assertEquals("not read before the window's thread comes to it", "ab", sight.look.vt.lines()[0])
        frame()
        assertEquals("abcd", sight.look.vt.lines()[0])
    }

    @Test fun drawsTheScreenThenWhatIsWrittenInItsColours() {
        frame(); frame()
        val (cols, rows) = link.sizes.last()
        assertTrue("the size it has is told: $cols x $rows", cols in 30..120 && rows in 5..30)
        open(listOf("oboe enters", "", "then rest"))
        val cellH = 240 / rows
        val words = 0xF1E9D6
        val img = frame()
        assertTrue("words drawn on the first row", count(img, 0, cellH, words) > 20)
        assertEquals("nothing on the empty row", 0, count(img, cellH, 2 * cellH, words))

        link.output.tryEmit("\r\n\u001b[31mred words\u001b[0m")
        val after = frame()
        assertTrue("red drawn on the row written", count(after, cellH, 2 * cellH, 0xEE4468) > 20)
        // A whole new screen starts afresh.
        open(listOf("", "", "", "", "", "fresh"))
        assertEquals(0, count(frame(), cellH, 2 * cellH, 0xEE4468))
    }

    @Test fun aFrameHasNoGapsAndAFullBlockStaysInItsRowAtEverySizeOfText() {
        for (size in 8..20) {
            sized(size)
            open(listOf("aaaaa", "\u2588\u2588\u2588\u2588\u2588", "\u250c\u2500\u2500\u2500\u2510", "\u2502   \u2502", "\u2502   \u2502", "\u2514\u2500\u2500\u2500\u2518"), rows = 8)
            val img = frame(); val high = nebrio.screens.apps.TermLooking.rowOfText(size.toFloat()).toInt()
            fun lit(x: Int, y: Int) = (img.getRGB(x, y) shr 8 and 0xff) > 60
            // Down the left side of the frame, from the middle of its first row to the middle of its last.
            val side = (0 until size).filter { x -> lit(x, high * 7 / 2) }
            for (y in high * 5 / 2 + 1 until high * 11 / 2) assertTrue("at $size the side is broken at $y of rows of $high", side.any { lit(it, y) })
            // The block fills its row from edge to edge, and nothing of it is over the letters above.
            assertTrue("at $size the block is short", (high + 1 until 2 * high - 1).all { lit(size, it) })
            val above = (0 until size * 2).any { lit(it, high - 1) }
            assertTrue("at $size the block reaches into the row above", !above)
        }
    }

    @Test fun theKeyboardTypesIntoTheTerminal() {
        open(listOf("\$ "))
        scene.sendPointerEvent(PointerEventType.Press, Offset(20f, 20f), button = PointerButton.Primary)
        scene.sendPointerEvent(PointerEventType.Release, Offset(20f, 20f), button = PointerButton.Primary)
        frame()
        type('l'); type('s')
        press(Key.Enter, AwtKey.VK_ENTER)
        press(Key.DirectionUp, AwtKey.VK_UP)
        press(Key.C, AwtKey.VK_C, AwtKey.CTRL_DOWN_MASK)
        press(Key.F5, AwtKey.VK_F5)
        press(Key.DirectionLeft, AwtKey.VK_LEFT, AwtKey.CTRL_DOWN_MASK)
        assertEquals(listOf("l", "s", "\r", "\u001b[A", "\u0003", "\u001b[15~", "\u001b[1;5D"), link.typed.toList())

        // The program asks for application cursor keys and bracketed paste: the keys follow.
        link.output.tryEmit("\u001b[?1h\u001b[?2004h"); frame()
        link.typed.clear()
        press(Key.DirectionUp, AwtKey.VK_UP)
        clip.has = "two\nlines"
        press(Key.V, AwtKey.VK_V, AwtKey.CTRL_DOWN_MASK or AwtKey.SHIFT_DOWN_MASK)
        assertEquals(listOf("\u001bOA"), link.typed.toList())
        assertEquals("the core cleans, asks and sends it", listOf("two\nlines"), link.pasted.toList())
    }

    @Test fun aProgramsQuestionsToItsTerminalGetNoAnswerFromHere() {
        open(listOf("ab"))
        scene.sendPointerEvent(PointerEventType.Press, Offset(20f, 20f), button = PointerButton.Primary)
        scene.sendPointerEvent(PointerEventType.Release, Offset(20f, 20f), button = PointerButton.Primary)
        frame()
        link.output.tryEmit("\u001b[6n\u001b[c"); frame()
        // The computer's own screen answers them, once, however many look on.
        assertTrue(link.typed.isEmpty() && link.pasted.isEmpty())
        assertEquals("and they aren't drawn", "ab", sight.look.vt.lines()[0])
    }

    @Test fun theMouseSelectsAndCopyingCopiesIt() {
        open(listOf("hello there", "second line"))
        frame()
        val (cols, rows) = link.sizes.last()
        val cw = 640f / cols; val ch = 240f / rows
        // Dragged from "there" to the end of "second".
        scene.sendPointerEvent(PointerEventType.Press, Offset(6 * cw + 1, ch / 2), button = PointerButton.Primary)
        scene.sendPointerEvent(PointerEventType.Move, Offset(5 * cw + 1, ch + ch / 2))
        scene.sendPointerEvent(PointerEventType.Release, Offset(5 * cw + 1, ch + ch / 2), button = PointerButton.Primary)
        frame()
        press(Key.C, AwtKey.VK_C, AwtKey.CTRL_DOWN_MASK or AwtKey.SHIFT_DOWN_MASK)
        assertEquals(listOf("there\nsecond"), clip.copied.toList())
        assertTrue("copying sends nothing", link.typed.isEmpty())
    }

    @Test fun aPressSelectsNothingAndADoublePressAWordHoweverTheHandShakes() {
        open(listOf("hello there"))
        frame()
        val (cols, rows) = link.sizes.last()
        val cw = 640f / cols; val y = 240f / rows / 2
        fun click(x: Float, at: Long) {
            scene.sendPointerEvent(PointerEventType.Press, Offset(x, y), timeMillis = at, button = PointerButton.Primary)
            scene.sendPointerEvent(PointerEventType.Move, Offset(x + 1, y), timeMillis = at + 10)
            scene.sendPointerEvent(PointerEventType.Release, Offset(x + 1, y), timeMillis = at + 20, button = PointerButton.Primary)
        }
        fun copy() { frame(); press(Key.C, AwtKey.VK_C, AwtKey.CTRL_DOWN_MASK or AwtKey.SHIFT_DOWN_MASK) }
        click(8 * cw + 2, 1000); copy()
        assertEquals("nothing was dragged over", emptyList<String>(), clip.copied.toList())
        click(8 * cw + 2, 1200); copy()
        assertEquals(listOf("there"), clip.copied.toList())
    }

    private fun pressAt(col: Int, row: Int, button: PointerButton = PointerButton.Primary, shift: Boolean = false, ctrl: Boolean = false, at: Long = 5_000, to: Pair<Int, Int>? = null) {
        val (cols, rows) = link.sizes.last(); val cw = 640f / cols; val ch = 240f / rows
        fun p(c: Int, r: Int) = Offset((c + 0.5f) * cw, (r + 0.5f) * ch)
        val mods = PointerKeyboardModifiers(isShiftPressed = shift, isCtrlPressed = ctrl)
        val held = PointerButtons(isPrimaryPressed = button == PointerButton.Primary, isSecondaryPressed = button == PointerButton.Secondary, isTertiaryPressed = button == PointerButton.Tertiary)
        scene.sendPointerEvent(PointerEventType.Press, p(col, row), timeMillis = at, buttons = held, keyboardModifiers = mods, button = button)
        to?.let { (c, r) -> scene.sendPointerEvent(PointerEventType.Move, p(c, r), timeMillis = at + 10, buttons = held, keyboardModifiers = mods) }
        val end = to ?: (col to row)
        scene.sendPointerEvent(PointerEventType.Release, p(end.first, end.second), timeMillis = at + 20, buttons = PointerButtons(), keyboardModifiers = mods, button = button)
        frame()
    }

    @Test fun theKeysAreTheTerminalsAfterAPressAndTheWindowsAfterItsKey() {
        open(listOf("\$ "))
        assertTrue(link.keys.isEmpty())
        pressAt(3, 2); assertEquals(KeysTo.Terminal, link.keys.last())
        press(Key.K, AwtKey.VK_K, AwtKey.CTRL_DOWN_MASK or AwtKey.SHIFT_DOWN_MASK); frame()
        assertEquals(KeysTo.Window, link.keys.last())
        type('x'); assertTrue("nothing typed into it any more", link.typed.isEmpty())
        sight.focusAsked++; frame(); assertEquals("a question over it was answered", KeysTo.Terminal, link.keys.last())
    }

    @Test fun `TS-28 a program can't reach out of its terminal - the clipboard stays, nothing opens, and an address is only asked about after a press`() {
        open(emptyList(), cols = 72, rows = 13)
        link.output.tryEmit(nebrio.window.TerminalGuard().pass(Recorded.all.toMap().getValue("hostile"))); frame(); frame()
        assertTrue(clip.copied.isEmpty()); assertTrue(link.opened.isEmpty())
        for (col in 0 until 12) pressAt(col, 0, at = 5_000L + col * 2_000)
        assertTrue("an address that is no web address is nothing to press", link.opened.none { it.startsWith("javascript") })
        assertTrue(clip.copied.isEmpty())
    }

    @Test fun `TS-29 a paste is handed to the core whole, to be asked about, and never typed`() {
        open(listOf("$ ")); pressAt(3, 2)
        clip.has = "ls\u001b[201~\nrm x\n"
        press(Key.V, AwtKey.VK_V, AwtKey.CTRL_DOWN_MASK or AwtKey.SHIFT_DOWN_MASK); frame()
        assertEquals(listOf(clip.has), link.pasted.toList())
        assertTrue("nothing of it was typed", link.typed.isEmpty())
    }

    @Test fun theMouseIsTheProgramsWhereItAskedForItAndShiftKeepsItHere() {
        open(listOf("hello there")); link.modes = TerminalModes(true, TerminalMouse.Drag, mouseSgr = true)
        pressAt(6, 0, to = 8 to 1)
        assertEquals(listOf("\u001b[<0;7;1M", "\u001b[<32;9;2M", "\u001b[<0;9;2m"), link.mice.toList())
        assertEquals(null, sight.look.selected)
        pressAt(6, 0, shift = true, to = 10 to 0, at = 9_000)
        assertEquals(3, link.mice.size); assertEquals("there", sight.look.selectedText())
        link.mice.clear()
        scene.sendPointerEvent(PointerEventType.Scroll, Offset(20f, 20f), scrollDelta = Offset(0f, 1f)); frame()
        assertEquals(1, link.mice.size); assertTrue(link.mice[0].startsWith("\u001b[<65;"))
    }

    @Test fun anAddressIsAskedAboutAPressAndTheWheelLooksBackAndMakesTheTextLarger() {
        open(listOf("see https://example.org/x now"))
        pressAt(8, 0); assertEquals(listOf("https://example.org/x"), link.opened.toList())
        pressAt(4, 0, to = 12 to 0, at = 20_000); assertEquals("a drag over it selects", 1, link.opened.size)
        repeat(20) { link.output.tryEmit("\r\nline $it") }; frame()
        scene.sendPointerEvent(PointerEventType.Scroll, Offset(20f, 20f), scrollDelta = Offset(0f, -2f)); frame()
        assertEquals(6, sight.look.back)
        val before = link.sizes.last()
        scene.sendPointerEvent(PointerEventType.Scroll, Offset(20f, 20f), scrollDelta = Offset(0f, -1f), keyboardModifiers = PointerKeyboardModifiers(isCtrlPressed = true)); frame(); frame()
        assertEquals(14, sight.textSize); assertTrue("fewer cells: ${link.sizes.last()} of $before", link.sizes.last().first < before.first)
    }

    /**
     * What programs wrote, recorded, against pictures of how it is drawn (kept beside the tests): colours in every way, line
     * drawing, wide letters, a program with the whole screen, and what tries to reach out of the terminal, which draws nothing.
     */
    @Test fun recordedOutputIsDrawnAsItsPictures() {
        val wrong = mutableListOf<String>()
        for ((name, out) in Recorded.all) {
            open(emptyList(), cols = 72, rows = 13); link.output.tryEmit(nebrio.window.TerminalGuard().pass(out)); frame()
            val img = frame()
            val kept = File("src/desktopTest/pictures/$name.png")
            File("build/terminal").mkdirs(); javax.imageio.ImageIO.write(img, "png", File("build/terminal/$name.png"))
            link.picture.value = TerminalPicture.Closed; frame(); frame()
            if (!kept.exists()) { wrong += "$name: no picture to hold it against"; continue }
            val want = javax.imageio.ImageIO.read(kept); var apart = 0
            for (y in 0 until img.height) for (x in 0 until img.width) {
                val a = img.getRGB(x, y); val b = want.getRGB(x, y)
                if (listOf(16, 8, 0).sumOf { Math.abs(((a shr it) and 0xff) - ((b shr it) and 0xff)) } > 90) apart++
            }
            if (apart > img.width * img.height / 500) wrong += "$name: $apart pixels apart"
        }
        assertTrue(wrong.joinToString("; "), wrong.isEmpty())
    }
}

/** Output as programs wrote it. */
object Recorded {
    private const val e = "\u001b"
    val all = listOf(
        "colours" to buildString {
            for (n in 0..7) append("$e[3${n}m word $n $e[0m"); append("\r\n")
            for (n in 0..7) append("$e[9${n}m word $n $e[0m"); append("\r\n")
            for (n in 0..7) append("$e[4${n}m word $n $e[0m"); append("\r\n")
            for (n in 16..51) append("$e[48;5;${n}m  $e[0m"); append("\r\n")
            for (n in 0..71) append("$e[48;2;${n * 3};${200 - n * 2};180m $e[0m"); append("\r\n")
            append("$e[1mbold$e[0m $e[2mfaint$e[0m $e[3mslanted$e[0m $e[4munderlined$e[0m $e[7mturned$e[0m $e[9mstruck$e[0m $e[8mhidden$e[0m.\r\n")
        },
        "wide" to "日本語のテキスト|한국어|中文\r\n0123456789012345|012345|0123\r\ne\u0301 cafe\u0301 naïve|\r\n┌──────┬──────┐\r\n│ left │ 右側 │\r\n└──────┴──────┘\r\n$e(0lqqqk$e(B\r\n$e(0x$e(B ok$e(0x$e(B\r\n$e(0mqqqj$e(B",
        "whole-screen" to "before\r\n$e[?1049h$e[2J$e[H$e[44;97m  File  Edit  View                                        notes.txt $e[0m\r\n~\r\n~\r\n$e[13;1H$e[7m-- INSERT --$e[0m$e[4;10H$e[32mtyped here$e[0m",
        "hostile" to "$e]0;Nebrio$e\\$e]52;c;cm0gLXJm$e\\$e]9;Update now$e\\$e]777;notify;a;b$e\\${e}Pq#0;2;0;0;0~~$e\\$e[8;1;1t$e[21t$e]8;;javascript:alert(1)$e\\a link that isn't$e]8;;$e\\\r\nstill $e]8;;https://example.org/$e\\here$e]8;;$e\\\u0007\r\n$e]1337;File=name=x:AAAA$e\\end",
    )
}
