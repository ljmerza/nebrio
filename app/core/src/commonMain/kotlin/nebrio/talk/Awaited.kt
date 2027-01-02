package nebrio.talk

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.WordsCommon
import nebrio.model.common.LocalAt
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.device.LastScreen
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.AwaitedThing
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.CountAwaited
import nebrio.model.wire.ReadAwaited
import nebrio.sending.RequestIds

/** What the session waits for, all kinds in one list, with what runs and doesn't count and what has ended. */
@Immutable
data class AwaitedPicture(
    val status: PageStatus,
    /** "Waits for 12 agents and 1 command": the summary's numbers; null: it waits for nothing. */
    val sentence: String?,
    val sentenceSpoken: String?,
    val sections: List<AwaitedSection>,
    /** "And 14 more.": the server lists the longest first, up to its limit. */
    val more: String?,
    /** What can't be seen of this session from outside. */
    val cantSee: String?,
)

/** [title]: null for what is waited for, which the sheet's own title names. Its rows in the order drawn, folded ones left out. */
@Immutable
data class AwaitedSection(val title: String?, val rows: List<AwaitedRow>)

/** [name], [last] and [AwaitedChoice.alike] are an agent's or a script's words: text in the look of a session's words, never a link, a button or a title. */
@Immutable
data class AwaitedRow(
    val thingId: String,
    /** "Helper", "Codex", "Told by a script": the app's own word for what it is. */
    val kind: String,
    val name: ShortText,
    /** null: it simply runs. */
    val state: String?,
    val how: How,
    val last: ShortText?,
    val lastAgo: String?,
    /** "since 10:12" or "ended 10:40"; null: not known. */
    val since: String?,
    /** 0 to 1, for a bar; null: it never said how far. */
    val share: Float?,
    val progress: String?,
    /** Why it runs and doesn't count. */
    val whyNot: String?,
    /** 0 for one that stands by itself. */
    val depth: Int,
    /** "12 under it"; null: none. */
    val under: String?,
    /** null: nothing to fold. */
    val folded: Boolean?,
    /** A tap leads to its helper or its session ([AwaitedPart.go]); false: a tap does nothing. */
    val goes: Boolean,
    /** "Doesn't count" or "Counts after all", for this one or for all like it; empty: neither can be said of it. */
    val choices: List<AwaitedChoice>,
    /** The menu's one name for [choices], with how many it holds for. */
    val choicesLabel: String?,
    /** For a call in the background: asking the agent to stop it ([AwaitedPart.stop]). */
    val stop: ToolCallLine?,
    val press: Press,
    val spoken: String,
) {
    /** For the mark beside it. Only [Done] may have a tick. */
    enum class How { Runs, AsksYou, Waits, Done, Badly, Over, NotKnown }
}

/** [alike]: what else it holds for, as the server compares it; null: for this one alone. */
@Immutable
data class AwaitedChoice(val label: String, val alike: ShortText?, val counts: Boolean, val offer: Offer)

/**
 * The sheet "Waits for": read when it is opened, again when the numbers change, and else now and then while it is open. While
 * the server says nothing of what a session waits for ([SessionSummary.awaited] is null) nothing is asked and nothing said,
 * and the sheet is the commands and the calls alone.
 */
class AwaitedPart internal constructor(screen: ViewedSession) : PagePart<AwaitedList, AwaitedPicture?>(screen, SessionPage.Background) {
    private data class Key(val session: SessionId, val thing: String)
    private val presses = MutableStateFlow<Map<Key, Press>>(emptyMap())
    /** What the person folded or opened by hand. */
    private val folds = MutableStateFlow<Map<Key, Boolean>>(emptyMap())
    @Volatile private var askedAt: LocalAt = 0
    @Volatile private var askedFor: AwaitedNow? = null
    @Volatile private var askSoon = false

    init {
        screen.scope.launch { presses.collect { screen.poke() } }
        screen.scope.launch { folds.collect { screen.poke() } }
    }

    override val joined: PagePart<*, *> get() = screen.runningCalls
    override val title: String get() = WordsAwaited.title
    override val readingWords: String get() = WordsAwaited.reading
    override val emptyWords: String get() = if (st.value.got?.cantSee?.isNotEmpty() == true) WordsAwaited.nothingSeen else WordsAwaited.nothing
    override fun wanted(i: ViewedSession.Input) = i.summary?.awaited != null
    /** Its numbers are watched in [follow], which keeps readings apart. */
    override fun watchKey(s: SessionSummary?): Any? = s?.awaited != null

    override fun request(id: SessionId): ReadAwaited {
        askedAt = talk.clock.now(); askSoon = false
        askedFor = screen.srv?.view?.value?.picture?.sessions?.get(id)?.awaited
        return ReadAwaited(RequestIds.next(), id)
    }

