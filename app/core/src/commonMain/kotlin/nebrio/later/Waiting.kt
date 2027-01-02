package nebrio.later

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Acted
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.YesKeeper
import nebrio.manage.YesQuestion
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.press
import nebrio.model.common.LocalAt
import nebrio.model.common.MessageId
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerView
import nebrio.model.schedules.Schedule
import nebrio.model.schedules.ScheduleState
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.sessions.Later
import nebrio.model.sessions.QueuedMessage
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.PauseSchedule
import nebrio.model.wire.RemoveSchedule
import nebrio.model.wire.RunScheduleNow
import nebrio.platform.Ticker
import nebrio.talk.Offer
import nebrio.talk.Visible
import java.time.ZoneId

/** What the page needs of a session's box, for a message that already waits there. */
interface WaitingMessages {
    /** Opens the session with this message being changed (held on the server meanwhile). */
    fun change(server: ServerKey, session: SessionId, message: MessageId)
    /** Takes it back; its words come to the session's box, never lost. */
    fun recall(server: ServerKey, session: SessionId, message: MessageId)
}

/**
 * One thing that waits. [mark] draws it: due now, waiting for its moment, paused, stopped, ended. The words of a message are
 * the person's own; [where] names the session or folder. [next] is in the server's time zone (named), [nextForYou] in the
 * phone's where the clocks differ.
 */
@Immutable data class WaitingLine(val key: String, val server: ServerKey, val computer: String?, val mark: Mark, val what: String, val words: String, val where: String,
    val often: String, val next: String?, val nextForYou: String?, val state: String?, val last: String?, val failures: String?, val files: String?, val setBy: String?,
    val session: SessionId?, val change: Offer, val runNow: Offer, val runNowLabel: String, val pause: Offer, val startAgain: Offer, val remove: Offer, val removeLabel: String, val press: Press, val spoken: String,
    /** What was chosen for a session that starts later ([StartChoices]); empty: a message. */ val choices: List<String> = emptyList(),
    /** What helps after [press] was refused; null: nothing here. */ val wayOut: WayOut? = null) {
    enum class Mark { Due, Waiting, Paused, Stopped, Ended, Unknown }
}
@Immutable data class WaitingPicture(val title: String, val lines: List<WaitingLine>, val empty: String?,
    /** Servers whose own things can't be shown whole: not connected, as last heard. */
    val notes: List<String>, val question: YesQuestion?, val spoken: String,
    /** The same server by server, each with how it stands, and that in words. */
    val parts: nebrio.model.device.AllServers<WaitingLine> = nebrio.model.device.AllServers(emptyList()), val servers: List<nebrio.connection.ServerSays> = emptyList())

