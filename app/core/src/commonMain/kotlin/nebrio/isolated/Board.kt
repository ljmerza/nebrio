package nebrio.isolated

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.News
import nebrio.manage.*
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.ServerView
import nebrio.model.sealed.StartedBy
import nebrio.model.sessions.Board
import nebrio.model.sessions.BoardRow
import nebrio.model.sessions.BoardUse
import nebrio.model.sessions.HangingLine
import nebrio.model.sessions.HelperState
import nebrio.model.wire.ReadBoard
import nebrio.model.wire.SealedLineChanged
import nebrio.model.wire.ServerEvent
import nebrio.platform.Clock
import nebrio.platform.Ticker

private const val SECOND = 1_000L
private const val MINUTE = 60 * SECOND

/** [name] and [last] are the session's words, in its own style; [state] the app's. [use]: no price known is said, never nought. */
@Immutable data class BoardLine(val key: String, val name: ShortText?, val kind: String, val state: String, val mark: Mark, val marks: List<String>, val last: ShortText?, val time: String?, val use: String?, /** The helper that called for this one; null: the session itself did. */ val under: String?, val opens: HangingLine.Opens?, val spoken: String,
    /** An isolated session's box has the shield, whatever it may do. */ val isolated: Boolean = false, /** "Opus 5.5 / high", where it is known. */ val model: String? = null, /** What it may reach, as small as it goes. */ val reach: String? = null) {
    /** Whether it isn't over. */
    val active: Boolean get() = mark == Mark.Working || mark == Mark.YoursNow || mark == Mark.Waiting
    enum class Mark { Working, YoursNow, Waiting, Done, Failed, Stopped, NotKnown } }
@Immutable data class BoardPicture(val title: String, val state: String?, val again: String?, val rows: List<BoardLine>, val empty: String?, val more: String?, val asOf: String?, val spoken: String) {
    /** Under their two headings, each with how many of them are active. */
    val agents: List<BoardLine> get() = rows.filter { !it.isolated }
    val isolated: List<BoardLine> get() = rows.filter { it.isolated }
}

/** Those at work by what the session itself tells of them: all there is until the computer has told of everyone. */
internal fun boxOf(h: nebrio.talk.HelperLine, session: SessionId, asks: Boolean): BoardLine {
    val (s, m) = if (asks) WordsIsolated.yourTurn to BoardLine.Mark.YoursNow else if (h.running) WordsIsolated.working to BoardLine.Mark.Working else if (h.failed) WordsIsolated.failed to BoardLine.Mark.Failed else h.state to BoardLine.Mark.Done
    return BoardLine("h|" + h.id, h.purpose, WordsIsolated.helper, s, m, emptyList(), h.doing, h.ranFor, h.tokens, null, HangingLine.Opens.HelperPage(session, nebrio.model.common.HelperId(h.id)),
        listOfNotNull(h.purpose.text, "${WordsIsolated.helper}, $s", h.doing?.text, h.ranFor, h.tokens).joinToString(". "))
}

/** An isolated session it started, by what the list tells of it: its box until the computer has told of everyone. */
internal fun boxOf(s: nebrio.model.sessions.SessionSummary, state: nebrio.home.SessionStateLine): BoardLine? {
    val sealed = s.sealed ?: return null
    val m = when (state.kind) {
        nebrio.home.SessionStateLine.Kind.YoursNow -> BoardLine.Mark.YoursNow
        nebrio.home.SessionStateLine.Kind.Working -> BoardLine.Mark.Working
        nebrio.home.SessionStateLine.Kind.Failed -> BoardLine.Mark.Failed
        nebrio.home.SessionStateLine.Kind.Stopped, nebrio.home.SessionStateLine.Kind.HeldBack -> BoardLine.Mark.Stopped
        nebrio.home.SessionStateLine.Kind.Resting, nebrio.home.SessionStateLine.Kind.Review, nebrio.home.SessionStateLine.Kind.Ended -> BoardLine.Mark.Done
        nebrio.home.SessionStateLine.Kind.OutOfReach, nebrio.home.SessionStateLine.Kind.Unknown -> BoardLine.Mark.NotKnown
    }
    val asks = (s.state as? nebrio.model.sessions.SessionState.Waiting)?.question
    val model = modelOf(s); val reach = WordsIsolated.reachShort(sealed.network, sealed.less)
    return BoardLine("i|" + s.id.value, s.name, WordsIsolated.session, state.words, m, WordsIsolated.parts(sealed.less), asks, null, null, null, HangingLine.Opens.SessionPage(s.id),
        listOfNotNull(s.name.text, "${WordsIsolated.session}, ${state.words}", asks?.text, reach, model).joinToString(". "), isolated = true, model = model, reach = reach)
}

