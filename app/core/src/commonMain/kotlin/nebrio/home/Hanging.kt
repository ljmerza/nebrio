package nebrio.home

import androidx.compose.runtime.Immutable
import nebrio.isolated.AsHelper
import nebrio.isolated.WordsIsolated
import nebrio.manage.Press
import nebrio.manage.WordsCommon
import nebrio.model.common.HelperId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.ServerView
import nebrio.model.device.HangingPrefs
import nebrio.model.device.SessionAt
import nebrio.model.sealed.SealedWaiting
import nebrio.model.sealed.StartedBy
import nebrio.model.sessions.Group
import nebrio.model.sessions.HangingLine
import nebrio.model.sessions.HelperActivity
import nebrio.model.sessions.HelperState
import nebrio.model.sessions.HistoryItem
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.talk.Offer

/**
 * One small line under a card. [line] holds the name as the session said it: drawn in the style of its source, never as a title or
 * a button (TS-27); [state] and [marks] are the app's own words. [depth] 0 hangs from the card itself.
 */
/**
 * What a box under a card shows besides its name: [kind] says how it is drawn. For a sub-agent [took], how long it has worked; for a session its
 * model, its effort, how long ago anything happened, its permission mode, its computer where several are shown together, and, isolated, what it can [reach].
 */
@Immutable
data class HangingFacts(val kind: Kind = Kind.Session, val took: String? = null, val model: String? = null, val effort: String? = null, val ago: String? = null,
    val mode: nebrio.model.accounts.Caution? = null, val computer: String? = null, val reach: String? = null, /** It ended badly, and stays until the one above is completed. */ val failed: Boolean = false) {
    enum class Kind { Agent, Session, Isolated, /** Waits for a place. */ Waiting }
}

@Immutable
data class HangingRow(val server: ServerKey, val line: HangingLine, val depth: Int, /** Another line hangs from the same parent below. */ val lineBelow: Boolean, val state: String, val marks: List<String>,
    /** Why it couldn't start, in the server's words. */ val why: String?, /** Taking it out of the line; can't and no why: no button. */ val remove: Offer, val removeLabel: String, val press: Press, val spoken: String,
    /** It isn't what was looked for: it stands there for what is under it. */ val dimmed: Boolean = false,
    val facts: HangingFacts = HangingFacts())

/**
 * One thing the person is asked by a session or by whatever stands under it, at any depth: it is the session at the top that asks it
 * ([HangingTree.needs]). [from]: whose session it is, to whom an answer goes. [ask] null: a choice at its terminal, or a question in words.
 * [whose]: who wants it, where that isn't the session at the top itself.
 */
class Need(val from: SessionSummary, val ask: nebrio.model.asks.Ask?, val whose: String?, val since: nebrio.model.common.At) {
    /** What is asked, short; who asks stands beside it. */
    val words: Shown get() = ask?.let(Asks::asked) ?: Asks.now(from) ?: Shown(WordsHome.waitingForYou, false, false)
}

/** What hangs under a card. [mark]: the number beside the tree's sign on the card's last line, there folded and open; it says who waits for the person even when folded. */
@Immutable
data class Hanging(val rows: List<HangingRow>, val count: Int, val waits: Int, val folded: Boolean, val shown: Boolean, val mark: String, val spoken: String)

/** The setting for all lists, and one session's going against it. */
@Immutable
data class HangingSwitch(val label: String, val says: String?, val on: Boolean)

/** An isolated session in the app's words, on its card, its page and its row: [mark] always; the others where known. */
@Immutable
data class IsolatedWords(val mark: String, val reaches: List<String>, val ends: String?, val finishes: String?, val brought: String?, /** Ended with work it left. */ val left: String?, val spoken: String,
    /** Whether what runs inside can use a sign-in (TS-88); null: a server that doesn't say. */ val signIn: String? = null,
    /** In place of a helper: what the agent that asked called it, in its own words, to be drawn as the agent's; null where the name says it already. */ val asked: nebrio.model.common.ShortText? = null,
    /** For whom such a one runs now, when it isn't the agent that asked. */ val runsFor: String? = null,
    /** What to know of it now: short of room, short of memory, a maker that can't be looked into. */ val notes: List<String> = emptyList(),
    /** As small as it goes, on its card. */ val reach: String = "")

