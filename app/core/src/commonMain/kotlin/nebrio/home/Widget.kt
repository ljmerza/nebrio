package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.Silence
import nebrio.model.common.AskId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.Arrival
import nebrio.model.device.WidgetPicture
import nebrio.model.device.WidgetPicture.WidgetRow
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionState
import nebrio.talk.AnswerEnd
import nebrio.talk.AnswerState

/** One row as the widget draws it. [buttons] only on a tool row that is known to stand, on an unlocked phone; else a tap opens the session. */
data class WidgetRowView(
    val server: ServerKey,
    val sessionId: SessionId,
    val askId: AskId?,
    val title: String,
    val short: Shown,
    val others: String?,
    val buttons: List<AlertButton>,
    val state: String?,
    val opens: String,
    val spoken: String,
    /** Who wants it, where that isn't the session itself: a line of its own. */
    val whose: String? = null,
)

data class WidgetServerView(val server: ServerKey, val name: String, val note: String?, val rows: List<WidgetRowView>)

/**
 * The widget's picture. [old] when nothing has fed it for [Widget.OLD_AFTER_MILLIS]: every line then speaks of the time it is from; [invite] when
 * nothing is paired; [empty] when nothing needs the person; [atWork] who is at work, in the words the list has: beside [empty] it keeps
 * "You aren't needed" from reading as "all is done".
 */
data class WidgetView(val old: Boolean, val servers: List<WidgetServerView>, val invite: String?, val empty: String?, val spoken: String, val atWork: String? = null)

/**
 * The home-screen widget: what waits for the person, oldest first per session, across servers. The picture is kept on
 * disk ([HomeState.widget]) so the platform can draw it with the app closed; [view] turns a kept picture into what is
 * drawn now. Times in the kept picture are this device's (converted with the server's clock offset when taken).
 */
class Widget internal constructor(private val app: HomeApp) {
    private val presses = MutableStateFlow<Map<AskId, WidgetRow.AnswerState>>(emptyMap())
    private val flow = MutableStateFlow(WidgetView(false, emptyList(), WordsAlerts.widgetPair, null, WordsAlerts.widgetPair))

    /** What the widget shows now, kept up while the app runs. */
    val picture: StateFlow<WidgetView> get() = flow

    internal fun start() {
        app.scope.launch {
            combine(app.inputs, presses, app.platform.device.locked) { i, p, _ -> i to p }.collect { (i, p) ->
                val taken = take(i, p)
                val kept = i.state.widget
                if (taken != null && (kept == null || kept.servers != taken.servers || i.now - kept.takenAt >= KEEP_EVERY_MILLIS))
                    app.store.update { it.copy(widget = taken) }
                flow.value = view(taken ?: kept, i.now, i.views.isNotEmpty(), app.platform.device.locked.value)
            }
        }
    }

