package nebrio.manage

import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.Control
import kotlinx.coroutines.flow.update
import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.home.Whereabouts
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.Allowance
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Wall
import nebrio.model.wire.ChangeSetting
import nebrio.model.wire.CheckAccount
import nebrio.model.wire.MoveProvider
import nebrio.model.wire.SignOut
import java.time.ZoneId

/** A switch as drawn: [on] null with [needsUpdating] set stands in for one the server doesn't know (A-55). */
data class SwitchRow(val id: String, val label: String, val detail: String, val on: Boolean?, val needsUpdating: String?)

data class AgentAccountPicture(
    val serverName: String,
    val agent: AgentKind,
    val agentName: String,
    /** Not installed: the page that could set it up says so; nowhere else mentions it. */
    val installed: Boolean,
    val version: String?,
    val whose: String,
    /** What is wrong and what to do (the card's own lines), empty when it can reply. */
    val trouble: List<String>,
    val troubleActions: List<TroubleAction>,
    val notReady: String?,
    /** The exact command to run on the server, ready to copy (Codex). */
    val command: String?,
    val meters: List<MeterLine>,
    val meterNotes: List<String>,
    val signInEnds: String?,
    val switches: List<SwitchRow>,
    val update: String?,
    val canSignIn: Boolean,
    val canSignOut: Boolean,
    val old: Boolean,
    val press: Press,
    val question: YesQuestion?,
    val spoken: String,
    /**
     * This server has accounts: a row that opens [nebrio.model.device.LastScreen.Screen.AgentAccounts], where signing in is too
     * ([canSignIn] is false). A page of its own: nothing of it is drawn here, beside the allowance. Null: the server doesn't tell of accounts.
     */
    val accountsLabel: String? = null,
    /** Programs that are only kept current on this server, each a row to its updates. Empty: none is there. */
    val companions: List<KeptLine> = emptyList(),
    /** What it runs on is one list here, behind [accountsLabel]: no page of providers beside it. */
    val oneList: Boolean = false,
)

