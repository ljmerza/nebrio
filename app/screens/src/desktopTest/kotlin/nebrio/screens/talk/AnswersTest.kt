package nebrio.screens.talk

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.parts.PlainSurroundings
import nebrio.talk.WordsTalkFrame
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** What an agent asks and how it is answered: where the yes and the no stand, and allowing several at once. */
@OptIn(ExperimentalTestApi::class)
class AnswersTest : Shots() {
    private fun ComposeUiTest.keyOf(text: String) = onAllNodes(hasText(text) and hasClickAction(), useUnmergedTree = false).fetchSemanticsNodes().first().boundsInRoot
    private fun ComposeUiTest.wordsOf(text: String) = onAllNodes(hasText(text, substring = true), useUnmergedTree = true).fetchSemanticsNodes().first().boundsInRoot
    private fun label(b: Bed, id: String, k: nebrio.model.asks.AnswerKind) = b.screen(id).picture.value.asks.cards.first().buttons.first { it.kind == k }.label
    private fun shown(b: Bed, id: String) = b.screen(id).picture.value.asks.cards

    @Test fun `the no and the yes stand side by side under the text they are about, whatever is asked`() {
        val asked = listOf(
            Triple(Choirbook, nebrio.model.asks.AnswerKind.AllowOnce to nebrio.model.asks.AnswerKind.Refuse, "npm run release"),
            Triple(Tariffs, nebrio.model.asks.AnswerKind.PlanIsGood to nebrio.model.asks.AnswerKind.PlanOn, "Compare last winter"),
            Triple(Ferry, nebrio.model.asks.AnswerKind.Answer to nebrio.model.asks.AnswerKind.Decline, "Which timetable source should I use?"))
        for ((id, kinds, text) in asked) for ((w, h, scale) in listOf(Triple(360, 800, 1f), Triple(320, 900, 2f), Triple(1100, 800, 1f))) Bed().use { b ->
            screen(b, id, w, h, scale) {
                until("asked") { shown(b, id).isNotEmpty() }
                val yes = label(b, id, kinds.first); val no = label(b, id, kinds.second)
                onAllNodes(hasText(no) and hasClickAction())[0].performScrollTo(); waitForIdle()
                val (y, n) = keyOf(yes) to keyOf(no)
                // Only where the words truly don't fit does the yes stand over the no.
                if (scale == 1f) assertTrue(n.right + atlas.Metrics.answersApart.value <= y.left + 1f && kotlin.math.abs(n.center.y - y.center.y) < 1f && y.height == n.height && y.height <= 50f && kotlin.math.abs(y.width - n.width) <= 1f, "$id at $w: the no $n beside the yes $y")
                else assertTrue(n.right < y.left || y.bottom <= n.top, "$id at $w: the no $n and the yes $y apart"); if (scale == 1f) assertTrue(wordsOf(text).bottom <= y.top, "under its text")
                shot("answers-${id.takeLast(5)}-$w", w, h)
            }
        }
    }

