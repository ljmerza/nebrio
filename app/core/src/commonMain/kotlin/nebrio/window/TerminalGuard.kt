package nebrio.window

import nebrio.model.wire.TerminalFrame
import nebrio.talk.Visible

enum class TerminalMouse { Off, Press, Drag, All, NotKnown }
/** What the program in the terminal has switched on; each null, and the mouse [TerminalMouse.NotKnown]: the server doesn't say. */
data class TerminalModes(val takesOnePiece: Boolean? = null, val mouse: TerminalMouse = TerminalMouse.NotKnown, val mouseSgr: Boolean = false, val cursorKeysApp: Boolean = false, val otherScreen: Boolean? = null, val cursorShown: Boolean = true)

/**
 * Between the program in the terminal and the app that draws it: what would reach out of the terminal's own area goes
 * (titles, the clipboard, files, notifications, moving the window, strings for other devices); colours, the cursor and links stay. A
 * sequence cut between two pieces is held until its end, and one that never ends is dropped after [Longest]. Also follows the modes.
 * One for each opened terminal; not for several threads at once.
 */
class TerminalGuard(first: TerminalFrame.Screen? = null) {
    var modes: TerminalModes = first?.modes?.let { m -> TerminalModes(m.bracketedPaste, mouse(m.mouse), m.mouseSgr, m.cursorKeysApp, m.otherScreen, m.cursorShown) } ?: TerminalModes()
        private set
    private var held = StringBuilder()
    private var skipping = false

    private fun mouse(w: String) = when (w) { "off" -> TerminalMouse.Off; "press" -> TerminalMouse.Press; "drag" -> TerminalMouse.Drag; "all" -> TerminalMouse.All; else -> TerminalMouse.NotKnown }

    fun pass(data: String): String {
        val s = if (held.isEmpty()) data else held.append(data).toString()
        held = StringBuilder()
        val out = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            if (skipping) { val e = stringEnd(s, i); if (e == null) { if (s.last() == '\u001b') held.append('\u001b'); return out.toString() }; skipping = false; i = e.second; continue }
            val c = s[i]
            val two = if (c == '\u001b' && i + 1 < s.length) s[i + 1] else null
            if (c == '\u001b' && two == null) { held.append(c); break }
            // A string for the terminal itself: OSC, DCS, APC, PM, SOS, in seven bits or eight.
            val opens = if (c == '\u001b') when (two) { ']' -> 'o'; 'P', '_', '^', 'X' -> 'x'; else -> null } else when (c) { '\u009d' -> 'o'; '\u0090', '\u009f', '\u009e', '\u0098' -> 'x'; else -> null }
            if (opens != null) {
                val from = i + if (c == '\u001b') 2 else 1
                val e = stringEnd(s, from)
                if (e == null) { if (s.length - i > Longest) { skipping = true; if (s.last() == '\u001b') held.append('\u001b') } else held.append(s, i, s.length); break }
                if (opens == 'o') out.append(link(s.substring(from, e.first)))
                i = e.second; continue
            }
            if (c == '\u001b' && two == '[' || c == '\u009b') {
                var j = i + if (c == '\u009b') 1 else 2
                while (j < s.length && s[j] in ' '..'?') j++
                if (j >= s.length) { if (s.length - i <= 256) held.append(s, i, s.length); break }
                val whole = "\u001b[" + s.substring(i + (if (c == '\u009b') 1 else 2), j + 1)
                follow(whole)
                // `t` moves, sizes and names the window, and asks for its title; the rest stays within the terminal.
                if (s[j] != 't' && s[j] in '@'..'~') out.append(whole)
                i = j + 1; continue
            }
            if (c == '\u001b' && two == 'c') { modes = TerminalModes(false, TerminalMouse.Off, false, false, false, true) }
            // Eight-bit controls mean the same as their two-character forms; none of the others is needed.
            if (c in '\u0080'..'\u009f') { i++; continue }
            out.append(c); i++
        }
        return out.toString()
    }

    /** Where the string that began before [from] ends (BEL or ST), and where what follows it begins. A line of controls that cancel ends it too. */
    private fun stringEnd(s: String, from: Int): Pair<Int, Int>? {
        for (k in from until s.length) when (s[k]) { '\u0007', '\u009c', '\u0018', '\u001a' -> return k to k + 1; '\u001b' -> if (k + 1 >= s.length) return null else return if (s[k + 1] == '\\') k to k + 2 else k to k }
        return null
    }
    /** Only a link to a web address is kept, so that a press can show where it leads; anything else of the kind is taken out. */
    private fun link(body: String): String {
        if (!body.startsWith("8;")) return ""
        val address = body.removePrefix("8;").substringAfter(';', "")
        if (address.isEmpty()) return "\u001b]8;;\u001b\\"
        return if (TerminalLinks.web(address)) "\u001b]8;;$address\u001b\\" else "\u001b]8;;\u001b\\"
    }
    private fun follow(csi: String) {
        val on = when (csi.last()) { 'h' -> true; 'l' -> false; else -> return }
        if (!csi.startsWith("\u001b[?")) return
        for (n in csi.substring(3, csi.length - 1).split(';')) modes = when (n) {
            "2004" -> modes.copy(takesOnePiece = on); "1000" -> modes.copy(mouse = if (on) TerminalMouse.Press else TerminalMouse.Off); "1002" -> modes.copy(mouse = if (on) TerminalMouse.Drag else TerminalMouse.Off)
            "1003" -> modes.copy(mouse = if (on) TerminalMouse.All else TerminalMouse.Off); "1006" -> modes.copy(mouseSgr = on); "1" -> modes.copy(cursorKeysApp = on); "25" -> modes.copy(cursorShown = on)
            "47", "1047", "1049" -> modes.copy(otherScreen = on); else -> modes
        }
    }
    /** A control sequence is some dozens of characters, a title or link a few thousand; what is longer is no sequence, and is let go. */
    private companion object { const val Longest = 8_192 }
}

