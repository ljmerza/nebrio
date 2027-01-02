package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.MonotonicFrameClock
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import atlas.uitest.runComposeUiTest
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class ChartAndMotionTest {

    @Test fun chartGeometry() {
        val (_, n) = renderPlate(IntSize(360, 780), Density(1f), Palette())
        assertEquals(120, n.stars, "120 stars on a 360 × 780dp screen")
        assertEquals(17, n.spokes, "lines every 7.5° out to 60° each way")
        assertTrue(n.rings >= 15, "circles every 44dp from 360dp, out past the screen: ${n.rings}")
        val expected = n.bandAreaDp / PlateSpec.dotArea
        assertTrue(kotlin.math.abs(n.bandDots - expected) / expected < 0.05, "one dot per 26 square dp: ${n.bandDots} vs $expected")
        // density-independent: the same chart at 2x has the same counts
        val (_, dense) = renderPlate(IntSize(720, 1560), Density(2f), Palette())
        assertEquals(n.stars, dense.stars); assertEquals(n.spokes, dense.spokes); assertEquals(n.rings, dense.rings)
    }

    @Test fun chartDrawsOnceAndIsKept() = runComposeUiTest {
        var recede by mutableStateOf(false)
        var other by mutableStateOf(0)
        setContent {
            Themed {
                Box(Modifier.fillMaxSize()) {
                    AtlasPlate(recede = recede)
                    Text("tick $other")
                }
            }
        }
        waitForIdle()
        val before = PlateStats.renders
        repeat(5) { other++; recede = !recede; waitForIdle() }
        assertEquals(before, PlateStats.renders, "redrawn without being re-rendered")
    }

    @Test fun noFramesAtRest() {
        // the default policy: motion allowed. After bounded animations end, nothing asks for a frame.
        val clock = AtlasClock(MotionPolicy.Default)
        val scene = ImageComposeScene(360, 800, Density(1f)) {
            Themed(motion = MotionPolicy.Default, clock = clock) {
                Box(Modifier.fillMaxSize()) {
                    AtlasPlate()
                    Column {
                        StateMark(Mark.Working); StateMark(Mark.YoursNow); StateMark(Mark.Resting)
                        Button("Go", {}); SwitchRow("On", true, {})
                    }
                }
            }
        }
        var t = 0L
        repeat(400) { scene.render(t); t += 33_000_000L } // 13 s of frames: past the turn and the pulses
        val frames = clock.framesRequested
        assertEquals(0, clock.running, "every animation ended")
        assertFalse(scene.hasInvalidations(), "nothing invalid at rest")
        repeat(30) { scene.render(t); t += 33_000_000L }
        assertEquals(frames, clock.framesRequested, "no frames asked for at rest")
        scene.close()
    }

    private class Policy(var reduce: Boolean = false, var low: Boolean = false, var seen: Boolean = true) : MotionPolicy {
        override val lessMotion get() = reduce
        override val batteryNearEmpty get() = low
        override val visible get() = seen
    }

    /** The progress told at each picture of one run, on a screen of 60 pictures a second. */
    private fun pictures(p: Policy, ms: Int, what: Moving, clock: AtlasClock = AtlasClock(p), at: (Int) -> Unit = {}): List<Float> {
        val seen = mutableListOf<Float>()
        runTest {
            @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
            val screen = object : MonotonicFrameClock {
                override suspend fun <R> withFrameNanos(onFrame: (Long) -> R): R {
                    val now = testScheduler.currentTime
                    kotlinx.coroutines.delay((now * 60 / 1000 + 1) * 1000 / 60 + 1 - now)
                    return onFrame(testScheduler.currentTime * 1_000_000)
                }
            }
            withContext(screen) { clock.run(ms, what) { seen += it; at(seen.size) } }
        }
        return seen
    }

    @Test fun `a change is drawn at the screen's own rate, a mark twelve times a second`() {
        assertEquals(120, Durations.press); assertEquals(240, Durations.pane); assertEquals(12, Durations.markPictures)
        val change = pictures(Policy(), Durations.pane, Moving.Change)
        assertTrue(change.size in 14..17, "240 ms of 60 pictures a second: ${change.size}")
        val mark = pictures(Policy(), 2000, Moving.Mark)
        assertTrue(mark.size in 24..26, "two seconds of twelve: ${mark.size}")
        assertEquals(1f, change.last()); assertEquals(1f, mark.last())
    }

    @Test fun `on a low battery a mark stands still and a change is still seen`() {
        val low = Policy(low = true)
        assertEquals(listOf(1f), pictures(low, 3000, Moving.Mark))
        assertTrue(pictures(low, Durations.press, Moving.Change).size > 5)
        val falling = Policy()
        val seen = pictures(falling, 3000, Moving.Mark) { if (it == 5) falling.low = true }
        assertEquals(6, seen.size, "one that is moving stops there, at its still shape"); assertEquals(1f, seen.last())
    }

    @Test fun `nothing moves where less motion is asked for, out of sight or stopped, and nothing asks for a frame`() {
        for (p in listOf(Policy(reduce = true), Policy(seen = false))) for (what in Moving.entries) {
            val clock = AtlasClock(p)
            assertEquals(listOf(1f), pictures(p, 1000, what, clock)); assertEquals(0, clock.framesRequested)
        }
        val clock = AtlasClock(Policy())
        clock.stop(); assertEquals(listOf(1f), pictures(Policy(), 1000, Moving.Change, clock)); assertEquals(0, clock.framesRequested)
        clock.start(); assertFalse(clock.still())
    }

    @Test fun `a movement is quick at first, slows, and ends where it should`() {
        val steps = (0..10).map { AtlasEasing.transform(it / 10f) }
        assertEquals(0f, steps.first()); assertEquals(1f, steps.last())
        assertTrue(steps.zipWithNext { a, b -> b - a }.zipWithNext().all { (a, b) -> a > b && b > 0f }, "each step smaller than the one before: $steps")
    }

    @Test fun `a mark that moves by itself holds before five seconds are over`() {
        assertTrue(Durations.workingTurn < 5000 && Durations.yoursNowPulse * Durations.yoursNowPulses < 5000)
    }

    /** What of a [size]dp square [mark] covers, at the density of a plain phone: the ink alone, whatever its colour. */
    private fun ink(mark: Mark, size: Int): Set<Int> {
        val img = androidx.compose.ui.graphics.ImageBitmap(size * 2, size * 2)
        androidx.compose.ui.graphics.drawscope.CanvasDrawScope().draw(Density(2f), androidx.compose.ui.unit.LayoutDirection.Ltr, androidx.compose.ui.graphics.Canvas(img), androidx.compose.ui.geometry.Size(size * 2f, size * 2f)) {
            drawMark(mark, androidx.compose.ui.graphics.Color.Black)
        }
        val m = img.toPixelMap()
        return (0 until m.width * m.height).filterTo(HashSet()) { m[it % m.width, it / m.width].alpha > 0.5f }
    }

    @Test fun `no two marks are alike without their colour, at the smallest size too`() {
        for (size in listOf(10, 16, 20)) for (a in Mark.entries) for (b in Mark.entries) if (a < b) {
            val x = ink(a, size); val y = ink(b, size)
            val apart = ((x - y).size + (y - x).size).toDouble() / (x + y).size
            // One that wants the person is found by a glance: more than half of it is nowhere in another.
            assertTrue(apart > if (Mark.YoursNow in listOf(a, b)) 0.5 else 0.12, "$a and $b at $size dp share all but $apart")
        }
    }

    @Test fun lessMotionHoldsShapesStill() {
        val clock = AtlasClock(MotionPolicy.Still)
        val scene = ImageComposeScene(100, 100, Density(1f)) {
            Themed(motion = MotionPolicy.Still, clock = clock) { StateMark(Mark.Working) }
        }
        scene.render(0); scene.render(1_000_000_000)
        assertEquals(0L, clock.framesRequested)
        scene.close()
    }
}
