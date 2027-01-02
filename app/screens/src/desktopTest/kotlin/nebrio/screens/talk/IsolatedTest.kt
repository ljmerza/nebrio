package nebrio.screens.talk

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.isolated.WordsIsolated
import nebrio.model.asks.TerminalMenu.AllowBlocked.Choice
import nebrio.model.wire.JsonObject
import nebrio.screens.all
import nebrio.screens.parts.OwnerTags
import nebrio.testing.a
import nebrio.testing.jbool
import nebrio.testing.jstr
import nebrio.testing.n
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** How an isolated session ends, what it reaches, what it left; the terminal's new questions; the board. */
@OptIn(ExperimentalTestApi::class)
class IsolatedTest : Shots() {
    private fun ComposeUiTest.details(ui: PaneState, tag: String) { ui.openDetails(when (tag) { IsolatedTags.reach, IsolatedTags.reached, IsolatedTags.alone -> DetailsPart.Permissions; IsolatedTags.room -> DetailsPart.Session; else -> DetailsPart.Overview }); until("there is $tag") { has(tag) }; onNodeWithTag(tag).performScrollTo(); waitForIdle() }

    @Test fun `TS-49 TS-70 the unusual stands first, names are plain text, and a count that isn't whole says at least`() {
        for ((f, name) in listOf("places-at-work" to "places", "time-up" to "time-up", "no-internet-broke" to "no-internet", "unknown-reach-words" to "unknown", "stopped-with-count-not-complete" to "at-least"))
            isolatedBed("session_changed~$f").use { b ->
                val ui = PaneState()
                screen(b, sessionIn("session_changed~$f"), h = 1400, ui = ui) {
                    ui.unfolded = setOf(IsolatedTags.reached); details(ui, IsolatedTags.reached); shot("isolated-$name", h = 1400)
                    val reached = onNodeWithTag(IsolatedTags.reached).fetchSemanticsNode().all()
                    for (n in reached.filter { x -> x.config.getOrNull(SemanticsProperties.Text).orEmpty().any { t -> "." in t.text } }) {
                        assertEquals(null, n.config.getOrNull(SemanticsActions.OnClick), "a name of the net isn't pressed: ${n.config}")
                        assertTrue(n.config[SemanticsProperties.Text].all { t -> t.getLinkAnnotations(0, t.length).isEmpty() }, "nor a link")
                    }
                    if (name == "at-least") assertTrue(says("At least"))
                    if (name != "places") assertTrue(!says("Ends now") && !says("Ends in"), "one that has ended isn't said to end")
                    if (name == "unknown") assertTrue(says("etwork access a newer app can show") || says(nebrio.isolated.WordsIsolated.less), "a way it doesn't know is never drawn as usual")
                    assertTrue(b.s.requests.none { it.s("type")!!.contains("open") && it.s("type") != "sealed.work.read" })
                }
            }
    }

    @Test fun `what it tried without internet, and an unknown way of reaching less`() {
        for (f in listOf("no-internet", "no-internet-tried-nothing", "unknown-less", "clean-start")) isolatedBed("session_changed~$f").use { b ->
            val ui = PaneState()
            screen(b, sessionIn("session_changed~$f"), h = 1200, ui = ui) { details(ui, IsolatedTags.reach); shot("isolated-less-$f", h = 1200) }
        }
    }

    @Test fun `more time names the end that was seen, and none is offered when there is none`() {
        isolatedBed("session_changed~finishes-soon").use { b ->
            val ui = PaneState()
            screen(b, sessionIn("session_changed~finishes-soon"), h = 1000, ui = ui) {
                details(ui, IsolatedTags.moreTime); shot("isolated-finishes-soon", h = 1000); press(IsolatedTags.moreTime)
                until("sent") { b.got("sealed.more_time").size == 1 && says("Now it ends at") }; assertEquals(nebrio.testing.Fixtures.obj("session_changed~finishes-soon").o("session").o("sealed").n("endsAt"), b.got("sealed.more_time").single().n("endsAt")); shot("isolated-more-time-given", h = 1000)
            }
        }
        for (f in listOf("no-more", "ended", "given-already", "the-last-there-is")) isolatedBed("session_changed~finishes-soon").use { b ->
            b.answer("sealed.more_time", "sealed.more_time.answer~$f"); val ui = PaneState()
            screen(b, sessionIn("session_changed~finishes-soon"), h = 1000, ui = ui) { details(ui, IsolatedTags.moreTime); press(IsolatedTags.moreTime); until("answered") { b.got("sealed.more_time").size == 1 }; shot("isolated-more-time-$f", h = 1000) }
        }
        isolatedBed("session_changed~finishes-soon", without = setOf("isolated_choices")).use { b -> val ui = PaneState(); screen(b, sessionIn("session_changed~finishes-soon"), ui = ui) { details(ui, IsolatedTags.ends); assertFalse(has(IsolatedTags.moreTime)) } }
    }

