package atlas

import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import atlas.uitest.runSkikoComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * A row that belongs to the one above ([Nested]), a row moved by drag, keys and presses
 * ([MovableRow]), and the person's own choices over a part of the screen ([AtlasChoices]). Drawn as `nest_and_move_*.png`.
 */
@OptIn(ExperimentalTestApi::class)
class NestAndMoveTest {

    @Test fun `a nested row stands 14dp in and a line joins it to the one above, on to the next when told`() =
        runSkikoComposeUiTest(Size(300f, 300f), Density(1f)) {
            setContent {
                Themed {
                    Column(Modifier.padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                        Card(Modifier.testTag("parent"), onClick = {}) { Text("Parent") }
                        Nested(lineBelow = true) { Card(Modifier.testTag("first"), onClick = {}) { Text("First child") } }
                        Nested(lineBelow = false) { Card(Modifier.testTag("second"), onClick = {}) { Text("Second child") } }
                    }
                }
            }
            val parent = onNode(hasTestTag("parent")).fetchSemanticsNode().boundsInRoot
            val first = onNode(hasTestTag("first")).fetchSemanticsNode().boundsInRoot
            val second = onNode(hasTestTag("second")).fetchSemanticsNode().boundsInRoot
            assertEquals(parent.left + 14f, first.left, "14dp in")
            assertEquals(first.left, second.left)
            val img = onRoot().captureToImage().toPixelMap()
            val bg = img[290, 5]
            // The line at 7dp in: through the gap above the first child, beside the first child (it goes on), and
            // through the gap above the second; below the second child's turn there is none.
            assertTrue(img[7, (parent.bottom + 4).toInt()] != bg, "in the gap below the parent")
            assertTrue(img[7, (first.bottom - 4).toInt()] != bg, "on down beside the first child")
            assertTrue(img[7, (second.top - 4).toInt()] != bg, "in the gap above the second")
            assertEquals(bg, img[7, (second.bottom - 4).toInt()], "not past the last child's turn")
            assertTrue((first.top.toInt() + 8..first.center.y.toInt() + 4).any { img[12, it] != bg }, "it turns in at the height of a row's first words")
        }

