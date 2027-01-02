package nebrio.talk

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.WordsCommon
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.ToolCallNow
import nebrio.model.sessions.ToolCallsList
import nebrio.model.sessions.ToolCallsNow
import nebrio.model.wire.ReadToolCalls
import nebrio.model.wire.StopToolCall
import nebrio.sending.RequestIds

/** Calls to tool servers that run now, and how one is broken off: the agent has to do that itself, and it is asked. "None" only where somebody looked. */
object WordsToolCalls {
    const val title = "Running tool calls"
    const val reading = "Loading tool calls…"
    const val empty = "No tool calls running."
    const val stopTurn = "Stop"
    const val askToStop = "Ask it to stop this"
    const val asked = "The agent has been asked, and stops it when it gets to that."
    const val waits = "Its turn waits for this"
    const val background = "Runs in the background"
    const val ended = "It has already ended."
    const val boxHasWords = "The agent wasn't asked: there is unsent text in the terminal."
    const val questionOpen = "Answer the open question in this session first. Then the agent can be asked."
    const val notKnown = "Whether the agent was asked isn't certain. Check the list again."

    fun calls(n: Int): String = if (n == 1) "1 tool call" else "$n tool calls"
    fun commands(n: Int): String = if (n == 1) "1 command" else "$n commands"

    /** What runs beside the conversation, for a card: null: nothing runs, or nothing is known. */
    fun card(commands: Int, calls: ToolCallsNow?): String? = both(commands, calls) ?: if (commands > 0) nebrio.home.WordsHome.background(commands) else null
    fun cardSpoken(commands: Int, calls: ToolCallsNow?): String? = spoken(commands, calls) ?: card(commands, calls)

    /** The same for the bar above the box and the link to the sheet, with the commands nobody can tell about. */
    fun session(commands: Int, cantTell: Int, calls: ToolCallsNow?): String? {
        val b = both(commands, calls) ?: return if (commands > 0 || cantTell > 0) Words.background(commands, cantTell) else null
        return listOfNotNull(b, if (cantTell > 0) Words.background(0, cantTell) else null).joinToString("; ")
    }
    fun sessionSpoken(commands: Int, cantTell: Int, calls: ToolCallsNow?): String? {
        val b = spoken(commands, calls) ?: return session(commands, cantTell, calls)
        return listOfNotNull(b, if (cantTell > 0) Words.background(0, cantTell) else null).joinToString("; ")
    }

    /** null: no call runs, or it isn't known; then only the commands are said, in words of their own. */
    private fun both(commands: Int, calls: ToolCallsNow?): String? {
        val n = calls?.running?.takeIf { it > 0 } ?: return null
        return if (commands > 0) commands(commands) + " · " + calls(n) else calls(n)
    }
    private fun spoken(commands: Int, calls: ToolCallsNow?): String? {
        val n = calls?.running?.takeIf { it > 0 } ?: return null
        return (if (commands > 0) commands(commands) + " and " + calls(n) else calls(n)) + (if (commands + n == 1) " runs" else " run")
    }

    /** Names somebody else chose, on one line, nothing hidden in them. */
    fun name(server: String, tool: String): String = Visible.line(server) + " · " + Visible.line(tool)
    fun where(w: ToolCallNow.Where): String? = when (w) { ToolCallNow.Where.Turn -> waits; ToolCallNow.Where.Background -> background; ToolCallNow.Where.Unknown -> null }
    fun helper(purpose: String?): String = purpose?.takeIf { it.isNotBlank() }?.let { "Called by the sub-agent “${Visible.line(it)}”" } ?: "Called by a sub-agent"
    fun more(n: Int): String = if (n == 1) "And 1 more." else "And $n more."
    fun spoken(name: String, ran: String, where: String?, helper: String?, asked: String?): String = WordsCommon.sentences("Call to $name", "runs for $ran", where, helper, asked)

    fun refused(r: Refusal): String = when (r.cause) {
        Refusal.Cause.Gone -> ended
        Refusal.Cause.TerminalHasWords -> r.says.ifBlank { boxHasWords }
        Refusal.Cause.Busy -> r.says.ifBlank { questionOpen }
        else -> Words.refusal(r)
    }.let { w -> if (r.cause == Refusal.Cause.TerminalHasWords || r.cause == Refusal.Cause.Busy) r.howAtTerminal?.takeIf { it.isNotBlank() }?.let { "$w $it" } ?: w else w }
}

/** One call that runs now. [server] and [tool] are somebody else's words: drawn as text, never as a link, a button or the app's own. */
@Immutable
data class ToolCallLine(
    val callId: String,
    val server: ShortText,
    val tool: ShortText,
    /** Both names on one line. */
    val name: String,
    /** How long it has run: goes on each second; while its computer is away, as long as when it was read. */
    val ran: String,
    /** Whether the turn waits for it; null: the app doesn't know, and nothing is said. */
    val where: String?,
    val helper: String?,
    /** [stopLabel] can be pressed; not offered where [Offer.can] is false without a why. */
    val stop: Offer,
    val stopLabel: String?,
    /** Pressing stops the whole turn, not this call alone. */
    val stopsTurn: Boolean,
    /** The agent was asked and it still runs. */
    val asked: String?,
    val press: Press,
    val spoken: String,
)