    @Test fun `TS-127 TS-129 one in place of a helper says who asked for what and for whom it runs, and is kept or stopped while nobody waits`() {
        val all = mapOf("in-place-of-a-helper" to "waits", "in-place-asks-the-person" to "asks", "in-place-nobody-waits" to "nobody", "in-place-nobody-waited" to "ended", "in-place-given" to "given", "in-place-beside" to "beside", "unknown-in-place-words" to "unknown")
        for ((f, name) in all) isolatedBed("session_changed~$f").use { b ->
            val ui = PaneState()
            screen(b, sessionIn("session_changed~$f"), h = 1200, ui = ui) {
                details(ui, IsolatedTags.asHelper); shot("isolated-in-place-$name", h = 1200); val i = ui.isolated!!.asHelper!!
                for (w in listOfNotNull(i.title, i.asker, i.askedAs.text, i.helperType, i.runsFor, i.given, i.beside)) assertTrue(says(w), "$name: $w")
                assertEquals(name == "nobody", has(IsolatedTags.keep)); assertEquals(name == "nobody", has(IsolatedTags.stop))
                if (name == "nobody") { press(IsolatedTags.keep); until("sent") { b.got("message.send").size == 1 }; assertEquals(WordsIsolated.keepMessage, b.got("message.send").single().s("text")) }
                // It broke off: why, and picking it up beside it.
                assertEquals(ui.isolated!!.failure != null, has(IsolatedTags.failure), name); ui.isolated!!.failure?.let { assertTrue(says(it.text)) }
                if (ui.isolated!!.failure != null) { b.answer("session.pick_up", "session.pick_up.answer~folder-gone"); pressText(nebrio.talk.WordsTalkFrame.pickUp); until("asked, and the refusal said beside it") { b.got("session.pick_up").size == 1 && has(IsolatedTags.pickUpSaid) }; waitForIdle(); shot("isolated-pick-up-refused", h = 1200) }
            }
        }
    }

    @Test fun `a helper an isolated session stands for opens that session from the chat, and where none could start it says why`() = isolatedBed("session_changed~in-place-of-a-helper").use { b ->
        screen(b, Choirbook, h = 1600) {
            until("its chat") { b.got("chat.follow").isNotEmpty() }; b.s.lives.last().event(nebrio.testing.Fixtures.obj("chat_update~turned-helpers").also { it["epoch"] = jstr("ep-5"); it["revision"] = nebrio.testing.jnum(2) })
            until("the four") { says("Split the lyrics") }; shot("chat-turned-helpers", h = 1600); assertTrue(says("Waiting to start as an isolated session"))
            pressText("Repair the tuner"); until("opened") { (b.app.home.nav.now.value as? nebrio.model.device.LastScreen.Screen.Session)?.sessionId?.value == "c41e77a0-turned" }
        }
    }

    @Test fun `what it left is fetched and looked at before it is handed over`() {
        for (f in listOf("left-a-patch", "left-in-folder", "left-not-kept", "left-not-kept-too-large", "unknown-left-work", "left-nothing")) isolatedBed("session_changed~$f").use { b ->
            val ui = PaneState()
            screen(b, sessionIn("session_changed~$f"), ui = ui) { ui.openDetails(); details(ui, IsolatedTags.left); shot("isolated-$f"); if (f == "left-nothing") assertFalse(has(IsolatedTags.patch), "nothing to fetch") }
        }
        val bytes = "diff --git a/x b/x\n".toByteArray()
        for (good in listOf(true, false)) isolatedBed("session_changed~left-a-patch").use { b ->
            b.s.patch = bytes; if (!good) b.s.patchSum = "0".repeat(64); val ui = PaneState()
            screen(b, sessionIn("session_changed~left-a-patch"), ui = ui) {
                details(ui, IsolatedTags.patch); press(IsolatedTags.patch)
                until("said") { says(if (good) WordsIsolated.patchReady else WordsIsolated.patchWrong) }; onNode(hasText(if (good) WordsIsolated.patchReady else WordsIsolated.patchWrong, substring = true), useUnmergedTree = true).performScrollTo(); shot("isolated-patch-${if (good) "saved" else "wrong"}")
            }
        }
    }

