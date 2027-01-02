package nebrio.screens.talk


import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.text.AnnotatedString
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.screens.all
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.rect
import nebrio.talk.ChatRow
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/**
 * What had no test of what a person does. Each one presses what a person presses, then looks at what
 * the made-up server was asked and what the screen shows.
 */
@OptIn(ExperimentalTestApi::class)
class PressTest {
    private fun session(b: Bed, id: String, ui: PaneState = PaneState(), where: PlainSurroundings = phone, h: Int = 800, block: ComposeUiTest.() -> Unit) {
        b.ready(id)
        onScreen(360, h, content = { nebrio.screens.SessionPane(b.app, where, b.key, SessionId(id), Modifier, ui) }) {
            until("rows") { b.screen(id).picture.value.chat.rows.isNotEmpty() }
            block()
        }
    }
    private fun ComposeUiTest.seen(text: String, substring: Boolean = false) = until("'$text' shown") {
        onAllNodesWithText(text, substring = substring, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    }
    /** Scrolls the chat as a person does (small swipes), until [text] is drawn inside the chat's own room. */
    private fun ComposeUiTest.swipeUntil(text: String, substring: Boolean = false, clear: Float = 0.5f) {
        val seen = mutableListOf<String>()
        repeat(40) {
            val list = onNodeWithTag(ChatTags.list).fetchSemanticsNode().boundsInRoot
            // The whole of it (bounds clipped to the list would call a half-hidden row "in view").
            val n = onAllNodesWithText(text, substring = substring, useUnmergedTree = true).fetchSemanticsNodes().firstOrNull { it.layoutInfo.isPlaced && it.boundsInRoot.height > 1f }
            val r = n?.rect()
            // What lies over the list's foot (the box, a stop panel) hides it: half the list's height is in clear sight.
            val clearBottom = list.top + list.height * clear
            seen += "${r?.top?.toInt()}/${list.top.toInt()}"
            when {
                r != null && r.top >= list.top && r.bottom <= clearBottom -> return
                // Slow swipes, so they don't fling past it (a short list overshot both ways, 140px a swipe).
                r != null && r.top > list.top -> onNodeWithTag(ChatTags.list).performTouchInput { swipeUp(startY = centerY, endY = centerY - 100f, durationMillis = 1500) }
                else -> onNodeWithTag(ChatTags.list).performTouchInput { swipeDown(startY = centerY - 100f, endY = centerY, durationMillis = 1500) }
            }
            waitForIdle()
        }
        val drawn = onRoot(useUnmergedTree = true).fetchSemanticsNode().all().mapNotNull { n ->
            val t: List<AnnotatedString>? = n.config.getOrNull(SemanticsProperties.Text)
            t?.joinToString { a -> a.text }?.take(40)?.plus("@" + n.boundsInRoot.top.toInt())
        }
        val list = onNodeWithTag(ChatTags.list).fetchSemanticsNode().boundsInRoot
        val found = onAllNodesWithText(text, substring = substring, useUnmergedTree = true).fetchSemanticsNodes().map { it.rect() to it.layoutInfo.isPlaced }
        throw AssertionError("'$text' never scrolled into view; tops $seen; list $list, found $found; drawn: $drawn")
    }
    private fun ComposeUiTest.type(text: String) = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(BoxTags.field))).performTextInput(text)
    private fun refuseWith(b: Bed, type: String, fixture: String) {
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        b.s.policy = { r -> if (r.s("type") == type && first.getAndSet(false)) FakeServer.Policy.Refuse(Fixtures.obj(fixture).o("refused")) else FakeServer.Policy.Answer }
    }

    @Test fun `from now on holds only where the chosen rule may hold, whatever was chosen for another rule before`() = Bed(edit = { snap ->
        val ask = (snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == Choirbook }.a("asks").items.first() as JsonObject)
        ask.a("ruleOffers").items.add(jobj("rule" to jstr("Bash(npm *)"), "wider" to jarr(), "narrower" to jarr(), "scopes" to jarr(jstr("session"))))
    }).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("the ask") { b.screen(Choirbook).picture.value.asks.cards.isNotEmpty() }
            ui.alwaysFor = b.screen(Choirbook).picture.value.asks.cards.first().id
            val everywhere = WordsTalkFrame.scope(nebrio.model.asks.RuleScope.Everywhere)
            seen(everywhere); pressText(everywhere); pressText("Bash(npm *)")
            until("no other place offered") { onAllNodesWithText(everywhere).fetchSemanticsNodes().isEmpty() }
            // The sheet's own key is drawn last, under its title.
            onAllNodes(hasText(WordsTalkFrame.allowAlwaysTitle) and hasClickAction()).onLast().performClick()
            until("answered") { b.got("ask.answer").isNotEmpty() }
            val reply = b.got("ask.answer").single().o("reply")
            assertEquals("Bash(npm *)" to "session", reply.s("rule") to reply.s("scope"))
        }
    }

    @Test fun `VS-28 a link shows where it leads before it opens`() = Bed(edit = ::noAsks).use { b ->
        // A reply with a link whose label names another site.
        b.s.answerOk = { req ->
            val ok = b.s.defaultOk(req)
            if (req.s("type") == "chat.follow" && ok != null) for (e in ok.a("entries").items.map { it as JsonObject })
                if (e.s("id") == "ln-17") e["markdown"] = jstr("See [docs.example.com](https://login.example.net@evil.example.org/docs) for the format.")
            ok
        }
        session(b, Reports) {
            until("link row") { b.screen(Reports).picture.value.chat.rows.any { it is ChatRow.Reply && it.id == "ln-17" && it.blocks.toString().contains("evil") } }
            swipeUntil("for the format", substring = true, clear = 0.9f)
            // A tap on the link's words (just after "See ").
            onNodeWithText("for the format", substring = true, useUnmergedTree = true).performTouchInput { click(Offset(left + 70f, centerY)) }
            until("asked") { b.screen(Reports).picture.value.chat.link != null }
            seen(WordsTalkFrame.linkTitle)
            seen("example.org")
            onNodeWithText(WordsHome.open).performClick()
            until("opened") { b.w.parts.outside.opened.isNotEmpty() }
            assertTrue(b.w.parts.outside.opened.single().contains("evil.example.org"))
        }
    }

    @Test fun olderPagesLoadWhileReadingAndTheRowReadStaysPut() = Bed(edit = ::noAsks).use { b ->
        // The sample's chat is whole: here it goes on further back.
        b.s.answerOk = { req -> b.s.defaultOk(req)?.also { ok -> if (req.s("type") == "chat.follow") ok["reachedStart"] = nebrio.testing.jbool(false) } }
        session(b, Reports) {
            val before = b.got("chat.page").size
            onNodeWithTag(ChatTags.list).performTouchInput { repeat(4) { swipeDown() } }
            until("page asked") { b.got("chat.page").size > before }
            until("older rows in") { b.screen(Reports).picture.value.chat.rows.size > 16 || b.screen(Reports).picture.value.chat.reachedStart }
            assertTrue(!b.screen(Reports).picture.value.chat.atEnd, "reading older pages moved it to the end")
        }
    }

    @Test fun aFoldOpensAndCloses() = Bed(edit = ::noAsks).use { b ->
        // Three small reads in a row, which the core folds into one line.
        b.s.answerOk = { req ->
            val ok = b.s.defaultOk(req)
            if (req.s("type") == "chat.follow" && ok != null) {
                val entries = ok.a("entries").items
                val read = entries.map { it as JsonObject }.first { it.s("id") == "ln-3" }
                for (k in 1..3) entries += nebrio.model.wire.Json.parse(nebrio.model.wire.Json.write(read)).let { it as JsonObject }.also {
                    it["id"] = jstr("ln-rd$k"); it["order"] = nebrio.testing.jnum(16100L + k)
                }
                entries.sortBy { ((it as JsonObject).members["order"] as nebrio.model.wire.JsonNumber).decimal.toLong() }
            }
            ok
        }
        session(b, Reports) {
            until("folded") { b.screen(Reports).picture.value.chat.rows.any { it is ChatRow.Folded } }
            val fold = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Folded } as ChatRow.Folded
            swipeUntil(fold.counts)
            onNodeWithText(fold.counts, useUnmergedTree = true).performClick()
            until("open") { (b.screen(Reports).picture.value.chat.rows.first { it.id == fold.id } as ChatRow.Folded).open }
            seen("Read data/voices.csv", substring = true)
            swipeUntil(fold.counts)
            onNodeWithText(fold.counts, useUnmergedTree = true).performClick()
            until("closed") { !(b.screen(Reports).picture.value.chat.rows.first { it.id == fold.id } as ChatRow.Folded).open }
        }
    }

    @Test fun aHelperOpensItsOwnConversationAndBack() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            val helper = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Helper } as ChatRow.Helper
            swipeUntil(WordsTalkFrame.shown(helper.purpose))
            // The call that began it says the same words, just above: the helper's own row is the last.
            onAllNodesWithText(WordsTalkFrame.shown(helper.purpose), useUnmergedTree = true).let { all -> all[all.fetchSemanticsNodes().size - 1] }.performClick()
            until("followed") { b.got("chat.follow").any { it.o("conversation").s("helperId") == helper.helperId } }
            until("helper shown") { b.screen(Reports).picture.value.chat.helper != null }
            // The way back is pinned above the helper's conversation: no scrolling to reach it.
            fun backAsked() = b.got("chat.follow").count { it.o("conversation").s("helperId") == null } >= 2
            onNodeWithTag(ChatTags.helperBack, useUnmergedTree = true).performClick()
            until("followed own") { backAsked() }
            until("own again") { b.screen(Reports).picture.value.chat.helper == null }
        }
    }

    @Test fun aModelChangeWithTheServersConfirmation() = Bed(edit = ::noAsks).use { b ->
        refuseWith(b, "session.set_model", "session.set_model.answer~paid")
        val ui = PaneState()
        session(b, Reports, ui) {
            onNodeWithTag(SessionTags.band).performClick()
            until("details") { ui.details }
            onNodeWithTag(DetailsTags.model).performClick()
            until("models") { b.screen(Reports).picture.value.changes.models?.models?.isNotEmpty() == true }
            val other = b.screen(Reports).picture.value.changes.models!!.models.first { !it.current }
            onNodeWithText(other.label).performClick()
            until("asked") { b.got("session.set_model").size == 1 }
            assertTrue(nebrio.model.wire.Json.write(b.got("session.set_model").single()).contains("\"${other.id}\""), "${b.got("session.set_model")}")
            until("the server's question") { b.screen(Reports).picture.value.changes.confirmation != null }
            val cf = b.screen(Reports).picture.value.changes.confirmation!!
            seen(cf.says)
            onNodeWithText(cf.yes).performClick()
            until("sent again, confirmed") { b.got("session.set_model").size == 2 }
            assertTrue(nebrio.model.wire.Json.write(b.got("session.set_model")[1]).contains("cf-pm-1"))
        }
    }

    @Test fun aCautionThatActsWithoutAskingIsConfirmedFirst() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            ui.openDetails()
            onNodeWithTag(DetailsTags.mode).performClick()
            val never = b.screen(Reports).picture.value.changes.cautions.last { it.warning != null }
            onNodeWithText(never.label).performClick()
            seen(never.warning!!)
            Thread.sleep(250); waitForIdle()
            assertTrue(b.got("session.set_caution").isEmpty(), "sent before it was confirmed")
            onNodeWithText(WordsTalkFrame.confirmWarning).performClick()
            until("sent") { b.got("session.set_caution").isNotEmpty() }
            assertEquals(never.caution.wire, b.got("session.set_caution").single().s("caution"))
        }
    }

    @Test fun movingToTheOtherAgentTellsNothingBeforeTheYes() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            ui.openDetails(DetailsPart.Session)
            onNodeWithText(WordsTalkFrame.sheetMoveAgent).performClick()
            until("the sheet") { b.screen(Reports).picture.value.changes.handOver != null }
            onNodeWithText(nebrio.talk.Words.tellNothing).performScrollTo().performClick()
            assertTrue(b.got("session.move_agent").isEmpty())
            onNodeWithText(WordsTalkFrame.moveYes).performScrollTo().performClick()
            until("moved") { b.got("session.move_agent").isNotEmpty() }
            assertEquals("nothing", b.got("session.move_agent").single().o("tell").s("what"))
        }
    }

    @Test fun sendingLater() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            type("Run the totals again tonight")
            until("typed") { b.screen(Reports).picture.value.box.text.isNotEmpty() }
            b.screen(Reports).box.openLaterChoices()
            until("the times to choose from") { onAllNodesWithText(WordsTalkFrame.laterNextRest).fetchSemanticsNodes().isNotEmpty() }
            onNodeWithText(WordsTalkFrame.laterNextRest).performClick()
            until("sent for later") { b.got("message.send").isNotEmpty() }
            val sent = b.got("message.send").single()
            assertEquals("Run the totals again tonight", sent.s("text"))
            assertTrue(sent.members["later"] != null, "no 'later' in $sent")
        }
    }

    @Test fun aSideQuestionIsAskedAndItsAnswerShown() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Spokes, ui) {
            onNode(hasContentDescription(WordsTalkFrame.more)).performClick()
            onNodeWithText(WordsTalkFrame.sheetAskAside).performClick()
            until("its part") { ui.details && ui.detailsPart == DetailsPart.Side }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(SideTags.field))).performTextInput("why is 2 a.m. the day before?")
            awake(hasText(WordsTalkFrame.sideAsk), "Ask"); onNodeWithText(WordsTalkFrame.sideAsk).performClick()
            until("asked") { b.got("session.side_question").isNotEmpty() }
            val qid = b.got("session.side_question").single().s("questionId")!!
            b.s.lives.forEach { l -> l.event("side_answer") { it["questionId"] = jstr(qid) } }
            seen("a wheel can't be laced with it", substring = true)
        }
    }

    @Test fun savedPromptsAreKeptAndUsed() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            type("Find the hymns nobody has a tenor part for")
            until("typed") { b.screen(Reports).picture.value.box.text.isNotEmpty() }
            onNode(hasContentDescription(WordsTalkFrame.more)).performClick()
            onNodeWithText(WordsTalkFrame.sheetPrompts).performClick()
            seen(WordsTalkFrame.promptsNone)
            onNodeWithText(WordsTalkFrame.keepPrompt).performClick()
            until("kept") { b.screen(Reports).picture.value.box.prompts.isNotEmpty() }
            val pr = b.screen(Reports).picture.value.box.prompts.single()
            assertEquals("Find the hymns nobody has a tenor part for", pr.text)
            until("nothing to explain any more") { onAllNodes(hasText(WordsTalkFrame.promptsNone)).fetchSemanticsNodes().isEmpty() }
            b.screen(Reports).box.type("")
            until("emptied") { b.screen(Reports).picture.value.box.text.isEmpty() }
            onNode(hasContentDescription(pr.title)).performClick()
            until("used") { b.screen(Reports).picture.value.box.text == "Find the hymns nobody has a tenor part for" }
            assertTrue(b.got("message.send").isEmpty(), "a prompt is put in the box, not sent")
        }
    }

    @Test fun theMessageMenuCopiesAndQuotes() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            val person = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Person } as ChatRow.Person
            swipeUntil(person.text)
            onNodeWithText(person.text, useUnmergedTree = true).performTouchInput { longClick() }
            until("menu") { ui.menuFor != null }
            onNodeWithText(WordsTalkFrame.menuCopy).performClick()
            until("copied") { b.w.parts.clipboard.copied.isNotEmpty() }
            assertTrue(b.w.parts.clipboard.copied.single().contains(person.text))
            onNodeWithText(person.text, useUnmergedTree = true).performTouchInput { longClick() }
            onNodeWithText(WordsTalkFrame.quote).performClick()
            until("quoted") { b.screen(Reports).picture.value.box.text == nebrio.talk.Quoting.into("", null, person.text).text }
        }
    }

    @Test fun aRefusedPressSaysWhyAndGivesTheButtonsBack() = Bed().use { b ->
        refuseWith(b, "ask.answer", "ask.answer.answer~gone")
        session(b, Choirbook) {
            onAllNodesWithText("Approve", useUnmergedTree = true)[0].performClick()
            until("answered") { b.got("ask.answer").isNotEmpty() }
            until("refused") { b.screen(Choirbook).picture.value.asks.cards.any { it.press is nebrio.talk.Press.Failed } }
            seen((b.screen(Choirbook).picture.value.asks.cards.first { it.press is nebrio.talk.Press.Failed }.press as nebrio.talk.Press.Failed).says)
        }
    }

    @Test fun aFailedSendSaysWhyAndOffersToTryAgain() = Bed(edit = ::noAsks).use { b ->
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        b.s.policy = { r ->
            if (r.s("type") == "message.send" && first.getAndSet(false)) FakeServer.Policy.Refuse(jobj("cause" to jstr("machine_cannot"), "says" to jstr("the computer can't take it just now."), "retry" to jstr("later")))
            else FakeServer.Policy.Answer
        }
        session(b, Reports) {
            type("Shorter please")
            until("typed") { b.screen(Reports).picture.value.box.text.isNotEmpty() }
            onNodeWithTag(BoxTags.send).performClick()
            until("refused") { b.screen(Reports).picture.value.box.mine.any { it.actions.isNotEmpty() } }
            seen(b.screen(Reports).picture.value.box.mine.first { it.actions.isNotEmpty() }.says)
            onNodeWithText(WordsTalkFrame.outboxAction(nebrio.talk.OutboxAction.Retry)).performClick()
            until("sent again") { b.got("message.send").size == 2 }
            assertEquals("Shorter please", b.got("message.send")[1].s("text"))
        }
    }

    @Test fun goingBackToAnEarlierPointShowsWhatItUndoesFirst() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Reports, ui) {
            val person = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Person } as ChatRow.Person
            swipeUntil(person.text)
            onNodeWithText(person.text, useUnmergedTree = true).performTouchInput { longClick() }
            onNodeWithText(WordsTalkFrame.menuGoBack).performClick()
            until("preview") { b.screen(Reports).picture.value.changes.goBackPreview?.undoes != null }
            seen(b.screen(Reports).picture.value.changes.goBackPreview!!.undoes!!)
            assertTrue(b.got("session.go_back").isEmpty())
            onNodeWithText(WordsTalkFrame.sheetGoBack).performClick()
            until("gone back") { b.got("session.go_back").isNotEmpty() }
            assertEquals(person.id, b.got("session.go_back").single().s("entryId"))
        }
    }

    @Test fun aMenuOfTheTerminalsIsAnsweredByItsButtons() {
        val menu = Fixtures.obj("session_changed").o("session").members["menu"]!!
        Bed(edit = { snap -> noAsks(snap); snap.session(Garden)["menu"] = menu }).use { b ->
            session(b, Garden) {
                until("menu") { b.screen(Garden).picture.value.asks.menu != null }
                val m = b.screen(Garden).picture.value.asks.menu!!
                val option = m.options.last()
                swipeUntil(WordsTalkFrame.shown(option.label), clear = 1f)
                onNodeWithText(WordsTalkFrame.shown(option.label), useUnmergedTree = true).performClick()
                until("chosen") { b.got("menu.choose").isNotEmpty() }
                assertTrue(nebrio.model.wire.Json.write(b.got("menu.choose").single()).contains(option.index.toString()))
            }
        }
    }
}