    internal fun follow() {
        val v = screen.srv?.view ?: return
        screen.scope.launch {
            combine(talk.ticks, v) { _, view -> view.picture?.sessions?.get(screen.idFlow.value)?.awaited }.collect { now ->
                val s = st.value
                if (now == null || !s.open || s.reading || !v.value.live) return@collect
                val since = talk.clock.now() - askedAt
                if (since >= IDLE_MILLIS || since >= APART_MILLIS && (askSoon || now != askedFor)) read()
            }
        }
    }

    // ---- what it shows

    /** The calls that have their row here. */
    internal fun listedCalls(i: ViewedSession.Input): Set<String> =
        if (!st.value.open || !wanted(i)) emptySet() else got(i)?.things.orEmpty().mapNotNullTo(HashSet()) { it.callId }

    override fun build(i: ViewedSession.Input): AwaitedPicture? {
        if (!wanted(i)) return null
        val s = st.value
        val got = got(i)
        val summary = i.summary!!
        // Read every few seconds while open: only the first reading is something to wait for.
        val status = status(i, s, got != null && got.things.isEmpty() && got.total == 0).let { if (got != null) it.copy(waiting = null) else it }
        val waits = nebrio.home.WordsAwaited.waits(summary.awaited); val sentence = waits?.words; val heard = waits?.spoken
        if (!status.open || got == null) return AwaitedPicture(status, sentence, heard, emptyList(), null, null)
        val (over, runs) = got.things.partition(::isOver)
        val (counts, not) = runs.partition { it.counts }
        val sections = listOfNotNull(
            section(null, counts, i, got),
            section(WordsAwaited.notCounted, not, i, got),
            section(WordsAwaited.ended, over.sortedBy { if (it.state in BADLY) 0 else 1 }, i, got),
        )
        return AwaitedPicture(status, sentence, heard, sections, (got.total - got.things.size).takeIf { it > 0 }?.let(WordsAwaited::more), WordsAwaited.cantSee(got.cantSee))
    }

    private fun isOver(t: AwaitedThing) = t.endedAt != null || t.state in OVER

    /** Rows under the row they run under, when that stands in the same section; one whose parent doesn't stands by itself. */
    private fun section(title: String?, things: List<AwaitedThing>, i: ViewedSession.Input, got: AwaitedList): AwaitedSection? {
        if (things.isEmpty()) return null
        val ids = things.mapTo(HashSet()) { it.thingId }
        val below = things.filter { it.under != null && it.under in ids }.groupBy { it.under!! }
        val rows = ArrayList<AwaitedRow>()
        val seen = HashSet<String>()
        fun add(t: AwaitedThing, depth: Int, shown: Boolean) {
            if (!seen.add(t.thingId)) return
            val under = below[t.thingId].orEmpty()
            val folded = if (under.isEmpty()) null else folds.value[Key(i.id, t.thingId)] ?: (under.size > OPEN_AT_FIRST)
            if (shown) rows += row(t, depth, below(t.thingId, below), folded, i, got)
            under.forEach { add(it, depth + 1, shown && folded == false) }
        }
        things.filter { it.under == null || it.under !in ids }.forEach { add(it, 0, true) }
        // Two that name each other as their parent hang under nothing: shown all the same.
        things.forEach { add(it, 0, true) }
        return AwaitedSection(title, rows)
    }

    private fun below(id: String, tree: Map<String, List<AwaitedThing>>): Int {
        val seen = hashSetOf(id)
        val open = ArrayDeque(listOf(id))
        while (open.isNotEmpty()) tree[open.removeFirst()].orEmpty().forEach { if (seen.add(it.thingId)) open += it.thingId }
        return seen.size - 1
    }