/** Shown in one sheet with the commands in the background. */
@Immutable
data class RunningCallsPicture(val status: PageStatus, val calls: List<ToolCallLine>,
    /** "And 3 more.": the server lists the longest first, up to its limit. */
    val more: String?)

/**
 * The calls to tool servers that run now, read when the sheet with the background commands opens and again
 * when the number changes. It opens and closes with [BackgroundPart]. What a call was given or gave back is nowhere here: the answer has no place for it (TS-99).
 */
class RunningCallsPart internal constructor(screen: ViewedSession) : PagePart<ToolCallsList, RunningCallsPicture?>(screen, SessionPage.Background) {
    private data class Key(val session: SessionId, val call: String)
    private val presses = MutableStateFlow<Map<Key, Press>>(emptyMap())
    init { screen.scope.launch { presses.collect { screen.poke() } } }

    override fun request(id: SessionId) = ReadToolCalls(RequestIds.next(), id)
    override fun watchKey(s: SessionSummary?): Any? = s?.callsOut
    override val title: String get() = WordsToolCalls.title
    override val readingWords: String get() = WordsToolCalls.reading
    override val emptyWords: String get() = WordsToolCalls.empty

    override fun build(i: ViewedSession.Input): RunningCallsPicture? {
        val s = st.value
        val got = got(i)
        // None is said only by a reading, and only where the session says that its calls can be told at all.
        val status = status(i, s, got != null && got.calls.isEmpty() && got.total == 0 && i.summary?.callsOut != null)
        if (!status.open || got == null) return RunningCallsPicture(status, emptyList(), null)
        val pressed = presses.value
        val until = if (i.live) maxOf(i.serverNow, got.readAt) else got.readAt
        val turn = screen.changes.stopOffer(i)
        // One in the background that stands among what is waited for has its row there, and "Ask to stop" with it.
        val listed = screen.awaited.listedCalls(i)
        val lines = got.calls.filter { it.callId !in listed }.map { c -> line(c, pressed[Key(i.id, c.callId)] ?: Press.Idle, until, turn, i) }
        val more = (got.total - got.calls.size).takeIf { it > 0 }?.let(WordsToolCalls::more)
        return RunningCallsPicture(status, lines, more)
    }

    /** The line of one call, wherever in the sheet it stands. */
    internal fun lineOf(callId: String, i: ViewedSession.Input): ToolCallLine? {
        val got = got(i)?.takeIf { st.value.open } ?: return null
        val c = got.calls.firstOrNull { it.callId == callId } ?: return null
        return line(c, presses.value[Key(i.id, callId)] ?: Press.Idle, if (i.live) maxOf(i.serverNow, got.readAt) else got.readAt, screen.changes.stopOffer(i), i)
    }

    private fun line(c: ToolCallNow, press: Press, until: Long, turn: Offer, i: ViewedSession.Input): ToolCallLine {
        val name = WordsToolCalls.name(c.server.text, c.tool.text)
        val ran = Words.running(((until - c.startedAt) / 1000).coerceAtLeast(0))
        val where = WordsToolCalls.where(c.where)
        val helper = c.helperId?.let { h -> WordsToolCalls.helper(i.activity?.helpers?.firstOrNull { it.helperId == h }?.purpose?.text) }
        val asked = if (c.stopAskedAt != null || press is Press.Done) WordsToolCalls.asked else null
        val ofTurn = c.where == ToolCallNow.Where.Turn
        val label = when { ofTurn && (turn.can || turn.why != null) -> WordsToolCalls.stopTurn; !ofTurn && c.canStop && asked == null -> WordsToolCalls.askToStop; else -> null }
        val offer = when {
            label == null -> Offer(false, null)
            ofTurn -> turn
            !i.live -> Offer.no(WordsTalkPages.notConnected(i.serverName))
            press == Press.OnItsWay -> Offer(false, null)
            else -> Offer.Yes
        }
        return ToolCallLine(c.callId, c.server, c.tool, name, ran, where, helper, offer, label, ofTurn, asked, press, WordsToolCalls.spoken(name, ran, where, helper, asked))
    }

    /**
     * The one button of a line: the turn is stopped where it waits for the call; else the agent is asked to stop this call,
     * once for each press. An answer that never came is said and never asked again by itself.
     */
    fun stop(callId: String) {
        val i = screen.input()
        val line = lineOf(callId, i) ?: return
        if (!line.stop.can) return
        if (line.stopsTurn) return screen.changes.stop()
        val key = Key(i.id, callId)
        if (!presses.take(key)) return
        screen.scope.launch {
            val p = talk.pressOf(talk.send(screen.server, StopToolCall(RequestIds.next(), i.id, callId)), i.serverName,
                lost = WordsToolCalls.notKnown, refused = { Press.Failed(WordsToolCalls.refused(it)) }) { Press.Done(WordsToolCalls.asked) }
            presses.update { it + (key to p) }
            readAgain()
        }
    }
}