    @Test fun `always stands between the no and the yes, in the session and with several at once, and opens what it reaches before it does anything`() {
        for ((w, h, scale) in listOf(Triple(360, 800, 1f), Triple(320, 800, 1f), Triple(1100, 800, 1f), Triple(360, 1600, 2f))) Bed().use { b ->
            val ui = PaneState()
            screen(b, Choirbook, w, h, scale, ui = ui) {
                until("asked") { shown(b, Choirbook).isNotEmpty() }
                for (all in listOf(false, true)) {
                    if (all) { ui.everyAsk = true; waitForIdle() }
                    // While the sheet is open what is under it can't be found; the first card is the same ask in both.
                    fun key(text: String) = onAllNodes(hasText(text) and hasClickAction())[0]
                    key(WordsTalkFrame.alwaysKey).performScrollTo(); waitForIdle()
                    val (n, a, y) = listOf(nebrio.home.WordsHome.refuse, WordsTalkFrame.alwaysKey, nebrio.home.WordsHome.allow).map { key(it).fetchSemanticsNode().boundsInRoot }
                    val apart = atlas.Metrics.answersApart.value
                    if (scale == 1f) assertTrue(n.right + apart <= a.left + 1f && a.right + apart <= y.left + 1f && n.top == a.top && a.top == y.top && n.height == a.height && a.height == y.height && n.height in 48f..50f && kotlin.math.abs(y.width - a.width) <= 1f && kotlin.math.abs(y.width - n.width) <= 1f, "$w, all=$all: $n, $a, $y")
                    else assertTrue(y.bottom + apart <= a.top + 1f && a.bottom + apart <= n.top + 1f, "$w, all=$all: $n, $a, $y")
                    assertTrue(key(WordsTalkFrame.alwaysKey).fetchSemanticsNode().config[SemanticsProperties.ContentDescription].single().startsWith(WordsTalkFrame.always), "for the ear it is whole")
                }
                shot("answers-three-$w-${(scale * 100).toInt()}", w, h)
                onAllNodes(hasText(WordsTalkFrame.alwaysKey) and hasClickAction())[0].performClick()
                until("what it reaches") { ui.alwaysFor != null && says(WordsTalkFrame.where) }
                assertTrue(b.got("ask.answer").isEmpty(), "nothing is done before a place is chosen")
            }
        }
    }

