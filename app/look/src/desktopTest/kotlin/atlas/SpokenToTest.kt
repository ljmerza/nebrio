package atlas

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.dp
import atlas.uitest.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** A box somebody speaks to: where the cursor is, words put in from outside, and a key that does another thing when it is held. */
@OptIn(ExperimentalTestApi::class)
class SpokenToTest {
    @Test fun `a box says where the cursor was put, and puts it where it is told when its words are changed from outside`() = runComposeUiTest {
        var words by mutableStateOf("sort the files today"); var cursor by mutableStateOf<TextRange?>(null); val said = ArrayList<TextRange>()
        setContent { Themed { Column(Modifier.width(360.dp)) { MessageBox(words, { words = it }, "Write here", cursor = cursor, onCursor = { said += it }) } } }
        val box = onNodeWithContentDescription("Write here")
        box.performTextInputSelection(TextRange(9, 14)); waitForIdle(); assertEquals(TextRange(9, 14), said.last())
        // Spoken words took the place of what was selected; what is typed next stands behind them.
        cursor = TextRange(17); words = "sort the pictures today"; waitForIdle(); box.performTextInput("!"); waitForIdle()
        assertEquals("sort the pictures! today", words); assertEquals(TextRange(18), said.last())
        // Words from outside with nothing said of the cursor: it stands at their end.
        cursor = null; words = "another"; waitForIdle(); box.performTextInput("?"); waitForIdle(); assertEquals("another?", words)
    }

    @Test fun `a key held does its second thing once and is then let go without the first, and a short press or sliding off does no second`() = runComposeUiTest {
        var sent = 0; var held = 0
        setContent { Themed { IconKey(AtlasIcon.ArrowUp, { sent++ }, label = "Send", onLongClick = { held++ }, holdLabel = "Go on by speaking") } }
        val key = onNodeWithContentDescription("Send")
        key.performClick(); assertEquals(1 to 0, sent to held)
        key.performTouchInput { down(center); advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50); move() }; mainClock.advanceTimeBy(100); waitForIdle(); assertEquals(1 to 1, sent to held)
        key.performTouchInput { up() }; waitForIdle(); assertEquals(1 to 1, sent to held)
        key.performTouchInput { down(center); moveBy(Offset(width * 4f, 0f)); advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50); up() }; waitForIdle(); assertEquals(1 to 1, sent to held)
        assertEquals("Go on by speaking", key.fetchSemanticsNode().config.getOrNull(SemanticsActions.OnLongClick)?.label)
    }
}