    private fun row(t: AwaitedThing, depth: Int, under: Int, folded: Boolean?, i: ViewedSession.Input, got: AwaitedList): AwaitedRow {
        val over = isOver(t)
        val press = presses.value[Key(i.id, t.thingId)] ?: Press.Idle
        val now = if (i.live) maxOf(i.now, i.local(got.readAt)) else i.local(got.readAt)
        fun moment(at: Long) = WordsCommon.moment(i.local(at), i.now, talk.platform.device.zone)
        val since = if (over) t.endedAt?.let { WordsAwaited.endedAt(moment(it)) } else t.startedAt?.let { WordsAwaited.since(moment(it)) }
        val ago = t.lastAt?.takeIf { t.last != null }?.let { WordsCommon.ago(i.local(it), now) }
        val far = t.progress?.takeIf { it.of > 0 }
        val state = WordsAwaited.state(t.state)
        val why = if (over || t.counts) null else WordsAwaited.whyNot(t.whyNot ?: AwaitedThing.WhyNot.Unknown)
        val kind = WordsAwaited.kind(t)
        val progress = far?.let { WordsAwaited.progress(it.done, it.of) }
        val lowerLine = under.takeIf { it > 0 }?.let(WordsAwaited::under)
        val offer = when {
            !i.live -> Offer.no(WordsTalkPages.notConnected(i.serverName))
            press == Press.OnItsWay -> Offer(false, null)
            else -> Offer.Yes
        }
        val choices = if (over || !t.canSay) emptyList() else listOfNotNull(
            AwaitedChoice(WordsAwaited.thisOne, null, !t.counts, offer),
            t.alike?.let { AwaitedChoice(WordsAwaited.allLike(i.summary?.projectName.orEmpty()), it, !t.counts, offer) })
        return AwaitedRow(t.thingId, kind, t.name, state, how(t), t.last, ago, since, far?.let { (it.done.toFloat() / it.of).coerceIn(0f, 1f) }, progress, why, depth,
            lowerLine, folded, goes(t), choices, if (choices.isEmpty()) null else if (t.counts) WordsAwaited.doesntCount(under) else WordsAwaited.countsAfterAll,
            if (over) null else t.callId?.let { screen.runningCalls.lineOf(it, i) }, press,
            WordsAwaited.spoken(listOf(kind + ": " + Visible.line(t.name.text), state, progress, t.last?.let { Visible.line(it.text) + (ago?.let { a -> ", $a" } ?: "") }, since, lowerLine, why)))
    }

    private fun how(t: AwaitedThing) = when (t.state) {
        AwaitedThing.State.Running -> AwaitedRow.How.Runs
        AwaitedThing.State.AsksYou -> AwaitedRow.How.AsksYou
        AwaitedThing.State.InLine -> AwaitedRow.How.Waits
        AwaitedThing.State.Succeeded -> AwaitedRow.How.Done
        AwaitedThing.State.Failed, AwaitedThing.State.EndedUnknown -> AwaitedRow.How.Badly
        AwaitedThing.State.Stopped -> AwaitedRow.How.Over
        AwaitedThing.State.Unknown -> AwaitedRow.How.NotKnown
    }

    private fun goes(t: AwaitedThing) = t.sessionId != null || t.kind == AwaitedKind.Helper && t.helperId != null

    // ---- what can be done

    private fun thing(id: String): AwaitedThing? = got(screen.input())?.takeIf { st.value.open }?.things?.firstOrNull { it.thingId == id }

    /** Opens or folds what stands under a row. */
    fun fold(thingId: String) {
        val i = screen.input()
        val folded = build(i)?.sections?.flatMap { it.rows }?.firstOrNull { it.thingId == thingId }?.folded ?: return
        folds.update { it + (Key(i.id, thingId) to !folded) }
    }

    /** To the helper or the session a row stands for. */
    fun go(thingId: String) {
        val t = thing(thingId)?.takeIf(::goes) ?: return
        t.sessionId?.let { return talk.whereabouts.open(LastScreen.Screen.Session(screen.server, it)) }
        t.helperId?.let(screen.chat::openHelper)
    }

    /** Asks the agent to stop a call that runs in the background. */
    fun stop(thingId: String) { thing(thingId)?.callId?.let(screen.runningCalls::stop) }

    /** One of the row's [AwaitedRow.choices]. It ends nothing, so it is done at once, and the same place takes it back. */
    fun say(thingId: String, choice: AwaitedChoice) {
        val i = screen.input()
        val row = build(i)?.sections?.flatMap { it.rows }?.firstOrNull { it.thingId == thingId } ?: return
        // Only what the row still says: "doesn't count" pressed on a row that has changed meanwhile isn't turned round.
        if (choice !in row.choices || !choice.offer.can) return
        val key = Key(i.id, thingId)
        if (!presses.take(key)) return
        if (!choice.counts) talk.saidDoesntCount(screen.server, i.id)
        screen.scope.launch {
            val p = talk.pressOf(talk.send(screen.server, CountAwaited(RequestIds.next(), i.id, thingId, choice.counts, choice.alike != null)), i.serverName,
                lost = WordsAwaited.notKnownSaid) { Press.Idle }
            presses.update { it + (key to p) }
            askSoon = true
        }
    }

    companion object {
        /** The open list is asked for again at most so often, however fast the numbers change: as the board, whose rows can't be read in less. */
        const val APART_MILLIS = 3_000L
        /** And so often when no number changes: the last steps of agent programs are looked at no oftener by the server. */
        const val IDLE_MILLIS = 10_000L
        /** Rows under a row that are open at first: a dozen builders are to be seen at a glance, more would push the rest off the screen. */
        const val OPEN_AT_FIRST = 12
        private val BADLY = setOf(AwaitedThing.State.Failed, AwaitedThing.State.EndedUnknown)
        private val OVER = BADLY + AwaitedThing.State.Succeeded + AwaitedThing.State.Stopped
    }
}
