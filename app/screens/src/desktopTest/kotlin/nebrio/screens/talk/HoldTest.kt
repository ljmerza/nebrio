package nebrio.screens.talk

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.runComposeUiTest
import androidx.compose.ui.test.withKeysDown
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.model.device.HoldSend
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.wire.JsonObject
import nebrio.platform.Microphone
import nebrio.speaking.WordsSpeaking
import nebrio.testing.*
import org.junit.Test

/** Holding the key that sends, on an empty box and a full one, by finger, mouse, keyboard and screen reader; what a session waits for, and work asked for outside, on the session's own screen. */
@OptIn(ExperimentalTestApi::class)
class HoldTest : Shots() {
    private fun held(does: HoldSend = HoldSend.SPEAK, id: String = Garden, w: Int = 360, h: Int = 800, scale: Float = 1f, ui: PaneState = PaneState(), wide: Boolean = false, without: Set<String> = emptySet(), microphone: Microphone.State = Microphone.State.Granted, block: ComposeUiTest.(Bed) -> Unit) =
        isolatedBed(without = without, edit = { s -> (s.members["speech"] as? JsonObject)?.let { it["languages"] = jarr() } }).use { b ->
            b.w.parts.microphone.state.value = microphone
            b.app.home.store.update { it.copy(speech = SpeechPrefs(SpeechChoice.SessionServer, does)) }
            screen(b, id, w, h, scale, wide = wide, ui = ui) { block(b) }
        }
    private fun ComposeUiTest.microphones() = onAllNodes((hasText(WordsSpeaking.speak) or hasContentDescription(WordsSpeaking.speak)) and hasClickAction()).fetchSemanticsNodes().size
    private fun ComposeUiTest.send() = onNodeWithTag(BoxTags.send).fetchSemanticsNode().config
    private fun ComposeUiTest.holds() = send().getOrNull(SemanticsActions.OnLongClick)
    private fun ComposeUiTest.field() = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(BoxTags.field)))
    /** What is read out for the grey words; Send's picture in them is said by its name. */
    private fun ComposeUiTest.greyWords() = field().fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)?.single()
    private val holdSend = "Message. Hold Send to dictate"
    /** Down, longer than the platform's long press, and up again. */
    private fun ComposeUiTest.hold(tag: String) {
        onNodeWithTag(tag, useUnmergedTree = true).performTouchInput { down(center); advanceEventTime(viewConfiguration.longPressTimeoutMillis + 50); move() }
        mainClock.advanceTimeBy(100); waitForIdle(); onNodeWithTag(tag, useUnmergedTree = true).performTouchInput { up() }; waitForIdle()
    }

    @Test fun `T-16·1 an empty box - Send alone, alive, held it speaks whatever is set, and the grey words say so`() {
        for (does in HoldSend.entries) held(does) { b ->
            until("the grey words") { greyWords() == holdSend }; assertEquals("Message. Hold ↑ to dictate", WordsSpeaking.orSpeak(nebrio.talk.WordsTalkFrame.writeHere, nebrio.talk.WordsTalkFrame.sendPicture)); assertEquals(0, microphones(), "no second key"); onNodeWithTag(BoxTags.send).assertIsEnabled(); shot("hold-empty")
            // A short press sends nothing and says what the key is there for.
            press(BoxTags.send); until("said") { says(WordsSpeaking.pressedEmpty) }; shot("hold-empty-pressed")
            val n = b.s.speeches.size; hold(BoxTags.send); val t = b.s.awaitSpeech(n); assertFalse(has(SpeakTags.panel) || b.screen(Garden).picture.value.box.laterChoices); t.ready()
            until("the bar in Send's place") { has(SpeakTags.panel) && !has(BoxTags.send) }; t.words(1, "Sort them", ""); until("its words") { says("Sort them") }
            press(SpeakTags.stop); t.done("Sort them."); until("to be read through") { b.screen(Garden).picture.value.box.text == "Sort them." && has(BoxTags.send) }
            assertTrue(b.got("message.send").isEmpty()); assertEquals(WordsSpeaking.hold(does), holds()?.label, "with words in it the setting counts")
        }
    }

    @Test fun `T-16·5 a screen reader hears that Send can be held, and does it by name, on an empty box and a full one`() {
        for (does in HoldSend.entries) held(does) { b ->
            until("the grey words") { greyWords() == holdSend }; assertEquals(listOf(nebrio.talk.WordsTalkFrame.iconSend), send().getOrNull(SemanticsProperties.ContentDescription)); assertEquals("Dictate", holds()?.label)
            assertEquals(null, send().getOrNull(SemanticsProperties.Disabled)); assertEquals(null, send().getOrNull(SemanticsProperties.StateDescription))
            val n = b.s.speeches.size; runOnIdle { holds()!!.action!!() }; b.s.awaitSpeech(n).ready(); until("listens") { has(SpeakTags.panel) }; press(SpeakTags.drop); until("dropped") { !has(SpeakTags.panel) }
            typeInto(BoxTags.field, "Please sort"); until("its other name") { holds()?.label == WordsSpeaking.hold(does) }; val m = b.s.speeches.size; runOnIdle { holds()!!.action!!() }
            if (does == HoldSend.SPEAK) b.s.awaitSpeech(m) else until("when") { b.screen(Garden).picture.value.box.laterChoices }
            assertTrue(b.got("message.send").isEmpty())
        }
    }

    @Test fun `T-16·5 on the desktop the mouse button is held, on an empty box and a full one`() {
        for (does in HoldSend.entries) held(does, w = 1000, h = 700, wide = true) { b ->
            fun mouse() { onNodeWithTag(BoxTags.send).performMouseInput { longClick() }; waitForIdle() }
            until("the grey words") { greyWords() == holdSend }; assertEquals(0, microphones()); shot("hold-empty-wide", 1000, 700)
            val n = b.s.speeches.size; mouse(); b.s.awaitSpeech(n).ready(); until("listens") { has(SpeakTags.panel) }; press(SpeakTags.drop); until("dropped") { has(BoxTags.send) }
            typeInto(BoxTags.field, "Please sort"); until("typed") { b.screen(Garden).picture.value.box.text == "Please sort" }; val m = b.s.speeches.size; mouse()
            if (does == HoldSend.SPEAK) { b.s.awaitSpeech(m); assertFalse(b.screen(Garden).picture.value.box.laterChoices) } else { until("when") { b.screen(Garden).picture.value.box.laterChoices }; assertEquals(m, b.s.speeches.size) }
            assertTrue(b.got("message.send").isEmpty())
        }
    }

    @Test fun `T-16·2 where nothing can listen the empty box promises nothing, and holding says why in a line`() {
        for (does in HoldSend.entries) {
            held(does, microphone = Microphone.State.None) { b ->
                until("its own words only") { greyWords() == "Message" }; onNodeWithTag(BoxTags.send).assertIsNotEnabled(); assertEquals(WordsSpeaking.noMicrophone, send().getOrNull(SemanticsProperties.StateDescription)); assertEquals(0, microphones())
                hold(BoxTags.send); until("said") { says(WordsSpeaking.noMicrophone) && has(SpeakTags.says) }; shot("hold-empty-nobody")
                assertTrue(b.s.speeches.isEmpty() && b.got("message.send").isEmpty()); assertFalse(b.screen(Garden).picture.value.box.laterChoices)
            }
            held(does, without = setOf("speech")) { b ->
                until("known") { b.screen(Garden).picture.value.box.speaking?.mic?.why != null && greyWords() == "Message" }; onNodeWithTag(BoxTags.send).assertIsNotEnabled()
                val why = b.screen(Garden).picture.value.box.speaking!!.mic.why!!; hold(BoxTags.send); until("said") { says(why) && has(SpeakTags.says) }
                // With words in it Send is alive as ever, and speaking on says why too.
                typeInto(BoxTags.field, "Please"); until("alive") { enabled(BoxTags.send) }; hold(BoxTags.send)
                until("said, or when") { if (does == HoldSend.SPEAK) says(why) else b.screen(Garden).picture.value.box.laterChoices }; assertTrue(b.got("message.send").isEmpty())
            }
        }
    }

    @Test fun `T-16·1 T-16·3 with words in the box Send held goes on by speaking, and letting go sends nothing`() = held { b ->
        typeInto(BoxTags.field, "Please sort"); until("lit") { send().getOrNull(SemanticsProperties.Selected) == true }; assertEquals(0, microphones()); onNodeWithTag(BoxTags.send).assertIsEnabled(); shot("hold-before")
        assertEquals(WordsSpeaking.hold(HoldSend.SPEAK), onNodeWithTag(BoxTags.send).fetchSemanticsNode().config.getOrNull(SemanticsActions.OnLongClick)?.label)
        val n = b.s.speeches.size; hold(BoxTags.send); val t = b.s.awaitSpeech(n); assertFalse(has(SpeakTags.panel), "nothing is shown before it listens"); t.ready()
        until("the bar in Send's place") { has(SpeakTags.panel) && !has(BoxTags.send) }; t.words(1, "the photos", ""); until("behind the words") { says("Please sort the photos") }; shot("hold-listening")
        press(SpeakTags.stop); t.done("the photos."); until("to be read through") { b.screen(Garden).picture.value.box.text == "Please sort the photos." && has(BoxTags.send) }
        assertTrue(b.got("message.send").isEmpty())
        press(BoxTags.send); until("a short press sends") { b.got("message.send").size == 1 }
    }

    @Test fun `T-16·2 set to later, holding shows when, and never speaks`() = held(HoldSend.SEND_LATER) { b ->
        typeInto(BoxTags.field, "Please sort"); until("Send") { has(BoxTags.send) }; hold(BoxTags.send); until("when") { b.screen(Garden).picture.value.box.laterChoices && says(nebrio.talk.WordsTalkFrame.laterNextRest) }; shot("hold-later")
        assertTrue(b.s.speeches.isEmpty() && b.got("message.send").isEmpty())
    }

    @Test fun `T-16·5 from the keyboard it is Ctrl+Shift+Space, on an empty box and a full one`() {
        for (does in HoldSend.entries) held(does) { b ->
            fun keys() = field().performKeyInput { withKeysDown(listOf(Key.CtrlLeft, Key.ShiftLeft)) { pressKey(Key.Spacebar) } }
            field().requestFocus(); var n = b.s.speeches.size; keys(); b.s.awaitSpeech(n).ready(); until("listens") { has(SpeakTags.panel) }; press(SpeakTags.drop); until("dropped") { !has(SpeakTags.panel) }
            typeInto(BoxTags.field, "Please sort"); until("typed") { b.screen(Garden).picture.value.box.text == "Please sort" }; n = b.s.speeches.size; keys()
            if (does == HoldSend.SPEAK) { b.s.awaitSpeech(n).ready(); until("listens") { has(SpeakTags.panel) } } else until("when") { b.screen(Garden).picture.value.box.laterChoices }
            assertEquals("Please sort", b.screen(Garden).picture.value.box.text)
        }
    }

    private fun side() = PaneState().apply { openDetails(DetailsPart.Side) }
    private fun Bed.side() = screen(Garden).picture.value.box.side

    @Test fun `T-16·5 a side question has a microphone beside Ask - a press listens, the next one ends it, and holding Ask does nothing of its own`() {
        // Whatever holding Send is set to: this key only ever listens.
        for (does in HoldSend.entries) held(does, ui = side()) { b ->
            until("empty") { has(SideTags.field) && b.side().offer.can && has(SpeakTags.mic) && says("By the way…") }; assertFalse(says("Hold Ask to dictate")); shot("side-empty")
            val (mic, ask) = listOf(SpeakTags.mic, SideTags.ask).map { onNodeWithTag(it).fetchSemanticsNode().boundsInRoot }
            assertTrue(kotlin.math.abs(mic.width - mic.height) < 1f && mic.height == ask.height && mic.top == ask.top && kotlin.math.abs(ask.left - mic.right - 8f) < 1f && kotlin.math.abs(ask.right - 348f) < 1f, "the microphone left of Ask, in one row at the right: $mic $ask")
            onNodeWithTag(SideTags.ask).assertIsNotEnabled()
            typeInto(SideTags.field, "Why two"); until("typed") { b.side().field!!.text == "Why two" }
            assertEquals(null, onNodeWithTag(SideTags.ask).fetchSemanticsNode().config.getOrNull(SemanticsActions.OnLongClick))
            val n = b.s.speeches.size; press(SpeakTags.mic); val t = b.s.awaitSpeech(n); t.ready(); t.words(1, "ponds", ""); until("its words in the field") { says("Why two ponds") }; shot("side-listening")
            assertEquals(true, onNodeWithTag(SpeakTags.mic).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Selected)); onNodeWithTag(SideTags.ask).assertIsNotEnabled()
            press(SpeakTags.mic); t.done("ponds."); until("to be read through") { b.side().field!!.text == "Why two ponds." && !b.side().field!!.speaking.speaking }
            assertTrue(b.got("session.side_question").isEmpty(), "nothing is asked before Ask")
            press(SideTags.ask); until("asked") { b.got("session.side_question").size == 1 }
        }
    }

    @Test fun `T-16·2 where nobody can listen a side question has no microphone`() = held(ui = side(), microphone = Microphone.State.None) { b ->
        until("its field") { has(SideTags.field) && b.side().offer.can }; assertFalse(has(SpeakTags.mic)); onNodeWithTag(SideTags.ask).fetchSemanticsNode()
    }

    @Test fun `T-19 the sheet says what is waited for, what doesn't count and why, and an agent's words stay words`() {
        val ui = PaneState()
        held(id = Choirbook, ui = ui, h = 1400) { b ->
            b.s.lives.last().event(Fixtures.obj("session_changed~waits-for-several")); until("the numbers") { b.screen(Choirbook).picture.value.awaited != null }
            b.screen(Choirbook).show(nebrio.talk.SessionPage.Background); ui.openDetails(DetailsPart.Commands)
            until("read") { b.screen(Choirbook).picture.value.awaited?.sections?.isNotEmpty() == true }; shot("waits-for", 360, 1400)
            val rows = b.screen(Choirbook).picture.value.awaited!!.sections.flatMap { it.rows }; for (r in rows) assertTrue(has(PageTags.awaited(r.thingId)), r.kind)
            val counted = rows.firstOrNull { it.choices.isNotEmpty() } ?: return@held
            press(PageTags.awaitedMenu(counted.thingId)); until("the choices") { says(counted.choices.first().label) }; shot("waits-for-menu", 360, 1400)
        }
    }

    @Test fun `TS-126 work outside - the app's words over the claim over the task, and no way to allow what isn't whole`() = held(id = Choirbook) { b ->
        b.s.lives.last().event(Fixtures.obj("session_changed~outside-docker")); until("asked") { says("Everything else here is isolated; this wouldn't be.") }; shot("outside")
        b.s.lives.last().event(Fixtures.obj("session_changed~outside-only-its-beginning")); until("the other") { says("See it at the computer:") }; shot("outside-not-whole")
        assertFalse(says(nebrio.talk.Words.answerLabel(nebrio.model.asks.AnswerKind.AllowOnce)))
    }

    @Test fun `a colour means the same on every meter`() {
        assertEquals(nebrio.talk.MemoryPicture.WARN_AT / 100f, atlas.MeterPoints.High); assertEquals(nebrio.talk.MemoryPicture.STRONG_AT / 100f, atlas.MeterPoints.NearlyGone)
    }

    @Test fun `large text`() = held(w = 320, h = 700, scale = 2f) { b ->
        typeInto(BoxTags.field, "Please sort"); until("Send") { has(BoxTags.send) }; b.screen(Garden).box.hold(); b.s.awaitSpeech(0).ready(); until("listens") { has(SpeakTags.panel) }; shot("hold-320-200", 320, 700)
    }

    @Test fun `where only a restart helps, the refusal has the button for it, and only then`() = runComposeUiTest {
        var asked = 0
        val press = mutableStateOf<nebrio.talk.Press>(nebrio.talk.Press.Failed("It is busy.", restart = false))
        setContent { Themed { nebrio.screens.parts.PressNote(press.value, onRestart = { asked++ }) } }
        val restart = hasText(nebrio.talk.WordsTalkFrame.restart) and hasClickAction()
        assertEquals(0, onAllNodes(restart).fetchSemanticsNodes().size)
        press.value = nebrio.talk.Press.Failed("It is busy.", restart = true); waitForIdle()
        onNode(restart).performTouchInput { down(center); up() }; waitForIdle()
        assertEquals(1, asked)
    }
}
