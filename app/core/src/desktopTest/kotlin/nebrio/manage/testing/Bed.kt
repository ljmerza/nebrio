package nebrio.manage.testing

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.home.HomeApp
import nebrio.home.PhoneNotification
import nebrio.manage.ConnectionsLink
import nebrio.manage.Manage
import nebrio.model.common.AppMark
import nebrio.model.common.ServerKey
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.platform.AppIdentity
import nebrio.platform.InMemoryParts
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.Gate
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.jnum
import java.io.Closeable
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.random.Random

/** The fixtures' own "now" (snapshot.serverTime): every time in them is moved by the same amount to the test's clock. */
const val FixtureNow = 1_797_238_800_000L

/** Moves every time in [o] (numbers that look like 2023…2039 in milliseconds) by [delta], except [keep]. */
fun shift(v: JsonValue?, delta: Long, keep: Set<String> = setOf("serverTime")) {
    when (v) {
        is JsonObject -> for ((k, x) in v.members.entries.toList()) {
            if (k in keep) continue
            if (x is JsonNumber) { val n = x.toLongExactOrNull(); if (n != null && n in 1_690_000_000_000L..2_200_000_000_000L) v.members[k] = jnum(n + delta) }
            else shift(x, delta, keep)
        }
        is JsonArray -> v.items.forEachIndexed { i, x ->
            if (x is JsonNumber) { val n = x.toLongExactOrNull(); if (n != null && n in 1_690_000_000_000L..2_200_000_000_000L) v.items[i] = jnum(n + delta) }
            else shift(x, delta, keep)
        }
        else -> Unit
    }
}

/** The installed app in these tests: 0.9.0, so that 1.0.0 is an update. */
fun installedBefore(): AppIdentity = AppIdentity(AppMark("app-5d2e9a41c70b33e8"), "attic-ladder.7", "Test phone", "Larkspur L2",
    nebrio.model.connection.Platform.Android, "0.9.0", 9_000)

/**
 * One whole app ([App], made from the in-memory platform of a [World] on a virtual clock) paired with one made-up server
 * (or more). The files, the app file, pictures and app logs are the made-up server's own routes over the same pinned
 * connection: nothing stands in beside it. [m] is managing as the app made it; [home] Home, which posts the notifications and
 * draws the cards; [p] the platform's parts the test sets and reads.
 */
