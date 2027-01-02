@file:OptIn(ExperimentalTestApi::class)

package atlas

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertTrue

/** TS-31: the cursor goes to the question's no, wherever it was: what is typed then can't land in what lies behind. */
class FocusOverTest {
    private var first by mutableStateOf(false)
    private var left = false
    private var second by mutableStateOf(false)

    private fun androidx.compose.ui.test.ComposeUiTest.field() = onNode(androidx.compose.ui.test.hasSetTextAction())

    @Test fun `a question over a sheet takes the cursor from its field, and so does one that opens as another closes`() = runComposeUiTest {
        setContent {
            Themed {
                Sheet(true, { left = true }, title = "Form") { TextInput("words", {}, label = "Title") }
                val no1 = remember { FocusRequester() }; val no2 = remember { FocusRequester() }
                Dialog(first, {}, initialFocus = no1) { Button("No 1", {}, Modifier.focusRequester(no1).testTag("no1")); Button("Yes 1", {}) }
                Dialog(second, {}, initialFocus = no2) { Button("No 2", {}, Modifier.focusRequester(no2).testTag("no2")); Button("Yes 2", {}, Modifier.testTag("yes2")) }
            }
        }
        waitForIdle(); field().performClick(); waitForIdle(); field().assertIsFocused()
        first = true; waitForIdle(); onNodeWithTag("no1").assertIsFocused()
        first = false; second = true; waitForIdle(); onNodeWithTag("no2").assertIsFocused()
        // Still held: Tab goes round in the question and never behind it.
        repeat(5) { onRoot().performKeyInput { pressKey(Key.Tab) } }
        assertTrue(onAllNodes(isFocused()).fetchSemanticsNodes().single().boundsInRoot.let { it.overlaps(onNodeWithTag("no2").fetchSemanticsNode().boundsInRoot) || it.overlaps(onNodeWithTag("yes2").fetchSemanticsNode().boundsInRoot) })
        second = false; waitForIdle()
        onNode(isFocused()).performKeyInput { pressKey(Key.Escape) }; waitForIdle(); assertTrue(left, "the sheet's keys work again")
    }
}
