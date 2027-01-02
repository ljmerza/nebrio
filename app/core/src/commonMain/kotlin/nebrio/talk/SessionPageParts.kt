package nebrio.talk

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.WordsSetup
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.sessions.BackgroundCommand
import nebrio.model.sessions.RefusedCall
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.BackgroundCommands
import nebrio.model.wire.DismissRefused
import nebrio.model.wire.LetThrough
import nebrio.model.wire.ListRefused
import nebrio.model.wire.ReconnectToolServer
import nebrio.model.wire.Request
import nebrio.model.wire.RulesInForce
import nebrio.model.wire.SessionToolServers
import nebrio.sending.RequestIds
import java.util.concurrent.atomic.AtomicLong

/**
 * One of a session's pages besides the chat ([SessionPage]): read from the computer when opened (never before,
 * CS-62: nothing is asked of a server that isn't connected), shown with how it stands ([PageStatus]), read again when the
 * connection comes back while it is open, and when what the session's summary says about it changes. Each reading is
 * numbered: only the newest lands, and a reading of the conversation left a moment ago never lands on the next.
 */
abstract class PagePart<R : Any, P> internal constructor(internal val screen: ViewedSession, val page: SessionPage) {
    internal data class St<R>(
        val open: Boolean = false,
        val reading: Boolean = false,
        /** What was read, and for which conversation. */
        val got: R? = null,
        val gotFor: SessionId? = null,
        val readAt: LocalAt? = null,
        val problem: String? = null,
        val old: Boolean = false,
    )

    internal val st = MutableStateFlow(St<R>())
    private val readings = AtomicLong()
    internal val talk: Talk get() = screen.talk

    /** Opens the page and reads it (if connected; otherwise it is read once connected). */
    // Marked open and marked as being read in one step. Before, the connection's watcher could
    // take its first value between the two, see the page open and never read, and read it too: two readings of one opening.
    fun open() { val r = mark(open = true); opening?.invoke(); r?.let(::send); joined?.open() }

    /** A page shown in the same sheet: it opens, closes and is read again with this one. */
    internal open val joined: PagePart<*, *>? get() = null
    internal open val title: String get() = WordsTalkPages.title(page)
    internal open val readingWords: String get() = WordsTalkPages.reading(page)
    internal open val emptyWords: String get() = WordsTalkPages.empty(page)

    /** Lets a test stand in between two steps: called in [open] between the page being marked open and its reading being sent. */
    @Volatile internal var opening: (() -> Unit)? = null

    /** Closes the page; a reading on its way is dropped. What was read is kept for the next opening. */
    fun close() { synchronized(markLock) { readings.incrementAndGet(); st.update { it.copy(open = false, reading = false) } }; joined?.close() }

    /** Reads the page again (it is open). Nothing is sent while not connected. */
    fun readAgain() { if (st.value.open) read(); joined?.readAgain() }

    internal abstract fun request(id: SessionId): Request<R>
    internal abstract fun build(i: ViewedSession.Input): P
    /** The computer lacks the page's feature: too old for it, nothing is asked. */
    internal open fun featureMissing(i: ViewedSession.Input): Boolean = false
    /** Whether this session has the page at all just now; what it hasn't is opened and closed with the others, and not asked for. */
    internal open fun wanted(i: ViewedSession.Input): Boolean = true
    /** What of the session's summary tells that the page has changed (counts); a change reads an open page again. */
    internal open fun watchKey(s: SessionSummary?): Any? = null

    internal fun start() {
        val sc = screen
        sc.scope.launch { st.collect { sc.poke() } }
        val v = sc.srv?.view ?: return
        // Connected again while open: read again. The first value is only read for a page opened before this watcher
        // began that hasn't been read since (otherwise opening would read twice).
        sc.scope.launch {
            var first = true
            v.map { it.live }.distinctUntilChanged().collect { live ->
                val s = st.value
                if (live && !first && s.open) read()
                // The first value reads only a page opened and never read; checked and marked in one step.
                else if (live && first) mark(onlyIfUnread = true)?.let(::send)
                first = false
            }
        }
        sc.scope.launch {
            var first = true
            v.map { view -> watchKey(view.picture?.sessions?.get(sc.idFlow.value)) }.distinctUntilChanged().collect {
                // News the newest reading was already made with, told late, is no reason for another.
                if (!first && st.value.open && v.value.live && it != readWith) read()
                // What came before this watcher began is its first value: a page opened by then and never read is read now.
                else if (first && v.value.live) mark(onlyIfUnread = true)?.let(::send)
                first = false
            }
        }
        sc.scope.launch {
            var first = true
            sc.idFlow.collect { if (!first && st.value.open) read(); first = false }
        }
    }

