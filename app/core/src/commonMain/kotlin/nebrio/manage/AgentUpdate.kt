package nebrio.manage

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import nebrio.isolated.FormSwitch
import nebrio.model.accounts.AgentUpdateState
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.wire.AgentUpdateOutput
import nebrio.model.wire.CheckAgentUpdate
import nebrio.model.wire.DoneResult
import nebrio.model.wire.StartAgentUpdate
import nebrio.model.wire.SwitchAgentUpkeep
import nebrio.model.wire.SwitchOwnUpdater
import nebrio.platform.*
import nebrio.talk.Offer
import nebrio.talk.Visible
import nebrio.window.OwnerMind
import java.time.ZoneId

/** One update that was: [words] by the version found afterwards, [at] when and how it came, [says] the server's sentence. */
@Immutable data class PastUpdate(val words: String, val at: String, val says: String?)

/**
 * Keeping the program current by itself. Either [switch], or [cannot] says why there is none and [command] what the person can run.
 * [itself] stands beside it always: who else updates the program. [own]: the buttons that change that, each with its label.
 */
@Immutable data class UpkeepPicture(val switch: FormSwitch?, val onBy: String?, val cannot: String?, val command: String?, val itself: String, val own: List<OwnUpdaterOffer>,
    val waiting: String?, val gaveUp: String?, val press: Press)
@Immutable data class OwnUpdaterOffer(val on: Boolean, val label: String, val offer: Offer)

@Immutable data class AgentUpdatePicture(
    val serverName: String,
    val name: String,
    val installed: String,
    val newer: String?,
    /** That it is the newest, or that this couldn't be learned; null beside [newer]. */
    val standing: String?,
    val lookedAt: String?,
    val canLook: Boolean,
    val canUpdate: Boolean,
    val notFromPhone: String?,
    val command: String?,
    val running: String?,
    /** All that Nebrio does with it, for a program that isn't an agent here. */
    val only: String?,
    /** Null: this server has no such switch, or the program isn't there. */
    val upkeep: UpkeepPicture?,
    /** Newest first. */
    val history: List<PastUpdate>,
    val output: List<String>,
    val press: Press,
    val question: YesQuestion?,
    val old: Boolean,
)

/** One program's version as a line on an agent's page, leading to its updates. */
@Immutable data class KeptLine(val program: KeptCurrent, val name: String, val says: String)

/** What the server keeps of [p]: its version (null: not read) and its state. Null: it isn't there. */
internal fun ServerView.kept(p: KeptCurrent): Pair<String?, AgentUpdateState>? = when (p) {
    KeptCurrent.ClaudeCode -> picture?.agents?.get(AgentKind.ClaudeCode)?.let { s -> s.version?.let { it to s.update } }
    KeptCurrent.Codex -> picture?.agents?.get(AgentKind.Codex)?.let { s -> s.version?.let { it to s.update } }
    KeptCurrent.Copilot -> picture?.companions?.firstOrNull { it.program == p.wire }?.let { it.version to it.update }
    KeptCurrent.Unknown -> null
}
/** The newer version, only where the server says that the installed one is behind it. */
internal fun AgentUpdateState.newerThan(version: String?): String? = newest?.takeIf { standing == "behind" && it != version }

fun AgentKind.kept(): KeptCurrent = when (this) { AgentKind.ClaudeCode -> KeptCurrent.ClaudeCode; AgentKind.Codex -> KeptCurrent.Codex; AgentKind.Unknown -> KeptCurrent.Unknown }

/**
 * Keeping one program current on one server (PROTOCOL.md §6.11): look, update now, and the switch by which the server does it.
 * Only the program's own updater runs, only after a yes (AS-24); what came of it is judged by the version found afterwards.
 * Turning the switch on makes sure of the owner first (TS-118).
 */