private fun modelOf(s: nebrio.model.sessions.SessionSummary) = listOfNotNull(s.model?.label?.ifBlank { null }, nebrio.home.WordsHome.effortOf(s.effort, s.model?.label)).joinToString(" / ").ifEmpty { null }

/**
 * A session's helpers and isolated sessions together, in the server's order: at work, waiting, ended, the newest first. Whose helper one is stands on its line;
 * the order says nothing of it. Asked again when something of it changed, never more often than [EVERY].
 */
class BoardScreen internal constructor(private val link: ServerLink, val server: ServerKey, val session: SessionId, private val ticker: Ticker, private val clock: Clock, parent: CoroutineScope) : ScreenMind(parent) {
    private data class Local(val board: Board? = null, val refused: String? = null, val canRetry: Boolean = false)
    private val local = MutableStateFlow(Local())
    private val view = link.viewOrNull(server)
    private val dirty = Channel<Unit>(Channel.CONFLATED)
    val picture: StateFlow<BoardPicture> = scope.picture(view, local, ticker.now) { v, l, now -> draw(v, l, now) }

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) { link.news(server).collect { n -> if (n is News.Replaced || n is News.Event && concerns(n.event)) dirty.trySend(Unit) } }
        dirty.trySend(Unit)
        scope.launch {
            var last: LocalAt? = null
            for (x in dirty) {
                last?.let { clock.delayUntil(it + EVERY) }
                view.map { it?.live == true }.first { it }
                last = clock.now()
                dirty.tryReceive()   // what came while waiting is in the answer to this one question
                if (view.value?.picture == null) continue
                when (val a = link.act(server) { id, c -> ReadBoard(id, session, c) }) {
                    is Acted.Ok -> local.update { Local(a.value) }
                    is Acted.NotConnected -> dirty.trySend(Unit)
                    else -> { val why = a.notRead(link.view(server)?.value?.name ?: WordsCommon.theServer); local.update { it.copy(refused = why?.says, canRetry = why?.canRetry == true) } }
                }
            }
        }
    }

    private fun concerns(e: ServerEvent): Boolean = when (e) {
        is ServerEvent.SessionActivityEvent -> e.sessionId == session
        is ServerEvent.SessionChanged -> e.session.id == session || (e.session.startedBy as? StartedBy.Session)?.sessionId == session || local.value.board?.rows.orEmpty().any { it is BoardRow.Isolated && it.sessionId == e.session.id }
        is SealedLineChanged -> true
        else -> false
    }

    private fun draw(v: ServerView?, l: Local, now: LocalAt): BoardPicture {
        val name = v?.name ?: WordsCommon.theServer
        val b = l.board
        val state = when { v == null -> WordsCommon.forgotten(); !v.live -> WordsCommon.notConnected(name); l.refused != null -> l.refused; b == null -> WordsIsolated.boardReading; else -> null }
        val rows = b?.rows.orEmpty()
        val names = rows.filterIsInstance<BoardRow.Helper>().associate { it.helperId to it.name.text }
        val lines = rows.mapIndexed { n, r -> line(n, r, (r as? BoardRow.Helper)?.parent?.let { WordsIsolated.under(names[it]) }, v!!, now) }
        return BoardPicture(WordsIsolated.boardTitle, state, if (l.canRetry && v?.live == true) WordsCommon.tryAgain else null, lines, if (b != null && rows.isEmpty() && b.total == 0) WordsIsolated.boardNone else null,
            b?.let { (it.total - rows.size).takeIf { n -> n > 0 }?.let(WordsIsolated::more) }, if (b != null && state != null) WordsIsolated.asItWas(WordsCommon.ago(v!!.local(b.readAt), now)) else null, listOfNotNull(WordsIsolated.boardTitle, state).plus(lines.map { it.spoken }).joinToString(". "))
    }

    private fun line(n: Int, r: BoardRow, under: String?, v: ServerView, now: LocalAt): BoardLine {
        fun time(from: Long, to: Long?): String { val a = v.local(from); if (to == null) ticker.at(now + if (now - a < MINUTE) SECOND else MINUTE); return WordsCommon.duration(maxOf(0, ((to?.let { v.local(it) } ?: now) - a) / 1000)) }
        fun row(key: String, name: ShortText?, kind: String, state: String, mark: BoardLine.Mark, marks: List<String>, last: ShortText?, time: String?, use: BoardUse?, opens: HangingLine.Opens?, isolated: Boolean = true, model: String? = null, reach: String? = null): BoardLine {
            val u = use?.let { "${WordsCommon.tokens(it.tokens)}, " + (it.microUsd?.let { m -> WordsCommon.money(nebrio.model.common.Money(m)) } ?: WordsIsolated.noPrice) }
            return BoardLine(key, name, kind, state, mark, marks, last, time, u, under, opens, listOfNotNull(name?.text, "$kind, $state", under, marks.takeIf { it.isNotEmpty() }?.joinToString(", "), last?.text, reach, model, time, u).joinToString(". "), isolated, model, reach)
        }
        return when (r) {
            is BoardRow.Helper -> { val asks = v.picture?.sessions?.get(session)?.asks.orEmpty().any { it.helper?.id == r.helperId }
                val (s, m) = if (asks && r.state == HelperState.Running) WordsIsolated.yourTurn to BoardLine.Mark.YoursNow else when (r.state) { HelperState.Running -> WordsIsolated.working to BoardLine.Mark.Working; HelperState.Succeeded -> WordsIsolated.done to BoardLine.Mark.Done; HelperState.Failed -> WordsIsolated.failed to BoardLine.Mark.Failed; HelperState.Stopped -> WordsIsolated.stopped to BoardLine.Mark.Stopped
                    HelperState.EndedUnknown -> WordsIsolated.endedSomehow to BoardLine.Mark.NotKnown; HelperState.Unknown -> WordsIsolated.stateUnknown to BoardLine.Mark.NotKnown }
                row("h|" + r.helperId.value, r.name, WordsIsolated.helper, s, m, emptyList(), r.last, r.startedAt?.takeIf { r.endedAt != null || r.state == HelperState.Running }?.let { time(it, r.endedAt) }, r.use, HangingLine.Opens.HelperPage(session, r.helperId), isolated = false) }
            is BoardRow.Isolated -> { val listed = v.picture?.sessions?.get(r.sessionId); val (s, m) = when (r.state) { BoardRow.Isolated.State.Working -> WordsIsolated.working to BoardLine.Mark.Working; BoardRow.Isolated.State.Waiting -> WordsIsolated.yourTurn to BoardLine.Mark.YoursNow; BoardRow.Isolated.State.Done -> WordsIsolated.done to BoardLine.Mark.Done
                    BoardRow.Isolated.State.Failed -> WordsIsolated.failed to BoardLine.Mark.Failed; BoardRow.Isolated.State.TimedOut -> WordsIsolated.timeUp to BoardLine.Mark.Stopped; BoardRow.Isolated.State.Stopped -> WordsIsolated.stopped to BoardLine.Mark.Stopped
                    BoardRow.Isolated.State.EndedUnknown -> WordsIsolated.endedSomehow to BoardLine.Mark.NotKnown; BoardRow.Isolated.State.Unknown -> WordsIsolated.stateUnknown to BoardLine.Mark.NotKnown }
                row("i|" + r.sessionId.value, r.name, WordsIsolated.session, s, m, WordsIsolated.parts(r.less), r.last, time(r.startedAt, r.endedAt), r.use, HangingLine.Opens.SessionPage(r.sessionId),
                    model = listed?.let(::modelOf), reach = (listed?.sealed?.let { b -> WordsIsolated.reachShort(b.network, b.less) } ?: r.less?.let { l -> WordsIsolated.reachShort(nebrio.model.sessions.SessionSummary.Sealed.Network.Less, l) })) }
            is BoardRow.Waiting -> row("w|" + r.waitId, r.name, WordsIsolated.session, WordsIsolated.waits(r.place), BoardLine.Mark.Waiting, WordsIsolated.parts(r.less), null, null, null, HangingLine.Opens.LineEntry(r.waitId))
            is BoardRow.Unrecognised -> row("u|$n", null, WordsIsolated.session, WordsIsolated.rowUnknown, BoardLine.Mark.NotKnown, emptyList(), null, null, null, null)
        }
    }

    fun tryAgain() { local.update { it.copy(refused = null, canRetry = false) }; dirty.trySend(Unit) }
    override fun close() { dirty.close(); super.close() }

    companion object {
        /** Two rows can't be read in less. */
        const val EVERY = 3_000L
    }
}
