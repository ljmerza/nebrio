package nebrio.screens.talk


import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.model.common.SessionId
import nebrio.screens.all
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Test

/** What a press on a session's screens does, through the real core to the made-up server. */
@OptIn(ExperimentalTestApi::class)
class BehaviourTest {
    private fun session(b: Bed, id: String, ui: PaneState = PaneState(), block: ComposeUiTest.() -> Unit) {
        b.ready(id)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(id), Modifier, ui) }) {
            until("rows") { b.screen(id).picture.value.chat.rows.isNotEmpty() }
            block()
        }
    }

    @Test fun allowSendsTheAnswer() = Bed().use { b ->
        session(b, Choirbook) {
            onAllNodesWithText("Approve", useUnmergedTree = true)[0].performClick()
            until("answered") { b.got("ask.answer").isNotEmpty() }
            assertEquals("asked-7b", b.got("ask.answer").first().s("askId"))
        }
    }

    @Test fun theNameOpensTheChoicesRenameFirst() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            onNodeWithTag(SessionTags.name).performClick()
            until("choices") { ui.choices && b.app.home.home.picture.value.menu != null }
            val items = b.app.home.home.picture.value.menu!!.items
            assertTrue(items.isNotEmpty())
            onNodeWithText(items.first().label).assertExists()
        }
    }

    @Test fun theBandOpensWhatItSays() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            onNodeWithTag(SessionTags.band).performClick()
            until("details") { ui.details }
            onNodeWithText(WordsTalkFrame.used).assertExists()
        }
    }

    @Test fun writingAndSending() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(BoxTags.field))).performTextInput("Shorter please")
            until("typed") { b.screen(Reports).picture.value.box.text == "Shorter please" }
            onNodeWithTag(BoxTags.send).performClick()
            until("sent") { b.got("message.send").isNotEmpty() }
            assertEquals("Shorter please", b.got("message.send").first().s("text"))
        }
    }

    @Test fun readingStaysPutAndTheNewestIsOneTapAway() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            until("at the end") { b.screen(Reports).picture.value.chat.atEnd }
            // Opening doesn't count as reading: it stays at the end, with no way "to the newest" shown.
            Thread.sleep(400); waitForIdle()
            assertTrue(b.screen(Reports).picture.value.chat.atEnd)
            onNodeWithTag(ChatTags.jump).assertDoesNotExist()
            onNodeWithTag(ChatTags.list).performTouchInput { swipeDown() }
            until("reading") { !b.screen(Reports).picture.value.chat.atEnd }
            onNodeWithTag(ChatTags.jump).performClick()
            until("back at the end") { b.screen(Reports).picture.value.chat.atEnd }
        }
    }

    @Test fun startingASessionWithTrust() = Bed(edit = ::noAsks).use { b ->
        b.s.policy = { r -> if (r.s("type") == "session.start" && r.members["trust"] == null) FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-trust").o("refused")) else FakeServer.Policy.Answer }
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("can start") { b.app.talk.sheet.picture.value?.start?.can == true }
            onNodeWithTag(StartTags.start).performScrollTo()
            onNodeWithTag(StartTags.start).performClick()
            until("trust asked") { b.app.talk.sheet.picture.value?.trust != null }
            val yes = b.app.talk.sheet.picture.value!!.trust!!.yes
            onNodeWithText(yes).performClick()
            until("sent with trust") { b.got("session.start").any { it.members["trust"] != null } }
        }
    }

    /** Every pressable thing says what it is (a screen reader reads it) and can take the keyboard's focus. */
    @Test fun readableAndReachable() = Bed().use { b ->
        session(b, Choirbook) {
            val nodes = onRoot().fetchSemanticsNode().all().filter { it.config.getOrNull(SemanticsActions.OnClick) != null }
            assertTrue(nodes.size > 5)
            val silent = nodes.filter { n ->
                n.config.getOrNull(SemanticsProperties.ContentDescription).isNullOrEmpty() && n.config.getOrNull(SemanticsProperties.Text).isNullOrEmpty() &&
                    n.config.getOrNull(SemanticsActions.OnClick)?.label == null
            }
            assertTrue(silent.isEmpty(), "pressable with nothing to say: " + silent.map { it.boundsInRoot })
            // With nothing in the box there is nothing to send: that key alone is off here, and what is off takes no focus.
            val off = nodes.filter { SemanticsProperties.Disabled in it.config }
            assertEquals(listOf(BoxTags.send), off.map { it.config.getOrNull(SemanticsProperties.TestTag) })
            val unreachable = (nodes - off.toSet()).filter { it.config.getOrNull(SemanticsActions.RequestFocus) == null }
            assertTrue(unreachable.isEmpty(), "not reachable by keyboard: " + unreachable.map { it.config.getOrNull(SemanticsProperties.Text) ?: it.config.getOrNull(SemanticsProperties.ContentDescription) })
        }
    }
}
