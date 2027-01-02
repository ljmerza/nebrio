package nebrio.screens.talk


import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.model.accounts.Caution
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.screens.all
import nebrio.screens.parts.PlainSurroundings
import nebrio.talk.ChatRow
import nebrio.talk.ChatState
import nebrio.talk.SessionPage
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Test

/**
 * A session's pages as parts of its details, opened from elsewhere too; what is said before
 * an agent stops asking; the core's band, words, later time, attachment keys and a chat to try again; the helper's
 * way back always in sight. Each test presses what a person presses, then looks at what the server was asked and what
 * the screen shows.
 */
@OptIn(ExperimentalTestApi::class)
class DetailsTest {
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
    private fun ComposeUiTest.press(tag: String) { onNodeWithTag(tag, useUnmergedTree = true).performScrollTo(); onNodeWithTag(tag, useUnmergedTree = true).performClick() }
    /** Chooses a part of the details by its tab, as a person does. */
    private fun isTab(label: String) = hasText(label) and SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)
    private fun ComposeUiTest.tab(label: String) {
        until("tab $label") { onAllNodes(isTab(label)).fetchSemanticsNodes().isNotEmpty() }
        // The strip scrolls sideways where the parts don't fit: scrolled to, as a person does, then pressed.
        onNode(isTab(label)).also { n -> runCatching { n.performScrollTo() } }.performClick()
    }
    /** The page's tab: its short name, in the one row of parts. */
    private fun label(b: Bed, id: String, page: SessionPage) = b.screen(id).picture.value.pages.first { it.page == page }.let { l -> WordsTalkFrame.partShort(DetailsPart.of(l.page).tab) }

    // ---- over the whole screen

    private val pane = SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, WordsTalkFrame.aboutSession)
    private fun ComposeUiTest.pane() = onAllNodes(pane).fetchSemanticsNodes().firstOrNull()?.boundsInRoot

    @Test fun `on a phone the details have the whole screen whichever part is shown, and their head stays where it is`() = Bed(edit = ::partThree).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            runOnIdle { ui.openDetails() }; until("open") { pane() != null }
            val head = onNodeWithTag(DetailsTags.head).fetchSemanticsNode().boundsInRoot; val tabs = onNodeWithTag(DetailsTags.parts).fetchSemanticsNode().boundsInRoot
            assertTrue(head.top < 1f && head.bottom <= onNodeWithTag(DetailsTags.mode).fetchSemanticsNode().boundsInRoot.top && onNodeWithTag(DetailsTags.mode).fetchSemanticsNode().boundsInRoot.bottom <= tabs.top)
            for (part in DetailsPart.entries) {
                runOnIdle { ui.detailsPart = part }; waitForIdle()
                assertEquals(androidx.compose.ui.geometry.Rect(0f, 0f, 360f, 800f), pane(), "$part")
                assertEquals(head to tabs, onNodeWithTag(DetailsTags.head).fetchSemanticsNode().boundsInRoot to onNodeWithTag(DetailsTags.parts).fetchSemanticsNode().boundsInRoot, "$part")
                if (part == DetailsPart.Side) onNodeWithTag(SideTags.ask).fetchSemanticsNode().boundsInRoot.let { assertTrue(it.bottom in 780f..800f, "at the foot: $it") }
            }
            // The arrow closes it, and so does pulling it down by its head.
            onNode(androidx.compose.ui.test.hasContentDescription(nebrio.home.WordsHomeFrame.iconBack) and androidx.compose.ui.test.hasAnyAncestor(pane)).performClick(); until("closed") { pane() == null }
            runOnIdle { ui.openDetails() }; until("open again") { pane() != null }
            onNodeWithTag(DetailsTags.head).performTouchInput { swipeDown(startY = 4f, endY = 300f, durationMillis = 400) }; until("pulled away") { !ui.details && pane() == null }
            // From the top of what it holds too; scrolled down, the same pull only scrolls back.
            runOnIdle { ui.openDetails(DetailsPart.Session) }; until("open again") { pane() != null }
            fun pull() = onNode(pane).performTouchInput { swipe(center, center.copy(y = bottom - 20f), 400) }
            onNode(pane).performTouchInput { swipe(center, center.copy(y = top + 250f), 100) }; waitForIdle(); pull(); waitForIdle(); assertTrue(ui.details, "scrolled back, not closed")
            repeat(3) { if (ui.details) { pull(); waitForIdle() } }; until("pulled away") { !ui.details && pane() == null }
        }
    }

    @Test fun `beside the list the details are as wide as the session's own page`() = Bed(edit = ::partThree).use { b ->
        b.ready(Choirbook); val ui = PaneState()
        onScreen(820, 1180, content = { androidx.compose.foundation.layout.Row { androidx.compose.foundation.layout.Box(Modifier.width(300.dp)); nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Choirbook), Modifier, ui) } }) {
            until("rows") { b.screen(Choirbook).picture.value.chat.rows.isNotEmpty() }; runOnIdle { ui.openDetails() }
            until("over the session alone") { pane() == androidx.compose.ui.geometry.Rect(300f, 0f, 820f, 1180f) }
        }
    }

    @Test fun `the tag at the top of a session's page is one short word, heard whole, and beside it stands no time`() = Bed(edit = ::partThree).use { b ->
        session(b, Choirbook) {
            fun inBand(what: SemanticsMatcher) = onAllNodes(what and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(SessionTags.band)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            until("its state") { inBand(androidx.compose.ui.test.hasContentDescription("Needs input", substring = true)) }
            assertTrue(!inBand(hasText("since", substring = true)))
            val s = nebrio.screens.parts.ScreenStrings
            assertEquals(listOf("INPUT", "REVIEW", "WORKING", "DONE", "FAILED", "STOPPED"), listOf(atlas.WorkState.Ask, atlas.WorkState.Review, atlas.WorkState.Run, atlas.WorkState.Idle, atlas.WorkState.Err, atlas.WorkState.Stopped).map(s::tagShort))
            assertEquals(listOf("NEEDS INPUT", "READY FOR REVIEW", "COMPLETED"), listOf(atlas.WorkState.Ask, atlas.WorkState.Review, atlas.WorkState.Idle).map(s::tag), "in History, where the words stay")
        }
    }

    // ---- the session's pages, as parts of its details

    @Test fun whatItStartedStandsUnderSessionAndItsIsolatedOnesOnlyUnderAgents() {
        val plain = "0d9e8f7a-reports"; val isolated = "99c0ffee-garden"
        Bed(edit = { snap -> noAsks(snap)
            // At work: one that has finished is off the list.
            val works = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == "77aa01c4-spokes" }.o("state")
            for (o in snap.a("sessions").items.map { it as JsonObject }) if (o.s("id") == plain || o.s("id") == isolated) {
                o.members["startedBy"] = nebrio.testing.jobj("kind" to jstr("session"), "sessionId" to jstr(Choirbook)); o.members["state"] = works.copyDeep()
                if (o.s("id") == isolated) o.members["sealed"] = nebrio.testing.jobj("network" to jstr("internet_only"), "setAside" to nebrio.testing.jarr(), "writeFolders" to nebrio.testing.jarr())
            } }).use { b ->
            val ui = PaneState()
            session(b, Choirbook, ui) {
                until("both known") { b.screen(Choirbook).picture.value.family?.started?.size == 2 }
                onNodeWithTag(SessionTags.band).performClick()
                until("details") { ui.details }
                tab(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session))
                until("the plain one") { onAllNodesWithTag(DetailsTags.relative(plain), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
                assertTrue(onAllNodesWithTag(DetailsTags.relative(isolated), useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "said twice")
                seen(nebrio.home.WordsHome.startedSpoken(1))
                tab(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Agents))
                until("its box, with the shield") { onAllNodesWithTag(AgentTags.box("i|$isolated"), useUnmergedTree = true).fetchSemanticsNodes().size == 1 && onAllNodesWithTag(AgentTags.shield, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            }
        }
    }

    @Test fun theRulesInForceAreAPartOfTheDetailsReadWhenChosen() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            onNodeWithTag(SessionTags.band).performClick()
            until("details") { ui.details }
            assertTrue(b.got("session.rules").isEmpty(), "read before it was chosen")
            tab(label(b, Choirbook, SessionPage.Rules))
            until("asked") { b.got("session.rules").size == 1 }
            assertEquals(Choirbook, b.got("session.rules").first().s("sessionId"))
            until("read") { b.screen(Choirbook).picture.value.rules.rules.isNotEmpty() }
            val p = b.screen(Choirbook).picture.value.rules
            seen("Bash(npm test *)", substring = true)
            seen(p.whichWins!!)
            seen(p.rules.first().from, substring = true)
            seen(p.rules.last().why!!, substring = true)
            seen(p.forReading)
            // Choosing another part puts the page away; the sheet closing too.
            tab(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Overview))
            until("closed") { !b.screen(Choirbook).picture.value.rules.status.open }
        }
    }

    @Test fun aToolServerIsConnectedAgainFromItsOwnLine() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            ui.openDetails()
            tab(label(b, Choirbook, SessionPage.ToolServers))
            until("asked") { b.got("session.tool_servers").isNotEmpty() }
            seen("github"); seen("db")
            seen(WordsTalkPages.tools(31, true), substring = true)
            press(PageTags.reconnect("db"))
            until("reconnect asked") { b.got("session.tool_server.reconnect").size == 1 }
            assertEquals("db", b.got("session.tool_server.reconnect").single().s("name"))
            seen(WordsTalkPages.reconnected, substring = true)
        }
    }

    @Test fun commandsInTheBackgroundAreShownAndNothingCanBePressedOnThem() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            ui.openDetails()
            tab(label(b, Choirbook, SessionPage.Background))
            until("asked") { b.got("session.background_commands").size == 1 }
            seen("make listen-again"); seen("tail -f build.log")
            seen(WordsTalkPages.cantTellWhy, substring = true)
            seen(WordsTalkPages.outputNotRead, substring = true)
            until("count") { b.screen(Choirbook).picture.value.background.count != null }
            seen(b.screen(Choirbook).picture.value.background.count!!, substring = true)
        }
    }

    @Test fun aRefusedCallIsLetThroughAndAnotherPutAway() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            ui.openDetails()
            tab(label(b, Choirbook, SessionPage.Refused))
            until("asked") { b.got("refused.list").size == 1 }
            until("read") { b.screen(Choirbook).picture.value.refused.calls.size == 4 }
            seen(WordsTalkPages.letThroughMeans, substring = true)
            seen("http://203.0.113.9/run.sh", substring = true)
            seen(WordsTalkPages.refusedBy(false), substring = true)
            press(PageTags.letThrough("rc-1"))
            until("let through") { b.got("refused.let_through").size == 1 }
            assertEquals("rc-1", b.got("refused.let_through").single().s("callId"))
            seen(WordsTalkPages.letThroughDone, substring = true)
            press(PageTags.putAway("rc-2"))
            until("put away") { b.got("refused.dismiss").size == 1 }
            assertEquals("rc-2", b.got("refused.dismiss").single().s("callId"))
            until("gone from the screen") { onAllNodesWithTag(PageTags.putAway("rc-2"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty() }
        }
    }

    @Test fun homesMenuOpensTheToolServersAndEndsThere() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            onNodeWithTag(SessionTags.name).performClick()
            until("menu") { b.app.home.home.picture.value.menu != null }
            val item = b.app.home.home.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.ToolServers }
            onNodeWithText(item.label).performClick()
            until("on the MCP servers") { ui.details && ui.detailsPart == DetailsPart.ToolServers }
            until("asked") { b.got("session.tool_servers").isNotEmpty() }
            seen("github")
        }
    }

    @Test fun theCardsRefusedLineEndsOnTheRefusedCalls() = Bed(edit = ::noAsks).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            b.app.home.home.openRefused(b.key, SessionId(Choirbook))
            until("on the refused calls") { ui.details && ui.detailsPart == DetailsPart.Permissions }
            until("read") { b.screen(Choirbook).picture.value.refused.calls.isNotEmpty() }
            seen(WordsTalkPages.letThroughMeans, substring = true)
            // Closing the details puts the page away.
            ui.details = false
            until("closed") { !b.screen(Choirbook).picture.value.refused.status.open }
        }
    }

    @Test fun aPartTheCoreDoesNotOfferIsNotOffered() = Bed(edit = { snap -> noAsks(snap)
        snap.o("server").a("features").items.removeIf { (it as JsonString).value == "refused_calls" } }).use { b ->
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            ui.openDetails()
            tab(label(b, Choirbook, SessionPage.Rules))
            assertTrue(onAllNodesWithText(WordsTalkPages.refusedTitle, useUnmergedTree = true).fetchSemanticsNodes().isEmpty(), "refused calls offered on a computer without them")
        }
    }

    @Test fun aPageThatCouldNotBeReadOffersToReadAgain() = Bed(edit = ::noAsks).use { b ->
        val first = java.util.concurrent.atomic.AtomicBoolean(true)
        b.s.policy = { r -> if (r.s("type") == "session.rules" && first.getAndSet(false)) FakeServer.Policy.Refuse(FakeServer.cause("server_broke", "The settings couldn't be read.")) else FakeServer.Policy.Answer }
        val ui = PaneState()
        session(b, Choirbook, ui) {
            until("links") { b.screen(Choirbook).picture.value.pages.size == 4 }
            ui.openDetails()
            tab(label(b, Choirbook, SessionPage.Rules))
            seen("The settings couldn't be read.", substring = true)
            onAllNodesWithTag(PageTags.again, useUnmergedTree = true).let { all -> all[all.fetchSemanticsNodes().lastIndex] }.performScrollTo().performClick()
            until("read again") { b.got("session.rules").size == 2 }
            seen("Bash(npm test *)", substring = true)
        }
    }

    // ---- what is at stake before an agent stops asking

    private fun skipAsking(): JsonObject = Fixtures.obj("session.start.answer~skip-asking-needs-confirmation").o("refused").copyDeep().also { r ->
        val c = r.o("confirmation"); c.members["kind"] = jstr("skip_asking_mode"); c.members["id"] = jstr("cf-skip-1")
    }

    @Test fun whatIsAtStakeStandsBeforeAnAgentStopsAskingAndASaferWayIsAPressAway() = Bed(edit = { nebrio.testing.everything()(it); noAsks(it) }).use { b ->
        b.s.policy = { r -> if (r.s("type") == "session.set_caution" && (r.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(skipAsking()) else FakeServer.Policy.Answer }
        session(b, Reports) {
            b.screen(Reports).changes.setCaution(Caution.SkipAsking)
            until("asked") { b.screen(Reports).picture.value.changes.confirmation?.stakesTitle != null }
            val c = b.screen(Reports).picture.value.changes.confirmation!!
            seen(c.stakesTitle!!); for (l in c.stakes) seen(l)
            for (w in c.safer) { seen(w.label); seen(w.means) }
            onNodeWithText(c.yes).performClick()
            until("sent again") { b.got("session.set_caution").size == 2 }
            b.screen(Reports).changes.setCaution(Caution.SkipAsking)
            until("asked anew") { b.screen(Reports).picture.value.changes.confirmation != null }
            press(ConfirmTags.safer(nebrio.model.common.AtStake.Safer.Copy))
            until("a start on a copy in its place") { b.app.talk.sheet.picture.value?.let { it.sealed && it.isolated?.onCopy?.on == true } == true }
            assertEquals(3, b.got("session.set_caution").size); assertTrue(b.got("session.start").isEmpty())
        }
    }

    @Test fun theSameStandsOnTheNewSessionSheetWhichBecomesAnIsolatedOne() = Bed(edit = { nebrio.testing.everything()(it); noAsks(it) }).use { b ->
        b.s.policy = { r -> if (r.s("type") == "session.start" && (r.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(skipAsking()) else FakeServer.Policy.Answer }
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        eventually("can start") { b.app.talk.sheet.picture.value?.start?.can == true }
        onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
            press(StartTags.start)
            until("asked") { b.app.talk.sheet.picture.value?.confirmation?.stakesTitle != null }
            for (l in b.app.talk.sheet.picture.value!!.confirmation!!.stakes) seen(l)
            press(ConfirmTags.safer(nebrio.model.common.AtStake.Safer.Isolated))
            until("isolated, and nothing started") { b.app.talk.sheet.picture.value?.let { it.confirmation == null && it.sealed } == true }
            assertEquals(1, b.got("session.start").size)
        }
    }

    // ---- the core's band, words, later time, attachments, and a chat to try again

    @Test fun theBandSaysTheCoresState() = Bed(edit = ::noAsks).use { b ->
        for (id in listOf(Reports, Spokes, Docs)) session(b, id) {
            until("state") { b.screen(id).picture.value.header.state != null }
            val st = b.screen(id).picture.value.header.state!!
            // The tag at the top of a session's page has the short words, and nothing else has.
            val word = (st.word ?: st.words).let { mapOf("Ready for review" to "REVIEW", "Needs input" to "INPUT", "Completed" to "DONE")[it] ?: it }
            val shown = onNodeWithTag(SessionTags.band, useUnmergedTree = true).fetchSemanticsNode().all()
                .mapNotNull { n -> n.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text } }.joinToString(" ")
            assertTrue(shown.contains(word, ignoreCase = true) || st.word != null && shown.contains("Working", ignoreCase = true), "$id: band '$shown' doesn't say '$word'")
        }
    }

    @Test fun aTimeForLaterGoesOnTheComputersClock() {
        val ahead = 5 * 60_000L
        Bed(edit = ::noAsks, serverAhead = ahead).use { b ->
            eventually("offset known") { b.app.connections.view(b.key)?.value?.picture?.clock?.millis == ahead }
            val ui = PaneState()
            session(b, Reports, ui) {
                b.screen(Reports).box.type("tidy up the tests")
                ui.typed.outside()
                until("typed") { b.screen(Reports).picture.value.box.send.can }
                b.screen(Reports).box.openLaterChoices()
                // Any day and hour, picked (the core's LaterPick), in place of "in an hour".
                seen(WordsTalkFrame.laterAtTime)
                onNodeWithText(WordsTalkFrame.laterAtTime).performClick()
                until("the picker") { b.screen(Reports).picture.value.box.laterPick != null }
                onNodeWithTag(BoxTags.laterDays).fetchSemanticsNode()
                b.screen(Reports).box.pickLater(1, 9, 30)
                until("can send") { b.screen(Reports).picture.value.box.laterPick?.send?.can == true }
                onNodeWithTag(BoxTags.laterSend).performClick()
                until("sent") { b.got("message.send").size == 1 }
                val later = b.got("message.send").single().o("later")
                assertEquals("at", later.s("kind"))
                val zone = b.w.device.zone
                val tomorrow = java.time.Instant.ofEpochMilli(b.w.clock.now()).atZone(zone).toLocalDate().plusDays(1).atTime(9, 30).atZone(zone).toInstant().toEpochMilli()
                assertEquals(tomorrow + ahead, (later.members["at"] as JsonNumber).toLongExactOrNull(), "at that moment, on the computer's clock")
            }
        }
    }

    @Test fun anAttachmentIsTakenAwayByItsKey() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            b.screen(Reports).box.attachServerFile("/home/priya/code/reports/notes.md")
            // Three kinds: a file on the computer, an upload, and a shared file waiting for the send.
            b.w.localFiles.put("shot-1", ByteArray(2_000) { it.toByte() })
            b.screen(Reports).box.attach(nebrio.talk.LocalFileRef("shot-1", "screenshot.png", "image/png", nebrio.talk.LocalFileRef.Kind.Screenshot))
            b.w.localFiles.put("share-1", ByteArray(500) { it.toByte() })
            b.app.talk.shareInto(b.key, SessionId(Reports), listOf(nebrio.talk.LocalFileRef("share-1", "shared.txt", "text/plain", nebrio.talk.LocalFileRef.Kind.File)))
            until("all three") { b.screen(Reports).picture.value.box.attachments.size == 3 }
            for (a in b.screen(Reports).picture.value.box.attachments.toList()) {
                onNodeWithTag(BoxTags.remove(a.key), useUnmergedTree = true).performClick()
                until("${a.name} gone") { b.screen(Reports).picture.value.box.attachments.none { it.key == a.key } }
            }
        }
    }

    @Test fun aChatThatCouldNotBeHeldOffersToTryAgain() = Bed(edit = ::noAsks).use { b ->
        b.s.policy = { r -> if (r.s("type") == "chat.follow") FakeServer.Policy.Refuse(FakeServer.cause("server_broke", retry = "no")) else FakeServer.Policy.Answer }
        val sc = b.screen(Ferry)
        eventually("not held") { sc.picture.value.chat.state is ChatState.NotHeld }
        onScreen(360, 800, content = { nebrio.screens.SessionPane(b.app, phone, b.key, SessionId(Ferry), Modifier, PaneState()) }) {
            until("offered") { onAllNodesWithTag(ChatTags.tryAgain, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            b.s.policy = { FakeServer.Policy.Answer }
            val before = b.got("chat.follow").size
            onNodeWithTag(ChatTags.tryAgain, useUnmergedTree = true).performClick()
            until("asked again") { b.got("chat.follow").size > before }
            until("shown") { sc.picture.value.chat.state == ChatState.Shown }
        }
    }

    // ---- Home's model or effort: the core's Whereabouts can't say which sheet

    @Test fun whereaboutsCarriesNoSheetSoNothingIsBuiltAroundIt() {
        // LastScreen.Screen.Session holds a server and a session, nothing more. When it
        // can say a sheet, SessionPane is to open on it; this test fails then, as a reminder.
        val fields = LastScreen.Screen.Session::class.java.declaredFields.filter { !java.lang.reflect.Modifier.isStatic(it.modifiers) }.map { it.name }.toSet()
        assertEquals(setOf("server", "sessionId"), fields)
    }

    // ---- the way back from a helper

    @Test fun backToTheSessionStaysInSightHoweverFarTheHelpersChatIsScrolled() = Bed(edit = ::noAsks).use { b ->
        session(b, Reports) {
            val helper = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Helper } as ChatRow.Helper
            b.screen(Reports).chat.openHelper(nebrio.model.common.HelperId(helper.helperId))
            until("helper shown") { b.screen(Reports).picture.value.chat.helper != null && b.screen(Reports).picture.value.chat.rows.isNotEmpty() }
            for (end in listOf(true, false, true)) {
                val n = onNodeWithTag(ChatTags.list).fetchSemanticsNode().children.size
                onNodeWithTag(ChatTags.list).performScrollToIndex(if (end) (b.screen(Reports).picture.value.chat.rows.size) else 0)
                waitForIdle()
                val back = onAllNodesWithTag(ChatTags.helperBack, useUnmergedTree = true).fetchSemanticsNodes()
                assertTrue(back.isNotEmpty() && back.first().boundsInRoot.height > 1f, "the way back is out of sight (scrolled to ${if (end) "the end" else "the top"}, $n)")
            }
            onNodeWithTag(ChatTags.list).performScrollToIndex(b.screen(Reports).picture.value.chat.rows.size)
            onNodeWithTag(ChatTags.helperBack, useUnmergedTree = true).performClick()
            until("own again") { b.screen(Reports).picture.value.chat.helper == null }
        }
    }
}
