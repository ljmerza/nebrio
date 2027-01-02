package nebrio.screens.manage

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.unit.dp
import atlas.FontChoice
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.minutes
import nebrio.manage.WordsManageFrame
import nebrio.model.device.LastScreen
import nebrio.screens.Room
import nebrio.screens.nodes
import nebrio.screens.placedNow
import nebrio.screens.problems
import nebrio.screens.uitest.everySize
import nebrio.screens.uitest.runLongComposeUiTest
import org.junit.After

/**
 * Every page at 320, 360 and 600dp upright (and with the keyboard up, which leaves the page short), at 1100 and 1600dp
 * side by side; text at 85, 100 and 200%; in each of the three fonts. Each page is scrolled from top to bottom and at
 * every stop [problems] looks at what is seen, over the real core. All of that only when asked for ([everySize]); otherwise
 * each page once on the narrowest phone and once side by side, with the largest text.
 */
@OptIn(ExperimentalTestApi::class)
class LayoutScreensTest {
    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }

    private val scales = listOf(0.85f, 1f, 2f)

    private data class Look(val width: Int, val height: Int, val scale: Float, val font: FontChoice) {
        override fun toString() = "${width}x${height}dp, ${(scale * 100).toInt()}%, $font"
    }

    /**
     * Scrolls every vertical scroller on screen (the page's list, a pane beside it) from top to bottom by its semantics
     * actions, judging at each stop.
     */
    private fun ComposeUiTest.walk(look: Look): List<String> {
        val found = LinkedHashSet<String>()
        fun scrollers() = nodes()
            .filter { it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null && it.config.getOrNull(SemanticsActions.ScrollBy) != null && it.placedNow() }
            .sortedByDescending { it.size.height }
        found += problems(look.width * density.density, density.density)
        val ids = scrollers().map { it.id }
        for (id in ids) {
            fun node() = scrollers().firstOrNull { it.id == id }
            val n0 = node() ?: continue
            runOnIdle { n0.config[SemanticsActions.ScrollBy].action?.invoke(0f, -1e7f) }
            waitForIdle()
            var stops = 0
            while (stops++ < 80) {
                found += problems(look.width * density.density, density.density)
                val n = node() ?: break
                val r = n.config[SemanticsProperties.VerticalScrollAxisRange]
                if (r.value() >= r.maxValue() - 0.5f) break
                runOnIdle { n.config[SemanticsActions.ScrollBy].action?.invoke(0f, n.size.height * 0.6f) }
                waitForIdle()
            }
            runOnIdle { node()?.config?.get(SemanticsActions.ScrollBy)?.action?.invoke(0f, -1e7f) }
            waitForIdle()
        }
        return found.toList()
    }

    private fun ComposeUiTest.loading(): Boolean =
        nodes().any { n -> n.config.getOrNull(SemanticsProperties.Text)?.any { it.text == WordsManageFrame.opening } == true }

    private fun run(room: Room, desktop: Boolean, looks: List<Look>, old: Boolean = false, later: Boolean = false, only: (String) -> Boolean = { true }) = runLongComposeUiTest(Size(looks.maxOf { it.width }.toFloat(), looks.maxOf { it.height }.toFloat()), 30.minutes) {
        val b = (if (later) thirdBench(room, desktop).told() else Bench(room = room, desktop = desktop).stock()).also { benches += it }
        var look by mutableStateOf(looks.first())
        setContent {
            Themed(look.font, look.scale) {
                Box(Modifier.width(look.width.dp).height(look.height.dp)) { nebrio.screens.ManagePane(b.app, b.where, LastScreen.Screen.Settings, Modifier.fillMaxSize()) }
            }
        }
        val host = waitHost(b)
        val places = (if (later) b.laterPlaces() else b.places()).filter { only(it.first) }
        if (old) {
            // Everything read once and kept in the pane's stack, then the server goes: each page keeps what it had and says it is old.
            for ((_, p) in places) { runOnIdle { host.go(p) }; waitUntil(timeoutMillis = 10_000) { !loading() }; Thread.sleep(300) }
            b.goAway()
            waitUntil(timeoutMillis = 20_000) { b.app.connections.view(b.key)?.value?.live != true }
        }
        val all = mutableListOf<String>()
        for ((name, p) in places) {
            runOnIdle { if (!old) while (host.stack.size > 1) host.back(); host.go(p) }
            waitUntil(timeoutMillis = 10_000) { !loading() }
            Thread.sleep(400); waitForIdle()
            for (l in looks) {
                runOnIdle { look = l }
                waitForIdle()
                walk(l).forEach { all += "$name at $l: $it" }
            }
            // What was drawn lies outside Java's own memory and goes only when Java clears up, which it sees no need for by itself.
            System.gc()
        }
        assertTrue(all.isEmpty(), "${all.size} problems:\n" + all.take(80).joinToString("\n"))
    }

    private val largest = scales.last()
    private fun onlyIfAsked(test: () -> Unit) { org.junit.Assume.assumeTrue("every size only with NEBRIO_EVERY_SIZE=1", everySize); test() }

    private fun upright(width: Int) = if (!everySize) listOf(Look(width, 800, largest, FontChoice.entries.first())) else scales.flatMap { s -> FontChoice.entries.map { f -> Look(width, 800, s, f) } } +
        // The keyboard up leaves about 360dp of page above it.
        listOf(Look(width, 360, 2f, FontChoice.entries.first()), Look(width, 360, 1f, FontChoice.entries.last()))

    @Test fun width320() = run(Room.One, false, upright(320))
    @Test fun width360() = onlyIfAsked { run(Room.One, false, upright(360)) }
    @Test fun width600() = onlyIfAsked { run(Room.One, false, upright(600)) }
    @Test fun sideBySide1100() = run(Room.SideBySide, true, if (!everySize) listOf(Look(1100, 760, largest, FontChoice.entries.first())) else scales.flatMap { s -> FontChoice.entries.map { f -> Look(1100, 760, s, f) } })
    @Test fun sideBySide1600() = onlyIfAsked { run(Room.SideBySide, true, scales.flatMap { s -> FontChoice.entries.map { f -> Look(1600, 900, s, f) } }) }
    @Test fun oldPagesAt320() = onlyIfAsked { run(Room.One, false, listOf(Look(320, 800, 2f, FontChoice.entries.first()), Look(320, 800, 1f, FontChoice.entries.last())), old = true) }

    // The second and third part's pages (ThirdBench.kt), looked at the same way.
    @Test fun later320() = run(Room.One, false, upright(320), later = true)
    @Test fun later360() = onlyIfAsked { run(Room.One, false, upright(360), later = true) }
    @Test fun laterSideBySide1100() = run(Room.SideBySide, true, (if (everySize) scales else listOf(largest)).map { Look(1100, 760, it, FontChoice.entries.first()) }, later = true)
    @Test fun laterOldAt320() = onlyIfAsked { run(Room.One, false, listOf(Look(320, 800, 2f, FontChoice.entries.first()), Look(320, 800, 1f, FontChoice.entries.last())), old = true, later = true) }
}
