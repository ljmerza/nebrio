package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.unit.Density
import atlas.uitest.runSkikoComposeUiTest
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** A question for the person: where it stands, and which button a key presses. */
@OptIn(ExperimentalTestApi::class)
class ConfirmTest {
    private val moving = object : MotionPolicy { override val lessMotion = false; override val batteryNearEmpty = false; override val visible = true }

    @Test fun `a question stands below on a phone and in the middle of the window on a computer`() {
        for (pointing in Pointing.entries) runSkikoComposeUiTest(Size(900f, 700f), Density(1f)) {
            setContent { Themed(pointing = pointing) { Confirm(true, "Remove “Tide tables”?", "Remove", "Keep it", {}, {}, body = "Its conversation stays in the history.") } }
            waitForIdle()
            val box = onNode(isDialog()).fetchSemanticsNode().boundsInRoot
            assertTrue(abs(box.center.x - 450f) <= 1f)
            if (pointing == Pointing.Touch) assertEquals(700f - Metrics.screenEdge.value, box.bottom, "within a thumb's reach: $box")
            else assertTrue(abs(box.center.y - 350f) <= 1f, "in the middle: $box")
        }
    }

    @Test fun `TS-31 the button Enter presses never is the one that allows`() {
        for (pointing in Pointing.entries) for (dangerous in listOf(true, false)) for (key in listOf(Key.Enter, Key.NumPadEnter, Key.Spacebar)) runSkikoComposeUiTest(Size(900f, 700f), Density(1f)) {
            var yes = 0
            var open by mutableStateOf(false)
            setContent {
                Themed(pointing = pointing) {
                    Box(Modifier.fillMaxSize()) { Button("Let it push", { open = true }, Modifier.align(Alignment.Center)) }
                    Confirm(open, "Let it push to the project's own copy?", "Let it push", "No", { yes++ }, { open = false }, dangerous = dangerous)
                }
            }
            onNodeWithText("Let it push").performClick()
            waitForIdle()
            onNodeWithText("No").assertIsFocused()
            onNodeWithText("No").performKeyInput { pressKey(key) }
            waitForIdle()
            assertEquals(0, yes, "$pointing, dangerous $dangerous, $key"); assertFalse(open, "it was answered with no")
        }
    }

    @Test fun `TS-31 in a question of the caller's own Enter alone does nothing`() = runSkikoComposeUiTest(Size(900f, 700f), Density(1f)) {
        var pressed = 0
        var open by mutableStateOf(true)
        setContent {
            Themed(pointing = Pointing.Pointer) {
                Dialog(open, { open = false }, title = "Is it you?") { Text("Is it you?"); NoAndYes("Yes, it's me", "No", { pressed++ }, { pressed++ }) }
            }
        }
        waitForIdle()
        onNode(isDialog()).assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        waitForIdle()
        assertEquals(0, pressed); assertTrue(open, "it still asks")
    }

    @Test fun `TS-31 the press that opened a question can't land on its yes while it opens`() = runSkikoComposeUiTest(Size(400f, 700f), Density(1f)) {
        var yes = 0
        mainClock.autoAdvance = false
        setContent { Themed(motion = moving) { Confirm(true, "Remove it?", "Remove", "Keep it", { yes++ }, {}) } }
        mainClock.advanceTimeBy(100)
        onNodeWithText("Remove").performClick()
        assertEquals(0, yes, "still opening")
        mainClock.advanceTimeBy(Durations.pane + 100L)
        onNodeWithText("Remove").performClick()
        assertEquals(1, yes, "a press after it stands counts")
    }
}