    @Test fun `a movable row moves by Alt and the arrows, by its keys, by a drag, and says so to a screen reader`() =
        runSkikoComposeUiTest(Size(400f, 400f), Density(1f)) {
            val rows = mutableStateListOf("Model", "Effort", "Freedom")
            setContent {
                Themed(pointing = Pointing.Pointer) {
                    Column {
                        rows.forEachIndexed { i, r ->
                            key(r) {
                                MovableRow(i > 0, i < rows.size - 1, { earlier ->
                                    val j = if (earlier) i - 1 else i + 1
                                    rows.removeAt(i); rows.add(j, r)
                                }, Modifier.testTag("row-$r")) {
                                    Button(r, {}, Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }
            }
            onNode(hasText("Model")).requestFocus()
            onNode(hasText("Model")).performKeyInput { keyDown(Key.AltLeft); pressKey(Key.DirectionDown); keyUp(Key.AltLeft) }
            waitForIdle()
            assertEquals(listOf("Effort", "Model", "Freedom"), rows.toList(), "Alt+Down")
            onAllNodes(hasContentDescription("Move up"))[2].performClick()
            waitForIdle()
            assertEquals(listOf("Effort", "Freedom", "Model"), rows.toList(), "its own up key")
            val up = onNode(hasTestTag("row-Effort")).fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions).orEmpty().map { it.label }
            assertEquals(listOf("Move down"), up, "the first can only go down")
            val h = onNode(hasTestTag("row-Effort")).fetchSemanticsNode().size.height.toFloat()
            onNode(hasTestTag("row-Effort")).performTouchInput {
                down(Offset(16f, h / 2)); repeat(10) { moveBy(Offset(0f, h * 0.12f)) }; up()
            }
            waitForIdle()
            assertEquals(listOf("Freedom", "Effort", "Model"), rows.toList(), "dragged down one place")
        }

    @Test fun `the person's choices reach every piece inside at once`() = runSkikoComposeUiTest(Size(400f, 400f), Density(1f)) {
        var scale by mutableStateOf(1f)
        var text by mutableStateOf<Float?>(null)
        setContent {
            Themed {
                AtlasChoices(FontChoice.Jakarta, text, scale) { Text("Hello", Modifier.testTag("t")) }
            }
        }
        val h1 = onNode(hasTestTag("t")).fetchSemanticsNode().size.height
        scale = 2f
        waitForIdle()
        val h2 = onNode(hasTestTag("t")).fetchSemanticsNode().size.height
        assertTrue(h2 >= h1 * 2 - 2, "everything larger: $h1 -> $h2")
        scale = 1f; text = 1.5f
        waitForIdle()
        val h3 = onNode(hasTestTag("t")).fetchSemanticsNode().size.height
        assertTrue(h3 > h1 && h3 < h2, "text only: $h1 -> $h3")
    }

    @Test fun `a strip of tabs keeps one line - widened to fill when it fits, scrolled when it doesn't, a mark where wanted`() {
        val titles = listOf("Chat", "Terminal", "Files", "Declined", "Running", "Tools", "Rules")
        for (w in listOf(260f, 340f, 600f)) runSkikoComposeUiTest(Size(w, 200f), Density(1f)) {
            var chosen by mutableStateOf(0)
            var yoursNow = ""
            setContent { Themed { yoursNow = Atlas.strings.mark(Mark.YoursNow); TabStrip(titles, chosen, { chosen = it }, Modifier.testTag("strip"), marked = { it == 1 }) } }
            val strip = onNode(hasTestTag("strip")).fetchSemanticsNode().boundsInRoot
            // Unclipped (a tab scrolled out of sight has clipped bounds): where each is laid out.
            val tabs = titles.map { t -> onAllNodes(hasText(t)).fetchSemanticsNodes()[0].let { n -> androidx.compose.ui.geometry.Rect(n.positionInRoot, androidx.compose.ui.geometry.Size(n.size.width.toFloat(), n.size.height.toFloat())) } }
            val h = tabs.first().height
            for ((t, r) in titles.zip(tabs)) assertTrue(r.height <= h + 1f && kotlin.math.abs(r.top - tabs.first().top) < 1f, "$t on the one line at $w")
            if (tabs.last().right <= w) assertTrue(tabs.last().right >= strip.right - 2f, "fits at $w: widened to the end")
            onAllNodes(hasText("Files"), useUnmergedTree = true)[0].performClick()
            waitForIdle()
            assertEquals(2, chosen)
            val marked = onAllNodes(hasStateDescription(yoursNow), useUnmergedTree = true).fetchSemanticsNodes()
            assertEquals(1, marked.size, "one tab marked at $w")
            // Whichever is chosen, by hand or from elsewhere, stands whole in the row.
            for (i in titles.indices.reversed() + titles.indices) {
                chosen = i; waitForIdle()
                val n = onAllNodes(hasText(titles[i])).fetchSemanticsNodes()[0]
                assertTrue(n.positionInRoot.x >= strip.left - 1f && n.positionInRoot.x + n.size.width <= strip.right + 1f, "${titles[i]} chosen is in sight at $w: ${n.positionInRoot.x}")
            }
        }
    }

    @Test fun gallery() {
        for (pointing in Pointing.entries) renderPng("nest_and_move_" + pointing.name.lowercase(), pointing = pointing) {
            Column(Modifier.fillMaxWidth().padding(Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                Heading("Belongs to the row above")
                Card(onClick = {}) { Text("Tide tables") }
                Nested(true) { Card(onClick = {}) { Text("Read last year's") } }
                Nested(false) { Card(onClick = {}) { Text("Draw the curves") } }
                Card(onClick = {}) { Text("Another session") }
                Heading("Moved by drag, keys and presses")
                val rows = remember { listOf("State", "Model", "Effort") }
                ChoiceGroup {
                    rows.forEachIndexed { i, r -> MovableRow(i > 0, i < rows.size - 1, {}) { Text(r, Modifier.weight(1f)) } }
                }
                Heading("Short names on one line")
                Box(Modifier.width(260.dp)) { TabStrip(listOf("Chat", "Terminal", "Files", "Declined", "Running", "Tools", "Rules"), 0, {}, marked = { it == 1 }) }
                Box(Modifier.width(600.dp)) { TabStrip(listOf("Chat", "Terminal", "Files", "Declined", "Running", "Tools", "Rules"), 2, {}, marked = { it == 1 }) }
            }
        }
    }
}
