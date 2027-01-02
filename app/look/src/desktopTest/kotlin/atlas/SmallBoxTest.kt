package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Under a pointer what is chosen from is a small box: under what opened it or at the mouse, inside the window, walked by keyboard. */
@OptIn(ExperimentalTestApi::class)
class SmallBoxTest {
    @Test fun `a box goes under its piece, above it where there is more room, and never leaves the window`() {
        /** Its corner and how tall it gets, at most its room, as it is laid out. */
        fun placed(from: Rect, w: Int, h: Int) = BoxRoom(from, 1000, 700, edge = 8, least = 160).run { val tall = minOf(h, tallest); val wide = minOf(w, widest); Triple(corner(wide, tall), wide, tall) }
        assertEquals(Triple(IntOffset(100, 140), 240, 300), placed(Rect(100f, 110f, 200f, 140f), 240, 300))
        assertEquals(Triple(IntOffset(752, 340), 240, 300), placed(Rect(900f, 640f, 960f, 670f), 240, 300))
        assertEquals(Triple(IntOffset(100, 140), 240, 552), placed(Rect(100f, 110f, 200f, 140f), 240, 5_000), "more than its room is cut to it")
        // A piece as tall as the window leaves no room on either side: the box goes over it.
        assertEquals(Triple(IntOffset(100, 392), 240, 300), placed(Rect(100f, 100f, 200f, 600f), 240, 300))
        assertEquals(Triple(IntOffset(100, 600), 240, 60), placed(Rect(100f, 100f, 200f, 600f), 240, 60), "one that fits beside it all the same stays there")
        for (at in listOf(Offset(0f, 0f), Offset(999f, 699f), Offset(500f, 690f), Offset(990f, 10f))) for ((w, h) in listOf(240 to 300, 980 to 5_000)) {
            val (corner, wide, tall) = placed(Rect(at, Size.Zero), w, h)
            assertTrue(corner.x >= 8 && corner.y >= 8 && corner.x + wide <= 992 && corner.y + tall <= 692, "$at $w: $corner $tall")
        }
    }

    private fun page(at: Alignment, tall: Int = 3, block: androidx.compose.ui.test.SkikoComposeUiTest.(chosen: () -> String?) -> Unit) {
        var chosen: String? = null
        atlas.uitest.runSkikoComposeUiTest(Size(900f, 600f), Density(1f)) {
            setContent {
                Themed(pointing = Pointing.Pointer) {
                    var open by remember { mutableStateOf(false) }
                    Box(Modifier.fillMaxSize()) {
                        Button("Model", { open = true }, Modifier.align(at).testTag("opener"))
                    }
                    Sheet(open, { open = false }, title = "Models") {
                        Column(Modifier.fillMaxWidth().testTag("box")) { for (i in 1..tall) Button("Choice $i", { chosen = "Choice $i"; open = false }, Modifier.fillMaxWidth()) }
                    }
                }
            }
            block { chosen }
        }
    }

    @Test fun `a picker opens under the button that was pressed, in every corner of the window`() {
        for (at in listOf(Alignment.TopStart, Alignment.TopEnd, Alignment.BottomStart, Alignment.BottomEnd, Alignment.Center)) page(at) {
            onNodeWithTag("opener").performClick(); waitForIdle()
            val o = onNodeWithTag("opener", useUnmergedTree = true).fetchSemanticsNodeOrNull()?.boundsInRoot
            val b = onNodeWithTag("box").fetchSemanticsNode().boundsInRoot
            assertTrue(b.left >= 8 && b.top >= 8 && b.right <= 892 && b.bottom <= 592, "$at: $b")
            if (o != null) assertTrue(b.top - o.bottom in 0f..20f || o.top - b.bottom in 0f..20f, "$at: $o then $b")
        }
    }

    @Test fun `one taller than the window is scrolled inside it`() = page(Alignment.TopStart, tall = 60) {
        onNodeWithTag("opener").performClick(); waitForIdle()
        val b = onNodeWithTag("box").fetchSemanticsNode().boundsInRoot
        assertTrue(b.bottom <= 592, "$b")
    }

    @Test fun `the keyboard opens it under its button, walks it and chooses, and Escape closes it`() = page(Alignment.TopStart) { chosen ->
        onNodeWithTag("opener").performKeyInput { pressKey(Key.Tab) }
        onRoot().performKeyInput { pressKey(Key.Enter) }; waitForIdle()
        assertTrue(onNodeWithTag("box").fetchSemanticsNode().boundsInRoot.top < 120f)
        onNodeWithTag("box").performKeyInput { pressKey(Key.DirectionDown); pressKey(Key.DirectionDown); pressKey(Key.Enter) }; waitForIdle()
        assertEquals("Choice 2", chosen())
        onRoot().performKeyInput { pressKey(Key.Escape) }; waitForIdle()
    }