    internal fun read() { mark()?.let(::send) }

    private class Reading(val number: Long, val i: ViewedSession.Input)
    private val markLock = Any()
    /** What the session's summary said ([watchKey]) when the newest reading was decided; [markLock] itself: none was yet. */
    @Volatile private var readWith: Any? = markLock

    /**
     * Decides a reading and marks it, in one step under [markLock]: [open] marks the page open too;
     * [onlyIfUnread] reads only a page open, not being read and never read. null: nothing to send.
     */
    private fun mark(open: Boolean = false, onlyIfUnread: Boolean = false): Reading? = synchronized(markLock) {
        val i = screen.input()
        val s = st.value
        if (onlyIfUnread && (!s.open || s.reading || s.got != null)) return null
        if (featureMissing(i)) { readings.incrementAndGet(); st.update { it.copy(open = it.open || open, reading = false, old = true, problem = null) }; return null }
        if (!i.live || !wanted(i)) { if (open) st.update { it.copy(open = true) }; return null }
        val mine = readings.incrementAndGet()
        readWith = watchKey(i.summary)
        st.update { it.copy(open = it.open || open, reading = true) }
        Reading(mine, i)
    }

    private fun send(r0: Reading) {
        val mine = r0.number
        val i = r0.i
        screen.scope.launch {
            val r = talk.send(screen.server, request(i.id))
            st.update { cur ->
                if (readings.get() != mine) cur else when (r) {
                    is Sent.Ok -> cur.copy(reading = false, got = r.value, gotFor = i.id, readAt = talk.clock.now(), problem = null, old = false)
                    is Sent.Refused ->
                        if (r.refusal.cause == Refusal.Cause.ServerTooOld) cur.copy(reading = false, old = true, problem = null)
                        else cur.copy(reading = false, problem = Words.refusal(r.refusal), old = false)
                    is Sent.NotKnown -> cur.copy(reading = false, problem = WordsTalkPages.notRead)
                    is Sent.NotSent -> cur.copy(reading = false)
                }
            }
        }
    }

    /** What was read for the conversation on screen now; null when nothing was. */
    internal fun got(i: ViewedSession.Input): R? = st.value.let { s -> s.got?.takeIf { s.gotFor == i.id } }

    internal fun status(i: ViewedSession.Input, s: St<R>, isEmpty: Boolean): PageStatus {
        if (!s.open) return PageStatus.closed(page).copy(title = title)
        val name = i.serverName
        val got = s.got?.takeIf { s.gotFor == i.id }
        val old = if (s.old || featureMissing(i)) WordsTalkPages.old(page, name) else null
        val offline = if (old == null && !i.live) WordsTalkPages.offline(name, got?.let { s.readAt }, i.now) else null
        val waiting = if (old == null && i.live && s.reading) readingWords else null
        val empty = if (old == null && got != null && isEmpty) emptyWords else null
        val problem = if (old == null) s.problem else null
        val again = when {
            old != null -> Offer(false, null)
            !i.live -> Offer.no(WordsTalkPages.notConnected(name))
            s.reading -> Offer(false, null)
            else -> Offer.Yes
        }
        return PageStatus(page, title, true, waiting, empty, problem, offline, old, got?.let { s.readAt?.let { at -> WordsTalkPages.readAt(at, i.now) } }, again,
            listOfNotNull(title, old, offline, waiting, problem, empty).joinToString(". "))
    }
}

// =====================================================================================================================
// 1. The rules in force

/** The permission rules in force for the session, the one that wins first. For reading only. */
class RulesPart internal constructor(screen: ViewedSession) : PagePart<RulesInForce.Result, RulesPicture>(screen, SessionPage.Rules) {
    override fun request(id: SessionId) = RulesInForce(RequestIds.next(), id)

