package nebrio.screens.apps

import nebrio.manage.SignInTerminal
import nebrio.model.device.KeysTo
import nebrio.window.MouseButton
import nebrio.window.MouseDoes
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage

/**
 * What a terminal's view needs of a terminal: the core's [TerminalPage], or a test's. One for both apps: the desktop's
 * surface and the phone's view draw the same [Vt] and send the same keys.
 */
interface TerminalWire {
    val picture: StateFlow<TerminalPicture>
    val output: SharedFlow<String>
    /** What the person typed (the core sends the size first, as typing takes the terminal). */
    fun type(keys: String)
    fun resize(cols: Int, rows: Int)
    /** Words pasted: the core cleans them, and asks before several lines go to a program that takes them one by one (TS-29). */
    fun paste(text: String)
    /** The mouse over a cell of the screen; false: not the program's, so the view selects or scrolls. */
    fun mouse(does: MouseDoes, button: MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean = false, ctrl: Boolean = false): Boolean = false
    /** An address was pressed: shown whole, opened by a yes. False: no address is opened from this terminal. */
    fun link(address: String): Boolean = false
    /** Whose the keys are now: the terminal's while the view has them. */
    fun keysTo(to: KeysTo) {}

    companion object {
        fun of(t: TerminalPage): TerminalWire = object : TerminalWire {
            override val picture get() = t.picture
            override val output get() = t.output
            override fun type(keys: String) = t.type(keys)
            override fun resize(cols: Int, rows: Int) = t.resize(cols, rows)
            override fun paste(text: String) = t.paste(text)
            override fun mouse(does: MouseDoes, button: MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean, ctrl: Boolean) = t.mouse(does, button, col, row, shift, alt, ctrl)
            override fun link(address: String): Boolean { t.link(address); return true }
            override fun keysTo(to: KeysTo) = t.keysTo(to)
        }
        /** The terminal of an agent's own sign-in: typed into and pasted into, nothing else. [keys]: whose the keys are now, for the line that says it. */
        fun of(t: SignInTerminal, keys: (KeysTo) -> Unit = {}): TerminalWire = object : TerminalWire {
            override fun keysTo(to: KeysTo) = keys(to)
            override val picture get() = t.picture
            override val output get() = t.output
            override fun type(keys: String) = t.type(keys)
            override fun resize(cols: Int, rows: Int) = t.resize(cols, rows)
            override fun paste(text: String) = t.paste(text)
        }
    }
}

/** A key as the terminal needs it: which key, the character it typed (if any), and the modifiers held. */
data class KeyPress(val key: Named?, val char: Int? = null, val ctrl: Boolean = false, val alt: Boolean = false, val shift: Boolean = false, val meta: Boolean = false) {
    enum class Named { Enter, Backspace, Tab, Escape, Up, Down, Left, Right, Home, End, Insert, Delete, PageUp, PageDown, F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12 }
}

/** What a key does in the terminal: bytes to send, or the view's own copying and pasting. */
sealed interface KeyDoes {
    data class Send(val bytes: String) : KeyDoes
    data object Copy : KeyDoes
    data object Paste : KeyDoes
    /** The view's finding: the box to type in opens. */
    data object Find : KeyDoes
    /** The keys go back to the window ([nebrio.window.WordsWindow.leaveKey]). */
    data object Leave : KeyDoes
}

/**
 * A keyboard in the terminal, for both apps: the bytes xterm sends for each key with what is held (its `ctlseqs`, "PC-Style
 * Function Keys"), and the cursor keys in application mode when the program asks for it. First come the view's own keys,
 * Ctrl+Shift and a letter, or ⌘ and the letter where [mac] (the only difference between the systems), so that Ctrl+C still
 * reaches the program. On macOS Option types characters of its own; elsewhere Alt sends Escape first. A phone is "not
 * mac": Android has no ⌘.
 */
object TerminalKeys {
    fun of(k: KeyPress, appCursor: Boolean, mac: Boolean): KeyDoes? {
        views(k, mac)?.let { return it }
        if (k.meta) return null   // the system's and the window's own shortcuts
        val held = 1 + (if (k.shift) 1 else 0) + (if (k.alt) 2 else 0) + (if (k.ctrl) 4 else 0)
        val bytes = when (k.key) {
            KeyPress.Named.Escape -> return KeyDoes.Send("\u001b")
            KeyPress.Named.Tab -> return KeyDoes.Send(if (k.shift) "\u001b[Z" else "\t")
            KeyPress.Named.Enter -> "\r"
            KeyPress.Named.Backspace -> if (k.ctrl) "\u0008" else "\u007f"
            null -> typed(k) ?: return null
            else -> return KeyDoes.Send(function(k.key, held, appCursor))
        }
        return KeyDoes.Send(if (k.alt && !mac) "\u001b$bytes" else bytes)
    }

