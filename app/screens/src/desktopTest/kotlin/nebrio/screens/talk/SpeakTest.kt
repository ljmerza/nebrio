package nebrio.screens.talk

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.Take
import nebrio.model.wire.JsonObject
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import nebrio.speaking.WordsSpeaking
import nebrio.testing.FakeSpeech
import nebrio.testing.jarr
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** Speaking instead of typing, held on the session's own screen: a made-up microphone, a made-up listener of the phone's and the made-up server's. */
@OptIn(ExperimentalTestApi::class)
class SpeakTest : Shots() {
    private fun spoken(choice: SpeechChoice? = SpeechChoice.SessionServer, phone: Boolean = true, speech: Boolean = true, microphone: Microphone.State = Microphone.State.Granted, w: Int = 360, h: Int = 800, scale: Float = 1f,
                       block: ComposeUiTest.(Bed) -> Unit) =
        isolatedBed(without = if (speech) emptySet() else setOf("speech"), edit = { snap -> if (!speech) snap.members.remove("speech"); (snap.members["speech"] as? JsonObject)?.let { it["languages"] = jarr() } }).use { b ->
            b.w.parts.microphone.state.value = microphone
            if (phone) { b.w.parts.listener.offline = PhoneListener.Can.Yes; b.w.parts.listener.online = PhoneListener.Can.Yes }
            b.app.home.store.update { it.copy(speech = SpeechPrefs(choice)) }
            screen(b, Garden, w, h, scale) { block(b) }
        }
    /** Holds the key that sends, [on] a box with nothing in it. */
    private fun ComposeUiTest.speak(b: Bed, server: Boolean = true, on: String = BoxTags.send): FakeSpeech? {
        val n = b.s.speeches.size; until("alive though empty") { has(on) && enabled(on) }
        onNodeWithTag(on).performTouchInput { longClick() }; waitForIdle()
        return if (server) b.s.awaitSpeech(n) else null
    }
    private fun Bed.text() = screen(Garden).picture.value.box.text
    private fun Bed.take() = app.talk.speaking.on(screen(Garden).box.spokenBox).take

    @Test fun `the first time it asks once who listens and says where the sound goes`() = spoken(choice = null) { b ->
        speak(b, server = false); until("asked") { has(SpeakTags.way(SpeechChoice.SessionServer)) }; shot("speak-first-press")
        for (c in SpeechChoice.entries) assertTrue(says(WordsSpeaking.goes(c)), c.name)
        assertFalse(b.w.parts.microphone.listening); assertTrue(b.w.parts.listener.takes.isEmpty(), "nothing is listened to before the choice")
        press(SpeakTags.way(SpeechChoice.PhoneOffline)); until("listening") { b.w.parts.listener.takes.size == 1 }; val t = b.w.parts.listener.takes.single(); assertTrue(t.offline)
        t.words("and then"); until("words") { says("and then") }; shot("speak-own")
        press(SpeakTags.stop); until("told") { t.stopped }; t.done("and then the pears"); until("in the box") { b.text() == "and then the pears" }; assertFalse(has(SpeakTags.panel))
        assertTrue(b.got("message.send").isEmpty(), "nothing is sent by itself")
    }

    @Test fun `words change and settle in the box, and the finished text takes their place once`() = spoken { b ->
        val t = speak(b)!!; b.w.parts.microphone.say(ByteArray(3_200)); t.ready(); t.words(1, "", "look"); until("first words") { says("look") }
        t.words(2, "Look at the apple trees first", "and then the pairs"); until("heard") { says("Look at the apple trees first and then the pairs") }; assertEquals("", b.text(), "the box keeps what was there until it is finished"); shot("speak-words")
        press(SpeakTags.stop); until("finishing") { b.take()?.state == Take.State.Finishing && says(WordsSpeaking.finishing) }; shot("speak-finishing")
        t.done("Look at the apple trees first, and then the pears."); until("in the box") { b.text() == "Look at the apple trees first, and then the pears." }; until("over") { !has(SpeakTags.panel) }
        assertTrue(b.got("message.send").isEmpty(), "nothing is sent by itself")
    }

    @Test fun `an edit while it is heard is the person's`() = spoken { b ->
        val t = speak(b)!!; t.ready(); t.words(1, "Look at the apple trees", ""); until("words") { says("Look at the apple trees") }
        typeInto(BoxTags.field, "Look at the plums"); until("theirs") { b.text() == "Look at the plums" }; t.done("Look at the apple trees."); Thread.sleep(300); waitForIdle(); assertEquals("Look at the plums", b.text())
    }

