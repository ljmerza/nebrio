package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext

/**
 * Home's own dispatcher in the tests. It knows when Home has nothing left to do ([idle]: no piece of Home's work
 * waiting or running), so a test can tell "Home has taken in what the connection shows" from "Home hasn't got to it yet";
 * and while [hold] is on, nothing of Home runs (its pictures, alerts and widget don't take in what the connection already
 * shows) until [release] lets everything held go, in order. What runs at the moment [hold] is called finishes up to its
 * next suspension.
 */
class HomeDispatcher(private val inner: CoroutineDispatcher = Dispatchers.Default) : CoroutineDispatcher() {
    private val queue = ArrayList<Runnable>()
    private var held = false
    private val busy = AtomicInteger()

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        busy.incrementAndGet()
        val counted = Runnable { try { block.run() } finally { busy.decrementAndGet() } }
        synchronized(this) { if (held) { queue += counted; return } }
        inner.dispatch(context, counted)
    }

    fun hold() = synchronized(this) { held = true }

    /** Whether it holds back what is handed to it. */
    val holding: Boolean get() = synchronized(this) { held }

    fun release() {
        val q = synchronized(this) { held = false; queue.toList().also { queue.clear() } }
        q.forEach { inner.dispatch(EmptyCoroutineContext, it) }
    }

    /** What it holds now, and running all it holds, with what that leads to, but for [later]: one part made to go before another. */
    fun held(): Set<Runnable> = synchronized(this) { queue.toSet() }
    fun runHeld(later: Set<Runnable>) {
        while (true) (synchronized(this) { queue.firstOrNull { it !in later }?.also { queue.remove(it) } } ?: return).run()
    }

    /** Nothing of Home waits to run or is running. */
    val idle: Boolean get() = busy.get() == 0
    /** How many of its tasks are running or handed on to run, not counting those it holds (the caller's own among them, when it is one). */
    val running: Int get() = synchronized(this) { busy.get() - queue.size }
}