object WordsHanging {
    const val setting = "Show sub-agents and isolated sessions"
    const val settingSays = "They stand under the session that started them until they are completed. One that needs input is always shown."
    const val showHere = "Show its sub-agents"
    const val hideHere = "Hide its sub-agents"
    fun mark(n: Int, waits: Int) = "$n" + if (waits > 0) ", ${WordsHome.needYou(waits)}" else ""
    fun spoken(n: Int, waits: Int, folded: Boolean) = "${WordsCommon.plural(n.toLong(), "sub-agent or isolated session works", "sub-agents and isolated sessions work")} for it" + (if (waits > 0) ", ${WordsHome.needYou(waits)}" else "") + if (folded) ", collapsed" else ", expanded"
    /** The same press, as an action of the whole card for a screen reader. */
    fun foldAct(folded: Boolean) = if (folded) "Expand agents" else "Collapse agents"
    fun under(waits: Int) = "${WordsHome.needYou(waits)} under these"
    fun state(s: HangingLine.Says) = when (s) { HangingLine.Says.Working -> "working"; HangingLine.Says.Waiting -> "needs input"; HangingLine.Says.WaitingForPlace -> "in line"; HangingLine.Says.NotKnown -> "needs a newer app"; HangingLine.Says.Held -> "on hold"; HangingLine.Says.Ended -> "completed" }
    const val failed = "failed"
    /** Who wants what the session at the top asks: "Sub-agent: Draw the new map", "Isolated: Sort ten years of scans". */
    fun whose(kind: String, name: String) = "$kind: ${nebrio.talk.Visible.line(name)}"
    const val isolatedShort = "Isolated"
    const val helper = "Sub-agent"
    const val agents = "Agents"
    const val isolated = "Isolated session"
    const val session = "Session"
    fun kind(s: SessionSummary?) = if (s?.sealed != null) isolated else session
    /** Whose it is, heard where it is drawn indented. */
    fun beneath(name: String) = "under ${name.ifBlank { "another session" }}"
    /** Said of one that is drawn dimmed. */
    const val notFound = "Shown for what is under it"
}

/** Which of a tree's sessions stand under a card while the list is narrowed. [all]: with its helpers and what waits for a place for it; [dims]: it is there for another's sake. */
internal class HangingSight(val shows: (SessionId) -> Boolean, val all: (SessionId) -> Boolean, val dims: (SessionId) -> Boolean, /** Nothing found stays folded away. */ val opens: Boolean) {
    companion object { val Whole = HangingSight({ true }, { true }, { false }, false) }
}

/**
 * The sessions of one server, each under the one that started it (DESIGN §10.4). Whoever is at work or wants the person is a line under its starter,
 * at any depth, and never a card; a starter that has ended stays for as long as something under it isn't over; one that is over leaves the list.
 * [ended]: starters the server doesn't list, as it named them when asked. Pure: the same picture gives the same lines.
 */