    @Test fun `an answer that is a secret is typed covered, and nobody listens to it`() = isolatedBed("session_changed~secret-answer").use { b ->
        val id = "cx-41d0"
        screen(b, id) {
            until("asked") { shown(b, id).isNotEmpty() && has("question-secret") }
            assertTrue(says(WordsTalkFrame.secretAnswer)); assertFalse(says(WordsTalkFrame.chooseOne), "nothing to choose from")
            assertTrue(!says(WordsTalkFrame.freeWords), "the box that can be spoken to isn't there")
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("question-secret"))).performTextInput("plum-stone-41"); waitForIdle()
            val box = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("question-secret"))).fetchSemanticsNode().config
            assertTrue(SemanticsProperties.Password in box)
            assertFalse("plum" in box[SemanticsProperties.EditableText].text, "covered as it is typed")
            shot("answers-secret")
            pressText(label(b, id, nebrio.model.asks.AnswerKind.Answer))
            until("sent") { b.got("ask.answer").size == 1 }
            assertTrue(nebrio.model.wire.Json.write(b.got("ask.answer").single()).contains("plum-stone-41"))
        }
    }

    @Test fun `a question without choices offers none, only a box`() = Bed(edit = { snap ->
        val ask = (snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == Ferry }.a("asks").items[0] as JsonObject)
        for (q in ask.a("questions").items) { (q as JsonObject)["options"] = JsonArray(arrayListOf()); q["multiple"] = nebrio.testing.jbool(false) }
    }).use { b ->
        screen(b, Ferry) {
            until("asked") { shown(b, Ferry).isNotEmpty() && says(WordsTalkFrame.onlyWords) }
            assertFalse(says(WordsTalkFrame.chooseOne)); assertFalse(says(WordsTalkFrame.freeWords))
        }
    }

    @Test fun `VS-3 several are allowed only after the end of each was in sight, and then once more whole`() = Bed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, h = 420, ui = ui) {
            until("both asks") { shown(b, Choirbook).size == 2 }
            runOnIdle { ui.everyAsk = true }; until("the sheet") { has(AskTags.allowMany) }
            val key = onNodeWithTag(AskTags.allowMany)
            // From a screen reader or the keyboard it can be pressed before anything below was in sight.
            fun press() { key.fetchSemanticsNode().config.getOrNull(SemanticsActions.OnClick)!!.action!!.invoke(); waitForIdle() }
            press(); assertFalse(says(WordsTalkFrame.allowManyBody), "asked before the last one was in sight")
            var pressed = 1; until("goes from one to the next until all were in sight") { if (!says(WordsTalkFrame.allowManyBody)) { press(); pressed++ }; says(WordsTalkFrame.allowManyBody) }
            assertTrue(pressed in 2..3, "pressed $pressed times")
            for (a in shown(b, Choirbook)) assertTrue(says(a.action!!.what), "shown again: ${a.action!!.what}")
            assertTrue(b.got("ask.allow_many").isEmpty()); shot("allow-many", h = 420, check = false)
            pressText(b.screen(Choirbook).picture.value.asks.allowManyWords!!)
            until("sent") { b.got("ask.allow_many").size == 1 }
            assertEquals(2, b.got("ask.allow_many").single().a("items").items.size)
        }
    }

    @Test fun `VS-3 one more that comes meanwhile takes the question away`() = Bed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, h = 1600, ui = ui) {
            until("both asks") { shown(b, Choirbook).size == 2 }
            runOnIdle { ui.everyAsk = true }; until("the sheet") { has(AskTags.allowMany) }; waitForIdle()
            onNodeWithTag(AskTags.allowMany).performClick(); until("asked") { says(WordsTalkFrame.allowManyBody) }
            val snap = Fixtures.obj("snapshot").let { it.members["snapshot"] as? JsonObject ?: it }
            val s = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == Choirbook }.copyDeep()
            val more = (s.a("asks").items[1] as JsonObject).copyDeep().also { it["id"] = jstr("ask-99"); it["digest"] = jstr("9".repeat(64)) }
            s["asks"] = JsonArray(ArrayList(s.a("asks").items.take(2) + more))
            b.s.lives.last().event(nebrio.testing.jobj("type" to jstr("session_changed"), "session" to s))
            until("a third") { shown(b, Choirbook).size == 3 }
            until("the question is gone") { !says(WordsTalkFrame.allowManyBody) }; assertTrue(b.got("ask.allow_many").isEmpty())
        }
    }

    @Test fun `VS-18 the command stands whole with its secret, kept out of screenshots, and a hidden character is seen`() = Bed(edit = { snap ->
        val ask = (snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == Choirbook }.a("asks").items[0] as JsonObject)
        ask.o("action")["command"] = jstr("npm run release -- --token made-up-russet \u202Etxt.exe")
    }).use { b ->
        val where = PlainSurroundings()
        screen(b, Choirbook, where = where) {
            until("asked") { shown(b, Choirbook).isNotEmpty() }
            assertTrue(says("--token made-up-russet")); assertTrue(says("⟨U+202E⟩txt.exe"), "drawn as the server writes it")
            until("kept out of screenshots") { where.keptHidden }; assertTrue(says(WordsTalkFrame.cleaned)); shot("ask-hidden-character")
        }
    }

    @Test fun `a message's menu - how much of it, answer with it, copy, and last what changes the conversation`() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        screen(b, Reports, ui = ui) {
            until("rows") { b.screen(Reports).picture.value.chat.rows.any { it is nebrio.talk.ChatRow.Person } }
            runOnIdle { ui.menuFor = b.screen(Reports).picture.value.chat.rows.first { it is nebrio.talk.ChatRow.Person } }
            until("the menu") { says(WordsTalkFrame.quote) }; shot("message-menu")
            val order = listOf(WordsTalkFrame.quote, WordsTalkFrame.menuCopy, WordsTalkFrame.menuGoBack)
            val tops = order.map { keyOf(it).top }; assertEquals(tops.sorted(), tops)
            val words = (ui.menuFor as nebrio.talk.ChatRow.Person).text; pressText(WordsTalkFrame.quote); until("in the box, as somebody's words") { b.screen(Reports).picture.value.box.text == nebrio.talk.Quoting.into("", null, words).text }; assertTrue(b.got("message.send").isEmpty())
        }
    }
}
