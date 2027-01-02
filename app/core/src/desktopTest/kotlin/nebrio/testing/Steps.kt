package nebrio.testing

import nebrio.platform.Ticker
import nebrio.platform.VirtualClock
import org.junit.Assert.assertTrue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Holds [ticker]'s stepping loop once, right after it has published its next moment and before it chooses its
 * next wake-up, until [let]. Never waited out: [reached] says it is there.
 */
class HeldStep(private val ticker: Ticker) {
    val reached = CountDownLatch(1)
    private val go = CountDownLatch(1)

    init {
        ticker.stepped = { ticker.stepped = null; reached.countDown(); go.await(20, TimeUnit.SECONDS) }
    }

    fun let() { ticker.stepped = null; go.countDown() }
}

/**
 * Whether [ticker] has published all that is due by [clock]'s moment: the last whole step at or before it (or a
 * later moment), and every moment asked for up to it. It publishes only those, so not always the clock's own moment.
 */
fun Ticker.caughtUpWith(clock: VirtualClock, stepMillis: Long = 1_000): Boolean {
    val n = clock.now()
    return now.value >= n - Math.floorMod(n, stepMillis) && !dueBy(n)
}

/**
 * Moves [clock] on by [millis] in the order that could leave a ticker behind (A-22, CS-37, A-19): the clock comes to the
 * ticker's next whole second, the ticker publishes that moment and is held there; the clock then goes the rest of the way
 * while the ticker is between publishing and choosing its next wake-up; then it goes on. Whatever else moves the ticker runs at the moment it woke, before the clock goes further. A ticker that reads the
 * clock a second time there sleeps past everything that came due, on a virtual clock for ever.
 */
fun advanceAcrossStep(clock: VirtualClock, ticker: Ticker, millis: Long, stepMillis: Long = 1_000) {
    val now = clock.now()
    val first = now - Math.floorMod(now, stepMillis) + stepMillis - now
    require(first <= millis) { "advance by at least one step" }
    val hold = HeldStep(ticker)
    try {
        clock.advanceBy(first)
        assertTrue("the ticker published the next second", hold.reached.await(20, TimeUnit.SECONDS))
        // Everything else that moves the ticker (a moment a picture asked for) runs at the moment it woke, before the clock
        // goes on: as on a computer slow to give the test its turn back. None of it then reads the clock's last moment.
        // Every moment asked for waits on the clock already (none started late, to wake past the end and read it).
        fun settled() = ticker.askedMoments().all { clock.waitsAt(it) }
        clock.woke = { moment -> eventually("the ticker's moments due by $moment published, the rest waiting") { !ticker.dueBy(moment) && settled() } }
        eventually("the ticker's moments waiting") { settled() }
        clock.advanceBy(millis - first)
    } finally { clock.woke = null; hold.let() }
}