    @Test fun `a question of the program says what is chosen without an answer, and those answered alone are listed`() {
        isolatedBed("session_changed~another-server-own-question").use { b -> screen(b, sessionIn("session_changed~another-server-own-question")) { until("the menu") { says("Install the terminal's key bindings?") }; assertTrue(says("“No” is taken ")); shot("own-question")
            pressText("No"); until("chosen") { b.got("menu.choose").size == 1 } } }
        isolatedBed("session_changed~answered-alone").use { b -> val ui = PaneState(); screen(b, sessionIn("session_changed~answered-alone"), ui = ui) { details(ui, IsolatedTags.alone); shot("answered-alone") } }
    }

    @Test fun `what it takes of the disk and the memory is there, and one that runs short is given more by one press`() {
        for (f in listOf("room-near-its-limit", "room-used-up", "room-not-counted-yet", "memory-stopped-a-program")) isolatedBed("session_changed~$f").use { b ->
            val ui = PaneState()
            screen(b, sessionIn("session_changed~$f"), ui = ui, h = 1200) {
                details(ui, IsolatedTags.room); shot("isolated-$f", h = 1200); val r = ui.isolated!!.room!!
                for (w in listOfNotNull(r.memory, r.memoryStops)) assertTrue(says(w), "$f: $w")
                val short = f.startsWith("room-near") || f.startsWith("room-used"); assertEquals(short, r.sizes.isNotEmpty(), f); assertEquals(short, says(r.moreTitle))
                if (short) {
                    b.answer("sealed.more_room", "sealed.more_room.answer"); val s = r.sizes.first(); press(IsolatedTags.moreRoom(s.label))
                    until("said") { says(WordsIsolated.moreRoomGiven(s.size!!)) }; assertEquals((s.size as nebrio.model.sealed.RoomSize.UpTo).gb.toLong(), b.got("sealed.more_room").single().o("disk").n("gb"))
                }
            }
        }
    }

    @Test fun `what it runs in, runs without, and what of its maker can't be read is said with what it may reach`() {
        for ((f, tell) in mapOf("held-off-settings" to { p: nebrio.isolated.IsolatedPicture -> p.heldOff }, "maker-unread" to { p: nebrio.isolated.IsolatedPicture -> p.makerUnread })) isolatedBed("session_changed~$f").use { b ->
            val ui = PaneState(); screen(b, sessionIn("session_changed~$f"), ui = ui) { details(ui, IsolatedTags.reach); val w = tell(ui.isolated!!)!!; assertTrue(says(w), w); ui.isolated!!.image?.let { assertTrue(says(it), it) } }
        }
    }

    // ---- allowing what was blocked

    @Test fun `allowing for this session names the very showing and what was read`() = isolatedBed("session_changed~allow-blocked").use { b ->
        screen(b, Choirbook) {
            until("the card") { has(BlockedTags.card) }; assertTrue(says("curl -sS https://scores.example.org/list.json")); shot("blocked")
            press(BlockedTags.choice(Choice.ThisSession)); until("sent") { b.got("menu.choose").size == 1 }
            val q = b.got("menu.choose").single(); assertEquals("show-90", q.s("showingId")); assertEquals("allow", q.o("press").s("kind")); assertEquals("this_session", q.o("press").s("choice"))
            assertEquals("e8146031d314ba1cd7816f1b8045859c94cd0dec51af39805d87cc7a0fcbf09b", q.o("press").s("digest"))
        }
    }

    @Test fun `always comes after the owner's hand, and isn't offered without one`() {
        isolatedBed("session_changed~allow-blocked").use { b -> screen(b, Choirbook) {
            press(BlockedTags.choice(Choice.Always)); until("the owner") { has(OwnerTags.yes) }; assertTrue(b.got("menu.choose").isEmpty()); shot("blocked-owner")
            press(OwnerTags.yes); until("sent") { b.got("menu.choose").singleOrNull()?.o("press")?.s("choice") == "always" } } }
        isolatedBed("session_changed~allow-blocked").use { b -> screen(b, Choirbook, where = unlocked3) { until("the card") { has(BlockedTags.card) }; assertFalse(has(BlockedTags.choice(Choice.Always))); assertTrue(has(BlockedTags.choice(Choice.ThisSession))); shot("blocked-no-owner") } }
    }