    /** The picture now, from live servers; an unreachable server is named with no rows. Null when no server is paired. */
    private fun take(i: Inputs, p: Map<AskId, WidgetRow.AnswerState>): WidgetPicture? {
        if (i.views.isEmpty()) return null
        val servers = i.views.sortedBy { it.record.ordinal }.map { v ->
            val pic = v.picture
            if (!v.live || pic == null) {
                // Rows kept from before stay (as open-only) but no new ones are made up.
                val before = i.state.widget?.servers?.firstOrNull { it.server == v.record.key }?.rows ?: emptyList()
                return@map WidgetPicture.WidgetServer(v.record.key, v.name, false, before)   // who works there now isn't known
            }
            val off = pic.clock.millis
            val tree = HangingTree(v, i.ended(v.record.key))
            // One row for each session at the top, with what has waited longest in it or under it; the longest wait first.
            val rows = tree.needing().mapNotNull { top ->
                val needs = tree.needs(top)
                val need = needs.firstOrNull() ?: return@mapNotNull null
                val ask = need.ask
                val name = tree.name(top)!!
                val since = localOf(need.since, off)
                if (ask != null) {
                    val answer = p[ask.id] ?: when (i.onTheWay[ask.id]) {
                        AnswerState.OnItsWay -> WidgetRow.AnswerState.OnItsWay
                        AnswerState.DidntGetThrough -> WidgetRow.AnswerState.DidntGetThrough
                        null -> null
                    }
                    val kind = when (ask) {
                        is Ask.Plan -> WidgetRow.Kind.Plan
                        is Ask.Outside, is Ask.Questions, is Ask.Unrecognised -> WidgetRow.Kind.Question
                        // Told only in part it can't be allowed here: a row that opens the session, as one of a kind not known does.
                        is Ask.Tool -> if (ask.whole) WidgetRow.Kind.Tool else WidgetRow.Kind.Question
                    }
                    WidgetRow(top, name, ask.id, ask.digest, kind, nebrio.diagram.WordsDiagram.short(ask), needs.size - 1,
                        (ask.silence as? Silence.Refused)?.at?.let { localOf(it, off) }, since, answer, need.whose)
                } else {
                    val s = need.from
                    val st = s.state as? SessionState.Waiting ?: return@mapNotNull null
                    val kind = if (st.by == SessionState.Waiting.By.Menu) WidgetRow.Kind.Menu else WidgetRow.Kind.Words
                    val short = st.question ?: s.lastWords?.let(nebrio.diagram.WordsDiagram::named) ?: nebrio.model.common.ShortText(WordsAlerts.yoursNow, false, false, false)
                    WidgetRow(top, name, null, null, kind, short, needs.size - 1, null, since, null, need.whose)
                }
            }.sortedBy { it.waitingSince }
            val working = tree.tops().filter { tree.group(it) == Group.Working }.map(tree::summary)
            // Added up over those that wait: a turn that still runs says itself what it does.
            val waits = working.filterNotNull().filter { WordsAwaited.waits(it) != null }.flatMap { it.awaited!!.counted }.groupBy { it.kind }.map { (k, l) -> AwaitedNow.Count(k, l.sumOf { it.count }) }.sortedBy { it.kind.ordinal }
            WidgetPicture.WidgetServer(v.record.key, v.name, true, rows, working.size, waits)
        }
        return WidgetPicture(i.now, servers)
    }