    @Test fun `thrown away, nothing stays and the server is told to drop it`() = spoken { b ->
        val t = speak(b)!!; t.ready(); t.words(1, "Look at the apple trees", ""); until("words") { says("Look at the apple trees") }
        press(SpeakTags.drop); until("gone") { !has(SpeakTags.panel) }; assertEquals("", b.text())
        until("dropped") { t.frames.any { it.s("type") == "speech.stop" && "false" in it.members["keep"].toString().lowercase() } || !t.open }
    }

    @Test fun `a server that fails hands over to the phone, and no word is lost`() = spoken { b ->
        val t = speak(b)!!; t.ready(); t.words(1, "Look at the apple trees", ""); until("words") { says("Look at the apple trees") }; t.failed("listener_stopped")
        until("the phone's own") { b.w.parts.listener.takes.size == 1 }; val own = b.w.parts.listener.takes.single(); assertTrue(own.offline, "without the internet where it can")
        own.words("and then the pears"); until("both") { says("Look at the apple trees and then the pears") }; assertTrue(says(WordsSpeaking.listens(SpeechChoice.PhoneOffline, ""))); shot("speak-handed-over")
        press(SpeakTags.stop); own.done("and then the pears"); until("in the box") { b.text() == "Look at the apple trees and then the pears" }
    }

    @Test fun `nobody goes on, and it says so and keeps the words`() = spoken(phone = false) { b ->
        val t = speak(b)!!; t.ready(); t.words(1, "Look at the apple trees", ""); until("words") { says("Look at the apple trees") }; t.failed("listener_stopped")
        until("kept") { b.text() == "Look at the apple trees" }; until("said") { has(SpeakTags.says) }; shot("speak-stopped")
    }

    @Test fun `a microphone that is refused is said with where to allow it, and the box works as before`() = spoken(microphone = Microphone.State.Unasked) { b ->
        b.w.parts.microphone.allows = false
        speak(b, server = false); until("said") { says(WordsSpeaking.microphoneRefused) }; shot("speak-refused"); assertTrue(b.s.speeches.isEmpty())
        typeInto(BoxTags.field, "typed"); until("typed") { b.text() == "typed" }
    }

    @Test fun `without a microphone Send on an empty box is dim and says why`() = spoken(microphone = Microphone.State.None) { b ->
        Thread.sleep(200); waitForIdle()
        val why = b.app.talk.speaking.on(b.screen(Garden).box.spokenBox).mic; assertFalse(why.can)
        assertFalse(enabled(BoxTags.send)); assertEquals(WordsSpeaking.noMicrophone, onNodeWithTag(BoxTags.send).fetchSemanticsNode().config.getOrNull(SemanticsProperties.StateDescription), "said to a screen reader on the dead key")
    }

    @Test fun `who listens can be looked at and changed while it listens, and the computer stays to be chosen where this one can't`() = spoken(choice = SpeechChoice.PhoneListener, speech = false) { b ->
        speak(b, server = false); until("listens") { b.w.parts.listener.takes.size == 1 }
        press(SpeakTags.who); until("the choice") { has(SpeakTags.way(SpeechChoice.PhoneListener)) }; assertTrue(enabled(SpeakTags.way(SpeechChoice.SessionServer)), "it is chosen for every computer, not for this one"); shot("speak-who-cant-listen")
        press(SpeakTags.way(SpeechChoice.PhoneOffline)); until("kept") { b.app.home.store.value.speech.choice == SpeechChoice.PhoneOffline }
        assertTrue(b.got("speech.pass").isEmpty())
    }

    @Test fun `spoken into the form for a new session`() = spoken { b ->
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "", emptyList()); until("sheet") { has(StartTags.start) && says(WordsSpeaking.holdTo(nebrio.talk.WordsTalkFrame.start)) }; shot("speak-start-empty")
        val t = speak(b, on = StartTags.start)!!; t.ready(); t.words(1, "Look at the apple trees", ""); until("words") { says("Look at the apple trees") }; waitForIdle(); shot("speak-start-sheet")
        press(SpeakTags.stop); t.done("Look at the apple trees."); until("in the task") { b.app.talk.sheet.picture.value?.text == "Look at the apple trees." }
    }

    @Test fun `large text`() = spoken(choice = SpeechChoice.PhoneOffline, w = 320, h = 700, scale = 2f) { b ->
        speak(b, server = false); until("begun") { b.w.parts.listener.takes.size == 1 }; b.w.parts.listener.takes.single().words("and then the pears"); until("words") { says("and then the pears") }; shot("speak-320-200", 320, 700)
    }
}
