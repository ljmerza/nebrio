package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import atlas.uitest.runSkikoComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * A line isn't said twice ([saidOnce]); words are in the person's font and only code in its own
 * ([Code]); a top bar kept to one line ([TopBar] oneLine); a section folded where it is long ([Section]).
 */
@OptIn(ExperimentalTestApi::class)
class SaidOnceTest {

    /** Every line drawn, as [TextSeen] is told of it. */
    class Lines : TextSeen {
        val now = java.util.concurrent.ConcurrentHashMap<Any, Triple<String, TextStyle, Rect>>()
        override fun seen(key: Any, text: String, style: TextStyle, at: LayoutCoordinates) {
            if (at.isAttached) now[key] = Triple(text, style, at.boundsInRoot())
        }
        override fun gone(key: Any) { now.remove(key) }
        fun family(text: String): FontFamily? = now.values.firstOrNull { it.first == text }?.second?.fontFamily
        fun has(text: String) = now.values.any { it.first == text }
    }

    @Test fun `a line already said by those before it is left out, or only its parts said before`() {
        assertEquals(listOf("Cut off when the computer restarted", null),
            saidOnce(listOf("Cut off when the computer restarted", "Cut off when the computer restarted.")))
        assertEquals(listOf("Stopped", "by you"), saidOnce(listOf("Stopped", "by you")), "a part of a word isn't the word")
        assertEquals(listOf("Large model · High", "Asks first"), saidOnce(listOf("Large model · High", "Asks first")))
        assertEquals(listOf("Ended · Large model", "2h ago"), saidOnce(listOf("Ended · Large model", "Large model · 2h ago")))
        assertEquals(listOf("Running", "running tests"), saidOnce(listOf("Running", "running tests")), "a longer line says more")
        assertTrue(saysAgain("Stopped by you.", "Stopped by you"))
        assertFalse(saysAgain("Stopped by you", "Stopped"))
        assertNull(notAgain("Notifications", "Notifications"))
        assertEquals("Which ones you get", notAgain("Which ones you get", "Notifications"))
        assertEquals(listOf(null, null), saidOnce(listOf(null, null)))
    }

    @Test fun `words are in the chosen font, code of every kind in its own, and a row doesn't say its title twice`() =
        runSkikoComposeUiTest(Size(400f, 600f), Density(1f)) {
            val lines = Lines()
            var words: FontFamily? = null
            var mono: FontFamily? = null
            setContent {
                Themed(font = FontChoice.Jakarta) {
                    words = Atlas.type.words; mono = Atlas.type.mono
                    CompositionLocalProvider(LocalTextSeen provides lines) {
                        Column {
                            Text("Stopped by you")
                            Tag("RUNS", Atlas.colors.words)
                            Code("node --test", CodeKind.Command)
                            Code("/home/ines/tideline", CodeKind.Path, big = true)
                            LinkRow("Notifications", {}, subtitle = "Notifications.")
                            Note(NoteKind.Info, "Cut off when the computer restarted", body = "Cut off when the computer restarted")
                            TopBar(title = "Activity over time", subtitle = "Activity over time.")
                        }
                    }
                }
            }
            waitForIdle()
            assertTrue(words != mono)
            assertEquals(words, lines.family("Stopped by you"))
            assertEquals(words, lines.family("RUNS"), "a tag is words")
            assertEquals(mono, lines.family("node --test"))
            assertEquals(mono, lines.family("/home/ines/tideline"))
            assertEquals(1, lines.now.values.count { it.first.trimEnd('.') == "Notifications" }, "the row's words once")
            assertEquals(1, lines.now.values.count { it.first == "Cut off when the computer restarted" }, "the note's words once")
            assertEquals(1, lines.now.values.count { it.first.trimEnd('.') == "Activity over time" }, "the bar's title once")
        }

    @Test fun `a top bar kept to one line gives the weighted key less room, never a second line`() {
        for (w in listOf(320f, 360f, 1100f)) for (pointing in Pointing.entries) for (scale in listOf(1f, 2f))
            runSkikoComposeUiTest(Size(w, 300f), Density(1f)) {
                setContent {
                    Themed(fontScale = scale, pointing = pointing) {
                        TopBar(oneLine = true, keys = {
                            repeat(5) { i -> IconKey(AtlasIcon.Search, {}, Modifier.testTag("key$i"), label = "Key $i") }
                            Row(Modifier.weight(1f, fill = false).testTag("chip")) {
                                Text("a-very-long-server-name-that-would-wrap-the-bar", maxLines = 1, softWrap = false)
                            }
                        })
                    }
                }
                val keys = (0 until 5).map { onNode(hasTestTag("key$it")).fetchSemanticsNode().boundsInRoot }
                val chip = onNode(hasTestTag("chip"), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
                val at = "${w}dp $pointing ${scale * 100}%"
                for (k in keys + chip) assertTrue(kotlin.math.abs(k.center.y - keys[0].center.y) <= 1f, "one line at $at: $k")
                assertTrue(chip.right <= w, "inside at $at: $chip")
                assertTrue(keys.zipWithNext().all { (a, b) -> a.right <= b.left }, "side by side at $at")
            }
    }

    @Test fun `a folded section shows its heading only, opens by it, and says which it is`() =
        runSkikoComposeUiTest(Size(400f, 600f), Density(1f)) {
            var folded by mutableStateOf(true)
            setContent {
                Themed {
                    Section("Actions", folded = folded, onFold = { folded = it }) { Text("Rename") }
                }
            }
            assertTrue(onAllNodes(hasText("Rename"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "folded")
            onNode(hasText("Actions"), useUnmergedTree = true).performClick()
            waitForIdle()
            assertFalse(folded)
            assertTrue(onAllNodes(hasText("Rename"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty(), "open")
        }

    @Test fun `sections that fold and sections that don't stand the same way apart`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(300f, 600f), Density(1f)) {
            val lines = Lines()
            setContent {
                Themed(pointing = pointing) {
                    CompositionLocalProvider(LocalTextSeen provides lines) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Section("First") { Text("one") }
                            Section("Second", folded = true, onFold = {}) { Text("two") }
                            Section("Third", folded = true, onFold = {}) { Text("three") }
                            Section("Fourth") { Text("four") }
                            Section("Fifth", subtitle = "with a line under it") { Text("five") }
                        }
                    }
                }
            }
            waitForIdle()
            fun at(s: String) = lines.now.values.first { it.first == s }.third
            assertEquals(at("Second").top - at("one").bottom, at("Fifth").top - at("four").bottom, "$pointing: after words, whether it folds or not")
            assertEquals(at("Third").top - at("Second").top, at("Fourth").top - at("Third").top, "$pointing: after a folded one")
        }
    }
}
