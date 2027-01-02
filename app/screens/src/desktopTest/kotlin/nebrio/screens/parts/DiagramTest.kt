package nebrio.screens.parts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.AnnotatedString
import java.util.concurrent.atomic.AtomicLong
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.diagram.DiagramBounds
import nebrio.diagram.WordsDiagram
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.talk.Bed
import nebrio.screens.talk.ChatTags
import nebrio.screens.talk.Choirbook
import nebrio.screens.talk.PaneState
import nebrio.screens.talk.SideTags
import nebrio.screens.talk.Spokes
import nebrio.screens.talk.Tariffs
import nebrio.screens.talk.awake
import nebrio.screens.talk.noAsks
import nebrio.screens.talk.onScreen
import nebrio.screens.talk.phone
import nebrio.screens.talk.until
import nebrio.talk.Block
import nebrio.talk.WordsTalkFrame
import nebrio.testing.DiagramSamples
import nebrio.testing.a
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** What a person does with a diagram in a reply, and where else one is shown whole (DESIGN §10.28). */
@OptIn(ExperimentalTestApi::class)
class DiagramTest {
    private val source = "flowchart TD\nA[Tide] --> B[Curve]"
    private val said = "Diagram, flow chart. Tide leads to Curve."
    private fun ComposeUiTest.drawn() = onAllNodesWithTag(DiagramTags.picture).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.has(text: String) = onAllNodesWithText(text, substring = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.onPage() = onAllNodesWithTag(DiagramTags.page).fetchSemanticsNodes().isNotEmpty()
    private fun alone(source: String, copied: MutableList<String> = ArrayList(), links: MutableList<String> = ArrayList(), work: DiagramWork = DiagramWork(), w: Int = 360, type: Float = 1f, block: ComposeUiTest.() -> Unit) =
        onScreen(w, 700, fontScale = type, content = { CompositionLocalProvider(LocalDiagrams provides work) { Box(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) { Blocks(listOf(Block.Diagram(source, true)), MdActions({ links += it }, null, { copied += it })) } } }, block = block)

    @Test fun `it is letters while it is written and drawn once its fence is closed`() {
        var b by mutableStateOf(Block.Diagram("flowchart TD\nA[Tide]", false))
        onScreen(content = { Blocks(listOf(b), MdActions({}, null, {})) }) {
            assertTrue(has("A[Tide]")); assertTrue(has(WordsTalkFrame.writing)); assertFalse(drawn())
            b = Block.Diagram(source, false); waitForIdle(); assertFalse(drawn(), "the fence is still open")
            b = Block.Diagram(source, true); until("drawn") { drawn() }; assertFalse(has("A[Tide]"))
            onNodeWithContentDescription(said).assertExists()
        }
    }

    @Test fun `a tap opens it large, as its text and back, copied, and Escape and the back key close it`() { val copied = ArrayList<String>()
        alone(source, copied) {
            until("drawn") { drawn() }
            onNodeWithTag(DiagramTags.picture).performClick(); until("large") { onPage() }
            onNodeWithText(WordsDiagram.asText).performClick(); waitForIdle(); assertTrue(has("A[Tide] --> B[Curve]"))
            onNodeWithText(WordsTalkFrame.menuCopy).performClick(); waitForIdle(); assertEquals(listOf(source), copied)
            onNodeWithText(WordsDiagram.asDiagram).performClick(); waitForIdle(); assertFalse(has("A[Tide] --> B[Curve]"))
            onNodeWithContentDescription(WordsDiagram.nearer).performClick(); onNodeWithContentDescription(WordsDiagram.whole).performClick(); waitForIdle()
            onNodeWithContentDescription("Back").performClick(); until("closed") { !onPage() }
            onNodeWithTag(DiagramTags.picture).performSemanticsAction(SemanticsActions.RequestFocus)
            onNodeWithTag(DiagramTags.picture).performKeyInput { pressKey(Key.Enter) }; until("large by a key") { onPage() }
            onNode(hasAnyAncestor(hasTestTag(DiagramTags.page)) and hasContentDescription(said)).performKeyInput { pressKey(Key.Escape) }; until("closed by a key") { !onPage() }
            onNodeWithContentDescription(WordsDiagram.copy).performClick(); waitForIdle(); assertEquals(listOf(source, source), copied)
        } }

    @Test fun `one that can't be drawn is its text, says so, and still opens large and is copied`() { val copied = ArrayList<String>()
        for (s in listOf("sankey-beta\nTide,Curve,3", "flowchart TD\nA[Tide --> B", "flowchart TD\nA --> B\n%%" + "x".repeat(DiagramBounds.CHARACTERS))) alone(s, copied.also { it.clear() }) {
            until("said") { has(WordsDiagram.shownAsText) }; assertFalse(drawn())
            onNodeWithContentDescription(WordsDiagram.large).performScrollTo().performClick(); until("large") { onPage() }
            onNodeWithText(WordsDiagram.asText).assertDoesNotExist()
            onNodeWithText(WordsTalkFrame.menuCopy).performClick(); waitForIdle(); assertEquals(listOf(s), copied)
        } }

    @Test fun `past two seconds it is its text, by the clock alone, and one that waited for its turn is not late`() {
        val slow = AtomicLong(); alone(DiagramSamples.large, work = DiagramWork(now = { slow.addAndGet(DiagramBounds.DRAWING / 3) })) { until("said") { has(WordsDiagram.shownAsText) }; assertFalse(drawn()) }
        alone(DiagramSamples.large, work = DiagramWork(now = { 0 })) { until("drawn") { drawn() } }
    }

    @Test fun `TS-125 VS-28 links and actions in a diagram do nothing, wherever it is pressed, in the text and large`() {
        for ((name, s) in DiagramSamples.tricks) { val links = ArrayList<String>()
            alone(s, links = links) {
                until("drawn: $name") { drawn() }
                onNodeWithTag(DiagramTags.picture).performClick(); until("large") { onPage() }
                val page = onNodeWithTag(DiagramTags.page).fetchSemanticsNode().size
                for (x in 1..5) for (y in 1..5) onNodeWithTag(DiagramTags.page).performTouchInput { down(Offset(page.width * x / 6f, page.height * y / 6f)); up() }
                waitForIdle(); assertEquals(emptyList<String>(), links, name); assertTrue(onPage(), name)
            } }
    }

    @Test fun `with the largest type on the narrowest phone all of its keys are there`() = alone(source, w = 320, type = 2f) {
        until("drawn") { drawn() }; onNodeWithTag(DiagramTags.picture).performClick(); until("large") { onPage() }
        for (n in listOf(onNodeWithText(WordsDiagram.asText), onNodeWithText(WordsTalkFrame.menuCopy), onNodeWithContentDescription(WordsDiagram.nearer), onNodeWithContentDescription("Back"))) {
            val r = n.fetchSemanticsNode().boundsInRoot; assertTrue(r.left >= 0 && r.right <= 320 && r.top >= 0 && r.bottom <= 700 && r.width > 0, "$r") }
    }

    // ---- through the real core

    private fun pane(b: Bed, id: String, ui: PaneState = PaneState(), block: ComposeUiTest.() -> Unit) { b.ready(id)
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(id), Modifier, ui) }) { until("rows") { b.screen(id).picture.value.chat.rows.isNotEmpty() }; block() } }
    private fun ComposeUiTest.copiesFrom(b: Bed) { onAllNodesWithContentDescription(WordsDiagram.copy, useUnmergedTree = true).onFirst().performSemanticsAction(SemanticsActions.OnClick); until("copied") { b.w.parts.clipboard.copied.lastOrNull() == source } }

    @Test fun `in a reply it is drawn when the reply ends it, copied, and a finger that rests on it opens the message's menu`() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        pane(b, Choirbook, ui) {
            fun write(revision: Long, text: String, writing: Boolean) = b.s.lives.last().event("chat_update") { it["epoch"] = jstr("ep-5"); it["revision"] = nebrio.testing.jnum(revision); it["appends"] = JsonArray(arrayListOf()); it["removed"] = JsonArray(arrayListOf())
                val e = it.a("upserts").items.single() as JsonObject; e["markdown"] = jstr(text); e["writing"] = nebrio.testing.jbool(writing) }
            write(2, "So:\n\n```mermaid\nflowchart TD\nA[Tide]", true)
            // The words go through the core, on its own threads, before the list has them.
            until("its words") { runCatching { onNodeWithTag(ChatTags.list).performScrollToNode(hasText("A[Tide]", substring = true)) }.isSuccess }; assertFalse(drawn())
            write(3, "So:\n\n```mermaid\n$source\n```", false); until("drawn") { drawn() }
            onNodeWithTag(ChatTags.list).performScrollToNode(hasTestTag(DiagramTags.picture)); copiesFrom(b)
            onNodeWithTag(DiagramTags.picture).performTouchInput { longClick() }; until("the menu") { ui.menuFor != null }; assertFalse(onPage())
        }
    }

    @Test fun `in a plan it is drawn and copied`() = Bed(edit = { snap -> snap.a("sessions").items.forEach { s -> (s as JsonObject).a("asks").items.forEach { a -> (a as JsonObject).let { if (it.s("kind") == "plan") it["markdown"] = jstr("## Plan\n\n```mermaid\n$source\n```") } } } }).use { b ->
        pane(b, Tariffs) { until("drawn") { drawn() }; copiesFrom(b) }
    }

    @Test fun `in the answer to a side question it is drawn and copied`() = Bed(edit = ::noAsks).use { b ->
        pane(b, Spokes) {
            onNodeWithContentDescription(WordsTalkFrame.more).performClick(); onNodeWithText(WordsTalkFrame.sheetAskAside).performClick()
            until("its field") { onAllNodesWithTag(SideTags.field).fetchSemanticsNodes().isNotEmpty() }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(SideTags.field))).let { n -> n.performSemanticsAction(SemanticsActions.SetText) { it(AnnotatedString("how do they go?")) } }
            awake(hasText(WordsTalkFrame.sideAsk), "Ask"); onNodeWithText(WordsTalkFrame.sideAsk).performClick(); until("asked") { b.got("session.side_question").isNotEmpty() }
            b.s.lives.forEach { l -> l.event("side_answer") { e -> e["questionId"] = jstr(b.got("session.side_question").single().s("questionId")!!); e["text"] = jstr("```mermaid\n$source\n```") } }
            until("drawn") { drawn() }; copiesFrom(b)
        }
    }
}
