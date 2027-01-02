package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.stateIn
import nebrio.platform.InMemoryFileStore
import nebrio.platform.VirtualClock
import nebrio.manage.AllowanceLine
import nebrio.manage.Standing
import nebrio.manage.TroubleCard
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.wire.AnswerAsk
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.sending.RequestIds
import nebrio.talk.AnswerEnd
import nebrio.talk.AnswerState
import nebrio.talk.AskReplies
import nebrio.talk.LocalFileRef
import nebrio.talk.NewSessions
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.Gate
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.caughtUpWith
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import java.util.concurrent.CopyOnWriteArrayList

/** The fixtures' moment: the snapshot's asks opened a little before it. */
const val T0 = 1797238800000L

/** The talking's answering, as the design says it works: `ask.answer` to the server the ask was shown for. */
class FakeReplies(private val w: World) : AskReplies {
    val flow = MutableStateFlow<Map<AskId, AnswerState>>(emptyMap())
    override val onTheWay: StateFlow<Map<AskId, AnswerState>> get() = flow
    val sent = CopyOnWriteArrayList<Triple<ServerKey, AskReply, AnsweredVia>>()

    override suspend fun answer(server: ServerKey, shown: Ask, reply: AskReply, from: AnsweredVia): AnswerEnd {
        sent += Triple(server, reply, from)
        flow.update { it + (shown.id to AnswerState.OnItsWay) }
        val o = w.connections.request(server, AnswerAsk(RequestIds.next(), shown.sessionId, shown.id, shown.digest, reply, from))
        val end = when (o) {
            null -> AnswerEnd.NotKnown("gone")
            is Outcome.Succeeded -> AnswerEnd.Done
            is Outcome.NotKnown -> AnswerEnd.NotKnown("not known")
            is Outcome.Refused -> if (o.refusal.cause == Refusal.Cause.AlreadySettled) AnswerEnd.SettledElsewhere else AnswerEnd.Refused(o.refusal.says)
        }
        flow.update { if (end is AnswerEnd.NotKnown || end is AnswerEnd.Refused) it + (shown.id to AnswerState.DidntGetThrough) else it - shown.id }
        return end
    }
}

/** The talking's sheet and box as they are opened: what was handed over is kept for the test to read. */
class FakeNewSessions : NewSessions {
    data class Begun(val server: ServerKey?, val folder: String?, val words: String?, val files: List<LocalFileRef>, val agent: AgentKind? = null, val provider: nebrio.model.common.ProviderId? = null)
    data class Into(val server: ServerKey, val session: SessionId, val words: String?, val files: List<LocalFileRef>)
    val begun = CopyOnWriteArrayList<Begun>()
    val into = CopyOnWriteArrayList<Into>()
    override fun begin(server: ServerKey?, folder: String?, words: String?, files: List<LocalFileRef>, agent: AgentKind?, provider: nebrio.model.common.ProviderId?, kept: List<nebrio.model.sessions.AttachmentRef>) {
        begun += Begun(server, folder, words, files, agent, provider)
    }
    override fun into(server: ServerKey, session: SessionId, words: String?, files: List<LocalFileRef>) { into += Into(server, session, words, files) }
}

/**
 * The accounts' [Standing] as Home gets it in the app: the real cards ([real], made from the connection's pictures by `nebrio.manage`), and
 * any a test sets itself ([set], in place of the account card for that agent). What Home's buttons asked for is kept in [acted] (and not done: that is
 * tested in `nebrio.manage`'s tests and the whole-app test).
 */
