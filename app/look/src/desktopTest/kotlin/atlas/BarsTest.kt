package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.compose.ui.geometry.Rect
import atlas.uitest.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** A top bar in a narrow window: the title goes under the keys, and nothing of it is cut. */
@OptIn(ExperimentalTestApi::class)
class BarsTest {
    private class Drawn(val back: Rect, val first: Rect, val last: Rect, val title: Rect, val lines: List<String>, val cut: Boolean, val bar: Rect)

    private fun drawn(title: String, type: Float, width: Int, rtl: Boolean = false, pointing: Pointing = Pointing.Touch): Drawn {
        lateinit var d: Drawn
        runComposeUiTest {
            setContent {
                Themed(fontScale = type, rtl = rtl, pointing = pointing) {
                    Box(Modifier.width(width.dp)) {
                        TopBar(Modifier.testTag("bar"), title = title, onBack = {}, keys = { IconKey(AtlasIcon.Search, {}, Modifier.testTag("first")); IconKey(AtlasIcon.Sort, {}, Modifier.testTag("last")) })
                    }
                }
            }
            fun at(tag: String) = onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            val words = onNodeWithText(title, useUnmergedTree = true).fetchSemanticsNode()
            val laid = mutableListOf<TextLayoutResult>().also { words.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
            d = Drawn(onNodeWithContentDescription(EnglishStrings.back).fetchSemanticsNode().boundsInRoot, at("first"), at("last"), words.boundsInRoot,
                (0 until laid.lineCount).map { title.substring(laid.getLineStart(it), laid.getLineEnd(it)) }, laid.didOverflowHeight || (0 until laid.lineCount).any { laid.isLineEllipsized(it) || laid.getLineRight(it) > laid.size.width + 1f }, at("bar"))
        }
        return d
    }

    @Test fun `at the largest type in a narrow window the title stands under the keys, from edge to edge, no word broken`() {
        for (rtl in listOf(false, true)) for (title in listOf("Moor the spare boats", "Isolated sessions", "Benachrichtigungen")) {
            val d = drawn(title, LargestType, 320, rtl)
            assertTrue(d.title.top >= maxOf(d.back.bottom, d.first.bottom, d.last.bottom), "$title: ${d.title} isn't under ${d.back}, ${d.last}")
            assertEquals(d.back.center.y, d.last.center.y, 1f, "$title: the keys stand beside the back key")
            assertTrue(!d.cut && d.title.left >= d.bar.left && d.title.right <= d.bar.right && d.title.bottom <= d.bar.bottom, "$title rtl=$rtl: cut=${d.cut} ${d.title} in ${d.bar}, ${d.lines}")
            assertTrue(d.lines.dropLast(1).all { it.endsWith(' ') }, "$title: broken within a word, ${d.lines}")
        }
    }

    @Test fun `at the usual type it stands beside them, and a wide window keeps the largest there too`() {
        for ((type, width, pointing) in listOf(Triple(1f, 320, Pointing.Touch), Triple(LargestType, 900, Pointing.Pointer))) {
            val d = drawn("Moor the spare boats", type, width, pointing = pointing)
            assertEquals(d.back.center.y, d.title.center.y, 1f); assertEquals(d.back.center.y, d.last.center.y, 1f)
            assertTrue(d.title.left >= d.back.right && d.title.right <= d.first.left)
        }
    }

    @Test fun `a word longer than the bar leaves the title beside a back key that stands alone`() = runComposeUiTest {
        val computer = "the-computer-under-the-stairs-in-the-old-choirbook-house.example"
        setContent { Themed { Box(Modifier.width(320.dp)) { TopBar(title = "Presets", subtitle = computer, onBack = {}) } } }
        val back = onNodeWithContentDescription(EnglishStrings.back).fetchSemanticsNode().boundsInRoot
        val title = onNodeWithText("Presets", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue(title.left >= back.right && title.top < back.bottom, "$title isn't beside $back")
    }

    @Test fun `a name in the title's place wraps beside the keys, and goes under them where a title would`() {
        val name = "choirbook@attic-box and 6b1f"
        for ((type, under) in listOf(1f to false, LargestType to true)) runComposeUiTest {
            setContent {
                Themed(fontScale = type) {
                    Box(Modifier.width(320.dp)) {
                        TopBar(onBack = {}, leading = { Text(name, Modifier.testTag("name")) }, keys = { IconKey(AtlasIcon.Search, {}, Modifier.testTag("first")); IconKey(AtlasIcon.Sort, {}, Modifier.testTag("last")) })
                    }
                }
            }
            fun at(tag: String) = onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertEquals(at("first").top, at("last").top, "the keys stand on one line")
            if (under) assertTrue(at("name").top >= at("last").bottom, "${at("name")} isn't under ${at("last")}")
            else assertTrue(at("name").right <= at("first").left && at("name").bottom > at("last").top, "${at("name")} isn't beside ${at("first")}")
        }
    }

    @Test fun `a key that fits itself to the room it is given stands on the one line, and gives way to the others`() = runComposeUiTest {
        setContent {
            Themed {
                Box(Modifier.width(320.dp)) {
                    TopBar(oneLine = true, keys = {
                        // It lays out its content by the room, so it can't say how wide it would like to be.
                        BoxWithConstraints(Modifier.weight(1f, fill = false).testTag("gives")) { Box(Modifier.width(minOf(maxWidth, 400.dp)).height(36.dp)) }
                        IconKey(AtlasIcon.Search, {}, Modifier.testTag("last"))
                    })
                }
            }
        }
        val gives = onNodeWithTag("gives").fetchSemanticsNode().boundsInRoot
        val last = onNodeWithTag("last").fetchSemanticsNode().boundsInRoot
        assertTrue(gives.width > 0f && gives.right <= last.left && last.width >= Metrics.target.value, "$gives beside $last")
    }

    @Test fun `on a phone 360 wide a computer's name of eight letters stands whole in the head, and every key keeps its 48`() {
        for ((name, type) in listOf("workshop" to 1f, "study-pc" to 1f, "homebase" to 1f, "a-much-longer-name" to 1f, "workshop" to LargestType)) runComposeUiTest {
            val keys = listOf("Usage", "Filter", "Sort", "Search", "New")
            setContent {
                Themed(fontScale = type) {
                    Box(Modifier.width(360.dp)) {
                        PageHead(Modifier.testTag("head"), keys = { for (k in keys) HeadKey(AtlasIcon.Gauge, {}, k) }, end = { HeadWord(name, Mark.Linked, {}, "Computer", Modifier.testTag("name")) })
                    }
                }
            }
            val drawn = keys.map { onNodeWithContentDescription(it).fetchSemanticsNode().boundsInRoot }
            val end = onNodeWithTag("name").fetchSemanticsNode().boundsInRoot
            assertTrue(drawn.all { it.width >= 48f && it.height >= 48f } && end.width >= 48f && end.height >= 48f, "$name at $type: $drawn, $end")
            assertTrue((drawn + end).zipWithNext().all { (a, b) -> a.right <= b.left } && end.right <= 360f - Metrics.screenEdge.value, "$name at $type: one beside the other, $drawn, $end")
            val words = onNodeWithText(name, useUnmergedTree = true).fetchSemanticsNode()
            val laid = mutableListOf<TextLayoutResult>().also { words.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
            assertTrue(words.boundsInRoot.left >= end.left && words.boundsInRoot.right <= end.right - 4.5f, "$name at $type: ${words.boundsInRoot} in $end")
            if (name.length == 8 && type == 1f) assertTrue(laid.multiParagraph.maxIntrinsicWidth <= laid.size.width, "$name is cut: ${laid.multiParagraph.maxIntrinsicWidth} in ${laid.size.width}")
        }
    }

    @Test fun `three answers of one size stand in one row, and one above the other only where the words don't fit`() {
        // A card on a phone 360 wide has 312 for them, on one 320 wide 272.
        for ((width, type) in listOf(312 to 1f, 272 to 1f, 312 to 1.5f, 700 to 1f, 700 to 2f, 312 to 2f)) runComposeUiTest {
            setContent {
                Themed(fontScale = type) {
                    Box(Modifier.width(width.dp)) {
                        AnswerRow(no = { Button("Deny", {}, kind = ButtonKind.Danger, icon = AtlasIcon.Close) }, further = { Button("Always", {}) }, yes = { Button("Approve", {}, kind = ButtonKind.Main, icon = AtlasIcon.Check) })
                    }
                }
            }
            val (no, further, yes) = listOf("Deny", "Always", "Approve").map { onNodeWithText(it).fetchSemanticsNode().boundsInRoot }
            val says = "$width at $type: $no, $further, $yes"
            for (word in listOf("Deny", "Always", "Approve")) {
                val laid = mutableListOf<TextLayoutResult>().also { onNodeWithText(word, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
                assertEquals(1, laid.lineCount, "$word, $says")
            }
            if (width == 312 && type == 2f) assertTrue(yes.bottom + Metrics.answersApart.value <= further.top && further.bottom + Metrics.answersApart.value <= no.top && no.width == 312f && further.width == 312f && yes.width == 312f, says)
            else {
                val apart = Metrics.answersApart.value
                assertTrue(no.right + apart <= further.left + 1f && further.right + apart <= yes.left + 1f && no.left == 0f && yes.right == width.toFloat(), says)
                assertTrue(no.height == further.height && further.height == yes.height && no.height >= 48f && (type > 1f || no.height <= 50f), says)
                for (key in listOf(no, further, yes)) assertEquals((width - 2 * apart) / 3, key.width, 1f, says)
            }
        }
    }

    @Test fun `the no and the yes are of one size, however long their words are`() {
        for ((no, yes) in listOf("Deny" to "Approve", "Keep planning" to "Approve plan", "Skip" to "Send")) for ((width, type) in listOf(312 to 1f, 312 to 1.5f, 700 to 2f)) runComposeUiTest {
            setContent { Themed(fontScale = type) { Box(Modifier.width(width.dp)) { NoAndYes(yes, no) } } }
            val (n, y) = listOf(no, yes).map { onNodeWithText(it).fetchSemanticsNode().boundsInRoot }
            assertTrue(n.width == y.width && n.height == y.height && n.top == y.top && n.left == 0f && y.right == width.toFloat() && n.right + Metrics.answersApart.value <= y.left, "$width at $type: $n, $y")
        }
    }
}