    /** What the view does itself with this key; null: it is for the program, or for the window. */
    private fun views(k: KeyPress, mac: Boolean): KeyDoes? {
        // Copying and pasting by the Insert key, as terminals had it before there was a C to press.
        if (k.key == KeyPress.Named.Insert && k.ctrl != k.shift) return if (k.ctrl) KeyDoes.Copy else KeyDoes.Paste
        val letter = k.char?.let(::lower)?.takeIf { it in 'a'.code..'z'.code }?.toChar()
        if (k.ctrl && k.shift && letter == 'k') return KeyDoes.Leave
        val own = if (mac) k.meta && !k.ctrl else k.ctrl && k.shift
        return if (own) when (letter) { 'c' -> KeyDoes.Copy; 'v' -> KeyDoes.Paste; 'f' -> KeyDoes.Find; else -> null } else null
    }

    /** The character typed, or the control character that Ctrl makes of it. */
    private fun typed(k: KeyPress): String? {
        val c = k.char ?: return null
        if (!k.ctrl) return if (c < 0x20 || c == 0x7f) null else fromCodePoint(c)
        val letter = lower(c)
        val code = if (letter in 'a'.code..'z'.code) letter - 'a'.code + 1 else WithCtrl.indexOfFirst { c < 0x80 && c.toChar() in it }.takeIf { it >= 0 }?.let { ControlOf[it] }
        return code?.toChar()?.toString()
    }

    /**
     * The keys that make the control characters no letter makes: the character of the same place in ASCII's table, the digit
     * VT220s had for it, and what lies on the same key.
     */
    private val WithCtrl = listOf(" @2", "[3", "\\4", "]5", "^6~", "_7-/", "?8")
    private val ControlOf = intArrayOf(0x00, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f, 0x7f)

    /** A key without a character: the arrows and their like by a letter, the others by a number, with what is held ([held], 1: nothing) said between. */
    private fun function(key: KeyPress.Named, held: Int, appCursor: Boolean): String {
        val letter = ByLetter[key]
        return when {
            letter == null -> "\u001b[${ByNumber.getValue(key)}${if (held > 1) ";$held" else ""}~"
            held > 1 -> "\u001b[1;$held$letter"
            appCursor || key in Pf -> "\u001bO$letter"
            else -> "\u001b[$letter"
        }
    }

    private val ByLetter = mapOf(
        KeyPress.Named.Up to 'A', KeyPress.Named.Down to 'B', KeyPress.Named.Right to 'C', KeyPress.Named.Left to 'D', KeyPress.Named.End to 'F', KeyPress.Named.Home to 'H',
        KeyPress.Named.F1 to 'P', KeyPress.Named.F2 to 'Q', KeyPress.Named.F3 to 'R', KeyPress.Named.F4 to 'S')
    /** The VT100's four function keys: always as in application mode. */
    private val Pf = setOf(KeyPress.Named.F1, KeyPress.Named.F2, KeyPress.Named.F3, KeyPress.Named.F4)
    /** The VT220's numbers, with its gaps. */
    private val ByNumber = mapOf(
        KeyPress.Named.Insert to 2, KeyPress.Named.Delete to 3, KeyPress.Named.PageUp to 5, KeyPress.Named.PageDown to 6,
        KeyPress.Named.F5 to 15, KeyPress.Named.F6 to 17, KeyPress.Named.F7 to 18, KeyPress.Named.F8 to 19, KeyPress.Named.F9 to 20,
        KeyPress.Named.F10 to 21, KeyPress.Named.F11 to 23, KeyPress.Named.F12 to 24)

    private fun lower(c: Int): Int = Character.toLowerCase(c)
}

/**
 * The terminal's colours as ARGB, for both views: a cell's colour by [Vt]'s number (the sixteen, the 256 and true
 * colour), the default where the cell has none. The sixteen stand in ANSI's order: red, green and white are the look's, the
 * others chosen beside them, each readable on its dark command box. The default words, ground and mark (cursor, selection) are handed in by each view.
 */
object TermColours {
    /** The sixteen, opaque. */
    val Ansi: IntArray = intArrayOf(0x1d2030, 0xee4468, 0x6fe0c2, 0xe6c15a, 0x6b9cff, 0xc678dd, 0x56c8d8, 0xd8d2c2,
        0x5c6070, 0xff6e8a, 0x9ff0d8, 0xffd97a, 0x94b8ff, 0xdaa0ee, 0x8ae0ec, 0xf8f0dc).map { it or Opaque }.toIntArray()

    fun of(c: Int, fallback: Int): Int = when {
        c == Vt.Default -> fallback
        c and Vt.Rgb != 0 -> Opaque or (c and 0xffffff)
        c < 16 -> Ansi[c]
        // xterm's cube of six steps a colour, and its 24 greys between black and white.
        c < 232 -> { val i = c - 16; rgb(level(i / 36), level((i / 6) % 6), level(i % 6)) }
        else -> { val g = 8 + (c - 232) * 10; rgb(g, g, g) }
    }

    private const val Opaque = -0x1000000   // 0xff000000
    private fun level(n: Int) = if (n == 0) 0 else 55 + n * 40
    private fun rgb(r: Int, g: Int, b: Int) = Opaque or (r shl 16) or (g shl 8) or b
}
