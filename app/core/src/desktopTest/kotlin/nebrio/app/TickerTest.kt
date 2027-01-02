package nebrio.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import nebrio.platform.Ticker
import nebrio.platform.VirtualClock
import nebrio.testing.advanceAcrossStep
import nebrio.testing.eventually
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * What A-22, CS-37 and A-19 need: the moment the app's one ticker publishes is the one it chooses its next wake-up from,
 * also when the clock goes on in between (a virtual clock moved by a test, a phone's clock while the app is held).
 */
class TickerTest {
    @Test fun `the ticker publishes the clock's moment when the clock goes on while it is between steps`() {
        val clock = VirtualClock(1_797_238_800_000L)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val ticker = Ticker(clock, scope)
            eventually("the ticker waits for its first step") { clock.pendingWaits() == 1 }
            advanceAcrossStep(clock, ticker, 81 * 60_000L)
            eventually("the ticker has the clock's moment") { ticker.now.value == clock.now() }
            assertEquals(clock.now(), ticker.now.value)
            // And it goes on stepping from there.
            eventually("waits again") { clock.pendingWaits() == 1 }
            clock.advanceBy(1_000)
            eventually("the next second") { ticker.now.value == clock.now() }
        } finally { scope.cancel() }
    }

    @Test fun `a ticker whose loop begins late publishes the clock's moment`() {
        // The loop's first reading comes after the clock moved: its dispatcher is held meanwhile.
        val clock = VirtualClock(1_797_238_800_000L)
        val d = nebrio.home.HomeDispatcher().also { it.hold() }
        val scope = CoroutineScope(SupervisorJob() + d)
        try {
            val ticker = Ticker(clock, scope)
            clock.advanceBy(3_600_000L + 1_000)
            d.release()
            eventually("the ticker has the clock's moment") { ticker.now.value == clock.now() }
        } finally { d.release(); scope.cancel() }
    }
}