/** Whose account an agent uses on one server, what is wrong and what to do; its switches. */
class AgentAccountPage(
    private val link: ServerLink,
    private val server: ServerKey,
    private val agent: AgentKind,
    private val ticker: Ticker,
    private val zone: ZoneId,
    private val platform: AppPlatform,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val press = MutableStateFlow<Press>(Press.Ready)
    private val yes = YesKeeper()
    @Volatile private var lastCheck: LocalAt = Long.MIN_VALUE / 2
    private val view = link.viewOrNull(server)

    val picture: StateFlow<AgentAccountPicture> = scope.picture(view, ticker.now, press, yes.question) { v, now, p, q -> draw(v, now, p, q) }

    private fun draw(v: ServerView?, now: LocalAt, p: Press, q: YesQuestion?): AgentAccountPicture {
        val name = v?.name ?: ""
        val pic = v?.picture
        val st = pic?.agents?.get(agent)
        val an = WordsCommon.agent(agent)
        val switches = ArrayList<SwitchRow>()
        if (pic != null && agent == AgentKind.ClaudeCode) switches += SwitchRow("continue_after_signin", WordsAccounts.continueAfterSignIn(), WordsAccounts.continueAfterSignInDetail(),
            pic.settings.continueAfterSignIn, if (pic.settings.continueAfterSignIn == null) WordsCommon.needsUpdating(name) else null)
        if (pic != null && agent == AgentKind.Codex) switches += SwitchRow("with_codex", WordsAccounts.useCodex(), WordsAccounts.codexInUseDetail(),
            pic.settings.withCodex, if (pic.settings.withCodex == null) WordsCommon.needsUpdating(name) else null)
        val codexUnused = agent == AgentKind.Codex && pic?.settings?.withCodex == false
        if (st == null) {
            return AgentAccountPicture(name, agent, an, false, null, if (pic == null) WordsCommon.notConnected(name) else WordsAccounts.notInstalled(agent, name), emptyList(), emptyList(),
                null, null, emptyList(), emptyList(), null, switches, null, false, false, v?.live != true, p, q, "$an on $name.", companions = companions(v))
        }
        val card = if (codexUnused) null else CardMaker.account(v, st, now, zone, false)
        var meters: List<MeterLine> = emptyList()
        val notes = ArrayList<String>()
        if (codexUnused) notes += WordsAccounts.codexNotLooked() else when (val al = st.allowance) {
            is Allowance.Read -> { meters = Meters.lines(v, al, now, zone); if (!v.live) notes += WordsAccounts.seenLast(v.local(al.readAt), now, zone) }
            Allowance.NothingYet -> notes += WordsAccounts.nothingYet(agent)
            is Allowance.NotMeasurable -> notes += WordsAccounts.notMeasurable(agent, al.why)
            is Allowance.Unrecognised -> notes += WordsAccounts.unknownAllowance(agent)
        }
        val whose = if (codexUnused) WordsAccounts.codexNotLooked() else WordsAccounts.whose(agent, st.account)
        val ends = st.signInEnds?.takeIf { st.account is AccountStanding.Fine }?.let { WordsAccounts.signInEndsSetting(v.local(it.earliest), now, zone) }
        val update = st.update.newerThan(st.version)?.let { WordsAccounts.updateWaiting(agent, it) }
        val signedIn = st.account is AccountStanding.Fine
        val lines = card?.lines.orEmpty()
        return AgentAccountPicture(name, agent, an, st.version != null, st.version, whose, lines, card?.actions.orEmpty().filter { it.does != TroubleAction.Does.MoveSessions || agent == AgentKind.ClaudeCode },
            st.notReady?.let { WordsAccounts.notReady(agent, it, name) }, st.notReady?.command, meters, notes, ends, switches, update,
            agent == AgentKind.ClaudeCode && v.live && pic.accounts == null, agent == AgentKind.ClaudeCode && signedIn && v.live, !v.live, p, q,
            listOfNotNull("$an on $name.", whose, card?.title).plus(lines).plus(meters.map { it.spoken }).plus(notes).joinToString(" "), if (Entries.of(pic, agent) != null) WordsRunsOn.title else if (pic.accounts?.any { it.agent == agent } == true) WordsAgentAccounts.title else null, companions(v), oneList = Entries.of(pic, agent) != null)
    }

    private fun companions(v: ServerView?): List<KeptLine> = listOf(KeptCurrent.Copilot).mapNotNull { p -> v?.kept(p)?.let { (version, u) ->
        KeptLine(p, WordsAgentUpdate.program(p), WordsAgentUpdate.line(version, u.newerThan(version))) } }

    val question: StateFlow<YesQuestion?> get() = yes.question
    fun yes() = scope.launch { press.first { !it.busy }; yes.yes() }
    fun no() = yes.no()

    fun copyCommand(): Boolean { val c = picture.value.command ?: return false; platform.clipboard.copy(c); return true }

    /** Looks at the account again: at most once in [CHECK_EVERY_MILLIS]. */
    fun checkAgain(): Unit {
        val now = ticker.read()
        if (now - lastCheck < CHECK_EVERY_MILLIS) { press.value = Press.Refused(WordsAccounts.checkWait(), false); return }
        lastCheck = now
        press.go(scope) { link.act(server) { id, c -> CheckAccount(id, agent, c) }.press(picture.value.serverName, WordsAccounts.checkedJustNow()) }
    }

    /**
     * Signing out asks first: it signs out every session on that server, not just one. The question is the server's own
     * (`sign_out_everywhere`), which it always asks; one of the app's before it would have the person say yes twice.
     */
    fun signOut(): Unit = sendSignOut(emptyList())

    private fun sendSignOut(confirmed: List<String>): Unit = press.go(scope) {
        val name = picture.value.serverName
        val r = link.act(server, confirmed) { id, c -> SignOut(id, agent, c) }
        if (r is Acted.NeedsYes) { yes.ask(r.confirmation, WordsAccounts.signOutTitle(agent, name), WordsAccounts.signOut) { c -> sendSignOut(c) }; Press.Ready }
        else r.press(name, WordsAccounts.nobodySignedIn(agent))
    }

    /** Changes one of this server's switches. Nothing is queued while the server is away. */
    fun setSwitch(id: String, on: Boolean): Unit {
        val row = picture.value.switches.firstOrNull { it.id == id } ?: return
        if (row.on == null) { press.value = Press.CantNow(row.needsUpdating ?: WordsCommon.needsUpdating(picture.value.serverName)); return }
        send(row, on, emptyList())
    }

    private fun send(row: SwitchRow, on: Boolean, confirmed: List<String>): Unit = press.go(scope) {
        val name = picture.value.serverName
        val r = link.act(server, confirmed, untilKnown = true) { rid, c -> ChangeSetting(rid, row.id, on, c) }
        if (r is Acted.NeedsYes) { yes.ask(r.confirmation, row.label, if (on) WordsCommon.turnItOn else WordsCommon.switchOff) { c -> send(row, on, c) }; Press.Ready }
        else r.press(name, if (on) WordsCommon.switchedOn else WordsCommon.switchedOff)
    }

    private companion object {
        /** Somebody who has just paid presses more than once; the maker is asked once a minute at most. */
        const val CHECK_EVERY_MILLIS = 60_000L
    }
}

/**
 * Working on with another provider, opened from a trouble's card. It is about conversations that are there: those the trouble
 * stopped are picked already, and those that rest and would meet the same trouble at their next message can be picked too, each by the person. So it is of
 * use before anything stands still. It never begins a session: whoever wants a new one chooses its provider where every new one is begun.
 */
