package nebrio.screens.talk


import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.withKeyDown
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

/**
 * The keyboard and the screen reader, tried rather than reasoned: the order focus goes in, into a sheet
 * and back to where it was, and news said once, on the chat, the sheet for a new session and an ask.
 */
@OptIn(ExperimentalTestApi::class)
class KeysTest {
    private fun ComposeUiTest.focused(): SemanticsNode? = onAllNodes(isFocused()).fetchSemanticsNodes().firstOrNull()
    private fun label(n: SemanticsNode?): String = n?.let {
        (it.config.getOrNull(SemanticsProperties.TestTag)?.let { t -> "[$t] " } ?: "") + (it.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()
            ?: it.config.getOrNull(SemanticsProperties.Text)?.joinToString { t -> t.text }
            ?: it.config.getOrNull(SemanticsProperties.EditableText)?.text
            ?: it.config.getOrNull(SemanticsActions.OnClick)?.label).orEmpty()
    }.orEmpty()
    private fun ComposeUiTest.tab() { onRoot().performKeyInput { pressKey(Key.Tab) }; waitForIdle() }
    private fun ComposeUiTest.press(k: Key) { onRoot().performKeyInput { pressKey(k) }; waitForIdle() }
    /** Tab from the start through everything, the labels in the order focus took them (until it comes round again). */
    private fun ComposeUiTest.walk(max: Int = 80): List<String> {
        val seen = mutableListOf<String>()
        val ids = mutableListOf<Int>()
        repeat(max) {
            tab()
            val f = focused() ?: return@repeat
            // Round again, or held at the end (the look's sheets stop focus at their ends).
            if (ids.isNotEmpty() && (f.id == ids.first() || f.id == ids.last())) return seen
            ids += f.id; seen += label(f)
        }
        return seen
    }
    private fun List<String>.at(what: String): Int = indexOfFirst { it.contains(what) }.also { assertTrue(it >= 0, "'$what' never took focus in: $this") }
    private fun inside(n: SemanticsNode?, pane: String): Boolean {
        var p = n
        while (p != null) { if (p.config.getOrNull(SemanticsProperties.PaneTitle) == pane) return true; p = p.parent }
        return false
    }
    private fun liveNodes(t: ComposeUiTest): List<SemanticsNode> =
        t.onRoot(useUnmergedTree = true).fetchSemanticsNode().all().filter { it.config.getOrNull(SemanticsProperties.LiveRegion) != null }
    private fun said(n: SemanticsNode): String = (n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() +
        n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text }).joinToString(" ") +
        n.children.joinToString(" ") { said(it) }

    @Test fun focusGoesThroughTheChatInReadingOrder() = Bed().use { b ->
        b.ready(Choirbook)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier) }) {
            until("ask") { b.screen(Choirbook).picture.value.asks.cards.isNotEmpty() }
            Thread.sleep(300); waitForIdle()
            val order = walk()
            val h = b.screen(Choirbook).picture.value.header
            val steps = listOf("Back", h.spoken, WordsTalkFrame.iconTerminal, WordsTalkFrame.aboutSession, "Deny", WordsTalkFrame.always, "Approve", WordsTalkFrame.more, WordsTalkFrame.writeHere)
            // The key for files is called with one short word, which stands within others' sentences too.
            val at = steps.map { if (it == WordsTalkFrame.more) order.indexOf(it) else order.at(it) }
            assertEquals(at.sorted(), at, "focus order $order")
        }
    }

    @Test fun focusGoesIntoTheDetailsAndBackToTheKeyThatOpenedThem() = Bed(edit = ::noAsks).use { b ->
        b.ready(Reports)
        val ui = PaneState()
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Reports), Modifier, ui) }) {
            until("rows") { b.screen(Reports).picture.value.chat.rows.isNotEmpty() }
            onNode(hasContentDescription(WordsTalkFrame.aboutSession)).performSemanticsAction(SemanticsActions.RequestFocus)
            press(Key.Enter)
            until("open") { ui.details }
            until("focus inside") { inside(focused(), WordsTalkFrame.aboutSession) }
            repeat(6) { tab(); assertTrue(inside(focused(), WordsTalkFrame.aboutSession), "focus left the sheet: ${label(focused())}") }
            press(Key.Escape)
            until("closed") { !ui.details }
            until("focus back on the key") { label(focused()).endsWith(WordsTalkFrame.aboutSession) }
        }
    }

    @Test fun focusGoesIntoAnAsksSheetAndBack() = Bed().use { b ->
        b.ready(Choirbook)
        val ui = PaneState()
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier, ui) }) {
            until("ask") { b.screen(Choirbook).picture.value.asks.cards.isNotEmpty() }
            Thread.sleep(300); waitForIdle()
            onNodeWithText(WordsTalkFrame.alwaysKey).performSemanticsAction(SemanticsActions.RequestFocus)
            press(Key.Enter)
            until("open") { ui.alwaysFor != null }
            until("focus inside") { inside(focused(), WordsTalkFrame.allowAlwaysTitle) }
            press(Key.Escape)
            until("closed") { ui.alwaysFor == null }
            // The key says the server's words for it ("Allow from now on. …").
            val alwaysSays = b.screen(Choirbook).picture.value.asks.cards.first().buttons.first { it.kind == nebrio.model.asks.AnswerKind.AllowAlways }.label
            until("focus back on Always") { label(focused()).startsWith(alwaysSays) }
        }
    }

    @Test fun theNewSessionSheetTakesFocusAndGoesInOrder() = Bed(edit = ::noAsks).use { b ->
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        nebrio.testing.eventually("ready") { b.app.talk.sheet.picture.value?.let { it.start.can && it.models != null } == true }
        onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            until("focus inside") { inside(focused(), WordsTalkFrame.sheetNewSession) }
            // Focus starts in the task (the text field inside the tagged input; it says what it is for),
            // and Tab goes on from there to the sheet's end.
            val task = WordsTalkFrame.task
            val start = label(focused())
            assertTrue(start.contains(task), "focus starts on $start")
            // The folder stands above the task: one step back, and one forward again.
            onRoot().performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }; waitForIdle()
            assertTrue(label(focused()).contains(StartTags.folder), "before the task: ${label(focused())}")
            tab()
            val order = listOf(start) + walk()
            val p = b.app.talk.sheet.picture.value!!
            val steps = listOf(task, StartTags.model, StartTags.effort, StartTags.caution, StartTags.provider, StartTags.attach, StartTags.later, StartTags.start)
            val at = steps.map { order.at(it) }
            assertEquals(at.sorted(), at, "focus order $order (sheet ${p.folder})")
            for (l in order) assertTrue(l.isNotBlank(), "something focusable says nothing: $order")
        }
    }

    @Test fun newsOnTheChatIsSaidOnceAndNotEveryTick() = Bed(edit = ::noAsks).use { b ->
        b.ready(Spokes)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Spokes), Modifier) }) {
            until("under_way") { b.screen(Spokes).picture.value.work.working }
            Thread.sleep(300); waitForIdle()
            val live = liveNodes(this)
            assertEquals(1, live.size, "live regions: ${live.map { said(it) }}")
            val before = said(live.single())
            assertTrue(before.isNotBlank())
            repeat(3) { b.w.clock.advanceBy(1_000); Thread.sleep(150); waitForIdle() }
            assertTrue(b.screen(Spokes).picture.value.work.spoken != "", "the picture still says")
            assertEquals(before, said(liveNodes(this).single()), "the news changed with the clock")
        }
    }

    @Test fun anAskIsSaidOnceAndSoIsWhatBecameOfItsAnswer() = Bed().use { b ->
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        b.s.policy = { r -> if (r.s("type") == "ask.answer" && first.getAndSet(false)) FakeServer.Policy.Refuse(Fixtures.obj("ask.answer.answer~gone").o("refused")) else FakeServer.Policy.Answer }
        b.ready(Choirbook)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier) }) {
            until("ask") { b.screen(Choirbook).picture.value.asks.cards.isNotEmpty() }
            Thread.sleep(300); waitForIdle()
            val card = b.screen(Choirbook).picture.value.asks.cards.first()
            assertEquals(1, liveNodes(this).count { said(it).contains(card.title) }, "the ask said ${liveNodes(this).map { said(it) }}")
            onAllNodesWithText("Approve", useUnmergedTree = true)[0].performClick()
            until("refused") { b.screen(Choirbook).picture.value.asks.cards.any { it.press is nebrio.talk.Press.Failed } }
            waitForIdle()
            val says = (b.screen(Choirbook).picture.value.asks.cards.first { it.press is nebrio.talk.Press.Failed }.press as nebrio.talk.Press.Failed).says
            assertEquals(1, liveNodes(this).count { said(it).contains(says) }, "the refusal said ${liveNodes(this).map { said(it) }}")
        }
    }

    @Test fun aFailedStartIsSaidOnce() = Bed(edit = ::noAsks).use { b ->
        b.s.policy = { r -> if (r.s("type") == "session.start") FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~folder-gone").o("refused")) else FakeServer.Policy.Answer }
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        nebrio.testing.eventually("ready") { b.app.talk.sheet.picture.value?.start?.can == true }
        onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            onNodeWithTag(StartTags.start).performClick()
            until("failed") { b.app.talk.sheet.picture.value?.failed != null }
            waitForIdle()
            val failed = b.app.talk.sheet.picture.value!!.failed!!
            assertEquals(1, liveNodes(this).count { said(it).contains(failed) }, "said ${liveNodes(this).map { said(it) }}")
        }
    }
}
