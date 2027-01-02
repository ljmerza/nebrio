package atlas

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import atlas.uitest.runComposeUiTest
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class BehaviourTest {

    private fun ComposeUiTest.show(rtl: Boolean = false, content: @Composable () -> Unit) =
        setContent { Themed(rtl = rtl) { Column(Modifier.width(360.dp)) { content() } } }

    private fun hasRole(r: Role) = SemanticsMatcher.expectValue(SemanticsProperties.Role, r)

    @Test fun buttonPressDisabledBusy() = runComposeUiTest {
        var n = 0
        var busyN = 0
        show {
            Button("Go", { n++ }, kind = ButtonKind.Main)
            Button("Off", { n += 100 }, enabled = false)
            Button("Wait", { busyN++ }, busy = true)
        }
        onNodeWithText("Go").performClick()
        assertEquals(1, n)
        onNodeWithText("Off").assertIsNotEnabled().performClick()
        assertEquals(1, n)
        onNodeWithText("Wait").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Busy")).performClick()
        assertEquals(0, busyN)
        onNodeWithText("Go").assert(hasRole(Role.Button))
    }

    @Test fun cardPressedAndHeld() = runComposeUiTest {
        var taps = 0
        var holds = 0
        show { Card(onClick = { taps++ }, onLongClick = { holds++ }) { Text("Tide tables") } }
        onNodeWithText("Tide tables", useUnmergedTree = true).performClick()
        onNodeWithText("Tide tables", useUnmergedTree = true).performTouchInput { longClick() }
        assertEquals(1, taps)
        assertEquals(1, holds)
    }

    @Test fun tabMovesThroughInOrderAndEnterPresses() = runComposeUiTest {
        var pressed = ""
        show {
            Button("One", { pressed += "1" })
            Button("Two", { pressed += "2" })
            IconKey(AtlasIcon.Search, { pressed += "3" })
        }
        onRoot().performKeyInput { pressKey(Key.Tab) }
        onNodeWithText("One").assertIsFocused()
        onRoot().performKeyInput { pressKey(Key.Tab) }
        onNodeWithText("Two").assertIsFocused()
        onNodeWithText("Two").performKeyInput { pressKey(Key.Enter) }
        onRoot().performKeyInput { pressKey(Key.Tab) }
        onNodeWithContentDescription("Search").assertIsFocused()
        onNodeWithContentDescription("Search").performKeyInput { pressKey(Key.Spacebar) }
        waitForIdle()
        assertTrue(pressed.contains("2") && pressed.contains("3"), "pressed=$pressed")
    }

    @Test fun switchTickChoice() = runComposeUiTest {
        show {
            var on by remember { mutableStateOf(false) }
            var tick by remember { mutableStateOf(true) }
            var pick by remember { mutableStateOf(0) }
            SwitchRow("Ring at low water", on, { on = it })
            TickRow("Answers", tick, { tick = it })
            ChoiceGroup {
                OneOfRow("Automatic", pick == 0, { pick = 0 })
                OneOfRow("Nothing", pick == 1, { pick = 1 })
            }
            SwitchRow("Locked", true, {}, enabled = false)
        }
        onNodeWithText("Ring at low water").assert(hasRole(Role.Switch)).assertIsOff().performClick().assertIsOn()
        onNodeWithText("Answers").assert(hasRole(Role.Checkbox)).assertIsOn().performClick().assertIsOff()
        onNodeWithText("Automatic").assert(hasRole(Role.RadioButton)).assertIsSelected()
        onNodeWithText("Nothing").performClick().assertIsSelected()
        onNodeWithText("Automatic").assertIsNotSelected()
        onNodeWithText("Locked").assertIsNotEnabled().assert(SemanticsMatcher.expectValue(SemanticsProperties.ToggleableState, ToggleableState.On))
    }

    @Test fun segmentsAndTabs() = runComposeUiTest {
        show {
            var s by remember { mutableStateOf(0) }
            Segments(listOf("Small", "Medium", "Large", "Largest"), s, { s = it }, enabled = { it != 3 })
            Tabs(listOf("At a glance", "Agents"), 1, {})
        }
        onNodeWithText("Medium").performClick().assertIsSelected()
        onNodeWithText("Small").assertIsNotSelected()
        onNodeWithText("Largest").assertIsNotEnabled()
        onNodeWithText("Agents").assert(hasRole(Role.Tab)).assertIsSelected()
    }

    @Test fun typingIntoInputs() = runComposeUiTest {
        show {
            var name by remember { mutableStateOf("") }
            var port by remember { mutableStateOf("") }
            var q by remember { mutableStateOf("") }
            var secret by remember { mutableStateOf("low-tide-at-six") }
            TextInput(name, { name = it }, label = "Name", error = if (" " in name) "No spaces" else null, help = "Only this phone")
            TextInput(port, { port = it }, label = "Port", kind = InputKind.Digits)
            TextInput(q, { q = it }, placeholder = "Which harbour?", kind = InputKind.Search)
            TextInput(secret, { secret = it }, label = "Code", kind = InputKind.Secret)
            Text("name=$name port=$port q=$q")
        }
        onNode(hasSetTextAction() and hasContentDescription("Name")).performTextInput("slack water")
        onNode(hasSetTextAction() and hasContentDescription("Name")).assert(SemanticsMatcher.expectValue(SemanticsProperties.Error, "No spaces"))
        onNode(hasSetTextAction() and hasContentDescription("Port")).performTextInput("80a8b0")
        onNode(hasSetTextAction() and hasContentDescription("Which harbour?")).performTextInput("ferry")
        onNodeWithText("name=slack water port=8080 q=ferry").assertExists()
        onNodeWithContentDescription("Clear search").performClick()
        onNodeWithText("name=slack water port=8080 q=").assertExists()
        onNodeWithContentDescription("Show").performClick()
        onNodeWithContentDescription("Hide").assertExists()
    }

    @Test fun sheetClosesWithEscapeAndOutsideButNotWhenTold() = runComposeUiTest {
        var open by mutableStateOf(true)
        var sticky by mutableStateOf(false)
        setContent {
            Themed {
                Column { Button("Behind", {}) }
                Sheet(open, { open = false }, title = "Swipe left") { Text("Inside the sheet"); Button("Pick", {}) }
                Dialog(sticky, { sticky = false }, title = "Busy", dismissible = false) { Text("Can't close") }
            }
        }
        waitForIdle()
        onNodeWithText("Inside the sheet").assertExists()
        onNodeWithText("Behind").assertDoesNotExist() // the app behind is hidden from a screen reader
        onNodeWithText("Pick").performKeyInput { pressKey(Key.Escape) }
        waitForIdle()
        assertFalse(open)
        // a tap outside closes it
        open = true
        waitForIdle()
        onRoot().performTouchInput { click(Offset(10f, 10f)) }
        waitForIdle()
        assertFalse(open)
        onNodeWithText("Behind").assertExists()
        // a dialog the caller keeps open
        sticky = true
        waitForIdle()
        onNode(isDialog()).assertExists()
        onRoot().performTouchInput { click(Offset(10f, 10f)) }
        onNodeWithText("Can't close").performKeyInput { pressKey(Key.Escape) }
        waitForIdle()
        assertTrue(sticky)
    }

    @Test fun backDispatcherCloses() = runComposeUiTest {
        var open by mutableStateOf(true)
        val registered = mutableListOf<() -> Unit>()
        val back = object : BackDispatcher {
            override fun register(onBack: () -> Unit): AutoCloseable { registered += onBack; return AutoCloseable { registered -= onBack } }
        }
        setContent {
            Themed(platform = AtlasPlatform(fonts = atlas.desktop.DesktopFonts, motion = MotionPolicy.Still, back = back)) {
                Sheet(open, { open = false }) { Text("Sheet") }
            }
        }
        waitForIdle()
        assertEquals(1, registered.size)
        registered.last()()
        waitForIdle()
        assertFalse(open)
        assertEquals(0, registered.size)
    }

    @Test fun confirmPutsFocusOnCancel() = runComposeUiTest {
        var removed = 0
        var open by mutableStateOf(true)
        setContent {
            Themed { Confirm(open, "Remove “Harbour log”?", "Remove", "Cancel", { removed++ }, { open = false }, body = "It goes from this list.") }
        }
        waitForIdle()
        onNode(isDialog()).assertExists()
        onNodeWithText("Cancel").assertIsFocused()
        onNodeWithText("Cancel").performKeyInput { pressKey(Key.Enter) }
        waitForIdle()
        assertFalse(open)
        assertEquals(0, removed)
        open = true
        waitForIdle()
        onNodeWithText("Remove").performClick()
        assertEquals(1, removed)
    }

    @Test fun toastLeavesByItself() = runComposeUiTest {
        var shown by mutableStateOf(true)
        mainClock.autoAdvance = false
        setContent { Themed { Toast("Copied", shown, { shown = false }, durationMs = 2000) } }
        mainClock.advanceTimeBy(100)
        onNodeWithText("Copied").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion))
        mainClock.advanceTimeBy(2500)
        assertFalse(shown)
    }

    @Test fun screenReaderHearsThings() = runComposeUiTest {
        var folded by mutableStateOf(false)
        show {
            GroupHeading("Working", folded, { folded = !folded }, count = "2")
            CardFirstLine("A rather long title for a session that is cut on screen", unread = true, cutTitle = true)
            Meter("5 hours", 0.89f, time = 0.75f)
            StatusBand { StateTag(WorkState.Idle); BandDivider(); BandFact("Context", "71%"); BandFact("Branch", "winter/ferries-on-sundays-and-on-every-holiday-there-is") }
            Note(NoteKind.Error, "Couldn't send the log", body = "The server didn't answer.", onDismiss = {})
            IconKey(AtlasIcon.Sort, {}, lit = true, point = true)
            StateMark(Mark.YoursNow)
        }
        onNodeWithText("Working").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Open")).performClick()
        onNodeWithText("Working").assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, "Folded"))
        // cut on screen, whole to a screen reader
        onNodeWithText("A rather long title for a session that is cut on screen").assertExists()
        onNodeWithContentDescription("Unread").assertExists()
        onAllNodesWithContentDescription("Needs input").assertCountEquals(1)
        onNodeWithContentDescription("5 hours: 89 percent used, 75 percent of the time gone").assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo))
        onNode(hasText("Context", substring = true) and hasText("winter/ferries-on-sundays-and-on-every-holiday-there-is", substring = true)).assertExists()
        onNodeWithText("Couldn't send the log", substring = true).assert(SemanticsMatcher.keyIsDefined(SemanticsProperties.LiveRegion))
        onNodeWithContentDescription("Sort").assertIsSelected().assertIsEnabled()
        onNodeWithContentDescription("Close").assert(hasRole(Role.Button))
    }

    @Test fun focusRingIsDrawnAndSeen() = runComposeUiTest {
        show { Button("One", {}); TextInput("", {}, label = "Name") }
        onRoot().performKeyInput { pressKey(Key.Tab) }
        onNodeWithText("One").assertIsFocused()
        // the ring is drawn in the brightest highlight: check pixels at the button's edge
        val img = onRoot().captureToImage()
        val b = onNodeWithText("One").fetchSemanticsNode().boundsInRoot
        val px = img.toPixelMap()[(b.left + b.width / 2).toInt(), (b.top + 1f).toInt()]
        assertTrue(contrast(px.copy(alpha = 1f), AtlasColors(Palette()).page) > 10.0, "focus ring visible: $px")
    }
}

