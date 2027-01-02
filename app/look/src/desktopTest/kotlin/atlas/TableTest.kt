package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import androidx.compose.ui.test.ComposeUiTest
import atlas.uitest.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The one table of the app: replies, plans, settings. */
@OptIn(ExperimentalTestApi::class)
class TableTest {
    private val columns = listOf(TableColumn("Pier"), TableColumn("Boats", numbers = true), TableColumn("Kept by", CellSide.End))
    private val rows = listOf(listOf("North", "7", "Oda"), listOf("South, behind the sheds", "112", "Per"), listOf("Old")).map { r -> r.map(::AnnotatedString) }

    private fun ComposeUiTest.at(words: String) = onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
    /** Where the ink of [words] ends within its cell, in the window. */
    private fun ComposeUiTest.inkEnd(words: String): Float {
        val n = onNodeWithText(words, useUnmergedTree = true).fetchSemanticsNode()
        val laid = mutableListOf<TextLayoutResult>().also { n.config[SemanticsActions.GetTextLayoutResult].action!!(it) }.single()
        return n.boundsInRoot.left + laid.getLineRight(0)
    }

    @Test fun `numbers are in the font of code and end under one another, in every language`() {
        for (rtl in listOf(false, true)) runComposeUiTest {
            val seen = SaidOnceTest.Lines()
            var mono: Any? = null; var words: Any? = null
            setContent { Themed(rtl = rtl) { mono = Atlas.type.mono; words = Atlas.type.words; CompositionLocalProvider(LocalTextSeen provides seen) { Box(Modifier.width(500.dp)) { Table(columns, rows) } } } }
            waitForIdle()
            assertEquals(inkEnd("7"), inkEnd("112"), 0.6f)
            assertEquals(mono, seen.family("112")); assertEquals(words, seen.family("Boats")); assertEquals(words, seen.family("North"))
            assertTrue(if (rtl) at("Pier").left > at("Boats").left else at("Pier").left < at("Boats").left, "the first column is where reading begins")
        }
    }

    @Test fun `each row is heard with its headings, or as the caller says it`() = runComposeUiTest {
        setContent { Themed { androidx.compose.foundation.layout.Column(Modifier.width(500.dp)) { Table(columns, rows); Table(columns, rows.take(1), spoken = listOf("Row 1: north")) } } }
        onNode(hasContentDescription("Pier North, Boats 7, Kept by Oda")).assertExists()
        onNode(hasContentDescription("Row 1: north")).assertExists()
    }

    @Test fun `it scrolls sideways only when the longest words don't fit, and says that there is more`() {
        for ((width, scrolls) in listOf(500 to false, 230 to false, 120 to true)) runComposeUiTest {
            setContent { Themed { Box(Modifier.width(width.dp)) { Table(columns, rows) } } }
            val moving = onAllNodes(hasScrollAction()).fetchSemanticsNodes()
            assertEquals(if (scrolls) 1 else 0, moving.size, "$width")
            if (scrolls) assertEquals(EnglishStrings.moreBeyond, moving.single().config.getOrNull(SemanticsProperties.StateDescription))
        }
    }

    @Test fun `without a heading there is no row for one, and a wide one fills the page`() = runComposeUiTest {
        setContent { Themed { Box(Modifier.width(400.dp).testTag("page")) { Table(listOf(TableColumn(""), TableColumn("", numbers = true)), listOf(listOf("tideline", "41").map(::AnnotatedString)), wide = true) } } }
        val page = onNodeWithTag("page").fetchSemanticsNode().boundsInRoot
        val number = at("41"); val name = at("tideline")
        val pad = Metrics.cellPadX.value
        assertEquals(page.right - 1, number.right + pad, 1f); assertEquals(page.left + 1, name.left - pad, 1f)
        assertTrue(name.top < page.top + 12, "first row at the top")
    }

    private fun needs(vararg n: Pair<Int, Int>) = n.map { ColumnNeed(it.first, it.second) }

    @Test fun `the widths - every line whole where there is room, else only the long columns wrap, else enough to read`() {
        assertContentEquals(intArrayOf(100, 40), fitColumns(needs(50 to 100, 40 to 40), 200, 220))
        assertContentEquals(intArrayOf(80, 40), fitColumns(needs(50 to 100, 40 to 40), 120, 220))
        assertContentEquals(intArrayOf(90, 310), fitColumns(needs(50 to 90, 60 to 900), 400, 220), "a short column stays unbroken beside a long one")
        assertContentEquals(intArrayOf(155, 155, 90), fitColumns(needs(50 to 700, 60 to 900, 20 to 90), 400, 220), "two long ones share alike")
        assertContentEquals(intArrayOf(120, 200), fitColumns(needs(50 to 700, 200 to 900), 320, 220), "a long word keeps its room")
        assertContentEquals(intArrayOf(220, 300), fitColumns(needs(50 to 900, 300 to 400), 320, 220))
    }

    @Test fun `a table that fills its page raises the columns of words, the narrowest first, and leaves no pixel over`() {
        assertContentEquals(intArrayOf(160, 40), fitColumns(listOf(ColumnNeed(50, 100), ColumnNeed(40, 40, words = false)), 200, 220, fill = true))
        assertContentEquals(intArrayOf(150, 150), fitColumns(needs(50 to 100, 40 to 40), 300, 220, fill = true))
        assertContentEquals(intArrayOf(101, 100), fitColumns(needs(10 to 20, 10 to 40), 201, 220, fill = true))
        assertContentEquals(intArrayOf(30, 30), fitColumns(listOf(ColumnNeed(5, 9, false), ColumnNeed(5, 9, false)), 60, 220, fill = true), "numbers alone fill it too")
    }
}