/** Everything that waits to go, of [only] or of every server, what waits for the person first and then in the order it will go. */
class WaitingScreen internal constructor(private val link: ServerLink, val only: ServerKey?, private val ticker: Ticker, private val phone: ZoneId,
    private val messages: WaitingMessages, private val openForm: (ServerKey, Schedule) -> Unit, private val ways: OpensWayOut, parent: CoroutineScope) : ScreenMind(parent) {
    private val presses = MutableStateFlow<Map<String, Press>>(emptyMap())
    private val yes = YesKeeper()
    /** What the last refusal of a line was, by its key. [Refused.revision]: of this one only; changed since, it can be tried again. */
    private val refused = MutableStateFlow<Map<String, Refused>>(emptyMap())
    private data class Refused(val way: WayOut?, val never: Boolean, val revision: String?)
    val picture: StateFlow<WaitingPicture> = scope.picture(link.servers, presses, yes.question, ticker.now) { vs, ps, q, now -> draw(vs, ps, q, now) }

    private companion object {
        // The order of the page: what waits for the person first, for nothing goes on without them; then in the order it will go.
        const val FOR_YOU = 0; const val DUE = 1; const val AT_A_TIME = 2; const val SOME_TIME = 3; const val PAUSED = 4; const val ENDED = 5
    }
    private class Row(val line: WaitingLine, val rank: Int, val at: LocalAt)

    private fun draw(all: List<ServerView>, ps: Map<String, Press>, q: YesQuestion?, now: LocalAt): WaitingPicture {
        val views = all.filter { only == null || it.record.key == only }
        val rows = views.flatMap { v -> rows(v, all.size > 1 && only == null, ps, now) }.sortedWith(compareBy({ it.rank }, { it.at }, { it.line.key }))
        val notes = views.mapNotNull { v ->
            if (v.live) null else WordsCommon.notConnected(v.name)
        } + views.mapNotNull { v -> v.picture?.schedulesLost?.let { WordsLater.lost(it, v.name) } }
        // "Nothing" only where it is known: a server never heard from says so instead.
        val empty = if (rows.isEmpty() && views.any { it.picture != null }) WordsLater.nothing else null
        val parts = nebrio.connection.OverServers.of(views, emptySet()) { v -> rows.filter { it.line.server == v.record.key }.map { it.line } }
        return WaitingPicture(WordsLater.title, rows.map { it.line }, empty, notes, q, listOfNotNull(WordsLater.title, empty, rows.size.takeIf { it > 0 }?.toString()).joinToString(". "), parts, nebrio.connection.OverServers.says(parts, views, now))
    }

    private fun rows(v: ServerView, several: Boolean, ps: Map<String, Press>, now: LocalAt): List<Row> {
        val p = v.picture ?: return emptyList()
        val schedules = p.schedules.orEmpty()
        val shown = schedules.map { it.id }.toSet()
        val computer = if (several) v.name else null
        return schedules.map { schedule(v, it, computer, ps, now) } + p.sessions.values.flatMap { s ->
            // One a schedule put there is that schedule's line already (its state says what it waits for), but for one that waits for nothing but the person.
            s.queue.filter { it.where == QueuedMessage.Where.KeptByServer && (it.scheduleId == null || it.scheduleId !in shown || it.heldBecause == QueuedMessage.HeldBecause.MayHaveArrived) }.map { queued(v, s, it, computer, ps, now) }
        }
    }

    private fun schedule(v: ServerView, s: Schedule, computer: String?, ps: Map<String, Press>, now: LocalAt): Row {
        val p = v.picture!!
        val key = "s|${v.record.key.value}|${s.id}"
        val zoneName = p.facts.timeZone; val zone = ServerTimes.zone(zoneName)
        val press = ps[key] ?: Press.Ready
        val st = s.state
        val mark = when {
            st is ScheduleState.Ended -> WaitingLine.Mark.Ended
            st is ScheduleState.Stopped -> WaitingLine.Mark.Stopped
            s.paused -> WaitingLine.Mark.Paused
            st is ScheduleState.Due -> WaitingLine.Mark.Due
            st is ScheduleState.Unrecognised -> WaitingLine.Mark.Unknown
            else -> WaitingLine.Mark.Waiting
        }
        val what = s.what
        val session = (what as? ScheduleWhat.Message)?.sessionId
        val (kind, words, where) = when (what) {
            is ScheduleWhat.Message -> Triple(WordsLater.message, what.text, p.sessions[what.sessionId]?.let { WordsLater.inSession(it.name.text) } ?: WordsLater.sessionUnknown)
            is ScheduleWhat.Start -> Triple(WordsLater.start, what.firstText, WordsLater.startsIn(Visible.line(what.folder.trimEnd('/').substringAfterLast('/').ifEmpty { what.folder }), WordsCommon.agent(what.agent)))
            is ScheduleWhat.Unrecognised -> Triple(WordsLater.unknownWhat, "", "")
        }
        val files = when (what) { is ScheduleWhat.Message -> what.attachments.size; is ScheduleWhat.Start -> what.firstAttachments.size; else -> 0 }
        val (next, forYou) = s.nextAt?.takeIf { mark == WaitingLine.Mark.Waiting || mark == WaitingLine.Mark.Unknown }?.let { ServerTimes.words(v.local(it), now, zone, zoneName, phone) } ?: (null to null)
        val once = (s.`when` as? nebrio.model.schedules.ScheduleWhen.AtTime)?.let { ServerTimes.words(v.local(it.at), now, zone, zoneName, phone).first }
        val state = when (st) {
            is ScheduleState.Due -> if (s.paused) WordsLater.paused else WordsLater.waitingFor(st.waitingFor)
            is ScheduleState.Stopped -> WordsLater.stopped(st.why, st.says)
            is ScheduleState.Ended -> WordsLater.ended(st.why, st.says)
            is ScheduleState.Unrecognised -> WordsLater.unknownState
            ScheduleState.Waiting -> if (s.paused) WordsLater.paused else null
        }
        val was = refused.value[key]?.takeIf { it.revision == s.revision }
        val can = offer(v, press)
        val choices = (what as? ScheduleWhat.Start)?.let { StartChoices.words(it, p) }.orEmpty()
        val known = what !is ScheduleWhat.Unrecognised && s.`when` !is nebrio.model.schedules.ScheduleWhen.Unrecognised
        val over = mark == WaitingLine.Mark.Ended
        val none = Offer(false, null)
        val often = WordsLater.often(s.`when`, once)
        val last = s.last?.let { WordsLater.last(it.result, WordsCommon.moment(v.local(it.at), now, phone), it.says) }
        val failures = s.failuresInRow.takeIf { it > 0 && mark != WaitingLine.Mark.Stopped && !over }?.let(WordsLater::failures)
        val line = WaitingLine(key, v.record.key, computer, mark, kind, words, where, often, next, forYou, state, last, failures,
            files.takeIf { it > 0 }?.let(WordsLater::files), WordsLater.setBy(s.setByDeviceName).takeIf { s.setByDeviceName.isNotBlank() }, session,
            change = if (over) none else if (!known || (what as? ScheduleWhat.Start)?.sealed?.notAllKnown == true) Offer.no(WordsLater.unknownKind) else can,
            runNow = if (over || !known || mark == WaitingLine.Mark.Due) none else can, runNowLabel = if (what is ScheduleWhat.Start) WordsLater.startNow else WordsLater.runNow,
            pause = if (over || s.paused || mark == WaitingLine.Mark.Stopped) none else can,
            startAgain = if (!over && (s.paused || mark == WaitingLine.Mark.Stopped) && was?.never != true) can else none,
            remove = can, removeLabel = WordsLater.remove, press = press,
            spoken = WordsCommon.sentences(kind, words, where, computer, often, next?.let { "${WordsLater.next}: $it" }, forYou, state, last, failures, *choices.toTypedArray()), choices = choices, wayOut = was?.way.takeIf { what is ScheduleWhat.Start })
        val rank = when (mark) { WaitingLine.Mark.Due -> if ((st as? ScheduleState.Due)?.waitingFor == ScheduleState.Due.WaitingFor.AskOpen) FOR_YOU else DUE; WaitingLine.Mark.Stopped -> FOR_YOU
            WaitingLine.Mark.Waiting, WaitingLine.Mark.Unknown -> if (s.nextAt != null) AT_A_TIME else SOME_TIME; WaitingLine.Mark.Paused -> PAUSED; WaitingLine.Mark.Ended -> ENDED }
        val at = when (st) { is ScheduleState.Due -> v.local(st.since); is ScheduleState.Stopped -> v.local(st.at); is ScheduleState.Ended -> -st.at; else -> s.nextAt?.let { v.local(it) } ?: 0 }
        return Row(line, rank, at)
    }

    private fun queued(v: ServerView, s: SessionSummary, m: QueuedMessage, computer: String?, ps: Map<String, Press>, now: LocalAt): Row {
        val key = "q|${v.record.key.value}|${s.id.value}|${m.messageId.value}"
        val press = ps[key] ?: Press.Ready
        val zoneName = v.picture!!.facts.timeZone; val zone = ServerTimes.zone(zoneName)
        val later = m.later
        val at = (later as? Later.AtTime)?.at?.let { v.local(it) }
        val (next, forYou) = at?.takeIf { it > now }?.let { ServerTimes.words(it, now, zone, zoneName, phone) } ?: (null to null)
        val waits = later != null && (m.heldBecause == null || m.heldBecause == QueuedMessage.HeldBecause.Later)
        val often = when (later) { is Later.AtTime -> WordsLater.once; Later.LimitLifts -> WordsLater.often(nebrio.model.schedules.ScheduleWhen.LimitLifts(s.agent)); Later.NextRest -> WordsLater.nextRest
            is Later.Unrecognised -> WordsLater.often(nebrio.model.schedules.ScheduleWhen.Unrecognised(later.kind)); null -> WordsLater.once }
        val state = if (waits) null else WordsLater.held(m.heldBecause)
        val can = if (m.changeable) offer(v, press) else Offer(false, null)
        val where = WordsLater.inSession(s.name.text)
        val none = Offer(false, null)
        val line = WaitingLine(key, v.record.key, computer, if (waits) WaitingLine.Mark.Waiting else WaitingLine.Mark.Due, WordsLater.message, m.text, where, often, next, forYou, state, null, null,
            m.attachments.size.takeIf { it > 0 }?.let(WordsLater::files), null, s.id, change = can, runNow = none, runNowLabel = WordsLater.runNow, pause = none, startAgain = none,
            remove = can, removeLabel = WordsLater.recall, press = press,
            spoken = listOfNotNull(WordsLater.message, m.text, where, computer, often, next?.let { "${WordsLater.next}: $it" }, forYou, state).joinToString(". "))
        val itsTurnIsYours = m.heldBecause == QueuedMessage.HeldBecause.AskOpen || m.heldBecause == QueuedMessage.HeldBecause.TrustQuestion || m.heldBecause == QueuedMessage.HeldBecause.MayHaveArrived
        return Row(line, if (!waits) (if (itsTurnIsYours) FOR_YOU else DUE) else if (at != null) AT_A_TIME else SOME_TIME, at ?: v.local(m.writtenAt))
    }

    private fun offer(v: ServerView, press: Press): Offer = when { !v.live -> Offer.no(WordsCommon.notConnected(v.name)); press.busy -> Offer(false, null); else -> Offer.Yes }

    // ---- doing

    private fun line(key: String): WaitingLine? = picture.value.lines.firstOrNull { it.key == key }
    private fun scheduleOf(l: WaitingLine): Schedule? = if (!l.key.startsWith("s|")) null else link.view(l.server)?.value?.picture?.schedules?.firstOrNull { l.key.endsWith("|" + it.id) }
    private fun messageOf(l: WaitingLine): MessageId = MessageId(l.key.substringAfterLast('|'))

    /** Opens it for changing: a schedule in its form, a message in its session. */
    fun change(key: String) { val l = line(key) ?: return; if (!l.change.can) return
        val s = scheduleOf(l); if (s != null) openForm(l.server, s) else l.session?.let { messages.change(l.server, it, messageOf(l)) } }

    fun runNow(key: String) { val l = line(key) ?: return; val s = scheduleOf(l) ?: return; if (l.runNow.can) go(l, WordsLater.wasRun) { c -> link.act(l.server, c) { id, y -> RunScheduleNow(id, s.id, y) } } }
    fun pause(key: String) = paused(key, true)
    fun startAgain(key: String) = paused(key, false)
    private fun paused(key: String, on: Boolean) { val l = line(key) ?: return; val s = scheduleOf(l) ?: return
        if ((if (on) l.pause else l.startAgain).can) go(l, if (on) WordsLater.wasPaused else WordsLater.goesAgain) { c -> link.act(l.server, c, untilKnown = true) { id, y -> PauseSchedule(id, s.id, on, y) } } }

    /** A schedule is asked about first; a message only comes back to its box. */
    fun remove(key: String) {
        val l = line(key) ?: return
        if (!l.remove.can) return
        val s = scheduleOf(l)
        if (s == null) { l.session?.let { messages.recall(l.server, it, messageOf(l)) }; return }
        yes.onceAgreed(YesQuestion(WordsLater.removeAsk, WordsLater.removeSays, l.words.ifBlank { l.where }.ifBlank { null }, null, emptyList(), WordsLater.remove, WordsCommon.keepAsIs)) {
            go(l, WordsLater.wasRemoved) { c -> link.act(l.server, c, untilKnown = true) { id, y -> RemoveSchedule(id, s.id, y) } }
        }
    }
    fun wayOut(key: String) { val l = line(key) ?: return; val a = (scheduleOf(l)?.what as? ScheduleWhat.Start)?.agent ?: return; l.wayOut?.let { ways.open(it, l.server, a) } }
    fun yes() { scope.launch { yes.yes() } }
    fun no() = yes.no()

    private fun go(l: WaitingLine, done: String, confirmed: List<String> = emptyList(), f: suspend (List<String>) -> Acted<*>) {
        var mine = false
        presses.update { m -> if (m[l.key]?.busy == true) m else { mine = true; m + (l.key to Press.OnItsWay) } }
        if (!mine) return
        scope.launch {
            val a = f(confirmed)
            val name = link.view(l.server)?.value?.name ?: WordsCommon.theServer
            // What this computer can't do isn't offered again; the rest can be put right, some of it from here.
            refused.update { m -> if (a is Acted.Refused) m + (l.key to Refused(WayOut.of(a.refusal), a.refusal.cause == Refusal.Cause.MachineCannot, scheduleOf(l)?.revision)) else m - l.key }
            if (a is Acted.NeedsYes) yes.ask(a.confirmation, WordsLater.question, WordsLater.yesAgain) { c -> go(l, done, confirmed + c, f) }
            presses.update { it + (l.key to if (a is Acted.Refused) Press.Refused(WordsLater.refusal(a.refusal, name), a.refusal.offersRetry) else a.press(name, done)) }
        }
    }
}
