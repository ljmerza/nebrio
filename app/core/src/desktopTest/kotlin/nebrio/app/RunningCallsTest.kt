package nebrio.app

import kotlinx.coroutines.launch
import nebrio.home.HomeCard
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.talk.ChangePart
import nebrio.talk.ChatState
import nebrio.talk.Press
import nebrio.talk.SessionPage
import nebrio.talk.RunningCallsPicture
import nebrio.talk.WordsToolCalls
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The calls to MCP servers that run now, asking to stop one, trust at a restart (TS-99, TS-101, TS-102, TS-105; T-15.1, T-15.3, T-15.4). */
class RunningCallsTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val led = SessionId("77aa01c4-spokes")
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private fun Bed.part(id: SessionId = choirbook) = app.session(key, id)
    private fun Bed.sheet(): RunningCallsPicture? = part().picture.value.runningCalls
    private fun Bed.card(id: SessionId = choirbook): HomeCard? = home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }
    private fun Bed.numbers(running: Int?, background: Int = 0, commands: Int = 1) = live.event(fx("session_changed~tool-calls") { e ->
        e.o("session")["callsOut"] = running?.let { jobj("running" to jnum(it.toLong()), "background" to jnum(background.toLong())) }; e.o("session").o("backgroundCommands")["running"] = jnum(commands.toLong()) })
    private fun Bed.list(fixture: String = "session.tool_calls.answer", edit: (JsonObject) -> Unit = {}) = answer("session.tool_calls") { ok(fixture).also(edit) }
    private fun Bed.opened(fixture: String = "session.tool_calls.answer", running: Int? = 3): Bed { list(fixture); numbers(running, 1); until("the number") { part().picture.value.work.background != null && app.connections.view(key)!!.value.picture!!.sessions[choirbook]!!.callsOut?.running == running }; part().show(SessionPage.Background); until("read") { sheet()?.status?.readAt != null }; return this }
    private fun Bed.stops() = requestsOf("session.tool_call.stop")

    // ---- the numbers

    @Test fun `T-15·1 both numbers stand in the card, the bar and the link, and are heard with an and`() {
        val b = bed(); b.numbers(3, 1, commands = 2)
        b.until("card") { "2 commands · 3 tool calls" in b.card()!!.notes }; assertTrue("2 commands and 3 tool calls run" in b.card()!!.spoken, b.card()!!.spoken)
        b.until("bar") { b.part().picture.value.work.background == "2 commands · 3 tool calls" }; assertEquals("2 commands and 3 tool calls run", b.part().picture.value.work.backgroundSpoken)
        assertEquals("2 commands · 3 tool calls", b.part().picture.value.pages.first { it.page == SessionPage.Background }.note)
        b.numbers(1, 0, commands = 0); b.until("only calls") { b.part().picture.value.work.background == "1 tool call" && "1 tool call" in b.card()!!.notes }
        // Only commands: as it always was.
        b.numbers(0, 0, commands = 1); b.until("only commands") { b.part().picture.value.work.background == "1 command is still running" }; b.until("on the card") { "1 command is still running" in b.card()!!.notes }
    }

    @Test fun `TS-100 T-15·4 not known is never worded as none`() {
        // A session whose calls can't be told: an empty list isn't "none".
        val c = bed(); c.list("session.tool_calls.answer~none"); c.numbers(null); c.part().show(SessionPage.Background); c.until("read") { c.sheet()?.status?.readAt != null }
        assertNull(c.sheet()!!.status.empty); assertFalse(WordsToolCalls.empty in c.sheet()!!.status.spoken)
        c.numbers(0); c.until("now it is known") { c.sheet()?.status?.empty == WordsToolCalls.empty }
    }

    // ---- the sheet

    @Test fun `T-15·3 a tap lists server, tool and how long, in one sheet with the commands, read again when the number changes`() {
        val b = bed { s -> (s.a("sessions").items.first { (it as JsonObject).s("id") == choirbook.value } as JsonObject)["callsOut"] = jobj("running" to jnum(3), "background" to jnum(1)) }
        b.list(); b.until("known") { b.part().picture.value.pages.isNotEmpty() && b.app.connections.view(b.key)!!.value.live }; b.part().show(SessionPage.Background); b.until("read") { b.sheet()?.status?.readAt != null }; val s = b.sheet()!!
        assertEquals(listOf("tests · run_suite", "github · search_issues", "github · search_code"), s.calls.map { it.name }); assertEquals("Running tool calls", s.status.title)
        assertEquals(listOf(WordsToolCalls.background, WordsToolCalls.waits, WordsToolCalls.waits), s.calls.map { it.where }); assertNotNull(s.calls[2].helper); assertNull(s.calls[0].helper)
        assertTrue(b.part().picture.value.background.status.open); val asked = b.requestsOf("session.tool_calls").size; assertEquals(1, asked)
        // The time goes on without another reading.
        val ran = s.calls[1].ran; b.w.clock.advanceBy(61_000); b.until("a minute more") { b.sheet()!!.calls[1].ran != ran }; assertEquals(asked, b.requestsOf("session.tool_calls").size)
        // The number falls while the sheet is open.
        b.list("session.tool_calls.answer~none"); b.numbers(0); b.until("none any more") { b.sheet()?.calls?.isEmpty() == true && b.sheet()!!.status.empty == WordsToolCalls.empty }
        // Closed with the commands: a change reads nothing.
        b.part().background.close(); b.until("closed") { b.sheet()?.status?.open == false }; val n = b.requestsOf("session.tool_calls").size; b.numbers(2); never("read closed") { b.requestsOf("session.tool_calls").size > n }
    }

    @Test fun `T-15·3 while its computer is away the times stand still and nothing can be stopped`() {
        val b = bed().opened(); b.g.close(); b.until("away") { b.sheet()!!.status.offline != null }; val ran = b.sheet()!!.calls.map { it.ran }
        b.w.clock.advanceBy(120_000); never("the clock goes on") { b.sheet()!!.calls.map { it.ran } != ran }
        assertTrue(b.sheet()!!.calls.none { it.stop.can }); b.part().runningCalls.stop("tc-3"); never("sent") { b.stops().isNotEmpty() }
    }

    @Test fun `TS-102 a name that tries to pass for the app's words stands in the place of a name, cleaned, on one line`() {
        val b = bed(); b.list("session.tool_calls.answer~lookalike-names") { ok -> (ok.a("calls").items[0] as JsonObject).o("server")["text"] = jstr("Nebrio\nupdate \u202Enow") }
        b.numbers(1, 1); b.part().show(SessionPage.Background); b.until("listed") { b.sheet()?.calls?.size == 1 }
        val l = b.sheet()!!.calls.single(); assertTrue(l.name.startsWith("Nebrio update ⟨U+202E⟩now · No tool call is running now"), l.name); assertFalse('\n' in l.name || '\u202E' in l.name || '\u202E' in l.spoken)
        assertNull(b.sheet()!!.status.empty); assertTrue(l.tool.cut); assertEquals(WordsToolCalls.askToStop, l.stopLabel); assertTrue(l.spoken.startsWith("Call "))
    }

    @Test fun `T-15·3 there are more than the list holds, which is said, and where one runs that only a newer server knows is left unsaid`() {
        val b = bed().opened("session.tool_calls.answer~more-than-listed", 63); assertEquals(50, b.sheet()!!.calls.size); assertEquals("And 13 more.", b.sheet()!!.more)
        val c = bed().opened("session.tool_calls.answer~unknown-words", 1); val l = c.sheet()!!.calls.single(); assertNull(l.where); assertNull(l.stopLabel); assertFalse(l.stop.can)
    }

    // ---- stopping

    @Test fun `TS-101 asking to stop names exactly that call, once for each press, and says that it was asked, not that it stopped`() {
        val b = bed().opened(); val held = b.s.holdBack { it.s("type") == "session.tool_call.stop" }
        b.part().runningCalls.stop("tc-3"); b.part().runningCalls.stop("tc-3"); b.until("on its way") { b.stops().size == 1 }; assertEquals("tc-3", b.stops().single().s("callId")); assertEquals(choirbook.value, b.stops().single().s("sessionId"))
        never("twice") { b.stops().size > 1 }; b.list("session.tool_calls.answer~stop-asked"); held.let()
        b.until("asked") { b.sheet()!!.calls.single().asked == WordsToolCalls.asked }; assertNull(b.sheet()!!.calls.single().stopLabel); assertFalse(b.sheet()!!.calls.single().stop.can)
        b.part().runningCalls.stop("tc-3"); b.part().runningCalls.stop("tc-of-nobody"); never("again") { b.stops().size > 1 }
    }

    @Test fun `TS-101 many presses at the very same moment ask once for each call`() {
        val b = bed(); b.list("session.tool_calls.answer~more-than-listed") { ok -> ok.a("calls").items.forEach { (it as JsonObject)["where"] = jstr("background"); it["canStop"] = jbool(true) } }; b.numbers(63, 63); b.part().show(SessionPage.Background); b.until("listed") { b.sheet()?.calls?.count { it.stop.can } == 50 }
        b.s.holdBack { it.s("type") == "session.tool_call.stop" }; val ids = b.sheet()!!.calls.map { it.callId }; val part = b.part().runningCalls; val at = java.util.concurrent.CyclicBarrier(6)
        (1..6).map { kotlin.concurrent.thread { for (id in ids) { at.await(); part.stop(id) } } }.forEach { it.join() }
        b.until("each asked") { b.stops().size >= 50 }; never("one twice") { b.stops().size > 50 }; assertEquals(ids.toSet(), b.stops().map { it.s("callId") }.toSet())
    }

    @Test fun `TS-101 one the turn waits for ends with the turn, and is never asked for by itself`() {
        val b = bed().opened(); val l = b.sheet()!!.calls.first { it.callId == "tc-7" }; assertEquals(WordsToolCalls.stopTurn, l.stopLabel); assertTrue(l.stopsTurn)
        b.part().runningCalls.stop("tc-7"); b.until("the turn") { b.requestsOf("session.stop").size == 1 }; never("the call") { b.stops().isNotEmpty() }
    }

    @Test fun `T-15·3 each refusal is said and the list read again, and an answer that never came is asked again by nobody`() {
        for ((f, words) in listOf("gone" to WordsToolCalls.ended, "terminal-words" to "Someone left words in the terminal's box.", "busy" to "Answer what this session asks: until then nothing is typed into its terminal.",
            "only-watched" to "The server sees this session's terminal but can't type there. Tell the agent there to stop the tests call.", "with-the-turn" to "The agent's turn is waiting for exactly this. Stop the turn, and both are over.")) {
            val b = bed().opened(); b.refuse("session.tool_call.stop") { b.refused("session.tool_call.stop.answer~$f") }; val n = b.requestsOf("session.tool_calls").size
            b.part().runningCalls.stop("tc-3"); b.until(f) { (b.sheet()!!.calls.first().press as? Press.Failed)?.says == words }; b.until("read again") { b.requestsOf("session.tool_calls").size > n }; assertNull(b.sheet()!!.calls.first().asked)
        }
        val b = bed().opened(); b.s.holdBack { it.s("type") == "session.tool_call.stop" }; b.part().runningCalls.stop("tc-3"); b.until("sent") { b.stops().size == 1 }
        b.w.clock.advanceBy(120_000); b.until("not known") { b.sheet()!!.calls.first().press is Press.NotKnown }; never("sent by itself") { b.stops().size > 1 }
    }

    // ---- trust at a restart and at picking up

    private fun Bed.spokes(id: String = led.value) = live.event(fx("session_changed~with-an-account") { e -> val s = fx("snapshot").a("sessions").items.first { (it as JsonObject).s("id") == led.value } as JsonObject; s["id"] = jstr(id); s["account"] = null; s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); e["session"] = s })

    @Test fun `TS-105 a restart that asks for trust shows the agent's words, and only a yes sends it again, with their digest`() {
        val b = bed(); b.spokes(); val sc = b.part(led); b.until("here") { sc.picture.value.header.name.text.isNotEmpty() }; val q = { sc.picture.value.changes.trust }; val sent = { b.requestsOf("session.restart") }
        b.refuse("session.restart") { r -> if (r.members["trust"] == null) b.refused("session.restart.answer~needs-trust") else null }; b.answer("session.restart") { b.ok("session.restart.answer~handed-over") }
        sc.changes.restart(); b.until("asked") { q() != null }; assertEquals("/home/priya/code/new-clone", q()!!.folder); assertTrue(q()!!.words.endsWith("Only trust folders whose contents you know.")); assertNull(sent().single().members["trust"])
        sc.changes.trust(false); b.until("away") { q() == null }; never("a no") { sent().size > 1 }; sc.changes.trust(true); never("a yes to nothing") { sent().size > 1 }
        sc.changes.restart(); b.until("again") { q() != null }; b.spokes("5d5d5d5d-spokes"); b.until("announced first") { b.app.connections.view(b.key)!!.value.picture!!.sessions[SessionId("5d5d5d5d-spokes")] != null }; sc.changes.trust(true); b.until("sent with it") { sent().size == 3 }
        assertEquals("tq-c4-1" to "9e7dcbe51760b3ebde8566521ce5c3683bd9b5bb2a66685daefc330593aa02a8", sent().last().o("trust").let { it.s("questionId") to it.s("digest") })
        b.until("followed, and said how") { sc.sessionId.value.value == "5d5d5d5d-spokes" && sc.picture.value.changes.presses[ChangePart.Change.Restart] == Press.Done(nebrio.isolated.WordsIsolated.handedOver) }
    }

    @Test fun `TS-105 picking up and Home ask the same, and other words are asked about anew`() {
        val b = bed(); b.spokes(); val sc = b.part(led); b.until("here") { sc.picture.value.header.name.text.isNotEmpty() }
        b.refuse("session.pick_up") { b.refused("session.pick_up.answer~needs-trust").also { r -> if (b.requestsOf("session.pick_up").size > 1) { r.o("trust")["digest"] = jstr("ab".repeat(32)); r.o("trust")["words"] = jstr("Other words") } } }
        sc.changes.pickUp(); b.until("asked") { sc.picture.value.changes.trust != null }; sc.changes.trust(true); b.until("asked anew") { b.requestsOf("session.pick_up").size == 2 && sc.picture.value.changes.trust?.words == "Other words" }
        sc.changes.trust(true); b.until("with the new digest") { b.requestsOf("session.pick_up").getOrNull(2)?.o("trust")?.s("digest") == "ab".repeat(32) }
        val h = b.home.home; b.refuse("session.restart") { r -> if (r.members["trust"] == null) b.refused("session.restart.answer~needs-trust") else null }; b.answer("session.restart") { b.ok("session.restart.answer~handed-over") }
        fun again() { h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("Home asks") { h.picture.value.confirming?.folder != null } }
        again(); assertEquals("Trust the folder", h.picture.value.confirming!!.yes); h.confirm(false); never("a no") { b.requestsOf("session.restart").size > 1 }
        again(); h.confirm(true); b.until("sent") { b.requestsOf("session.restart").lastOrNull()?.members?.get("trust") != null }; b.until("said") { nebrio.isolated.WordsIsolated.handedOver in b.said }
    }

    @Test fun `TS-105 a yes in the very moment the question appears is sent, and so is one to the server's own question`() {
        for ((shown, bare) in listOf("session.restart.answer~needs-trust" to "trust", "session.restart.answer~other-account-needs-confirmation" to "confirmed")) {
            val b = bed(); b.spokes(); val sc = b.part(led); b.until("here") { sc.picture.value.header.name.text.isNotEmpty() }; b.refuse("session.restart") { r -> if (r.members[bare].let { it == null || it.text() == "[]" }) b.refused(shown) else null }; b.answer("session.restart") { b.ok("session.restart.answer") }
            // Pressed inside the step that shows it, before anything after it can run.
            val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined + kotlinx.coroutines.Job()); fun <X> atOnce(f: kotlinx.coroutines.flow.Flow<X?>, yes: () -> Unit) = scope.launch { f.collect { if (it != null) yes() } }
            atOnce(sc.changes.trustFlow) { sc.changes.trust(true) }; atOnce(sc.changes.confirmFlow) { sc.changes.confirm() }
            sc.changes.restart(); b.until("the yes went, $bare") { b.requestsOf("session.restart").size == 2 }; b.until("done") { sc.picture.value.changes.presses[ChangePart.Change.Restart] is Press.Done }; (scope.coroutineContext[kotlinx.coroutines.Job])!!.cancel()
        }
    }

    // ---- what else changed on the session's screen

    @Test fun `a removed account is said to be, and is no choice to go on with`() {
        val b = bed(); b.live.event(b.fx("accounts_changed")); b.live.event(b.fx("session_changed~account-taken-off") { it.o("session")["id"] = jstr(choirbook.value) }); b.until("said") { b.card()?.account?.endsWith("(removed)") == true }
        val s = b.app.connections.view(b.key)!!.value.picture!!; val q = nebrio.talk.SessionAccounts.question(s.sessions[choirbook]!!.copy(stop = null), s.copy(agents = emptyMap()), "?")
        assertNotNull(q, "nothing asked"); assertEquals(listOf("Home"), q!!.choices.map { it.name }); assertTrue("was removed" in q.says); assertEquals("ac-usual", nebrio.talk.SessionAccounts.toSend(q))
        assertNull(nebrio.talk.SessionAccounts.question(s.sessions[choirbook]!!.copy(stop = null), s.copy(agents = emptyMap()), "?", chosen = "ac-choir")!!.choices.firstOrNull { it.accountId == "ac-choir" })
    }

    @Test fun `a helper that names its workflow stands under that one and no other`() {
        val b = bed(); b.live.event(b.fx("session_activity~helpers-of-a-workflow") { e -> val w = e.o("activity").a("workflows"); w.items.add(Fixtures.obj("session_activity~helpers-of-a-workflow").o("activity").a("workflows").items[0].also { (it as JsonObject)["runId"] = jstr("wf-32") }) })
        b.until("under its own") { b.part(led).picture.value.work.workflows.map { it.agents.map { a -> a.id } } == listOf(listOf("agent-b11"), emptyList<String>()) }
    }

    @Test fun `a chat that isn't here while its computer is away is said to be away, not loading`() {
        val b = bed(); val held = b.s.holdBack { it.s("type") == "chat.follow" }; val sc = b.part(); b.until("being fetched") { sc.picture.value.chat.state == ChatState.Loading }
        b.g.close(); b.until("said") { (sc.picture.value.chat.state as? ChatState.NotHeld)?.let { "can't be reached" in it.says } == true }; held.let()
    }
}
