package atlas

import androidx.compose.animation.core.Easing
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import kotlinx.coroutines.delay

/**
 * How everything moves: quick at first and slowing, as a thing that brakes evenly until it stands. It answers at once (half
 * the way is done in under a third of the time) and never runs past its end.
 */
val AtlasEasing: Easing = Easing { t -> 1f - (1f - t) * (1f - t) }

/** How long things move, in ms, and how many pictures a second a mark gets. */
object Durations {
    /**
     * A change of a small thing (a key held, a switch, a menu, a passing note). A movement under a tenth of a second isn't
     * seen as one: this is just above it.
     */
    const val press = 120
    /** A change of a whole pane (a sheet, a question). It goes further, so twice as long; a quarter of a second is felt as waiting. */
    const val pane = 240
    /** Pictures a second of a mark that moves by itself: twelve are just seen as a flow, and more only cost battery. */
    const val markPictures = 12
    /**
     * The working mark turns once in this time, then holds. The rim of the largest (20dp) is 57dp round and has 4 s for it, so a
     * picture moves it by less than its own line is thick, and it flows. WCAG 2.2.2 asks for a way to stop what moves by
     * itself for longer than five seconds; the second left over is for pictures that come late on a busy phone.
     */
    const val workingTurn = 4000
    /**
     * One pulse of the mark for "Your turn": closing a little and open again. It is there to catch a look that passes over a list, and such a look rests
     * on a place for about a second: in any second of it the mark has to be seen going one way and the other. Quicker it would hurry whoever is reading.
     */
    const val yoursNowPulse = 1200
    /** Pulses before that mark holds: as many as end within the same five seconds. */
    const val yoursNowPulses = 4
}

/** What moves, which says how many pictures it needs. */
enum class Moving {
    /** What a press brings about: at the screen's own rate, since the eye is on it and it is over at once. */
    Change,
    /** A mark that moves by itself: [Durations.markPictures] a second, and none on a low battery (the word beside it says the same). */
    Mark,
}

/**
 * Give [run] what is to move, and draw it from the share you are called with and from nothing else. The last call has 1, and it may be the only one: what
 * is drawn at 1 has to be the finished picture. Once [running] is nought, everything has come to that.
 */
class AtlasClock(private val policy: MotionPolicy) {
    private var stoppedState by mutableStateOf(false)

    /** How many frames have been asked for since this clock was made; for tests and diagnostics. */
    var framesRequested: Long = 0
        private set

    /** How many movements are running now. */
    var running: Int by mutableStateOf(0)
        private set

    val stopped: Boolean get() = stoppedState

    /** Whether [what] stands still now. */
    fun still(what: Moving = Moving.Change): Boolean =
        stoppedState || !policy.visible || policy.lessMotion || (what == Moving.Mark && policy.batteryNearEmpty)

    fun stop() { stoppedState = true }
    fun start() { stoppedState = false }

    /**
     * Moves [what] for [durationMs], calling [onFrame] with the linear progress 0..1. Always ends with onFrame(1f), at once
     * when it stands still (also when that comes about on the way).
     */
    suspend fun run(durationMs: Int, what: Moving = Moving.Change, onFrame: (Float) -> Unit) {
        if (still(what) || durationMs <= 0) {
            onFrame(1f)
            return
        }
        running++
        try {
            var start = -1L
            while (!still(what)) {
                framesRequested++
                val now = withFrameMillis { it }
                if (start < 0) start = now
                val gone = now - start
                val t = (gone.toFloat() / durationMs).coerceIn(0f, 1f)
                onFrame(t)
                if (t >= 1f) return
                if (what == Moving.Mark) {
                    // Until the next picture is due, counted from the start, so late frames don't add up.
                    val next = gone * Durations.markPictures / 1000 + 1
                    delay((next * 1000 + Durations.markPictures - 1) / Durations.markPictures - gone)
                }
            }
            onFrame(1f)
        } finally {
            running--
        }
    }
}

/**
 * A float that moves to [target] over [durationMs] on the shared clock, eased. Jumps when nothing is to move.
 */
@Composable
fun animateOnClock(target: Float, durationMs: Int, easing: Easing = AtlasEasing, initial: Float = target): State<Float> {
    val clock = Atlas.clock
    val value = remember { mutableFloatStateOf(initial) }
    LaunchedEffect(target) {
        val from = value.floatValue
        if (from == target) return@LaunchedEffect
        clock.run(durationMs) { t -> value.floatValue = from + (target - from) * easing.transform(t) }
    }
    return value
}

/** How far a piece has come to its held look, 0..1. */
@Composable
internal fun heldness(press: PressState): State<Float> = animateOnClock(if (press.pressed) 1f else 0f, Durations.press)

/**
 * Linear progress 0..1 of one bounded run of [what] that starts whenever [key] changes. 1 when finished or still.
 */
@Composable
fun runOnClock(key: Any?, durationMs: Int, what: Moving): State<Float> {
    val clock = Atlas.clock
    val value = remember(key) { mutableFloatStateOf(if (clock.still(what)) 1f else 0f) }
    LaunchedEffect(key) { clock.run(durationMs, what) { value.floatValue = it } }
    return value
}
