package nebrio.platform

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import nebrio.model.common.LocalAt
import java.util.concurrent.ConcurrentHashMap

/**
 * The app's one ticker: [now] is the device's clock as a flow. It moves at every whole second (so countdowns and ages
 * keep themselves current and end on time, also with every server out of reach) and at every moment a picture asked
 * for with [at] (an ask coming due, a dismissal ending). Only the given [Clock] is waited on, so tests
 * move a virtual clock. `nebrio.app.App` makes one and hands it to every piece.
 */
class Ticker(private val clock: Clock, private val scope: CoroutineScope, private val stepMillis: Long = 1_000) {
    private val flow = MutableStateFlow(clock.now())
    private val asked = ConcurrentHashMap.newKeySet<LocalAt>()

    /** The latest moment woken at. Pictures are combined with it. */
    val now: StateFlow<LocalAt> get() = flow

    /**
     * For tests only: called by the stepping loop each time it has published a moment, before it chooses its next
     * wake-up. A test holds it there while it moves the clock on.
     */
    @Volatile internal var stepped: (() -> Unit)? = null

    init {
        scope.launch {
            // One reading of the clock per step, published, and the next wake-up chosen from the same one: with a second
            // reading, a clock that went on between the two would leave the moment published behind and the wake-up past all
            // that came due (A-22, CS-37, A-19). A wake-up already past returns at once, and the next step publishes it.
            // The moment it begins at is published at once: begun late, on a busy device, it would else say nothing until the
            // next whole second.
            var n = clock.now()
            publish(n)
            while (isActive) {
                clock.delayUntil(n - Math.floorMod(n, stepMillis) + stepMillis)
                n = clock.now()
                publish(n)
                stepped?.invoke()
            }
        }
    }

    // Never ahead of the clock: a countdown worked out from [now] is exact to the millisecond the clock says.
    private fun move() = publish(clock.now())

    // One atomic step for every writer (the loop, a moment asked for, a reading): with "if later, set", two at once
    // could put an earlier moment over a later one, and the ticker would go back.
    private fun publish(n: LocalAt) { flow.update { if (n > it) n else it } }

    /** Recompute at [at] (ignored when past or already asked). */
    fun at(at: LocalAt?) {
        if (at == null || at <= clock.now()) return
        if (!asked.add(at)) return
        scope.launch {
            try { clock.delayUntil(at); move() } finally { asked.remove(at) }
        }
    }

    /** For tests only: whether a moment asked for with [at], due by [moment], has yet to be published. */
    internal fun dueBy(moment: LocalAt): Boolean = asked.any { it <= moment }

    /** For tests only: the moments asked for with [at] that haven't been published yet. */
    internal fun askedMoments(): Set<LocalAt> = asked.toSet()

    /** Recompute at the next whole second after [now] (for a running countdown). */
    fun nextSecond(now: LocalAt) = at((now / 1000 + 1) * 1000)

    /** Reads the clock now (and moves the flow when it is behind), for a picture made between ticks. */
    fun read(): LocalAt = clock.now().also(::publish)
}