    override fun build(i: ViewedSession.Input): RulesPicture {
        val s = st.value
        val got = got(i)
        val status = status(i, s, got?.rules?.isEmpty() == true)
        if (!status.open || status.old != null || got == null) return RulesPicture.Closed.copy(status = status)
        val notRead = got.notRead.map { f -> WordsTalkPages.ruleFileNotRead(Visible.line(f.path), f.from, Visible.line(f.says)) }
        val counting = got.rules.filter { it.ignored == null }.sortedWith(compareBy({ listOrder(it.list) }, { fromOrder(it.from) }))
        val ignored = got.rules.filter { it.ignored != null }
        val lines = counting.mapIndexed { n, r -> line(r, n + 1, counting.size) } + ignored.map { line(it, 0, counting.size) }
        return RulesPicture(
            status = status, rules = lines,
            notRead = notRead,
            whichWins = if (lines.isNotEmpty()) WordsTalkPages.whichWins else null,
            managedOnly = if (got.managedOnly) WordsTalkPages.managedOnly else null,
            lookups = WordsTalkPages.looksAllowed(got.looksAllowedIn),
            forReading = WordsTalkPages.forReading,
        )
    }

    private fun line(r: nebrio.model.sessions.RuleInForce, rank: Int, of: Int): RuleLine {
        val list = WordsSetup.ruleList(r.list)
        val from = WordsTalkPages.ruleFrom(r.from)
        val why = r.ignored?.let(WordsTalkPages::ruleIgnored)
        return RuleLine(list, r.rule, from, r.path, r.ignored == null, why, rank, if (r.ignored == null) WordsTalkPages.ruleWins(rank, of) else null,
            WordsTalkPages.ruleSpoken(list, r.rule.text, from, r.ignored == null, why))
    }

    companion object {
        /** Refusing wins over asking first, asking first over allowing (whatever their place). */
        internal fun listOrder(list: String) = when (list) { "deny" -> 0; "ask" -> 1; "allow" -> 2; else -> 3 }
        /** The strongest place first (managed, then the command line, local, project, user). This session's own stands last: it ends with the session. */
        internal fun fromOrder(from: String) = when (from) { "managed" -> 0; "command_line" -> 1; "local" -> 2; "project" -> 3; "user" -> 4; "session" -> 5; else -> 6 }
    }
}

// =====================================================================================================================
// 2. Tool servers

/** The session's tool servers as they are in it now, what each offers, and connecting one again. */
class ToolServersPart internal constructor(screen: ViewedSession) : PagePart<SessionToolServers.Result, ToolServersPicture>(screen, SessionPage.ToolServers) {
    private val presses = MutableStateFlow<Map<String, Press>>(emptyMap())
    override fun request(id: SessionId) = SessionToolServers(RequestIds.next(), id)

    init { screen.scope.launch { presses.collect { screen.poke() } } }

    // ---- on or off for this session (`session.tool_server.switch`)
    private data class Asked(val id: SessionId, val name: String, val on: Boolean, val keep: Boolean, val confirmed: List<String>, val c: nebrio.model.common.Confirmation)
    private val asked = MutableStateFlow<Asked?>(null)
    init { screen.scope.launch { asked.collect { screen.poke() } } }

    /** Turns [name] on or off for this session only; [keep]: for new sessions in this project too. The list is read again once done. */
    fun switch(name: String, on: Boolean, keep: Boolean = false) {
        val i = screen.input()
        val s = build(i).servers.firstOrNull { it.name == name }?.switch ?: return
        if (s.turn.can && (!keep || s.keep != null)) turn(i.id, name, on, keep, emptyList())
    }
    fun yes() { val a = asked.value ?: return; if (asked.compareAndSet(a, null)) turn(a.id, a.name, a.on, a.keep, a.confirmed + a.c.id) }
    fun no() { asked.value = null }

    private fun turn(id: SessionId, name: String, on: Boolean, keep: Boolean, confirmed: List<String>) {
        if (!presses.take(name)) return
        screen.scope.launch {
            val r = talk.send(screen.server, nebrio.model.wire.SwitchSessionToolServer(RequestIds.next(), id, name, on, keep, confirmed))
            val p = talk.pressOf(r, screen.input().serverName, refused = { why ->
                val c = why.confirmation
                if (why.cause == Refusal.Cause.NeedsConfirmation && c != null) { asked.value = Asked(id, name, on, keep, confirmed, c); Press.Idle } else Press.Failed(Words.refusal(why))
            }) { Press.Done(nebrio.tools.WordsTools.switched(on, keep)) }
            presses.update { it + (name to p) }
            if (p is Press.Done || p is Press.NotKnown) read()
        }
    }