class Bed(name: String = "attic-box", val world: World = World(app = installedBefore()), edit: (JsonObject) -> Unit = {},
          /** Home's own dispatcher, so a test can hold Home back; null = the app's scope. */
          val homeDispatcher: nebrio.home.HomeDispatcher? = null) : Closeable {
    val w: World = world
    val p: InMemoryParts get() = w.parts
    val delta: Long = w.clock.now() - FixtureNow
    val s: FakeServer = FakeServer(name = name, now = w.clock::now)
    val g: Gate = s.gate()
    private val extra = ArrayList<Closeable>()
    private val watch = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var homeScope: CoroutineScope? = homeDispatcher?.let { CoroutineScope(SupervisorJob() + it) }
    @Volatile var app: App = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(7)), homeScope)
        private set
    val m: Manage get() = app.manage
    val home: HomeApp get() = app.home
    val link: ConnectionsLink get() = ConnectionsLink(app.connections)
    val key: ServerKey

    /** Every screen the app went to, in order (Home's whereabouts). */
    val opened = CopyOnWriteArrayList<LastScreen.Screen>()
    /** Every passing note said at the bottom (Home's notes). */
    val said = CopyOnWriteArrayList<String>()
    /** Every notification the phone posted (Home's alerts), in order: each time one appears, or is told again with a sound. */
    val posted = CopyOnWriteArrayList<PhoneNotification>()

    private var watching = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    // Each watcher subscribes before this returns, so that nothing passes unseen.
    private fun watch(a: App) {
        watching.cancel()
        watching = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        watching.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { a.home.nav.now.collect { if (it != LastScreen.Screen.Home || opened.isNotEmpty()) opened += it } }
        watching.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { a.home.notes.now.collect { n -> n?.let { said += it.words } } }
        watching.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            var before = emptyMap<String, PhoneNotification>()
            a.home.alerts.notifications.collect { l ->
                // Posted: new, or announced again (a changed text without a new announcement only updates what shows).
                // The announcement's number, not the passing sound flag, so a slow reader misses none.
                l.forEach { n -> val was = before[n.id]; if (was == null || (n.announcement > 0 && n.announcement != was.announcement)) posted += n }
                before = l.associateBy { it.id }
            }
        }
    }

    /**
     * The app killed and started again over the same platform (clock, keys, secrets, files, blobs): a new [App], which
     * restores what was kept and connects again. [connected] false: its server refuses, so nothing waits for it.
     */
    fun restart(connected: Boolean = true): App {
        runCatching { kotlinx.coroutines.runBlocking { app.closeAndWait() } }   // close() doesn't wait for the connections
        homeScope?.cancel()
        homeScope = homeDispatcher?.let { CoroutineScope(SupervisorJob() + it) }
        app = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(8)), homeScope)
        app.start()
        watch(app)
        if (connected) eventually("back on the line") { app.connections.view(key)?.value?.live == true }
        return app
    }

    init {
        app.start()
        watch(app)
        s.reportedAddresses = listOf(g.address)
        s.snapshotEdit = { snap -> edit(snap); shift(snap, delta) }
        key = pair(s, g)
    }

    /** Pairs [server] by pasting its link, and waits until connected. */
    fun pair(server: FakeServer, gate: Gate): ServerKey {
        val c = app.connections
        c.pairing.offer(server.link(listOf(gate.address)), PairingLink.From.Pasted)
        eventually("paired") { c.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        val st = c.pairing.attempt.value!!.stage
        if (st !is PairingAttempt.Stage.Paired) throw AssertionError("pairing failed: $st")
        c.pairing.dismiss()
        eventually("connected") { c.view(st.server)?.value?.live == true }
        eventually("takes requests") { c.server(st.server)?.connection?.live?.value != null }
        // The cards Home shows are made from the same view a moment after it: a test must not read them in between.
        eventually("its cards are drawn") { val v = c.view(st.server)!!.value
            app.manage.standing.cards(st.server).value == nebrio.manage.CardMaker.cards(v, app.ticker.now.value, p.device.zone) }
        return st.server
    }

    /** Another server paired with the same app. */
    fun another(name: String, edit: (JsonObject) -> Unit = {}): Pair<FakeServer, ServerKey> {
        val s2 = FakeServer(name = name, serverId = "srv-" + name, now = w.clock::now)
        val g2 = s2.gate()
        extra += s2; extra += g2
        s2.reportedAddresses = listOf(g2.address)
        s2.snapshotEdit = { snap -> edit(snap); shift(snap, delta) }
        return s2 to pair(s2, g2)
    }

    /** The phone's notifications showing now. */
    val showing: List<PhoneNotification> get() = app.home.alerts.notifications.value

    val live: FakeLive get() = s.awaitLive()

    /** A fixture, its times moved to the test's clock. */
    fun fx(name: String, edit: (JsonObject) -> Unit = {}): JsonObject = Fixtures.obj(name).also { shift(it, delta); edit(it) }

    /** The `ok` of an answer fixture, times moved. */
    fun ok(name: String): JsonObject = fx(name).members["ok"] as JsonObject

    /** The refusal of an answer fixture. */
    fun refused(name: String): JsonObject = fx(name).members["refused"] as JsonObject

    /** A fixture time (fixture clock) on the test's clock. */
    fun t(fixtureAt: Long): Long = fixtureAt + delta

    /** Answers requests of [type] with [ok]. */
    fun answer(type: String, ok: (JsonObject) -> JsonObject?) {
        val before = s.answerOk
        s.answerOk = { req -> if (req.members["type"].let { (it as? nebrio.model.wire.JsonString)?.value } == type) ok(req) else before(req) }
    }

    /** Refuses requests of [type] with [refusal] (a refusal object). */
    fun refuse(type: String, refusal: (JsonObject) -> JsonObject?) {
        val before = s.policy
        s.policy = { req ->
            val r = if ((req.members["type"] as? nebrio.model.wire.JsonString)?.value == type) refusal(req) else null
            if (r != null) FakeServer.Policy.Refuse(r) else before(req)
        }
    }

    fun requestsOf(type: String): List<JsonObject> = s.requests.filter { (it.members["type"] as? nebrio.model.wire.JsonString)?.value == type }

    fun until(what: String, cond: () -> Boolean) = eventually(what, 15, cond)

    override fun close() {
        watch.cancel(); watching.cancel()
        runCatching { kotlinx.coroutines.runBlocking { app.closeAndWait() } }   // close() doesn't wait for the connections
        homeScope?.cancel()
        extra.reversed().forEach { runCatching { it.close() } }
        runCatching { g.close() }
        runCatching { s.close() }
        runCatching { w.close() }
    }
}