internal class HangingTree(
    private val v: ServerView,
    private val ended: Map<SessionId, HistoryItem> = emptyMap(),
    private val press: (String) -> Press = { Press.Ready },
    /** Since when each has worked, told from here; null: no times are wanted. */ private val now: nebrio.model.common.LocalAt? = null,
    private val computer: String? = null,
    /** Called with when a time shown next reads differently. */ private val redraw: (nebrio.model.common.LocalAt) -> Unit = {},
) {
    private val p = v.picture
    private val sessions = p?.sessions.orEmpty()
    private val entries = p?.sealedLine?.waiting.orEmpty()

    fun summary(id: SessionId): SessionSummary? = sessions[id]
    /** What is known of a starter that is on the list no more. */
    fun past(id: SessionId): HistoryItem? = if (id in sessions) null else ended[id]
    fun name(id: SessionId): ShortText? = sessions[id]?.name ?: ended[id]?.name

    /** Who started it, whether that one is known or not. */
    private fun by(id: SessionId): SessionId? = (sessions[id]?.let(StartedBys::session) ?: past(id)?.starter?.sessionId)?.takeIf { it != id }
    private fun known(id: SessionId) = id in sessions || id in ended

    /** The one it stands under. Sessions that name each other in a circle are under nobody; what one of them started is under it all the same. */
    fun parent(id: SessionId): SessionId? {
        val first = by(id)?.takeIf(::known) ?: return null
        val seen = HashSet<SessionId>()
        var at: SessionId? = first
        while (at != null && seen.add(at)) { if (at == id) return null; at = by(at)?.takeIf(::known) }
        return first
    }

    private val children: Map<SessionId, List<SessionId>> = (sessions.keys + ended.keys).mapNotNull { id -> parent(id)?.let { it to id } }.groupBy({ it.first }, { it.second })
        .mapValues { (_, l) -> l.sortedWith(compareBy({ id -> sessions[id]?.let { it.startedAt ?: it.stirredAt } ?: Long.MIN_VALUE }, { it.value })) }

    /** At work, wanting the person, or held up by something it doesn't decide; one whose state isn't known counts as alive, never as finished. */
    private fun alive(id: SessionId): Boolean = sessions[id]?.let { it.group != Group.Resting || it.stop != null || it.state is SessionState.Unrecognised } == true || failedUnder(id)

    /** What failed stays in sight for as long as the one that set it going isn't completed itself. */
    private fun failedUnder(id: SessionId): Boolean = failed(id) && parent(id)?.let(::alive) == true
    private fun failed(id: SessionId): Boolean = sessions[id]?.let { !it.over && (it.state as? SessionState.Resting)?.outcome == SessionState.Resting.Outcome.Failed } == true

    private val stands = HashMap<SessionId, Boolean>()
    /** Whether it isn't over, or something under it isn't. */
    fun stands(id: SessionId): Boolean = stands.getOrPut(id) { alive(id) || entries.any { of(it) == id } || children[id].orEmpty().any(::stands) }
    private fun of(e: SealedWaiting) = (e.startedBy as? StartedBy.Session)?.sessionId

    /** Started by a session and over, and all under it too: it isn't on the list any more, and stands among the ended ones. */
    fun left(id: SessionId): Boolean { val b = by(id) ?: return false; return (!known(b) || parent(id) != null) && !stands(id) }

    /** Those with a card of their own. */
    fun tops(): List<SessionId> = (sessions.keys.filter { parent(it) == null && !left(it) } + ended.keys.filter { it !in sessions && parent(it) == null && stands(it) })
    fun top(id: SessionId): SessionId { var at = id; while (true) at = parent(at) ?: return at }

    /** [id], then all under it that aren't over, as they stand below each other. */
    fun members(id: SessionId): List<SessionId> = listOf(id) + children[id].orEmpty().filter(::stands).flatMap(::members)

    /** Where its card belongs: with whoever of all of them presses most. */
    fun group(id: SessionId): Group = members(id).mapNotNull { m -> sessions[m]?.takeIf { m == id || alive(m) }?.group }.minByOrNull { it.ordinal } ?: Group.Working

    /** The names it stands under, the outermost first. */
    fun above(id: SessionId): List<Pair<SessionId, ShortText>> = generateSequence(parent(id)) { parent(it) }.map { it to name(it)!! }.toList().asReversed()

    /** What the list still shows of the tree of [id] while only [found] match; whoever waits for the person stays, matching or not. */
    fun sight(id: SessionId, found: Set<SessionId>): HangingSight {
        val all = members(id)
        val whole = all.filter { m -> m in found || generateSequence(parent(m)) { parent(it) }.any { it in found } }.toSet()
        val waits = all.filter { waits(it) }.toSet()
        val shown = (whole + waits).flatMap { m -> listOf(m) + generateSequence(parent(m)) { parent(it) } }.toSet()
        return HangingSight({ it in shown }, { it in whole }, { it !in found && it !in waits }, found.any { it != id })
    }
    fun waits(id: SessionId): Boolean = sessions[id]?.group == Group.Waiting

    /** All that the person is asked by [id] and by whatever stands under it, the one that has waited longest first. What is over asks nothing. */
    fun needs(id: SessionId): List<Need> = members(id).mapNotNull { sessions[it] }.filter { !it.over }.flatMap { s ->
        val own = if (s.id == id) null else WordsHanging.whose(if (s.sealed != null) WordsHanging.isolatedShort else WordsHanging.session, s.name.text)
        if (s.asks.isEmpty() && s.state !is SessionState.Waiting) emptyList()
        else s.asks.map { a -> Need(s, a, a.helper?.let { WordsHanging.whose(WordsHanging.helper, it.purpose.text) } ?: own, a.openedAt) }.ifEmpty { listOf(Need(s, null, own, Asks.waitsSince(s) ?: s.stirredAt)) }
    }.sortedBy { it.since }

    /** Those on the list that need the person, counted as the list counts them: what one below asks is asked by the one at the top. */
    fun needing(): List<SessionId> = tops().filter { group(it) == Group.Waiting }

    /** What waits for a place and hangs under no session known here: started by a device, the computer, a schedule, or one that has gone. */
    fun ownLine(): List<HangingRow> = entries.filter { e -> of(e).let { it == null || !known(it) } }.map { entry(it, 0, null) }

    fun rows(of: SessionId, sight: HangingSight = HangingSight.Whole): List<HangingRow> = under(of, 0, sight)

    private fun under(id: SessionId, depth: Int, sight: HangingSight): List<HangingRow> {
        val blocks = ArrayList<List<HangingRow>>()
        val whole = sight.all(id)
        sessions[id]?.takeIf { whole }?.let { blocks += helpers(it, depth) }
        for (c in children[id].orEmpty()) if (stands(c) && sight.shows(c)) blocks += listOf(session(c, id, depth, sight.dims(c))) + under(c, depth + 1, sight)
        if (whole) blocks += entries.filter { of(it) == id }.map { listOf(entry(it, depth, id)) }
        val full = blocks.filter { it.isNotEmpty() }
        return full.flatMapIndexed { n, b -> listOf(b.first().copy(lineBelow = n < full.size - 1)) + b.drop(1) }
    }

    private fun helpers(s: SessionSummary, depth: Int): List<List<HangingRow>> {
        val all = p?.activity?.get(s.id)?.helpers.orEmpty().filter { it.state == HelperState.Running || it.state == HelperState.Unknown || it.state == HelperState.Failed && s.group != Group.Resting }
        val ids = all.map { it.helperId }.toSet()
        val asking = s.asks.mapNotNull { it.helper?.id }.toSet()
        fun rooted(h: HelperActivity): Boolean { val seen = hashSetOf(h.helperId); var at = h.parent; while (at != null && at in ids) { if (!seen.add(at)) return false; at = all.first { it.helperId == at }.parent }; return true }
        val done = HashSet<HelperId>()
        fun block(h: HelperActivity, d: Int): List<HangingRow> {
            if (!done.add(h.helperId)) return emptyList()
            val says = when { h.helperId in asking -> HangingLine.Says.Waiting; h.state == HelperState.Running -> HangingLine.Says.Working; h.state == HelperState.Failed -> HangingLine.Says.Ended; else -> HangingLine.Says.NotKnown }
            val failed = h.state == HelperState.Failed
            val kids = all.filter { it.parent == h.helperId && it.helperId !in done }.map { block(it, d + 1) }.filter { it.isNotEmpty() }
            return listOf(row(HangingLine(h.purpose, says, HangingLine.Opens.HelperPage(s.id, h.helperId)), d, (h.parent?.takeIf { it in ids }?.let { p -> all.first { it.helperId == p }.purpose } ?: s.name).text, emptyList(), WordsHanging.helper,
                if (failed) WordsHanging.failed else WordsHanging.state(says), facts = HangingFacts(HangingFacts.Kind.Agent, took = h.startedAt?.takeIf { h.state == HelperState.Running }?.let(::took), computer = computer, failed = failed))) +
                kids.flatMapIndexed { n, b -> listOf(b.first().copy(lineBelow = n < kids.size - 1)) + b.drop(1) }
        }
        return all.filter { it.parent == null || it.parent !in ids || !rooted(it) }.map { block(it, depth) }.filter { it.isNotEmpty() }
    }

    private fun session(id: SessionId, under: SessionId, depth: Int, dimmed: Boolean): HangingRow {
        val s = sessions[id]
        val opens = HangingLine.Opens.SessionPage(id)
        val above = name(under)?.text
        if (s == null || s.over) return row(HangingLine(name(id)!!, HangingLine.Says.Ended, opens), depth, above, emptyList(), WordsHanging.kind(s), dimmed = dimmed, facts = facts(s))
        val says = when {
            s.group == Group.Waiting || s.group == Group.PullRequestsWaiting -> HangingLine.Says.Waiting
            s.group == Group.Working -> HangingLine.Says.Working
            s.state is SessionState.Unrecognised -> HangingLine.Says.NotKnown
            s.stop != null -> HangingLine.Says.Held
            else -> HangingLine.Says.Ended
        }
        val marks = s.sealed?.let(IsolatedCards::short).orEmpty() + listOfNotNull(IsolatedCards.asked(s)?.let { "“${nebrio.talk.Visible.line(it.text)}”" })
        return row(HangingLine(s.name, says, opens), depth, above, marks, WordsHanging.kind(s), dimmed = dimmed,
            state = if (failed(id)) WordsHanging.failed else WordsHanging.state(says), facts = facts(s))
    }

    /** How long something has worked that began at [at], in whole minutes. */
    private fun took(at: nebrio.model.common.At): String? = now?.let { n -> val gone = (n - localOf(at, v.picture!!.clock.millis)).coerceAtLeast(0L); redraw(n + 60_000 - gone % 60_000); WordsHome.agoShort(gone) }

    private fun facts(s: SessionSummary?): HangingFacts = if (s == null) HangingFacts(computer = computer) else HangingFacts(if (s.sealed != null) HangingFacts.Kind.Isolated else HangingFacts.Kind.Session,
        model = s.model?.label?.takeIf { it.isNotBlank() }, effort = WordsHome.effortOf(s.effort, s.model?.label), ago = took(s.stirredAt), mode = s.caution, computer = computer,
        reach = s.sealed?.let { WordsIsolated.reachShort(it.network, it.less) }, failed = failed(s.id))

    private fun entry(e: SealedWaiting, depth: Int, under: SessionId?): HangingRow {
        val st = e.state
        val key = "line-" + e.waitId
        val pr = press(key)
        val says = if (st is SealedWaiting.State.Unrecognised) HangingLine.Says.NotKnown else HangingLine.Says.WaitingForPlace
        val words = when (st) { SealedWaiting.State.Waiting -> WordsIsolated.waits(e.place); is SealedWaiting.State.WaitingFor -> WordsIsolated.waitsFor(st.what, e.place); is SealedWaiting.State.Starting -> WordsIsolated.beginning
            is SealedWaiting.State.CouldNotStart -> WordsIsolated.couldNotStart(st.why); is SealedWaiting.State.Unrecognised -> WordsIsolated.lineUnknown }
        val remove = when { v.picture == null || st is SealedWaiting.State.Starting || pr.busy -> Offer(false, null); !v.live -> Offer.no(WordsCommon.notConnected(v.name)); else -> Offer.Yes }
        val opens = (st as? SealedWaiting.State.Starting)?.sessionId?.takeIf { it in sessions }?.let { HangingLine.Opens.SessionPage(it) } ?: HangingLine.Opens.LineEntry(e.waitId)
        return row(HangingLine(e.name, says, opens), depth, under?.let(::name)?.text, WordsIsolated.parts(e.less), WordsHanging.isolated, words, (st as? SealedWaiting.State.CouldNotStart)?.says?.takeIf { it.isNotBlank() }, remove, pr, facts = HangingFacts(HangingFacts.Kind.Waiting, computer = computer, reach = WordsIsolated.reachShort(if (e.less == null) SessionSummary.Sealed.Network.InternetOnly else SessionSummary.Sealed.Network.Less, e.less)))
    }

    private fun row(l: HangingLine, depth: Int, under: String?, marks: List<String>, kind: String, state: String = WordsHanging.state(l.says), why: String? = null, remove: Offer = Offer(false, null), press: Press = Press.Ready,
        dimmed: Boolean = false, facts: HangingFacts = HangingFacts()) =
        HangingRow(v.record.key, l, depth, false, state, marks, why, remove, WordsIsolated.takeOut, press,
            listOfNotNull(l.name.text, "$kind, $state", facts.took, facts.reach, facts.model?.let { m -> WordsHome.modelSpoken(m, facts.effort) }, facts.mode?.let { nebrio.talk.WordsFreedom.name(it) }, facts.ago?.let { "$it ago" }, under?.let(WordsHanging::beneath), marks.takeIf { it.isNotEmpty() }?.joinToString(", "), why, if (dimmed) WordsHanging.notFound else null).joinToString(". "),
            dimmed, facts)

    /** Of [rows] those that want the person, with all above each. */
    private fun leadingToWhoWaits(rows: List<HangingRow>): List<HangingRow> {
        val kept = ArrayList<HangingRow>()
        var depth = -1
        for (r in rows.asReversed()) if (r.line.says == HangingLine.Says.Waiting || r.depth == depth - 1) { kept += r; depth = r.depth }
        kept.reverse()
        return kept.mapIndexed { n, r -> r.copy(lineBelow = kept.drop(n + 1).takeWhile { it.depth >= r.depth }.any { it.depth == r.depth }) }
    }

    fun hanging(of: SessionId, prefs: HangingPrefs, sight: HangingSight = HangingSight.Whole): Hanging? {
        val rows = rows(of, sight).ifEmpty { return null }
        val at = SessionAt(v.record.key, of)
        val waits = rows.count { it.line.says == HangingLine.Says.Waiting }
        val works = rows.count { it.line.says != HangingLine.Says.Ended || it.facts.failed }
        // What was looked for, and whoever wants the person, isn't kept back by a list that shows no lines.
        val folded = at in prefs.folded && !sight.opens
        val wanted = prefs.shownFor(at) || sight.opens
        val shown = wanted || waits > 0
        return Hanging(if (wanted || !shown) rows else leadingToWhoWaits(rows), works, waits, folded, shown, WordsHanging.mark(works, waits), WordsHanging.spoken(works, waits, folded || !shown))
    }
}

