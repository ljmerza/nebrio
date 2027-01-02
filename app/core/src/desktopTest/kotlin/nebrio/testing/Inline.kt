package nebrio.testing

import nebrio.platform.*
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.platform.FileStore
import nebrio.connection.ServerConnection
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.coroutines.CoroutineContext

/**
 * A dispatcher of the tests' own: whatever it is given runs at once, on the thread that resumed it, inside the call that
 * resumed it. A collector on it sees a flow's value *in the statement that set it*, before the code that set it goes on;
 * a coroutine waiting for a lock runs inside the unlock. That makes a bad order between two publications happen every
 * time, without loading the machine.
 */
object Inline : CoroutineDispatcher() {
    override fun isDispatchNeeded(context: CoroutineContext): Boolean = true
    override fun dispatch(context: CoroutineContext, block: Runnable) = block.run()
}

/**
 * A [FileStore] whose writes can be held at a gate: the first write [gate] matches blocks its thread (holding whatever
 * lock the writer holds) until [release]. [awaitHeld] waits (real time, bounded) until a write is held there.
 */
class GatedFileStore(private val inner: FileStore) : FileStore by inner {
    @Volatile private var match: ((String, ByteArray) -> Boolean)? = null
    private val arrived = CountDownLatch(1)
    private val open = CountDownLatch(1)

    fun gate(match: (name: String, bytes: ByteArray) -> Boolean) { this.match = match }
    fun awaitHeld(seconds: Long = 10) { if (!arrived.await(seconds, TimeUnit.SECONDS)) throw AssertionError("no write reached the gate") }
    fun release() = open.countDown()

    override fun write(name: String, bytes: ByteArray) {
        val m = match
        if (m != null && m(name, bytes)) {
            match = null
            arrived.countDown()
            if (!open.await(10, TimeUnit.SECONDS)) throw AssertionError("gate never released")
        }
        inner.write(name, bytes)
    }

    override fun setAside(name: String, at: LocalAt) = inner.setAside(name, at)
}

/**
 * Watches one server's flows on [Inline], so each check runs at the very moment a value is published, and records every
 * moment the rule is broken: a server shown live (its view, its reachability, the hub's list) while it has
 * no request channel, or its channel gone or ended while it is still shown live.
 */
class LiveWatch(private val conn: ServerConnection, private val list: StateFlow<List<ServerView>>? = null, private val key: ServerKey = conn.key) : AutoCloseable {
    val broken = CopyOnWriteArrayList<String>()
    /** How many times the view went live (so a test knows the watch saw something). */
    @Volatile var wentLive = 0
    @Volatile var wentDown = 0
    private val scope = CoroutineScope(SupervisorJob() + Inline)
    private val endedSeen = java.util.Collections.newSetFromMap(java.util.WeakHashMap<Any, Boolean>())

    private fun listLive(): Boolean? = list?.value?.firstOrNull { it.record.key == key }?.live

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            var was = conn.view.value.live
            conn.view.collect { v ->
                if (v.live && !was) wentLive++
                if (!v.live && was) wentDown++
                was = v.live
                val ch = conn.live.value
                if (v.live && ch == null) broken += "view live (${v.reachability}) with no request channel"
                if (v.live && ch != null && ch.ended.isCompleted) broken += "view live (${v.reachability}) on an ended channel"
            }
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            conn.reachability.collect { r ->
                if (r is Reachability.Connected && conn.live.value == null) broken += "reachability Connected with no request channel"
            }
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            conn.live.collect { ch ->
                if (ch == null) {
                    if (conn.view.value.live) broken += "channel cleared while the view is live (${conn.view.value.reachability})"
                    if (listLive() == true) broken += "channel cleared while the hub's list shows the server live"
                } else if (endedSeen.add(ch)) {
                    ch.ended.invokeOnCompletion {
                        if (conn.live.value === ch && conn.view.value.live) broken += "channel ended while the view is live"
                        if (conn.live.value === ch && listLive() == true) broken += "channel ended while the hub's list shows the server live"
                    }
                }
            }
        }
        list?.let { l ->
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                l.collect { vs ->
                    val v = vs.firstOrNull { it.record.key == key } ?: return@collect
                    if (v.live && conn.live.value == null) broken += "hub's list shows live with no request channel"
                }
            }
        }
    }

    fun assertKept() { if (broken.isNotEmpty()) throw AssertionError("published in the wrong order:\n  " + broken.distinct().joinToString("\n  ")) }

    override fun close() { scope.cancel() }
}
