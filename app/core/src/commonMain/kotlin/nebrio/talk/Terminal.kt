package nebrio.talk

import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.connection.RouteResult
import nebrio.connection.TerminalChannel
import nebrio.connection.TerminalEnd
import nebrio.connection.TerminalOf
import nebrio.model.common.Limits
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.wire.TerminalFrame
import nebrio.model.wire.Interpreter

/**
 * The agent's own terminal on the phone: its channel, keys and
 * size, bytes in and out. Drawing the screen is the drawer's: [output] carries what the terminal wrote, and the picture
 * holds the latest whole screen. The size is sent only when the person types or takes it; watching never sends it.
 */
class TerminalPage internal constructor(private val screen: ViewedSession) {
    private val talk get() = screen.talk
    private val flow = MutableStateFlow<TerminalPicture>(TerminalPicture.Closed)
    /** A screen that can't keep up loses the oldest pieces; the picture holds the whole screen, so nothing stays wrong. */
    private val out = MutableSharedFlow<String>(extraBufferCapacity = 256, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    @Volatile private var channel: TerminalChannel? = null
    @Volatile private var wantSize: Pair<Int, Int>? = null
    @Volatile private var sentSize: Pair<Int, Int>? = null
    private var bytesIn = 0L
    private var bytesOut = 0L
    /** What the program would do outside the terminal is taken out here, for every drawer. */
    private var guard = nebrio.window.TerminalGuard()
    private val pasteFlow = MutableStateFlow<PasteAsk?>(null)
    private val linkFlow = MutableStateFlow<LinkAsk?>(null)
    private val keysFlow = MutableStateFlow(nebrio.model.device.KeysTo.Window)
    /** Several lines wait for a yes before they are pasted. */
    val pasteQuestion: StateFlow<PasteAsk?> get() = pasteFlow
    /** An address in the terminal was pressed: shown whole, opened only by a yes. */
    val linkQuestion: StateFlow<LinkAsk?> get() = linkFlow
    /** Where the keys go now; the words for it are [keysLine], drawn outside the terminal's area, always. */
    val keysTo: StateFlow<nebrio.model.device.KeysTo> get() = keysFlow
    val keysLine: String get() = nebrio.window.WordsWindow.keysTo(keysFlow.value, nebrio.window.WordsWindow.leaveKey)
    /**
     * Each open and each close is a new attempt. What comes back for an older one (a channel, a
     * frame) is dropped: a terminal closed while it was still opening stays closed, and nothing opens behind it.
     */
    private val lock = Any()
    private var attempt = 0L
    private fun show(mine: Long, p: TerminalPicture) = synchronized(lock) { if (attempt == mine) flow.value = p }

    val picture: StateFlow<TerminalPicture> get() = flow
    /** What the terminal wrote, as it came (after the first whole screen). */
    val output: SharedFlow<String> get() = out

    internal fun start() { screen.scope.launch { flow.collect { screen.poke() } } }

    /** Opens the channel; one that is open already stays. */
    fun open() {
        val i = screen.input()
        val why = when {
            i.view == null -> talk.notSent(NotSentWhy.Forgotten, i.serverName)
            !i.live -> Words.notConnectedNothingSent(i.serverName)
            Feature.Terminal !in i.features -> Words.notOnThisServer()
            else -> null
        }
        val mine = synchronized(lock) {
            if (channel != null) return
            flow.value = if (why == null) TerminalPicture.Opening else TerminalPicture.Failed(why)
            ++attempt
        }
        if (why != null) return
        screen.scope.launch {
            // The connection's own route (PROTOCOL §8): the same pins, certificate and address as the live connection.
            val ch = when (val r = talk.connections.server(screen.server)?.routes?.openTerminal(TerminalOf.Session(i.id, Earlier))) {
                is RouteResult.Ok -> r.value
                is RouteResult.NotConnected -> return@launch show(mine, TerminalPicture.Failed(Words.notConnectedNothingSent(i.serverName)))
                else -> return@launch show(mine, TerminalPicture.Failed((r as? RouteResult.TurnedDown)?.refusal?.let(Words::refusal) ?: Words.terminalDidntOpen()))
            }
            val wanted = synchronized(lock) {
                (attempt == mine).also { if (it) { channel = ch; bytesIn = 0; bytesOut = 0; sentSize = null } }
            }
            if (!wanted) { ch.close(); return@launch }
            talk.log.note("terminal.open")
            // One reader: the program's writing keeps its order, and the end comes after the last of it.
            for (f in ch.frames) frame(ch, f)
            closed(ch, (ch.ended.await() as? TerminalEnd.Closed)?.code)
        }
    }

    /** Nothing goes to a terminal any more: its channel, a paste that waited for a yes, and the keys. Called under [lock]. */
    private fun setFree() {
        channel?.close(); channel = null
        pasteFlow.value = null; keysFlow.value = nebrio.model.device.KeysTo.Window
    }

    /** A frame of [ch]: shown only while [ch] is the terminal on screen, never after it was closed. */
    private fun frame(ch: TerminalChannel, f: TerminalFrame) {
        var wentTo: SessionId? = null
        synchronized(lock) {
            if (channel !== ch) return
            bytesIn += Interpreter.write(f).length
            when (f) {
                is TerminalFrame.Screen -> {
                    val lines = f.lines.map { Visible.reveal(it).text }
                    guard = nebrio.window.TerminalGuard(f)
                    // Only the first screen carries the earlier lines; a later one leaves them as they were.
                    val before = f.before.map { Visible.reveal(it).text }.ifEmpty { (flow.value as? TerminalPicture.Open)?.before.orEmpty() }
                    flow.value = TerminalPicture.Open(f.cols, f.rows, lines, f.cursorRow, f.cursorCol, Words.sizeFrom(f.sizeFrom, desktop = screen.talk.platform.device.desktop), bytesIn, bytesOut,
                        firstScreen(lines, f.cursorRow, f.cursorCol), WordsTalkPages.terminalSpoken(lines.map { it.trim() }.filter { it.isNotEmpty() }.joinToString(". ")), guard.modes, before)
                }
                is TerminalFrame.Output -> { val safe = guard.pass(f.data); if (safe.isNotEmpty()) out.tryEmit(safe); (flow.value as? TerminalPicture.Open)?.let { flow.value = it.copy(bytesIn = bytesIn, modes = guard.modes) } }
                is TerminalFrame.Session -> wentTo = f.sessionId
                is TerminalFrame.Ended -> { setFree(); flow.value = TerminalPicture.Ended(Words.terminalEnded(f.why, desktop = screen.talk.platform.device.desktop), f.why == "closed_unwatched") }
                else -> Unit // a frame from a newer server: left alone
            }
        }
        wentTo?.let { screen.followTo(it) }
    }

    private fun closed(ch: TerminalChannel, code: Int?) = synchronized(lock) {
        // Not ours any more: closed here, or its last frame said why it ended.
        if (channel === ch) { setFree(); flow.value = TerminalPicture.Ended(if (code == nebrio.connection.CloseCodes.Removed) Words.terminalEnded("device_removed", desktop = screen.talk.platform.device.desktop) else Words.terminalClosed(), false) }
        talk.log.note("terminal.closed", "in" to bytesIn, "out" to bytesOut)
    }

    /** Keys typed (text, or a key's bytes from [Keys]). The size the person has on screen goes first. */
    fun type(keys: String) = toProgram(keys, typed = true)
    private fun toProgram(bytes: String, typed: Boolean) {
        val ch = channel ?: return
        if (bytes.isEmpty() || !talk.live(screen.server)) return
        if (typed) sendSizeIfWanted(ch)
        if (!ch.input(bytes)) return
        // Under the lock: a screen frame drawn meanwhile isn't undone by an older picture with the new count.
        synchronized(lock) {
            if (channel !== ch) return
            bytesOut += bytes.length
            (flow.value as? TerminalPicture.Open)?.let { flow.value = it.copy(bytesOut = bytesOut) }
        }
    }
    /** The arrows as the program asked for them. */
    fun key(k: Keys) = type(if (modes().cursorKeysApp && k in Arrows) "\u001bO" + k.bytes.last() else k.bytes)
    private fun modes() = (flow.value as? TerminalPicture.Open)?.modes ?: nebrio.window.TerminalModes()

    // ---- pasting, the mouse, links, finding, where the keys go

    /** The person pasted [text]. Several lines wait for a yes unless the program is known to take a paste as one piece. */
    fun paste(text: String) {
        val clean = nebrio.window.Pasting.clean(text)
        if (clean.isEmpty() || channel == null) return
        val q = nebrio.model.device.PasteQuestion(nebrio.window.Pasting.lines(clean), clean.substringBefore('\n').take(FirstLine), modes().takesOnePiece)
        if (q.asks) pasteFlow.value = PasteAsk(nebrio.window.WordsWindow.pasteAsk(q.lines), nebrio.window.WordsWindow.pasteSays, Visible.line(q.firstLine), q.lines, nebrio.window.WordsWindow.pasteYes, nebrio.window.WordsWindow.pasteNo, clean)
        else { pasteFlow.value = null; put(clean) }
    }
    fun pasteYes() { val q = pasteFlow.value ?: return; pasteFlow.value = null; put(q.text) }
    fun pasteNo() { pasteFlow.value = null }
    private fun put(clean: String) = type(nebrio.window.Pasting.bytes(clean, modes().takesOnePiece == true))

    /** The mouse over the terminal. False: it isn't the program's (it didn't ask for it, or Shift is held): select or scroll here. */
    fun mouse(does: nebrio.window.MouseDoes, button: nebrio.window.MouseButton, col: Int, row: Int, shift: Boolean, alt: Boolean = false, ctrl: Boolean = false): Boolean {
        val b = nebrio.window.TerminalMice.bytes(modes(), does, button, col, row, shift, alt, ctrl) ?: return false
        toProgram(b, typed = false); return true
    }

    /** An address was pressed: one the drawer's terminal has for that place, or one found in the drawn line by [nebrio.window.TerminalLinks.at]. */
    fun link(address: String) { if (nebrio.window.TerminalLinks.web(address)) linkFlow.value = LinkAsk(nebrio.window.WordsWindow.openLink, address, nebrio.window.WordsWindow.openYes, nebrio.window.WordsWindow.ownerNo) }
    fun linkYes() { val a = linkFlow.value ?: return; linkFlow.value = null; talk.platform.outside.openWeb(a.address) }
    fun linkNo() { linkFlow.value = null }

    /** The person clicked into the terminal, or pressed the key that gives the keys back ([nebrio.window.WordsWindow.leaveKey]). */
    fun keysTo(to: nebrio.model.device.KeysTo) { keysFlow.value = if (channel == null) nebrio.model.device.KeysTo.Window else to }

    /** The size this view has; remembered, sent only when the person types or [takeSize]. A view smaller or larger than a terminal may be asks for the nearest size there is. */
    fun resize(cols: Int, rows: Int) {
        // A view not laid out yet has no size to remember.
        if (cols <= 0 || rows <= 0) return
        wantSize = cols.coerceIn(Limits.TERMINAL_COLS_MIN, Limits.TERMINAL_COLS_MAX) to rows.coerceIn(Limits.TERMINAL_ROWS_MIN, Limits.TERMINAL_ROWS_MAX)
    }
    /** The person takes the size explicitly. */
    fun takeSize() { channel?.let { sendSizeIfWanted(it) } }

    private fun sendSizeIfWanted(ch: TerminalChannel) {
        val w = wantSize ?: return
        if (w == sentSize) return
        if (ch.resize(w.first, w.second)) sentSize = w
    }

    fun close() = synchronized(lock) {
        attempt++
        setFree(); linkFlow.value = null
        if (flow.value !is TerminalPicture.Ended && flow.value !is TerminalPicture.Failed) flow.value = TerminalPicture.Closed
    }

    private companion object {
        /** How many earlier lines are asked for: all the contract gives, for there is no second asking. */
        const val Earlier = Limits.TERMINAL_EARLIER
        /** Letters of a paste's first line in the question: it is there to know the paste again by, and the widest terminal would show no more. */
        const val FirstLine = Limits.TERMINAL_COLS_MAX
        val Arrows = setOf(Keys.Up, Keys.Down, Keys.Right, Keys.Left)
    }

    enum class Keys(val bytes: String) {
        Enter("\r"), Escape("\u001b"), Tab("\t"), ShiftTab("\u001b[Z"), Backspace("\u007f"), Up("\u001b[A"), Down("\u001b[B"), Right("\u001b[C"), Left("\u001b[D"), CtrlC("\u0003"), CtrlD("\u0004")
    }
}

/**
 * The screen as output a terminal takes: cleared, the cursor home, the lines (revealed, so no
 * control of the server's reaches the drawer's terminal), then the cursor put where it is (1-based in the escape).
 */
internal fun firstScreen(lines: List<String>, row: Int, col: Int): String =
    "\u001b[2J\u001b[H" + lines.joinToString("\r\n") { it.replace('\n', ' ') } + "\u001b[${row + 1};${col + 1}H"

sealed interface TerminalPicture {
    data object Closed : TerminalPicture
    data object Opening : TerminalPicture
    @Immutable data class Open(val cols: Int, val rows: Int, val lines: List<String>, val cursorRow: Int, val cursorCol: Int, val sizeFrom: String, val bytesIn: Long, val bytesOut: Long,
        /**
         * The first screen as output a terminal takes: cleared, its lines, the cursor put where it
         * is. A drawer feeds it to its terminal as it feeds [TerminalPage]'s output, so both come the same way. The
         * contract's screen has no colours or attributes, so neither does this.
         */
        val firstScreen: String = "",
        /** The screen for a screen reader ([WordsTalkPages.terminalSpoken]). */
        val spoken: String = "",
        /** What the program has switched on, kept up with what it wrote. */
        val modes: nebrio.window.TerminalModes = nebrio.window.TerminalModes(),
        /** The lines before the first screen, oldest first: to scroll and find in ([nebrio.window.TerminalFind]). */
        val before: List<String> = emptyList()) : TerminalPicture
    /** [canPickUp]: the terminal was closed for being unwatched; the conversation can be picked up. */
    data class Ended(val says: String, val canPickUp: Boolean) : TerminalPicture
    data class Failed(val says: String) : TerminalPicture
}

/** [first]: the first line of what is to be pasted. */
@Immutable data class PasteAsk(val title: String, val says: String, val first: String, val lines: Int, val yes: String, val no: String, internal val text: String) { override fun toString() = "PasteAsk($lines lines)" }
/** [address]: where it leads, whole. */
@Immutable data class LinkAsk(val title: String, val address: String, val yes: String, val no: String)