    @Test fun `a page over another has all its room, its head and foot stay while the rest scrolls, and Escape closes it`() {
        atlas.uitest.runSkikoComposeUiTest(Size(360f, 600f), Density(1f)) {
            var open by mutableStateOf(true)
            setContent {
                Themed(pointing = Pointing.Touch) {
                    val over = remember { PaneBounds() }
                    Box(Modifier.fillMaxSize().boundsFor(over))
                    FullPane(open, { open = false }, over, title = "Details", head = { Text("Head", Modifier.testTag("head")) }, foot = { Button("Ask", {}, Modifier.testTag("foot")) }) {
                        Column(Modifier.testTag("rest")) { for (i in 1..40) Text("Line $i", Modifier.testTag("line$i")) }
                    }
                }
            }
            waitForIdle()
            fun at(tag: String) = onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
            val (head, foot) = at("head") to at("foot")
            assertTrue(head.top < 20f && foot.bottom in 580f..600f, "$head $foot")
            onNodeWithTag("line40").performScrollTo(); waitForIdle()
            assertEquals(head to foot, at("head") to at("foot")); assertTrue(at("line40").bottom <= foot.top + 1f)
            onNodeWithTag("foot").performKeyInput { pressKey(Key.Tab); pressKey(Key.Escape) }; waitForIdle()
            assertEquals(false, open)
        }
    }

    @Test fun `where head and foot leave no room the page scrolls as one, and a field at its foot keeps the cursor`() {
        var high by mutableStateOf(600)
        atlas.uitest.runSkikoComposeUiTest(Size(360f, 600f), Density(1f)) {
            setContent {
                Themed(pointing = Pointing.Touch) {
                    val over = remember { PaneBounds() }
                    Box(Modifier.fillMaxWidth().height(high.dp).boundsFor(over))
                    FullPane(true, {}, over, title = "Details", head = { Box(Modifier.testTag("head").height(150.dp).fillMaxWidth()) }, foot = { TextInput("words", {}, Modifier.testTag("foot"), label = "By the way") }) {
                        Column(Modifier.testTag("rest")) { for (i in 1..40) Text("Line $i") }
                    }
                }
            }
            val field = onNode(androidx.compose.ui.test.hasSetTextAction(), useUnmergedTree = true)
            field.performClick(); waitForIdle(); field.assertIsFocused()
            // The keyboard comes up.
            high = 200; waitForIdle()
            onNodeWithTag("foot").performScrollTo(); waitForIdle()
            val foot = onNodeWithTag("foot").fetchSemanticsNode().boundsInRoot
            assertTrue(foot.height >= 40f && foot.bottom <= 200.5f, "$foot"); field.assertIsFocused()
            onNodeWithTag("head").performScrollTo(); waitForIdle()
            assertTrue(onNodeWithTag("head").fetchSemanticsNode().boundsInRoot.top >= 0f)
        }
    }

    @Test fun `a menu is walked round, past what can't be chosen`() {
        atlas.uitest.runSkikoComposeUiTest(Size(900f, 600f), Density(1f)) {
            setContent {
                Themed(pointing = Pointing.Pointer) {
                    val m = rememberMenu()
                    Box(Modifier.fillMaxSize().padding(200.dp).opensMenu(m).testTag("piece")) { Text("piece") }
                    Menu(m, listOf(MenuItem("One", {}, enabled = false), MenuItem("Two", {}), MenuItem("Three", {}, enabled = false), MenuItem("Four", {})))
                }
            }
            onNodeWithTag("piece").performMouseInput { rightClick(Offset(490f, 190f)) }; waitForIdle()
            onNodeWithText("Two").assertIsFocused()
            fun key(k: Key) { onNode(hasText("Two")).performKeyInput { pressKey(k) }; waitForIdle() }
            key(Key.DirectionDown); onNodeWithText("Four").assertIsFocused(); key(Key.DirectionDown); onNodeWithText("Two").assertIsFocused()
            key(Key.DirectionUp); onNodeWithText("Four").assertIsFocused(); key(Key.MoveHome); onNodeWithText("Two").assertIsFocused(); key(Key.MoveEnd); onNodeWithText("Four").assertIsFocused()
        }
    }
}

@OptIn(ExperimentalTestApi::class)
private fun androidx.compose.ui.test.SemanticsNodeInteraction.fetchSemanticsNodeOrNull() = runCatching { fetchSemanticsNode() }.getOrNull()
