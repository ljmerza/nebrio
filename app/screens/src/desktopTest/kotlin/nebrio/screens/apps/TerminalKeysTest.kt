package nebrio.screens.apps

import nebrio.screens.apps.KeyPress.Named
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A real keyboard in the terminal, and copying and pasting by keys. */
class TerminalKeysTest {
    private fun send(k: KeyPress, app: Boolean = false, mac: Boolean = false) = (TerminalKeys.of(k, app, mac) as? KeyDoes.Send)?.bytes

    @Test fun `keys as an xterm sends them`() {
        assertEquals("\r", send(KeyPress(Named.Enter)))
        assertEquals("\u007f", send(KeyPress(Named.Backspace)))
        assertEquals("\u0008", send(KeyPress(Named.Backspace, ctrl = true)))
        assertEquals("\t", send(KeyPress(Named.Tab)))
        assertEquals("\u001b[Z", send(KeyPress(Named.Tab, shift = true)))
        assertEquals("\u001b", send(KeyPress(Named.Escape)))
        assertEquals("\u001b[A", send(KeyPress(Named.Up)))
        assertEquals("\u001bOA", send(KeyPress(Named.Up), app = true))
        assertEquals("\u001b[1;5C", send(KeyPress(Named.Right, ctrl = true)))
        assertEquals("\u001b[1;2D", send(KeyPress(Named.Left, shift = true), app = true))
        assertEquals("\u001b[H", send(KeyPress(Named.Home)))
        assertEquals("\u001b[3~", send(KeyPress(Named.Delete)))
        assertEquals("\u001b[5;5~", send(KeyPress(Named.PageUp, ctrl = true)))
        assertEquals("\u001bOP", send(KeyPress(Named.F1)))
        assertEquals("\u001b[15~", send(KeyPress(Named.F5)))
        assertEquals("\u001b[24;2~", send(KeyPress(Named.F12, shift = true)))
    }

    @Test fun `control and alt`() {
        assertEquals("\u0003", send(KeyPress(null, 'c'.code, ctrl = true)))
        assertEquals("\u0003", send(KeyPress(null, 'C'.code, ctrl = true)))
        assertEquals("\u0004", send(KeyPress(null, 'd'.code, ctrl = true)))
        assertEquals("\u0000", send(KeyPress(null, ' '.code, ctrl = true)))
        assertEquals("\u001b", send(KeyPress(null, '['.code, ctrl = true)))
        assertEquals("\u001f", send(KeyPress(null, '/'.code, ctrl = true)))
        assertEquals("\u001bb", send(KeyPress(null, 'b'.code, alt = true)))
        assertEquals("\u001b\r", send(KeyPress(Named.Enter, alt = true)))
        // On macOS, Option types its own characters.
        assertEquals("∫", send(KeyPress(null, '∫'.code, alt = true), mac = true))
        assertEquals("é", send(KeyPress(null, 'é'.code)))
        assertEquals("😀", send(KeyPress(null, 0x1F600)))
        assertNull(send(KeyPress(null, '\u0001'.code)))
    }

    @Test fun `copying and pasting are the view's, so Ctrl+C reaches the program`() {
        assertEquals(KeyDoes.Copy, TerminalKeys.of(KeyPress(null, 'c'.code, ctrl = true, shift = true), false, false))
        assertEquals(KeyDoes.Paste, TerminalKeys.of(KeyPress(null, 'V'.code, ctrl = true, shift = true), false, false))
        assertEquals(KeyDoes.Copy, TerminalKeys.of(KeyPress(Named.Insert, ctrl = true), false, false))
        assertEquals(KeyDoes.Paste, TerminalKeys.of(KeyPress(Named.Insert, shift = true), false, false))
        assertEquals(KeyDoes.Copy, TerminalKeys.of(KeyPress(null, 'c'.code, meta = true), false, true))
        assertEquals(KeyDoes.Paste, TerminalKeys.of(KeyPress(null, 'v'.code, meta = true), false, true))
        assertEquals("\u0003", send(KeyPress(null, 'c'.code, ctrl = true), mac = true))
        assertNull("the window's own shortcuts", TerminalKeys.of(KeyPress(null, 'q'.code, meta = true), false, true))
    }

    @Test fun `every key without a character has its bytes, no two the same`() {
        val all = Named.entries.associateWith { send(KeyPress(it)) }
        assertEquals("one that sends nothing", emptyList<Named>(), all.filterValues { it.isNullOrEmpty() }.keys.toList())
        assertEquals(Named.entries.size, all.values.toSet().size)
        assertEquals("\u001b[1;3S", send(KeyPress(Named.F4, alt = true)))
        assertEquals("\u001b[17~ \u001b[21~ \u001b[23~", listOf(Named.F6, Named.F10, Named.F11).joinToString(" ") { send(KeyPress(it))!! })
    }

    @Test fun `the control characters no letter makes`() {
        for ((keys, code) in listOf(" @2" to 0x00, "[3" to 0x1b, "\\4" to 0x1c, "]5" to 0x1d, "^6~" to 0x1e, "_7-/" to 0x1f, "?8" to 0x7f))
            for (k in keys) assertEquals("$k", code.toChar().toString(), send(KeyPress(null, k.code, ctrl = true)))
        assertNull(send(KeyPress(null, '9'.code, ctrl = true)))
        assertNull(send(KeyPress(null, 'é'.code, ctrl = true)))
    }
}