class MovingSessions(
    private val link: ServerLink,
    val server: ServerKey,
    private val agent: AgentKind,
    /** The sessions the card named (a provider gone): these and no others; empty: those of this agent's own account. */
    private val named: List<SessionId>,
    private val ticker: Ticker,
    private val whereabouts: Whereabouts?,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    data class Line(val id: SessionId, val name: String, val picked: Boolean)
    data class Picture(val providers: List<Pair<ProviderId, String>>, val stopped: Int, val lines: List<Line>, val press: Press, val question: YesQuestion?, val words: String,
        /** What to know before a provider is pressed; null: nothing beyond what is drawn. */
        val note: String?) {
        val lacksProvider: Boolean get() = providers.isEmpty()
        val canGo: Boolean get() = !press.busy && lines.any { it.picked }
    }

    private val press = MutableStateFlow<Press>(Press.Ready)
    private val yes = YesKeeper()
    private val view = link.viewOrNull(server)
    /** Where the person decided otherwise than what is picked by itself. */
    private val turned = MutableStateFlow<Set<SessionId>>(emptySet())
    val picture: StateFlow<Picture> = scope.picture(scope.picture(view, turned) { v, t -> v to t }, ticker.now, press, yes.question) { (v, t), now, p, q ->
        val providers = v?.workingProviders(now)?.map { it.id to it.name }.orEmpty()
        val stopped = v?.let(::stoppedHere).orEmpty(); val resting = v?.let(::restingHere).orEmpty()
        val lines = stopped.map { Line(it.id, it.name.text, it.id !in t) } + resting.map { Line(it.id, it.name.text, it.id in t) }
        Picture(providers, stopped.size, lines, p, q, if (providers.isEmpty()) WordsAccounts.noOtherYet() else WordsAccounts.moveToProvider + "?", when {
            providers.isEmpty() -> null
            lines.isEmpty() -> WordsAccounts.noneToMove(agent)
            stopped.isEmpty() -> WordsAccounts.noneStopped
            else -> WordsAccounts.waiting(stopped.size)
        })
    }

    private fun stoppedHere(v: ServerView): List<SessionSummary> = v.picture?.sessions?.values.orEmpty().let { all ->
        if (named.isNotEmpty()) named.mapNotNull { id -> all.firstOrNull { it.id == id } }
        else all.filter { s -> s.agent == agent && (s.stop?.wall as? Wall.Account)?.agent == agent }.sortedBy { it.stop!!.since }
    }

    /** What the same trouble would stop next: on this agent's own account, at rest, and not in a terminal of somebody's own, whose provider only they change. */
    private fun restingHere(v: ServerView): List<SessionSummary> = if (named.isNotEmpty()) emptyList() else v.picture?.sessions?.values.orEmpty()
        .filter { s -> s.agent == agent && s.stop == null && s.state is SessionState.Resting && s.control != Control.Watches && s.providerId.value == "subscription" }
        .sortedByDescending { it.stirredAt }.take(RESTING_SHOWN)

    val question: StateFlow<YesQuestion?> get() = yes.question
    fun yes() = scope.launch { press.first { !it.busy }; yes.yes() }
    fun no() = yes.no()

    fun pick(id: SessionId, on: Boolean) {
        val line = picture.value.lines.firstOrNull { it.id == id } ?: return
        if (line.picked != on) turned.update { if (id in it) it - id else it + id }
    }

    /** Every session picked moves, one request each; with none picked nothing is sent. */
    fun choose(provider: ProviderId) {
        val p = picture.value
        val pname = p.providers.firstOrNull { it.first == provider }?.second ?: return
        val ids = p.lines.filter { it.picked }.map { it.id }.ifEmpty { return }
        press.go(scope) { moveAll(ids, provider, pname, emptyList(), Moved(0, null)) }
    }

    private companion object {
        /** Those somebody may still have in mind; one that has rested behind so many others moves from its own screen. */
        const val RESTING_SHOWN = 8
    }

    /** How many have gone over, and as what the first of them goes on. A yes asked for in between carries it along. */
    private data class Moved(val count: Int, val first: SessionId?)

    /**
     * Moves [ids] one after the other and opens the first of all that moved. One that can't be moved ends it: what is with the new provider by then is
     * said, and why the rest isn't.
     */
    private suspend fun moveAll(ids: List<SessionId>, provider: ProviderId, pname: String, confirmed: List<String>, already: Moved): Press {
        var moved = already
        val all = already.count + ids.size
        fun soFar(end: Press) = if (moved.count == 0) end else end.after(WordsAccounts.movedSome(moved.count, all, pname))
        for ((i, id) in ids.withIndex()) {
            // A yes was given for one session; the next asks for its own.
            val given = if (i == 0) confirmed else emptyList()
            when (val r = link.act(server, given) { rid, c -> MoveProvider(rid, id, provider, c) }) {
                is Acted.Ok -> moved = Moved(moved.count + 1, moved.first ?: r.value.sessionId)
                is Acted.NeedsYes -> {
                    val until = moved
                    yes.ask(r.confirmation, WordsAccounts.moveTitle(r.confirmation.kind, pname), WordsAccounts.moveYes(r.confirmation.kind)) { c ->
                        press.go(scope) { moveAll(ids.drop(i), provider, pname, given + c, until) }
                    }
                    return soFar(Press.Ready)
                }
                else -> return soFar(r.press(view.value?.name ?: WordsCommon.theServer, ""))
            }
        }
        moved.first?.let { whereabouts?.open(LastScreen.Screen.Session(server, it)) }
        return Press.Done(WordsAccounts.moved(moved.count, pname))
    }
}