class KitStanding(private val real: Standing, private val scope: kotlinx.coroutines.CoroutineScope) : Standing {
    private val extra = HashMap<ServerKey, MutableStateFlow<Map<AgentKind, TroubleCard>>>()
    private val all = HashMap<ServerKey, StateFlow<List<TroubleCard>>>()
    val acted = CopyOnWriteArrayList<Pair<ServerKey, nebrio.manage.TroubleAction>>()
    /** While it isn't null, the cards stay these: they are made from the connection's picture, and can come a moment after it. */
    val late = MutableStateFlow<List<TroubleCard>?>(null)
    override fun allowance(server: ServerKey): StateFlow<AllowanceLine?> = real.allowance(server)
    override fun allowances(server: ServerKey): StateFlow<List<AllowanceLine>> = real.allowances(server)
    override fun usage(server: ServerKey) = real.usage(server)
    override fun trouble(server: ServerKey, agent: AgentKind): StateFlow<TroubleCard?> = real.trouble(server, agent)
    @Synchronized private fun extra(server: ServerKey) = extra.getOrPut(server) { MutableStateFlow(emptyMap()) }
    @Synchronized override fun cards(server: ServerKey): StateFlow<List<TroubleCard>> = all.getOrPut(server) {
        val x = extra(server)
        kotlinx.coroutines.flow.combine(real.cards(server), x, late) { r, e, l -> l ?: (e.values.toList() + r.filterNot { it.kind == TroubleCard.Kind.Account && it.agent in e.keys }) }
            .stateIn(scope, kotlinx.coroutines.flow.SharingStarted.Eagerly, x.value.values.toList() + real.cards(server).value)
    }
    override fun act(server: ServerKey, action: nebrio.manage.TroubleAction): Boolean { acted += server to action; return true }
    fun set(server: ServerKey, agent: AgentKind, card: TroubleCard?) = extra(server).update { if (card == null) it - agent else it + (agent to card) }
}

/** One paired server in a [Kit]. */
class Paired(val s: FakeServer, val g: Gate, val key: ServerKey) {
    val live: FakeLive get() = s.awaitLive()
    /** A fresh snapshot as the next numbered frame: the whole picture replaced without a reconnection. */
    fun resnap(edit: (JsonObject) -> Unit = {}) { val l = live; l.event(s.snapshot(l.device.deviceId).also(edit)) }
}

/**
 * One phone (or desktop) with Home on the given connection and the made-up server, its clock at [T0]. [sessions] keeps only
 * those sessions of the snapshot (by id suffix), or all when null.
 */