class AgentUpdateScreen internal constructor(private val link: ServerLink, val server: ServerKey, val program: KeptCurrent, private val owner: OwnerMind, private val ticker: Ticker, private val zone: ZoneId,
    private val platform: AppPlatform, parent: CoroutineScope) : ScreenMind(parent) {
    private val W get() = WordsAgentUpdate
    private val name = W.program(program)
    private val doing = Doing(scope, link, server)
    private val output = MutableStateFlow<List<String>>(emptyList())
    private val view = link.viewOrNull(server)
    private val following = java.util.concurrent.atomic.AtomicBoolean()

    val picture: StateFlow<AgentUpdatePicture> = scope.picture(view, ticker.now, scope.picture(doing.presses, output) { p, o -> p to o }, doing.question) { v, now, po, q ->
        draw(v, now, Doing.Still(po.first), po.second, q) }

    init {
        // One that runs already, begun elsewhere or before this page was opened, is followed like one begun here.
        scope.launch { view.collect { v -> if (v?.live == true && v.kept(program)?.second?.running != null) follow() } }
    }

    private fun draw(v: ServerView?, now: Long, presses: Doing.Still, lines: List<String>, q: YesQuestion?): AgentUpdatePicture {
        val live = v?.live == true
        val there = v?.kept(program)
        val u = there?.second
        val version = there?.first
        val newer = u?.newerThan(version)
        val act = presses.of(Act)
        return AgentUpdatePicture(v?.name ?: "", name,
            when { there == null -> W.notInstalled(name); version == null -> W.versionNotRead(name); else -> W.installed(name, version) },
            newer?.let(W::newer), if (u == null || newer != null) null else if (u.standing == "current") W.current else W.cannotTell,
            u?.checkedAt?.let { W.lookedAt(WordsCommon.ago(v.local(it), now)) },
            canLook = live && u != null && u.running == null && !act.busy,
            canUpdate = live && newer != null && u.notFromPhone == null && u.running == null && !act.busy,
            u?.notFromPhone?.let { W.notFromHere(it.says) }, u?.notFromPhone?.command, u?.running?.let { W.running(it.from) },
            if (program == KeptCurrent.Copilot && there != null) W.onlyKept(name) else null,
            if (v == null || u == null) null else upkeep(v, u, now, presses),
            u?.history.orEmpty().map { p -> PastUpdate(W.past(p), W.pastWhen(v!!.local(p.at), now, zone, p.how), p.says?.let(Visible::line)?.takeIf { it.isNotBlank() }) },
            lines, act, q, !live)
    }

    private fun upkeep(v: ServerView, u: AgentUpdateState, now: Long, presses: Doing.Still): UpkeepPicture? {
        val s = u.switch ?: return null
        val press = presses.of(Keep)
        val offer = if (!v.live) Offer.no(WordsCommon.notConnected(v.name)) else if (press.busy) Offer(false, null) else Offer.Yes
        val possible = s as? AgentUpdateState.Switch.Possible
        val not = s as? AgentUpdateState.Switch.Impossible
        // In a container nothing updates itself, whatever its settings say (DESIGN.md §11.6).
        val own = if (not?.why == "container") emptyList() else listOfNotNull(
            if (u.itself != "yes") OwnUpdaterOffer(true, W.ownLet(name), offer) else null, if (u.itself != "no") OwnUpdaterOffer(false, W.ownStop(name), offer) else null)
        return UpkeepPicture(possible?.let { FormSwitch(W.keep(name), W.keeps(v.name, program, it.on), it.on, offer) }, possible?.onBy?.takeIf { possible.on }?.let { W.turnedOnFrom(Visible.line(it)) },
            not?.says, not?.command, W.itself(name, u.itself), own,
            u.waiting?.let { W.waiting(WordsCommon.moment(v.local(it.since), now, zone), it.toldAt != null) }, u.gaveUpOn?.let(W::gaveUp), press)
    }

    fun yes() = doing.yes()
    fun no() = doing.no()
    /** The command for updating by hand; [ofSwitch]: the one that stands instead of the switch. */
    fun copyCommand(ofSwitch: Boolean = false): Boolean { val p = picture.value; val c = (if (ofSwitch) p.upkeep?.command else p.command) ?: return false; platform.clipboard.copy(c); return true }

    fun check() { if (picture.value.canLook) doing.go<AgentUpdateState>(Act, { W.looked }, ask(W.title, W.yes)) { c -> link.act(server, c) { id, y -> CheckAgentUpdate(id, program, y) } } }

    /** Starts the update after the server's own yes question, shown whole with its command. */
    fun start() { if (picture.value.canUpdate) doing.go<DoneResult>(Act, { W.started }, ask(W.title, W.yes), ended = { if (it is Acted.Ok) follow() }) { c -> link.act(server, c) { id, y -> StartAgentUpdate(id, program, y) } } }

    /** On: the owner first, then the server's yes, whole. Off asks nothing and stops nothing that runs. */
    fun keep(on: Boolean) {
        val s = picture.value.upkeep?.switch ?: return
        if (s.on == on || !s.offer.can) return
        fun send() = doing.go<DoneResult>(Keep, { if (on) WordsCommon.switchedOn else WordsCommon.switchedOff }, ask(W.keepAsk(name), W.keepYes), refused = ::refused) { c -> link.act(server, c) { id, y -> SwitchAgentUpkeep(id, program, on, y) } }
        if (!on) { send(); return }
        if (!doing.take(Keep)) return
        scope.launch {
            val sure = owner.sure(W.keepAsk(name), W.keepAskSays(name, picture.value.serverName), W.keepYes)
            doing.clear(Keep)
            if (sure) send()
        }
    }

    /** Whether the program updates itself: its own setting, changed only after the yes that shows the very change (TS-119). */
    fun own(on: Boolean) {
        val o = picture.value.upkeep?.own?.firstOrNull { it.on == on } ?: return
        if (o.offer.can) doing.go<DoneResult>(Keep, { W.ownChanged }, ask(o.label + "?", W.ownYes), refused = ::refused) { c ->
            link.act(server, c) { id, y -> SwitchOwnUpdater(id, program, on, y) } }
    }

    private fun refused(r: Refusal): String? = when (r.cause) { Refusal.Cause.Stale -> W.ownStale; Refusal.Cause.Gone -> W.gone(name); else -> null }
    private fun ask(title: String, yes: String) = { _: nebrio.model.common.Confirmation -> Triple(title, yes, WordsCommon.keepAsIs) }

    /** Reads the updater's output while it runs; the result itself comes from the version found. */
    private fun follow() {
        if (!following.compareAndSet(false, true)) return
        scope.launch {
            try {
                while (isActive) {
                    val r = link.act(server) { id, c -> AgentUpdateOutput(id, program, c) } as? Acted.Ok ?: break
                    output.value = r.value.lines
                    if (r.value.ended) { output.update { it + W.outputEnded }; break }
                    platform.clock.delayUntil(platform.clock.now() + OutputEveryMillis)
                }
            } finally { following.set(false) }
        }
    }

    private companion object {
        const val Act = "act"; const val Keep = "keep"
        /** An updater writes a line every few seconds: read more often, the same lines come again; more seldom, it seems to stand still. */
        const val OutputEveryMillis = 2_000L
    }
}