object TerminalLinks {
    private val pattern = Regex("""https?://[^\s<>"'`\u0000-\u0020\u007f-\u009f]+""", RegexOption.IGNORE_CASE)
    fun web(a: String): Boolean = a.length <= 2_000 && pattern.matches(a) && a.codePoints().noneMatch { Visible.hidden(it) }
    /** The address at [col] of a drawn line, without the marks that end a sentence; null: none there. */
    fun at(line: String, col: Int): String? = pattern.findAll(line).map { m -> m.range.first to m.value.trimEnd('.', ',', ';', ':', '!', '?', ')', ']', '}', '\'') }.firstOrNull { (at, a) -> col in at until at + a.length }?.second?.takeIf(::web)
}

/** What is pasted into the terminal. */
object Pasting {
    private val marks = listOf("\u001b[200~", "\u001b[201~", "\u009b200~", "\u009b201~")
    /** Without control characters and without the marks that begin and end a paste, however they were put together. */
    fun clean(text: String): String {
        var s = text.replace("\r\n", "\n").replace('\r', '\n')
        while (true) { val was = s; for (m in marks) s = s.replace(m, ""); s = s.filter { it == '\n' || it == '\t' || it.code >= 0x20 && it.code !in 0x7f..0x9f }; if (s == was) break }
        return s
    }
    /** As lines the program would get; a line break at the end counts, for it would run the line before it. */
    fun lines(clean: String): Int = clean.count { it == '\n' } + 1
    fun bytes(clean: String, onePiece: Boolean): String { val b = clean.replace('\n', '\r'); return if (onePiece) "\u001b[200~$b\u001b[201~" else b }
}

/** One match: line and columns of the lines searched. */
data class TerminalMatch(val line: Int, val from: Int, val until: Int)
object TerminalFind {
    /** Nobody steps through more; a single letter searched in a long output would otherwise mark every line. */
    const val Most = 1_000
    /** Every place [query] stands in [lines] (the earlier ones and the screen, as drawn), letters large or small alike. */
    fun all(lines: List<String>, query: String): List<TerminalMatch> {
        if (query.isEmpty()) return emptyList()
        val out = ArrayList<TerminalMatch>()
        for ((n, l) in lines.withIndex()) { var at = l.indexOf(query, 0, true); while (at >= 0) { out += TerminalMatch(n, at, at + query.length); if (out.size >= Most) return out; at = l.indexOf(query, at + query.length, true) } }
        return out
    }
}

enum class MouseDoes { Press, Release, Move, WheelUp, WheelDown }
enum class MouseButton(internal val n: Int) { Left(0), Middle(1), Right(2), None(3) }
object TerminalMice {
    /** What a mouse's doing at [col], [row] (from 0) sends to the program; null: it is the app's own (selecting, scrolling). Shift keeps it for the app. */
    fun bytes(m: TerminalModes, does: MouseDoes, button: MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean = false, ctrl: Boolean = false): String? {
        if (shift || col < 0 || row < 0) return null
        when (m.mouse) { TerminalMouse.Off, TerminalMouse.NotKnown -> return null; TerminalMouse.Press -> if (does == MouseDoes.Move) return null; TerminalMouse.Drag -> if (does == MouseDoes.Move && button == MouseButton.None) return null; TerminalMouse.All -> Unit }
        val code = when (does) { MouseDoes.WheelUp -> 64; MouseDoes.WheelDown -> 65; MouseDoes.Move -> 32 + button.n; else -> button.n } + (if (alt) 8 else 0) + if (ctrl) 16 else 0
        if (m.mouseSgr) return "\u001b[<$code;${col + 1};${row + 1}${if (does == MouseDoes.Release) 'm' else 'M'}"
        if (col > 222 || row > 222) return null
        val old = if (does == MouseDoes.Release) (code and 3.inv()) or 3 else code
        return "\u001b[M" + (32 + old).toChar() + (33 + col).toChar() + (33 + row).toChar()
    }
}
