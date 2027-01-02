package nebrio.desktop

import nebrio.screens.apps.KeyPress
import org.junit.Assert.assertEquals
import org.junit.Test
import java.awt.event.KeyEvent

/** The desktop's half of the terminal's keys: AWT's key events as the presses the shared [nebrio.screens.apps.TerminalKeys] reads. */
class DesktopKeyEventsTest {
    @Test fun keyEventsBecomePressesAsTheSystemMeansThem() {
        val vkQ = java.awt.event.KeyEvent.VK_Q
        // Ctrl+Q: the combination, from the key (not AWT's control character).
        assertEquals(KeyPress(null, 'q'.code, ctrl = true), keyPressOf(true, false, null, vkQ, 0x11, true, false, false, false, SystemKind.Linux))
        // Its KEY_TYPED is ignored (the press was taken).
        assertEquals(null, keyPressOf(false, true, null, null, 0x11, true, false, false, false, SystemKind.Linux))
        // AltGr+Q on a German Windows layout types "@" (Windows reports Ctrl+Alt).
        assertEquals(null, keyPressOf(true, false, null, vkQ, '@'.code, true, true, false, false, SystemKind.Windows))
        assertEquals(KeyPress(null, '@'.code), keyPressOf(false, true, null, null, '@'.code, true, true, false, false, SystemKind.Windows))
        // Alt+B on Linux is the combination (ESC b in the end); on macOS Option types its character.
        assertEquals(KeyPress(null, 'b'.code, alt = true), keyPressOf(true, false, null, java.awt.event.KeyEvent.VK_B, 'b'.code, false, true, false, false, SystemKind.Linux))
        assertEquals(KeyPress(null, '∫'.code), keyPressOf(false, true, null, null, '∫'.code, false, true, false, false, SystemKind.Mac))
        // A named key with whatever is held.
        assertEquals(KeyPress(KeyPress.Named.Left, null, ctrl = true), keyPressOf(true, false, KeyPress.Named.Left, null, 0, true, false, false, false, SystemKind.Linux))
        // Plain letters come only as typed.
        assertEquals(null, keyPressOf(true, false, null, vkQ, 'q'.code, false, false, false, false, SystemKind.Linux))
        assertEquals(KeyPress(null, 'q'.code), keyPressOf(false, true, null, null, 'q'.code, false, false, false, false, SystemKind.Linux))
    }

    @Test fun aKeyStandsForWhatIsOnItAndOneWithoutACharacterForNone() {
        val keys = mapOf(KeyEvent.VK_A to 'a', KeyEvent.VK_Z to 'z', KeyEvent.VK_0 to '0', KeyEvent.VK_9 to '9', KeyEvent.VK_SPACE to ' ', KeyEvent.VK_OPEN_BRACKET to '[',
            KeyEvent.VK_CLOSE_BRACKET to ']', KeyEvent.VK_BACK_SLASH to '\\', KeyEvent.VK_MINUS to '-', KeyEvent.VK_SLASH to '/', KeyEvent.VK_EQUALS to '=',
            KeyEvent.VK_PERIOD to '.', KeyEvent.VK_COMMA to ',', KeyEvent.VK_SEMICOLON to ';')
        for ((key, char) in keys) assertEquals("$char", char.code, baseChar(key))
        // These have numbers that are characters in ASCII (page up is "!", F1 is "p"), and stand for none.
        for (key in listOf(KeyEvent.VK_PAGE_UP, KeyEvent.VK_END, KeyEvent.VK_LEFT, KeyEvent.VK_DOWN, KeyEvent.VK_F1, KeyEvent.VK_NUMPAD0, KeyEvent.VK_DELETE, KeyEvent.VK_SHIFT, KeyEvent.VK_META, 0x10030, null))
            assertEquals("$key", null, baseChar(key))
    }
}
