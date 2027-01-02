package nebrio.testing

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import nebrio.platform.AppIdentity
import nebrio.connection.Connections
import nebrio.connection.Environment
import nebrio.platform.FileStore
import nebrio.platform.InMemoryFileStore
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NameResolver
import nebrio.platform.NetworkState
import nebrio.connection.Server
import nebrio.platform.SoftwareDeviceKeys
import nebrio.connection.Timings
import nebrio.platform.VirtualClock
import nebrio.model.common.AppMark
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Platform
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.platform.InMemoryLocalFiles
import java.io.Closeable
import java.net.InetAddress
import kotlin.random.Random

/**
 * The hour every [World] begins at if its test names none: 14 December 2026, 09:00 UTC, which is "now" in the samples
 * and in `Kit`. Were it the real hour, a test begun shortly before a new minute or a new day would meet something else
 * than one begun at noon.
 */
const val WorldStart = 1_797_238_800_000L

/** Host names in tests resolve only to loopback; nothing leaves the machine. */
object LoopbackResolver : NameResolver {
    override fun lookup(host: String): List<InetAddress> =
        if (host.endsWith(".test") || host == "localhost") listOf(InetAddress.getByName("127.0.0.1")) else throw java.net.UnknownHostException(host)
}

/**
 * One app installation in a test: a [Connections] on an in-memory key and files, a virtual clock and a network
 * state handed in. [restart] makes a new app over the same stores (the app closed and opened again).
 */
class World(
    /** One moment for every run, so that all runs are alike. */
    val clock: VirtualClock = VirtualClock(WorldStart),
    val files: FileStore = InMemoryFileStore(),
    val keys: SoftwareDeviceKeys = SoftwareDeviceKeys(),
    val network: InMemoryNetwork = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))),
    val localFiles: InMemoryLocalFiles = InMemoryLocalFiles(),
    val app: AppIdentity = AppIdentity(AppMark("app-5d2e9a41c70b33e8"), "attic-ladder.7", "Test phone", "Larkspur L2", Platform.Android, "1.0.0", 1_000_000),
    val timings: Timings = Timings(),
    seed: Int = 7,
    val device: InMemoryDevice = InMemoryDevice(),
    val notifications: InMemoryNotifications = InMemoryNotifications(),
    val blobs: InMemoryBlobs = InMemoryBlobs(),
) : Closeable {
    /** The platform's parts this installation runs on (the same stores the connection uses), for the pieces and the [nebrio.app.App]. */
    val parts = InMemoryParts(clock, files, network, keys, blobs, localFiles, app, device, notifications = notifications, resolver = LoopbackResolver)
    val env = Environment(clock, network, keys, files, app, LoopbackResolver, Random(seed), timings)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val hub = lazy { Connections(env, scope, localFiles) }
    /** The connection hub of a test that runs the connection alone (an [nebrio.app.App] makes its own from [parts]). */
    val connections: Connections by hub
    private var started = false

    fun start(): World { if (!started) { connections.start(); started = true }; return this }

    /** The same installation opened again: same clock, key and files. */
    fun restart(): World {
        close()
        return World(clock, files, keys, network, localFiles, app, timings, device = device, notifications = notifications, blobs = blobs).start()
    }

    fun server(key: ServerKey): Server = connections.server(key) ?: throw AssertionError("no server $key")
    fun view(key: ServerKey): ServerView = server(key).view.value
    fun reach(key: ServerKey): Reachability = view(key).reachability

    /** Pairs by pasting [server]'s link for [addresses] (and [paired]); returns the new key once paired. */
    fun pair(server: FakeServer, addresses: List<Address>, paired: Address? = null, link: String = server.link(addresses, paired)): ServerKey {
        start()
        connections.pairing.offer(link, PairingLink.From.Pasted)
        eventually("paired") { connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        val st = connections.pairing.attempt.value!!.stage
        if (st !is PairingAttempt.Stage.Paired) throw AssertionError("pairing failed: $st")
        connections.pairing.dismiss()
        return st.server
    }

    /** Pairs and waits until connected and the picture is in. */
    fun pairAndConnect(server: FakeServer, addresses: List<Address>, paired: Address? = null): ServerKey {
        val key = pair(server, addresses, paired)
        eventually("connected") { view(key).live }
        return key
    }

    fun connected(key: ServerKey): Boolean = view(key).live

    /**
     * Moves the virtual clock forward in [step]s until [cond] holds, up to [maxVirtual]; between steps it lets real work
     * on loopback finish (bounded real waits). Fails if [cond] never holds.
     */
    fun until(what: String, maxVirtual: Long, step: Long = 500, cond: () -> Boolean) {
        val end = clock.now() + maxVirtual
        while (true) {
            if (waitReal(60, cond)) return
            if (clock.now() >= end) {
                if (waitReal(2000, cond)) return
                throw AssertionError("not $what within ${maxVirtual} ms (virtual); now ${describe()}")
            }
            clock.advanceBy(minOf(step, end - clock.now()))
        }
    }

    var describe: () -> String = { connections.views.value.joinToString { "${it.record.key.value}: ${it.reachability}" } }

    override fun close() {
        if (hub.isInitialized()) runBlocking { withTimeout(10_000) { connections.close() } }
        scope.cancel()
    }
}

/** Polls [cond] in real time (loopback I/O) for up to [millis]. */
fun waitReal(millis: Long, cond: () -> Boolean): Boolean {
    val until = System.nanoTime() + millis * 1_000_000
    while (true) {
        if (try { cond() } catch (_: Throwable) { false }) return true
        if (System.nanoTime() >= until) return false
        Thread.sleep(2)
    }
}

/** Fails unless [cond] holds within [seconds] of real time (work on loopback only; no timer of the code is waited out). */
fun eventually(what: String = "condition", seconds: Long = 15, cond: () -> Boolean) {
    if (!waitReal(seconds * 1000, cond)) throw AssertionError("not $what within $seconds s")
}

/** Holds that [cond] stays false for [millis] of real time. */
fun never(what: String, millis: Long = 300, cond: () -> Boolean) {
    if (waitReal(millis, cond)) throw AssertionError("unexpectedly $what")
}