object IsolatedCards {
    /** What a small line says of its reach; nothing said: the internet, as usual. */
    internal fun short(s: SessionSummary.Sealed): List<String> = listOfNotNull(WordsIsolated.asHelper.takeIf { s.inPlaceOf != null }) + if (s.network == SessionSummary.Sealed.Network.InternetOnly) emptyList() else WordsIsolated.reach(s.network, s.less)

    /** The asking agent's own few words for it, where the session's name doesn't say them already. */
    internal fun asked(s: SessionSummary): nebrio.model.common.ShortText? = s.sealed?.inPlaceOf?.askedAs?.takeIf { it.text.isNotBlank() && it.text != s.name.text }

    /** [accounts]: the server announces `accounts`, so one that doesn't say where the sign-in is may have it inside. [clock]: a moment as a time of day. */
    fun of(s: SessionSummary, local: (Long) -> Long, now: Long, accounts: Boolean = false, clock: (Long) -> String = { WordsCommon.clock(it, java.time.ZoneId.systemDefault()) }): IsolatedWords? {
        val x = s.sealed ?: return null
        // One that has ended (DESIGN §10.27) ends no more, whatever times it still has.
        val ended = x.more.overBecause != null
        // While nobody waits for one in place of a helper it ends sooner than its time is up.
        val alone = (x.inPlaceOf?.waits as? nebrio.model.sealed.InPlaceOf.Waits.Nobody)?.endsAt
        val ends = listOfNotNull(x.endsAt, alone).minOrNull()?.takeIf { !ended }?.let { WordsIsolated.endsIn(local(it), now) } ?: x.minutesLeft?.takeIf { !ended }?.let(WordsIsolated::standsStill)
        val finishes = x.more.finishesAt?.takeIf { !ended }?.let { WordsIsolated.finishesIn(local(it), now) }
        val brought = x.copy?.brought?.let { if (it.branch != null) WordsIsolated.broughtBranch else WordsIsolated.broughtFolder }
        val left = x.leftWork?.takeIf { it != nebrio.model.sealed.LeftWork.NothingLeft }?.let(WordsIsolated::left)
        val mark = WordsIsolated.card(x)
        val signIn = (x.more.signIn ?: if (accounts) nebrio.model.sealed.SealedRunMore.SignIn.Unknown else null)?.let(WordsIsolated::signInShort)
        val asked = asked(s)
        val runsFor = x.inPlaceOf?.takeIf { !ended }?.let { AsHelper.runsFor(s, it) { at -> clock(local(at)) } }
        val notes = listOfNotNull(x.more.room?.takeIf { it.near && !ended }?.let(WordsIsolated::used), x.more.room?.memoryStops?.let(WordsIsolated::memoryStops), if (x.more.makerUnread == true) WordsIsolated.makerUnread(s.agent) else null)
        return IsolatedWords(mark, WordsIsolated.reach(x.network, x.less), ends, finishes, brought, left, WordsCommon.sentences(mark, asked?.text, runsFor, signIn, ends, finishes, brought, left, *notes.toTypedArray()), signIn, asked, runsFor, notes, WordsIsolated.reachShort(x.network, x.less))
    }
}
