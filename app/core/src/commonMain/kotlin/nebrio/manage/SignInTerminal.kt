package nebrio.manage

import kotlinx.coroutines.CoroutineScope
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
import nebrio.model.common.AgentKind
import nebrio.model.common.AttemptId
import nebrio.model.common.Limits
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.device.PasteQuestion
import nebrio.model.wire.TerminalFrame
import nebrio.talk.PasteAsk
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import nebrio.talk.Visible
import nebrio.talk.WordsTalkPages
import nebrio.talk.firstScreen
import nebrio.window.Pasting
import nebrio.window.TerminalGuard
import nebrio.window.TerminalModes
import nebrio.window.WordsWindow

/**
 * TS-97: the terminal the agent's own sign-in runs in, drawn as any terminal is ([TerminalPicture]
 * and [output]). One channel at a time. Nothing of it is kept: no earlier lines are asked for or held, a
 * closed or ended one leaves no screen behind, nothing is logged, and what was typed is never sent again. Losing the channel says
 * so; while the sign-in runs it can be opened again. No address in it is a link: the only page offered is the one the server
 * passed ([SigningInPicture.page]).
 */
class SignInTerminal internal constructor(private val scope: CoroutineScope, private val link: ServerLink, private val server: ServerKey, private val agent: AgentKind,
    private val desktop: Boolean = false) {
    private val W get() = WordsAgentAccounts
    private val flow = MutableStateFlow<TerminalPicture>(TerminalPicture.Closed)
    private val out = MutableSharedFlow<String>(extraBufferCapacity = OutputHeld, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    private val pasteFlow = MutableStateFlow<PasteAsk?>(null)
    private val lock = Any()
    private var turn = 0L
    private var channel: TerminalChannel? = null
    private var guard = TerminalGuard()
    private var wantSize: Pair<Int, Int>? = null
    private var sentSize: Pair<Int, Int>? = null

    val picture: StateFlow<TerminalPicture> get() = flow
    /** What the terminal wrote after its first whole screen; not held for who comes later. */
    val output: SharedFlow<String> get() = out
    /** Several lines wait for a yes before they are pasted. */
    val pasteQuestion: StateFlow<PasteAsk?> get() = pasteFlow
    /** On its way or open: keep the screen out of screenshots and of the list of running apps. */
    val up: Boolean get() = flow.value.let { it is TerminalPicture.Open || it is TerminalPicture.Opening }

    /**
     * Opens the terminal of [attemptId]; one already on its way or open is left as it is. [ready] waits until the sign-in has a
     * terminal: null when it has one, else why there is none.
     */
    internal fun open(attemptId: String, ready: suspend () -> String? = { null }) {
        val mine = synchronized(lock) { if (up) return; flow.value = TerminalPicture.Opening; ++turn }
        scope.launch {
            fun fail(says: String) = synchronized(lock) { if (turn == mine) flow.value = TerminalPicture.Failed(says) }
            val name = link.view(server)?.value?.name ?: WordsCommon.theServer
            ready()?.let { fail(it); return@launch }
            if (synchronized(lock) { turn != mine }) return@launch
            val ch = when (val o = link.routes(server)?.openTerminal(TerminalOf.SignIn(AttemptId(attemptId)))) {
                is RouteResult.Ok -> o.value
                is RouteResult.TurnedDown -> { fail(o.refusal?.let { if (it.cause == Refusal.Cause.Gone) W.terminalOver else WordsCommon.refusal(it, name) } ?: W.terminalLost); return@launch }
                else -> { fail(W.terminalLost); return@launch }
            }
            val wanted = synchronized(lock) { if (turn == mine) { channel = ch; sentSize = null; sendSize(ch); true } else false }
            if (!wanted) { ch.close(); return@launch }
            for (f in ch.frames) frame(ch, f)
            closed(ch, (ch.ended.await() as? TerminalEnd.Closed)?.code)
        }
    }

    private fun frame(ch: TerminalChannel, f: TerminalFrame) = synchronized(lock) {
        if (channel !== ch) return@synchronized
        when (f) {
            is TerminalFrame.Screen -> {
                val lines = f.lines.map { Visible.reveal(it).text }
                guard = TerminalGuard(f)
                flow.value = TerminalPicture.Open(f.cols, f.rows, lines, f.cursorRow, f.cursorCol, "", 0, 0, firstScreen(lines, f.cursorRow, f.cursorCol),
                    WordsTalkPages.terminalSpoken(lines.map { it.trim() }.filter { it.isNotEmpty() }.joinToString(". ")), guard.modes)
            }
            is TerminalFrame.Output -> { val safe = guard.pass(f.data); if (safe.isNotEmpty()) out.tryEmit(safe); (flow.value as? TerminalPicture.Open)?.let { flow.value = it.copy(modes = guard.modes) } }
            is TerminalFrame.Ended -> end(ch, W.terminalEnded(agent))
            else -> Unit
        }
    }
    private fun closed(ch: TerminalChannel, code: Int?) = synchronized(lock) {
        if (channel === ch) end(ch, if (code == nebrio.connection.CloseCodes.Removed) nebrio.talk.Words.terminalEnded("device_removed", desktop) else W.terminalLost)
    }
    private fun end(ch: TerminalChannel, says: String) { ch.close(); channel = null; pasteFlow.value = null; guard = TerminalGuard(); flow.value = TerminalPicture.Ended(says, false) }

    private fun modes() = (flow.value as? TerminalPicture.Open)?.modes ?: TerminalModes()
    /** Keys typed. With no way to the server they go nowhere, and aren't held for later. */
    fun type(keys: String) = synchronized(lock) { channel?.let { if (keys.isNotEmpty() && link.canAct(server)) { sendSize(it); it.input(keys) } }; Unit }
    fun key(k: TerminalPage.Keys) = type(if (modes().cursorKeysApp && k in Arrows) "\u001bO" + k.bytes.last() else k.bytes)

    fun paste(text: String) {
        val clean = Pasting.clean(text)
        if (clean.isEmpty() || synchronized(lock) { channel } == null) return
        val q = PasteQuestion(Pasting.lines(clean), clean.substringBefore('\n').take(PasteShown), modes().takesOnePiece)
        if (q.asks) pasteFlow.value = PasteAsk(WordsWindow.pasteAsk(q.lines), WordsWindow.pasteSays, Visible.line(q.firstLine), q.lines, WordsWindow.pasteYes, WordsWindow.pasteNo, clean) else put(clean)
    }
    fun pasteYes() { val q = pasteFlow.value ?: return; pasteFlow.value = null; put(q.text) }
    fun pasteNo() { pasteFlow.value = null }
    private fun put(clean: String) { pasteFlow.value = null; type(Pasting.bytes(clean, modes().takesOnePiece == true)) }

    /** The room the terminal has on this screen. Nobody works in this one but who signs in, so it is sent at once. */
    fun resize(cols: Int, rows: Int) = synchronized(lock) { if (cols > 0 && rows > 0) { wantSize = cols.coerceIn(Limits.TERMINAL_COLS_MIN, Limits.TERMINAL_COLS_MAX) to rows.coerceIn(Limits.TERMINAL_ROWS_MIN, Limits.TERMINAL_ROWS_MAX); channel?.let(::sendSize) }; Unit }
    private fun sendSize(ch: TerminalChannel) { val w = wantSize ?: return; if (w != sentSize && ch.resize(w.first, w.second)) sentSize = w }

    /** Puts it away; the sign-in on the server goes on. */
    fun close() = synchronized(lock) { turn++; channel?.close(); channel = null; pasteFlow.value = null; guard = TerminalGuard(); flow.value = TerminalPicture.Closed }

    private companion object {
        /** Pieces of output held for a screen that draws slowly; the oldest go, and the next whole screen mends it. */
        const val OutputHeld = 256
        /** Of a paste's first line, enough to recognise it. */
        const val PasteShown = 200
        val Arrows = setOf(TerminalPage.Keys.Up, TerminalPage.Keys.Down, TerminalPage.Keys.Right, TerminalPage.Keys.Left)
    }
}
