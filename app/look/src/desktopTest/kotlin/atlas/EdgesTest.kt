package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import atlas.uitest.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Edges line up: a main press under a field lines up with it when there are no keys beside it. */
@OptIn(ExperimentalTestApi::class)
class EdgesTest {
    @Test fun `with no keys the main press lines up with what is above it, with keys it moves aside`() = runComposeUiTest {
        var withKeys by androidx.compose.runtime.mutableStateOf(false)
        setContent {
            Themed {
                Column(Modifier.width(300.dp)) {
                    Box(Modifier.fillMaxWidth().height(40.dp).testTag("above"))
                    KeysAndMain(Modifier.fillMaxWidth(), keys = { if (withKeys) IconKey(AtlasIcon.Attach, {}, Modifier.testTag("key"), label = "Attach", fills = true) },
                        main = { Button("Ask", {}, kind = ButtonKind.Main, modifier = Modifier.testTag("main")) })
                }
            }
        }
        val above = onNodeWithTag("above").fetchSemanticsNode().boundsInRoot
        val bare = onNodeWithTag("main").fetchSemanticsNode().boundsInRoot
        assertEquals(above.left, bare.left, "starts where the field starts")
        assertEquals(above.right, bare.right, "ends where the field ends")
        withKeys = true
        waitForIdle()
        val beside = onNodeWithTag("main").fetchSemanticsNode().boundsInRoot
        val key = onNodeWithTag("key").fetchSemanticsNode().boundsInRoot
        assertEquals(above.left, key.left, "the key on the edge"); assertEquals(beside.top to beside.bottom, key.top to key.bottom, "as high as the press beside it")
        assertEquals(key.right + 8, beside.left)
        assertEquals(above.right, beside.right)
    }

    @Test fun `the first and last keys' faces stand on the edge under a finger, their targets reaching past it, either way round`() {
        for (rtl in listOf(false, true)) runComposeUiTest {
            setContent {
                Themed(rtl = rtl) {
                    Column(Modifier.width(300.dp).testTag("page")) {
                        TopBar(title = "Settings", onBack = {}, keys = { IconKey(AtlasIcon.Plus, {}, Modifier.testTag("last")) })
                        TopBar(title = "Settings", onBack = {}, oneLine = true, endsInKey = false, keys = { IconKey(AtlasIcon.Plus, {}); Box(Modifier.width(60.dp).height(36.dp).testTag("chip")) })
                    }
                }
            }
            // Read from right to left the page stands at the window's right.
            val x = onNodeWithTag("page").fetchSemanticsNode().boundsInRoot.left
            val back = onAllNodes(androidx.compose.ui.test.hasContentDescription(EnglishStrings.back))[0].fetchSemanticsNode().boundsInRoot
            val last = onNodeWithTag("last").fetchSemanticsNode().boundsInRoot
            val chip = onNodeWithTag("chip").fetchSemanticsNode().boundsInRoot
            val (first, end) = if (rtl) last to back else back to last
            // A 48dp target round a 36dp face: 6dp of it on each side.
            assertEquals(12f, first.left - x + 6, "rtl $rtl: the face at the left edge")
            assertEquals(300f - 12f, end.right - x - 6, "rtl $rtl: the face at the right edge")
            assertEquals(48f, last.width, "the target is whole")
            assertEquals(if (rtl) 12f else 288f, (if (rtl) chip.left else chip.right) - x, "rtl $rtl: what isn't a key stays on the edge")
        }
    }

    @Test fun `a row's value stands beside its title while both fit, else under it, never squeezing it to a word a line`() = runComposeUiTest {
        var wide by androidx.compose.runtime.mutableStateOf(380)
        setContent { Themed { Column(Modifier.width(wide.dp)) {
            LinkRow("Permission mode", {}, subtitle = "Not connected to heron now, so nothing was sent.", value = "Edits without asking")
        } } }
        fun at(words: String) = onNode(androidx.compose.ui.test.hasText(words), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val title = "Permission mode"; val value = "Edits without asking"; val why = "Not connected to heron now, so nothing was sent."
        assertTrue(at(value).left > at(title).right && at(value).center.y == at(title).center.y, "beside: ${at(title)} ${at(value)}")
        val line = at(title).height
        wide = 240
        waitForIdle()
        assertEquals(line, at(title).height, "the title keeps to one line")
        assertEquals(at(title).left, at(value).left); assertEquals(at(title).bottom, at(value).top)
        assertTrue(at(why).width > 150 && at(why).top >= at(value).bottom, "the words under them have the row's width: ${at(why)}")
    }
}