    /** Connects the tool server [name] again in this session; the list is read again once done. */
    fun reconnect(name: String) {
        val i = screen.input()
        val line = build(i).servers.firstOrNull { it.name == name } ?: return
        if (!line.reconnect.can) return
        if (!presses.take(name)) return
        screen.scope.launch {
            val p = talk.pressOf(talk.send(screen.server, ReconnectToolServer(RequestIds.next(), i.id, name)), i.serverName) { Press.Done(WordsTalkPages.reconnected) }
            presses.update { it + (name to p) }
            if (p is Press.Done) read()
        }
    }

    override fun build(i: ViewedSession.Input): ToolServersPicture {
        val s = st.value
        val got = got(i)
        val status = status(i, s, got?.servers?.isEmpty() == true)
        if (!status.open || status.old != null || got == null) return ToolServersPicture.Closed.copy(status = status)
        val pressed = presses.value
        return ToolServersPicture(status, got.servers.map { t ->
            val connected = t.state == "connected"
            val press = pressed[t.name] ?: Press.Idle
            val reconnect = when {
                !i.live -> Offer.no(WordsTalkPages.notConnected(i.serverName))
                press == Press.OnItsWay -> Offer(false, null)
                t.state == "pending" || t.state == "off" -> Offer.no(WordsTalkPages.cantReconnect(t.state))
                else -> Offer.Yes
            }
            val state = WordsSetup.toolServerState(t.state)
            val offers = WordsTalkPages.tools(t.tools, connected)
            val from = WordsTalkPages.toolServerFrom(t.from)
            val turn = if (i.view?.picture == null) null else ToolSwitch(t.state != "off" && t.state != "not_approved", nebrio.tools.WordsTools.forSession, when {
                !i.live -> Offer.no(WordsTalkPages.notConnected(i.serverName))
                i.summary?.control == nebrio.model.sessions.Control.Watches -> Offer.no(Words.onlyWatched())
                press == Press.OnItsWay -> Offer(false, null)
                else -> Offer.Yes
            }, if (i.summary?.agent == AgentKind.ClaudeCode) nebrio.tools.WordsTools.keepSo else null)
            ToolServerLine(t.name, state, connected, offers, from, reconnect, press, WordsTalkPages.toolServerSpoken(t.name, state, offers, from), turn)
        }, asked.value?.takeIf { it.id == i.id }?.let { a -> ConfirmView(a.c.says, a.c.command, a.c.warning, nebrio.tools.WordsTools.switchOn, nebrio.manage.WordsCommon.keepAsIs) })
    }
}

// =====================================================================================================================
// 3. Commands in the background

/**
 * Commands left running in the background, with how each stands; looked at, never controlled, their output never read (VS-23).
 * Shown while it isn't known what the session waits for ([AwaitedPart]), and the first of the parts that open as one sheet.
 */
class BackgroundPart internal constructor(screen: ViewedSession) : PagePart<BackgroundCommands.Result, BackgroundPicture>(screen, SessionPage.Background) {
    override fun request(id: SessionId) = BackgroundCommands(RequestIds.next(), id)
    override val joined: PagePart<*, *> get() = screen.awaited
    /** While the server says what the session waits for, that list has these commands too: they aren't asked for twice. */
    override fun wanted(i: ViewedSession.Input) = i.summary?.awaited == null
    override fun watchKey(s: SessionSummary?): Any? = s?.let { Triple(it.behindCount, it.backgroundCantTell, it.awaited == null) }

    override fun build(i: ViewedSession.Input): BackgroundPicture {
        val s = st.value
        val got = got(i)
        val status = status(i, s, got?.commands?.isEmpty() == true)
        if (!status.open || status.old != null || got == null) return BackgroundPicture.Closed.copy(status = status)
        val lines = got.commands.map { c ->
            val state = WordsTalkPages.backgroundState(c.state)
            val cantTell = c.state == BackgroundCommand.State.CantTell
            val started = c.startedAt?.let { WordsTalkPages.started(i.local(it), i.now) } ?: WordsTalkPages.startedNotKnown
            BackgroundLine(c.id, c.command, state, c.state == BackgroundCommand.State.Running, cantTell, if (cantTell) WordsTalkPages.cantTellWhy else null, started,
                WordsTalkPages.backgroundSpoken(c.command.text, state, started))
        }
        val count = WordsTalkPages.backgroundCount(lines.count { it.running }, lines.count { it.cantTell }, lines.count { !it.running && !it.cantTell })
        return BackgroundPicture(status, lines, if (lines.isEmpty()) null else count, WordsTalkPages.outputNotRead)
    }
}

