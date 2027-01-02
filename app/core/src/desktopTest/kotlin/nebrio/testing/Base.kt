package nebrio.testing

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.common.ServerKey
import org.junit.After
import java.util.concurrent.CopyOnWriteArrayList

/** Tears down what a test opened, and records flows' values as they pass. */
abstract class Base {
    /** Each test's own time limit, real time: the slowest take half a minute here and three times that on a slow computer, and one that hangs mustn't hold the others. */
    @get:org.junit.Rule val timeLimit: org.junit.rules.Timeout = org.junit.rules.Timeout.seconds(300)

    private val closers = ArrayList<AutoCloseable>()
    private val watchScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    fun <T : AutoCloseable> T.closing(): T = also { closers += it }

    @After fun tearDown() {
        watchScope.cancel()
        closers.asReversed().forEach { runCatching { it.close() } }
    }

    /** Every value [flow] takes from now on (distinct ones, as a StateFlow gives them). */
    fun <T> record(flow: StateFlow<T>): List<T> {
        val out = CopyOnWriteArrayList<T>()
        // Subscribed before this returns, so that no value passes unseen.
        watchScope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { flow.collect { out += it } }
        waitReal(1000) { out.isNotEmpty() }
        return out
    }

    /** A world, a server with one address, paired and connected. */
    inner class Setup(world: World? = null, name: String = "attic-box",
                      /** How far the server's clock is ahead of the phone's (behind when negative). */
                      serverAhead: Long = 0) {
        val w: World = (world ?: World()).start().closing()
        val s: FakeServer = FakeServer(name = name, now = if (serverAhead == 0L) w.clock::now else { { w.clock.now() + serverAhead } }).closing()
        val g: Gate = s.gate()
        val key: ServerKey

        init {
            s.reportedAddresses = listOf(g.address)
            key = w.pairAndConnect(s, listOf(g.address))
        }

        val reach get() = w.reach(key)
        val view get() = w.view(key)
        val live: FakeLive get() = s.awaitLive()
        val conn get() = w.server(key).connection

        /** What a failing test needs to see: reachability, the latest log lines, what the server got. */
        fun dump(): String = "reach=$reach live=${view.live}\nlog:\n" +
            w.connections.log.entries.value.take(12).joinToString("\n") { "  ${it.what}" } +
            "\nserver requests: " + s.requests.map { it.s("type") + ":" + (it.s("requestId") ?: "").takeLast(6) } +
            "\nlives=${s.lives.size} open=${s.openLives().size} outbox=${w.server(key).outbox.messages.value.map { it.text to it.state }}"

        /** [eventually], showing [dump] when it fails. */
        fun eventually(what: String, seconds: Long = 15, cond: () -> Boolean) {
            try { nebrio.testing.eventually(what, seconds, cond) } catch (e: AssertionError) { throw AssertionError("${e.message}\n${dump()}") }
        }

        /** Waits until a newer live connection than the [n]th has its snapshot in, and the app shows it. */
        fun reconnected(n: Int, seconds: Long = 15) {
            eventually("reconnected (#${n + 1})", seconds) { s.lives.size > n && s.lives.drop(n).any { it.open && it.greeted } && view.live }
        }

        /** The same after another short connection: the next try isn't at once then, so its moment is moved to. */
        fun reconnectedAfterGap(n: Int) {
            eventually("a gap before the next try") { (reach as? nebrio.model.connection.Reachability.Reconnecting)?.let { it.nextTryAt > w.clock.now() } == true }
            w.clock.advanceTo((reach as nebrio.model.connection.Reachability.Reconnecting).nextTryAt)
            reconnected(n)
        }
    }
}