    /**
     * What a kept picture looks like at [now]. A request is shown in its own words, and with its answers, only while it is known to stand. Of one
     * from an old picture, or on a computer out of reach, only the session is left and that it waited: whoever sees the words of a command
     * takes it for one that still waits. The row leads to the session all the same. Lapsed rows are dropped; a locked phone sees no ask's words (VS-18).
     */
    fun view(p: WidgetPicture?, now: LocalAt, paired: Boolean, locked: Boolean): WidgetView {
        if (!paired || p == null) return WidgetView(false, emptyList(), WordsAlerts.widgetPair, null, WordsAlerts.widgetPair)
        val old = now - p.takenAt > OLD_AFTER_MILLIS
        val then = WordsHome.clock(p.takenAt, app.platform.device.zone)
        val several = p.servers.size > 1
        val servers = p.servers.map { s ->
            val rows = s.rows.filter { r -> r.lapsesAt == null || r.lapsesAt > now }.map { r ->
                val stands = !old && s.reachable
                val opens = app.arrivals.issued("widget|${s.server.value}|${r.sessionId.value}|${r.askId?.value ?: ""}", Arrival.Kind.Widget, s.server, r.sessionId)
                val buttons = if (stands && !locked && r.answerableHere && r.answer != WidgetRow.AnswerState.OnItsWay)
                    listOf(AlertButton(WordsAlerts.allow, Press.Allow), AlertButton(WordsAlerts.refuse, Press.Refuse)) else emptyList()
                val short = if (!stands) Shown(if (s.reachable) WordsAlerts.widgetWaitedAt(then) else WordsAlerts.widgetWaitedBefore, false, false) else if (locked) Shown(WordsAlerts.yoursNow, false, false) else Shown(r.short.text, r.short.cut, r.short.covered)
                val state = when (r.answer) {
                    WidgetRow.AnswerState.OnItsWay -> WordsAlerts.onItsWay
                    WidgetRow.AnswerState.DidntGetThrough -> WordsAlerts.didntGetThrough
                    null -> null
                }
                // The name of who wants it is the agent's words as the request itself is.
                val whose = r.whose?.takeIf { stands && !locked }
                WidgetRowView(s.server, r.sessionId, r.askId, r.sessionName.text, short, if (stands && r.othersWaiting > 0) WordsAlerts.widgetOthers(r.othersWaiting) else null,
                    buttons, state, opens, WordsAlerts.widgetSpoken(r.sessionName.text, if (several) s.name else null, short.text, short.cut).let { w -> if (whose != null) nebrio.manage.WordsCommon.sentences(w, whose) else w }, whose)
            }
            WidgetServerView(s.server, s.name, if (s.reachable) null else WordsAlerts.widgetNotReachable(s.name), rows)
        }
        val any = servers.any { it.rows.isNotEmpty() }
        val empty = if (any) null else if (servers.all { it.note != null }) WordsAlerts.widgetCantTell else if (old) WordsAlerts.widgetNothingAt(then) else WordsAlerts.widgetNothing
        val working = if (old) emptyList() else p.servers.filter { it.reachable }   // who works now isn't known from an old picture
        val atWork = WordsAwaited.atWork(working.sumOf { it.atWork }, working.firstNotNullOfOrNull { WordsAwaited.waits(it.waits) })
        val spoken = listOfNotNull(empty, atWork?.spoken).plus(servers.flatMap { s -> listOfNotNull(s.note) + s.rows.map { it.spoken } }).joinToString(". ")
        return WidgetView(old, servers, null, empty, spoken, atWork?.words)
    }

    /**
     * A button on a widget row: bound to its server (CS-61), only unlocked (CS-34), only while connected (CS-62), only
     * for the ask the row showed (its digest), and only once-only answers (CS-33).
     */
    fun press(server: ServerKey, sessionId: SessionId, askId: AskId, press: Press): PressResult {
        val v = app.connections.server(server)?.view?.value ?: return PressResult.Dropped
        if (app.platform.device.locked.value) return PressResult.NeedsUnlock
        val row = app.store.value.widget?.servers?.firstOrNull { it.server == server }?.rows?.firstOrNull { it.askId == askId }
        if (row == null || app.clock.now() - (app.store.value.widget?.takenAt ?: 0) > OLD_AFTER_MILLIS) return PressResult.Ignored
        if (!v.live) { app.notes.say(WordsAlerts.notConnected(v.name)); return PressResult.NotConnected }
        val ask = Asks.find(v, askId.value)
        if (ask == null || ask.digest != row.digest) { app.notes.say(WordsAlerts.movedOn); return PressResult.MovedOn }
        if (press != Press.Allow && press != Press.Refuse) return PressResult.Ignored
        val reply = app.alerts.reply(ask, press) ?: return PressResult.Ignored
        presses.update { it + (askId to WidgetRow.AnswerState.OnItsWay) }
        app.scope.launch {
            val end = app.replies.answer(server, ask, reply, AnsweredVia.Widget)
            presses.update { if (end == AnswerEnd.Done || end == AnswerEnd.SettledElsewhere) it - askId else it + (askId to WidgetRow.AnswerState.DidntGetThrough) }
            if (end == AnswerEnd.SettledElsewhere) app.notes.say(WordsAlerts.settledOnComputer)
        }
        return PressResult.Sent
    }

    companion object {
        /** Ten times [KEEP_EVERY_MILLIS] without a word: the app isn't running any more, and what waited may have been answered at the computer since. */
        const val OLD_AFTER_MILLIS = 5 * 60_000L
        /** The kept picture's moment is refreshed at most this often when nothing else changed: well within [OLD_AFTER_MILLIS]. */
        const val KEEP_EVERY_MILLIS = 30_000L
    }
}