// =====================================================================================================================
// 4. Calls refused while nobody looked

/**
 * Calls refused while nobody looked (the agent's own judgement, Codex's time running out), newest first, each whole with
 * its reason. One can be let through (the agent is told; that very call, asked again while the yes holds, goes ahead:
 * VS-1's agreed exception) or put away (it doesn't come back).
 */
class RefusedPart internal constructor(screen: ViewedSession) : PagePart<ListRefused.Result, RefusedPicture>(screen, SessionPage.Refused) {
    private val presses = MutableStateFlow<Map<String, Press>>(emptyMap())
    /** Put away here: never shown again, even from a reading that left before (the server keeps them so too). */
    private val putAwayIds = MutableStateFlow<Set<String>>(emptySet())
    override fun request(id: SessionId) = ListRefused(RequestIds.next(), id)
    override fun featureMissing(i: ViewedSession.Input): Boolean = i.features.isNotEmpty() && Feature.RefusedCalls !in i.features
    override fun watchKey(s: SessionSummary?): Any? = s?.refusedCalls

    init { screen.scope.launch { presses.collect { screen.poke() } }; screen.scope.launch { putAwayIds.collect { screen.poke() } } }

    /** Lets that very call through (with [RefusedPicture.letThroughMeans] shown beforehand). */
    fun letThrough(id: String) = act(id, true)

    /** Puts the call away: it goes from the list and doesn't come back. */
    fun putAway(id: String) = act(id, false)

    private fun act(callId: String, through: Boolean) {
        val i = screen.input()
        val line = build(i).calls.firstOrNull { it.id == callId } ?: return
        if (!(if (through) line.letThrough else line.putAway).can) return
        if (!presses.take(callId)) return
        screen.scope.launch {
            val r = talk.send(screen.server, if (through) LetThrough(RequestIds.next(), i.id, callId) else DismissRefused(RequestIds.next(), i.id, callId))
            val p = talk.pressOf(r, i.serverName) { Press.Done(if (through) WordsTalkPages.letThroughDone else WordsTalkPages.putAwayDone) }
            if (!through && r is Sent.Ok) putAwayIds.update { it + callId }
            presses.update { it + (callId to p) }
        }
    }

    override fun build(i: ViewedSession.Input): RefusedPicture {
        val s = st.value
        val got = got(i)
        val gone = putAwayIds.value
        val calls = got?.calls?.filter { it.id !in gone }
        val status = status(i, s, calls?.isEmpty() == true)
        if (!status.open || status.old != null || calls == null) return RefusedPicture.Closed.copy(status = status)
        val pressed = presses.value
        return RefusedPicture(status, calls.map { c -> line(c, pressed[c.id] ?: Press.Idle, i) }, WordsTalkPages.letThroughMeans, WordsTalkPages.refusedKeptFor)
    }

    private fun line(c: RefusedCall, press: Press, i: ViewedSession.Input): RefusedLine {
        val offline = if (!i.live) Offer.no(WordsTalkPages.notConnected(i.serverName)) else null
        val busy = press == Press.OnItsWay
        val letThrough = offline ?: if (busy || press == Press.Done(WordsTalkPages.letThroughDone)) Offer(false, null) else Offer.Yes
        val putAway = offline ?: if (busy) Offer(false, null) else Offer.Yes
        val call = spellOut(c.action, c.tool, c.tool, whole = true, cleaned = false)
        val at = WordsTalkPages.refusedAt(i.local(c.at), i.now)
        val by = WordsTalkPages.refusedBy(c.byAgentJudgement)
        return RefusedLine(c.id, at, c.tool, call, c.reason, by, letThrough, putAway, press, WordsTalkPages.refusedSpoken(call.verb, call.what, by, at))
    }
}