    @Test fun `another command meanwhile allows nothing, hidden characters are said, unknown choices are at the terminal`() {
        isolatedBed("session_changed~allow-blocked").use { b -> b.answer("menu.choose", "menu.choose.answer~blocked-changed"); screen(b, Choirbook) { press(BlockedTags.choice(Choice.ThisSession)); until("said") { says(nebrio.talk.Words.menuChanged()) }; shot("blocked-changed") } }
        isolatedBed("session_changed~allow-blocked-cleaned").use { b -> screen(b, Choirbook) { until("the card") { has(BlockedTags.card) }; assertTrue(says(nebrio.talk.WordsTalkFrame.cleaned)); assertFalse(has(BlockedTags.choice(Choice.Always))); shot("blocked-cleaned") } }
        isolatedBed("session_changed~allow-blocked-unknown-words").use { b -> screen(b, Choirbook) { until("the card") { has(BlockedTags.card) }; shot("blocked-unknown") } }
        isolatedBed("session_changed~allow-blocked", without = setOf("after_turn_prompts")).use { b -> screen(b, Choirbook) { until("the card") { has(BlockedTags.card) }; press(BlockedTags.choice(Choice.ThisSession)); until("said") { says(nebrio.talk.Words.notOnThisServer()) }; assertTrue(b.got("menu.choose").isEmpty(), "never sent to a server that doesn't know it") } }
        isolatedBed("session_changed~allow-blocked").use { b -> screen(b, Choirbook, 320, 700, 2f) { until("the card") { has(BlockedTags.card) }; shot("blocked-320-200", 320, 700) } }
    }

    // ---- the board

    private fun ComposeUiTest.board(ui: PaneState) { ui.openDetails(DetailsPart.Agents); until("the boxes") { has(AgentTags.list) } }

    @Test fun `everyone at work has a box in the details, sub-agents and isolated ones apart, no price is never nought`() = isolatedBed("session_changed~places-at-work").use { b ->
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            board(ui); until("rows") { has(AgentTags.box("h|agent-r1")) }; shot("board"); assertFalse(says("$0.00"))
            press(AgentTags.box("h|agent-r1")); until("the helper's page") { ui.pane == null && b.screen(Choirbook).picture.value.chat.helper != null }
        }
    }

    @Test fun `the board isn't asked more often than every three seconds, and not at all once left`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) {
            board(ui); until("asked") { b.got("session.board").size == 1 }
            repeat(3) { b.s.change("session_changed~sealed-found"); Thread.sleep(100) }; assertEquals(1, b.got("session.board").size)
            runOnIdle { ui.details = false }; until("the chat") { !ui.details }; b.w.clock.advanceBy(60_000); Thread.sleep(300); assertTrue(b.got("session.board").size <= 2)
        }
    }

    @Test fun `TS-34 the board shows a helper's last line as it came, covered, and whole in no other place`() = isolatedBed("session_changed~places-at-work").use { b ->
        b.answer("session.board", "session.board.answer") { ok -> (ok.a("rows").items[0] as JsonObject).o("last").let { it["text"] = jstr("Run deploy --token ⟦hidden⟧"); it["covered"] = jbool(true) } }
        val ui = PaneState()
        screen(b, Choirbook, ui = ui) { board(ui); until("rows") { has(AgentTags.box("h|agent-r1")) }; assertTrue(says("Run deploy --token ⟦hidden⟧")); assertTrue(onAllNodes(hasText("made-up", substring = true) and androidx.compose.ui.test.hasAnyAncestor(hasTestTag(AgentTags.list)), useUnmergedTree = true).fetchSemanticsNodes().isEmpty()); shot("board-covered") }
    }

    @Test fun `the board's other states`() {
        for (f in listOf("empty", "gone", "less-reach", "unknown-row")) isolatedBed().use { b -> b.answer("session.board", "session.board.answer~$f"); val ui = PaneState(); screen(b, Choirbook, h = 500, ui = ui) { board(ui); until("asked") { b.got("session.board").isNotEmpty() }; shot("board-$f", h = 500) } }
        isolatedBed().use { b -> val ui = PaneState(); screen(b, Choirbook, h = 700, ui = ui) { board(ui); until("rows") { has(AgentTags.box("h|agent-r1")) }; b.g.close(); until("off") { b.app.connections.view(b.key)?.value?.live == false }; shot("board-offline", h = 700) } }
        isolatedBed().use { b -> val ui = PaneState(); screen(b, Choirbook, 320, 700, 2f, ui = ui) { board(ui); shot("board-320-200", 320, 700) } }
    }
}