class Kit(
    /** The desktop app ([tray]: whether it has a tray to raise alerts from). */
    desktop: Boolean = false,
    world: World? = null,
    val config: HomeConfig = HomeConfig(),
    tray: Boolean = true,
    /** The installed app's version and code. */
    version: Pair<String, Long> = "1.0.0" to 1_000_000L,
) : AutoCloseable {
    val w: World = world ?: World(clock = VirtualClock(T0), files = InMemoryFileStore(),
        app = nebrio.platform.AppIdentity(nebrio.model.common.AppMark("app-5d2e9a41c70b33e8"), "attic-ladder.7", "Test phone", "Larkspur L2",
            nebrio.model.connection.Platform.Android, version.first, version.second),
        device = InMemoryDevice(desktop), notifications = InMemoryNotifications(trayAvailable = tray))
    /** The platform's parts (the same the connection runs on): what the tests set and read. */
    val parts: InMemoryParts get() = w.parts
    val replies = FakeReplies(w)
    val newSessions = FakeNewSessions()
    /** The accounts' cards over the same connection, as the app has them. */
    val standing: KitStanding
    val servers = ArrayList<FakeServer>()
    val app: HomeApp
    /** The app's one ticker. */
    val ticker: Ticker
    /** The app's one debug log, which Home writes its events into. */
    val debugLog: nebrio.manage.AppDebugLog
    /** Home runs on a dispatcher of the test's own: it can be held back, and tells when Home has caught up. */
    val home = HomeDispatcher()
    private val homeScope = CoroutineScope(SupervisorJob() + home)

    init {
        w.start()
        ticker = Ticker(w.clock, homeScope)
        debugLog = nebrio.manage.AppDebugLog(w.files, w.blobs, w.clock, homeScope, w.app.appVersion)
        standing = KitStanding(nebrio.manage.StandingSource(nebrio.manage.ConnectionsLink(w.connections), ticker, w.device.zone, homeScope) { _, _ -> false }, homeScope)
        app = HomeApp(w.connections, w.parts.platform, ticker, replies, newSessions, standing, homeScope, config, debugLog).start()
    }

    /** Pairs and connects a server called [name] with only the sessions ending in [sessions] (all when null). */
    fun pair(name: String = "attic-box", sessions: List<String>? = null, edit: (JsonObject) -> Unit = {}): Paired {
        val s = FakeServer(name = name, serverId = "srv-" + name.hashCode().toUInt().toString(16), now = w.clock::now)
        servers += s
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        s.snapshotEdit = { snap -> keep(snap, sessions); edit(snap) }
        val key = w.pairAndConnect(s, listOf(g.address))
        // A drop is over when the app has seen it: a press right after one could still find the connection alive (V-8).
        s.dropping = { cut ->
            val c = w.connections.server(key)?.connection; val was = c?.live?.value
            cut()
            if (was != null) nebrio.testing.waitReal(5_000) { c.live.value !== was && (c.live.value != null || !w.view(key).live) }
        }
        eventually("home sees $name") { app.inputs.value.view(key)?.live == true }
        // The connection says it is live a moment before it can carry a request: a press is made after that.
        eventually("$name takes requests") { w.server(key).connection.live.value != null }
        caughtUp()
        return Paired(s, g, key)
    }

    fun eventually(what: String, seconds: Long = 15, cond: () -> Boolean) = nebrio.testing.eventually(what, seconds, cond)
    /**
     * Waits until Home has taken in all the connection shows now and has nothing left to do. Only after this
     * does "nothing was announced" say anything: before it, Home may simply not have got to the change yet.
     */
    fun caughtUp(what: String = "Home caught up") = eventually(what) {
        app.inputs.value.views == w.connections.views.value && home.idle && nebrio.testing.waitReal(40) { !home.idle }.not() && home.idle &&
            app.inputs.value.views == w.connections.views.value
    }
    fun never(what: String, millis: Long = 300, cond: () -> Boolean) = nebrio.testing.never(what, millis, cond)
    /**
     * Moves the clock on and waits until the app's ticker has published all that is due by then. Not while the test holds Home,
     * on whose dispatcher the ticker runs.
     */
    fun advance(millis: Long) {
        // Never past a tick that wasn't answered yet. A jump of minutes left the server no moment to answer in, and
        // the connection was taken for dead (V-8).
        val end = w.clock.now() + millis
        while (true) {
            w.clock.advanceTo(minOf(end, w.clock.now() + nebrio.connection.Timings().tickMillis))
            nebrio.testing.waitReal(2_000) { w.connections.views.value.all { v ->
                val l = w.connections.server(v.record.key)?.connection?.live?.value
                l == null || l.ended.isCompleted || (w.clock.now() < l.lastSentAt + nebrio.connection.Timings().tickMillis && l.lastSignOfLife >= l.lastSentAt)
            } }
            if (w.clock.now() >= end) break
        }
        if (!home.holding) eventually("the ticker caught up with the clock") { ticker.caughtUpWith(w.clock) }
    }

    override fun close() {
        servers.forEach { runCatching { it.close() } }
        w.close()
        homeScope.cancel()
    }

    companion object {
        fun keep(snap: JsonObject, sessions: List<String>?) {
            if (sessions == null) return
            val list = snap.a("sessions")
            list.items.removeIf { v -> sessions.none { (v as JsonObject).s("id")!!.endsWith(it) } }
        }

        /** One of the snapshot's sessions stands still for its account, as the sample [named] has it. */
        fun standsStill(suffix: String, named: String = "stopped-limit-goes-on"): JsonObject =
            changed(session(suffix).also { it["stop"] = nebrio.testing.Fixtures.obj("session_changed~$named").o("session").o("stop") })

        /** A session of the snapshot fixture, to change and send in `session_changed`. */
        fun session(suffix: String): JsonObject =
            nebrio.testing.Household.session(suffix)

        fun changed(session: JsonObject): JsonObject = jobj("type" to jstr("session_changed"), "session" to session)

        fun state(session: JsonObject, kind: String, vararg more: Pair<String, String>) {
            session["state"] = jobj("kind" to jstr(kind), *more.map { it.first to jstr(it.second) }.toTypedArray())
            if (kind != "asks_you") session["asks"] = JsonArray(arrayListOf())
        }

        fun sid(suffix: String) = SessionId(session(suffix).s("id")!!)
    }
}
