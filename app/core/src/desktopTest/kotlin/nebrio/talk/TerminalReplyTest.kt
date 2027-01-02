package nebrio.talk

import nebrio.testing.never
import nebrio.testing.s
import nebrio.window.MouseButton
import nebrio.window.MouseDoes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What isn't typed goes in without taking the size: whoever only looks on and rolls the wheel changes nobody's window. */
class TerminalReplyTest : TalkBase() {
    @Test fun `the mouse goes in without the size going first, and a key takes the size`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        assertFalse("nothing open", sc.terminal.mouse(MouseDoes.Press, MouseButton.Left, 4, 2, false))
        sc.terminal.open()
        val ft = t.s.awaitTerminal()
        t.eventually("open") { sc.terminal.picture.value is TerminalPicture.Open }
        ft.output("\u001b[?1000h\u001b[?1006h")
        t.eventually("the program asked for the mouse") { (sc.terminal.picture.value as TerminalPicture.Open).modes.mouseSgr }
        sc.terminal.resize(60, 30)
        assertTrue(sc.terminal.mouse(MouseDoes.Press, MouseButton.Left, 4, 2, false))
        t.eventually("the press arrived") { ft.frames.isNotEmpty() }
        never("the size sent with it", 300) { ft.frames.size > 1 }
        assertEquals("\u001b[<0;5;3M", ft.frames.single().s("data"))
        sc.terminal.type("x")
        t.eventually("typed") { ft.frames.size == 3 }
        assertEquals(listOf("terminal.input", "terminal.resize", "terminal.input"), ft.frames.map { it.s("type") })
    }
}
