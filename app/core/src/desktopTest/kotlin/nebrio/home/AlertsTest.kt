package nebrio.home

import nebrio.platform.*
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.AskReply
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.Household
import nebrio.testing.a
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.launch

class AlertsTest : Base() {
    private fun Kit.phone() = app.alerts.notifications.value
    private fun Kit.byId(id: String) = phone().firstOrNull { it.id == id }
    private fun askId(p: Paired, ask: String) = "ask|${p.key.value}|$ask"

    private fun askLater(snap: JsonObject) {
        val choirbook = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("choirbook") }
        (choirbook.a("asks").items[1] as JsonObject).let { it["openedAt"] = jnum(T0); it["announceAt"] = jnum(T0 + Household.HeldBack) }
    }

    private fun withoutAsk(session: String, ask: String): (JsonObject) -> Unit = { snap ->
        val s = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith(session) }
        s.a("asks").items.removeIf { (it as JsonObject).s("id") == ask }
    }

    // ---- announcing asks

    @Test fun `V-9 C-18 an ask held back for somebody at the keys and settled there makes no sound, another is announced at once`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"), edit = ::askLater)
        k.eventually("main ask announced") { k.byId(askId(p, "asked-7b")) != null }
        assertTrue("main ask sounds once", k.byId(askId(p, "asked-7b"))!!.sound || k.app.store.value.announced.asks[p.key]!!.any { it.value == "asked-7b" })
        assertNull("helper not yet", k.byId(askId(p, "ask-2")))
        // At the keyboard it is allowed four seconds later: the snapshot no longer has it.
        k.advance(4_000)
        p.resnap { askLater(it); withoutAsk("choirbook", "ask-2")(it) }
        k.eventually("settled in the picture") { k.w.view(p.key).picture!!.sessions.values.first().asks.none { it.id.value == "ask-2" } }
        k.caughtUp()
        k.advance(Household.HeldBack)
        k.caughtUp()
        k.never("helper announced", 400) { k.byId(askId(p, "ask-2")) != null }
        assertFalse(k.app.store.value.announced.asks[p.key]!!.any { it.value == "ask-2" })
    }

    @Test fun `V-9 an ask still open when its time comes is announced then, and not before`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"), edit = ::askLater)
        k.eventually("main") { k.byId(askId(p, "asked-7b")) != null }
        assertNull(k.byId(askId(p, "ask-2")))
        k.advance(Household.HeldBack - 2_000); k.caughtUp()
        assertNull("somebody may still be answering at the keyboard", k.byId(askId(p, "ask-2")))
        val told = k.byId(askId(p, "asked-7b"))!!.announcement
        // One notification for a session: it tells again for the next one, and says how many there are.
        k.w.until("helper announced", 3_000) { k.byId(askId(p, "asked-7b"))!!.let { it.text.endsWith("\nand 1 more") && it.announcement != told } }
        assertNull("no second one", k.byId(askId(p, "ask-2")))
        p.resnap { askLater(it); withoutAsk("choirbook", "asked-7b")(it) }
        k.eventually("the next one") { k.byId(askId(p, "ask-2")) != null && k.byId(askId(p, "asked-7b")) == null }
        val n = k.byId(askId(p, "ask-2"))!!
        assertEquals("Sub-agent: Count the descants", n.whose); assertTrue(n.text, n.text.endsWith("\n" + n.whose))
    }

    @Test fun `C-18 an ask is announced once across a reconnection and a restart, and goes when settled at the desktop`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("announced") { k.byId(askId(p, "asked-7b")) != null }
        val before = k.app.store.value.announced.asks[p.key]
        // Silent death: the connection drops, the app reconnects; the same ask is not announced again.
        p.live.drop()
        p.g.reopen()
        k.w.until("reconnected", 120_000, 1_000) { k.w.view(p.key).live && p.s.lives.size >= 2 }
        k.eventually("still there") { k.byId(askId(p, "asked-7b")) != null }
        assertFalse("no second sound", k.byId(askId(p, "asked-7b"))!!.sound)
        assertEquals(before, k.app.store.value.announced.asks[p.key])
        // Answered at the desktop while away: the fresh snapshot lacks it and the notification goes.
        p.resnap(withoutAsk("choirbook", "asked-7b"))
        k.eventually("withdrawn") { k.byId(askId(p, "asked-7b")) == null }
    }

    @Test fun `C-18 after the app restarts an ask already announced makes no sound`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry"))
        k.eventually("announced") { k.byId(askId(p, "ask-7d0")) != null }
        // The same phone, the app closed and opened again over the same files.
        val w2 = k.w.restart()
        val k2 = Kit(world = w2).closing()
        k2.eventually("live again") { k2.app.inputs.value.views.firstOrNull()?.live == true }
        k2.eventually("posted again") { k2.byId(askId(p, "ask-7d0")) != null }
        assertFalse(k2.byId(askId(p, "ask-7d0"))!!.sound)
    }

    // ---- buttons and presses

    @Test fun `V-11 CS-32 a long command shows its cut start with allow and refuse, a question its choices and a plan its two answers`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry", "tariffs"))
        k.eventually("three asks") { k.phone().count { it.kind == PhoneNotification.Kind.Ask } >= 3 }
        val tool = k.byId(askId(p, "asked-7b"))!!
        assertTrue(tool.cut); assertTrue(tool.covered)
        assertEquals(listOf(Press.Allow, Press.Refuse), tool.buttons.map { it.press })
        assertTrue(tool.spoken.contains("Shortened"))
        assertEquals(listOf("The harbour office", "The ferry company"), k.byId(askId(p, "ask-7d0"))!!.buttons.map { it.label })
        assertEquals(listOf(Press.Approve, Press.PlanOn), k.byId(askId(p, "ask-8e2"))!!.buttons.map { it.press })
    }

    @Test fun `CS-33 a notification never offers a lasting permission, and no press can make one`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        val n = k.byId(askId(p, "asked-7b"))!!
        assertTrue(n.buttons.none { it.label.contains("always", true) || it.label.contains("from now", true) })
        // Breaking it: every press there is maps to a once-only reply or nothing.
        val ask = k.w.view(p.key).picture!!.sessions.values.first().asks.first()
        for (press in listOf(Press.Allow, Press.Refuse, Press.Approve, Press.PlanOn, Press.Choose(0))) {
            val r = k.app.alerts.reply(ask, press)
            assertTrue("$press → $r", r == null || r == AskReply.AllowOnce || r is AskReply.Refuse)
        }
    }

    @Test fun `C-22 VS-2 allowing from a notification reaches the server that asked, via notification`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        val b = k.pair("vestry-mac", sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(b, "asked-7b")) != null }
        val n = k.byId(askId(b, "asked-7b"))!!
        assertTrue("names its server", n.title.contains("vestry-mac"))
        assertEquals(PressResult.Sent, k.app.alerts.press(n.opens, Press.Allow))
        k.eventually("answered") { b.s.done.any { it.s("type") == "ask.answer" } }
        val req = b.s.done.first { it.s("type") == "ask.answer" }
        assertEquals("notification", req.s("via"))
        assertEquals("asked-7b", req.s("askId"))
        assertTrue(a.s.requests.none { it.s("type") == "ask.answer" })
        assertEquals(AnsweredVia.Notification, k.replies.sent.single().third)
    }

    @Test fun `V-10 VS-4 allowed on the phone as the terminal refused first - it says it was settled on the computer`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        p.s.policy = { req -> if (req.s("type") == "ask.answer") FakeServer.Policy.Refuse(Fixtures.obj("ask.answer.answer~already-settled").o("refused")) else FakeServer.Policy.Answer }
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        assertEquals(PressResult.Sent, k.app.alerts.press(k.byId(askId(p, "asked-7b"))!!.opens, Press.Allow))
        try { k.eventually("settled words") { k.byId(askId(p, "asked-7b"))?.state == WordsAlerts.settledOnComputer } }
        catch (e: AssertionError) { throw AssertionError("${e.message}: ${k.byId(askId(p, "asked-7b"))} sent=${k.replies.sent} asked=${p.s.requests.map { it.s("type") }}") }
        assertTrue(k.byId(askId(p, "asked-7b"))!!.buttons.isEmpty())
    }

    @Test fun `V-10 VS-4 order - a press while the view still says connected but the connection can't carry it`() {
        // The view stops saying "connected" before the channel goes. A gate on the connection's cache write holds its end
        // open: there, view and channel agree.
        // Once the view says it isn't connected, a press sends nothing and says it isn't connected, buttons back;
        // pressed again once connected, the server's "already settled" is told.
        val files = nebrio.testing.GatedFileStore(nebrio.platform.InMemoryFileStore())
        val k = Kit(world = nebrio.testing.World(clock = nebrio.platform.VirtualClock(T0), files = files)).closing()
        val p = k.pair(sessions = listOf("choirbook"))
        p.s.policy = { req -> if (req.s("type") == "ask.answer") FakeServer.Policy.Refuse(Fixtures.obj("ask.answer.answer~already-settled").o("refused")) else FakeServer.Policy.Answer }
        val id = askId(p, "asked-7b")
        k.eventually("posted") { k.byId(id) != null }
        // Something new for the connection's cache to keep, so the end of the connection writes it.
        val before = k.w.view(p.key).picture
        p.live.event("providers_changed")
        k.eventually("event in") { k.w.view(p.key).picture !== before }
        files.gate { name, _ -> name.startsWith("picture-") }
        // The view stops saying "connected" first and only then does the channel go. That moment is held open every time: whatever waits for the
        // channel's end without a dispatcher of its own runs inside its going, after the view and before the channel is gone.
        val channel = k.w.server(p.key).connection.live.value!!
        val going = java.util.concurrent.CountDownLatch(1)
        val setFree = java.util.concurrent.CountDownLatch(1)
        val holder = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).launch {
            channel.ended.await(); going.countDown(); setFree.await(20, java.util.concurrent.TimeUnit.SECONDS)
        }
        // The port refuses from now on, so the connection stays down until the test opens it again.
        p.g.refuse()
        p.live.drop()
        try {
            try {
                files.awaitHeld(15)
                assertEquals("the view says connected only with a channel", k.w.view(p.key).live, k.w.server(p.key).connection.live.value != null)
            } finally { files.release() }
            assertTrue("the channel going", going.await(15, java.util.concurrent.TimeUnit.SECONDS))
            assertFalse("shown no connection before the channel goes", k.w.view(p.key).live)
            // A press in this very moment sends nothing and says so, buttons back: never "not known" for what never
            // left, though the channel isn't gone yet.
            assertEquals(PressResult.NotConnected, k.app.alerts.press(k.byId(id)!!.opens, Press.Allow))
            k.eventually("said not connected") { k.byId(id)?.state == WordsAlerts.notConnected(k.w.view(p.key).name) }
            assertEquals("buttons back", listOf(Press.Allow, Press.Refuse), k.byId(id)!!.buttons.map { it.press })
        } finally { setFree.countDown(); holder.cancel() }
        k.eventually("then the channel gone") { k.w.server(p.key).connection.live.value == null }
        assertNull("nothing can carry a request", k.w.server(p.key).connection.live.value)
        assertTrue("nothing went", p.s.requests.none { it.s("type") == "ask.answer" })
        p.g.reopen()
        k.w.until("reconnected", 120_000, 1_000) { k.w.view(p.key).live && k.w.server(p.key).connection.live.value != null }
        assertEquals(PressResult.Sent, k.app.alerts.press(k.byId(id)!!.opens, Press.Allow))
        k.eventually("settled words") { k.byId(id)?.state == WordsAlerts.settledOnComputer }
        assertTrue(k.byId(id)!!.buttons.isEmpty())
        assertEquals(1, p.s.requests.count { it.s("type") == "ask.answer" })
    }

    @Test fun `VS-4 VS-6 a press after the ask moved on presses nothing and says so`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        val opens = k.byId(askId(p, "asked-7b"))!!.opens
        // The ask is replaced by another before the press: the old notification's press goes nowhere.
        p.resnap(withoutAsk("choirbook", "asked-7b"))
        k.eventually("gone from the picture") { k.w.view(p.key).picture!!.sessions.values.first().asks.none { it.id.value == "asked-7b" } }
        val r = k.app.alerts.press(opens, Press.Allow)
        assertTrue(r == PressResult.MovedOn || r == PressResult.Ignored)
        k.never("sent", 200) { p.s.requests.any { it.s("type") == "ask.answer" } }
    }

    @Test fun `V-10 the answer never arrived - the notification says it and can be answered again`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        p.s.policy = { req -> if (req.s("type") == "ask.answer") FakeServer.Policy.Refuse(jobj("cause" to jstr("server_broke"), "says" to jstr("It broke."), "retry" to jstr("no"))) else FakeServer.Policy.Answer }
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        k.app.alerts.press(k.byId(askId(p, "asked-7b"))!!.opens, Press.Allow)
        k.eventually("failed words") { k.byId(askId(p, "asked-7b"))?.state != null && k.byId(askId(p, "asked-7b"))?.state != WordsAlerts.onItsWay }
        assertEquals(2, k.byId(askId(p, "asked-7b"))!!.buttons.size)
    }

    @Test fun `CS-29 a command not issued by the app is ignored, a used one isn't replayed`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        assertEquals(PressResult.Ignored, k.app.alerts.press("a-made-up-by-another-app", Press.Allow))
        assertEquals(PressResult.Ignored, k.app.alerts.press(askId(p, "asked-7b"), Press.Allow))
        k.never("sent", 200) { p.s.requests.any { it.s("type") == "ask.answer" } }
        // A tap opens it; the same id again (from recent apps) does nothing.
        val id = k.byId(askId(p, "asked-7b"))!!.opens
        assertTrue(k.app.arrivals.arrive(id))
        assertFalse(k.app.arrivals.arrive(id))
    }

    @Test fun `CS-34 VS-5 VS-18 a locked phone sees only that something wants the person, and answers nothing until unlocked`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        val n = k.byId(askId(p, "asked-7b"))!!
        assertEquals("Needs input on attic-box", n.locked)
        assertFalse(n.locked.contains("npm"))
        k.parts.device.lockedFlow.value = true
        assertEquals(PressResult.NeedsUnlock, k.app.alerts.press(n.opens, Press.Allow))
        k.never("sent", 200) { p.s.requests.any { it.s("type") == "ask.answer" } }
        k.parts.device.lockedFlow.value = false
        assertEquals(PressResult.Sent, k.app.alerts.press(n.opens, Press.Allow))
        k.eventually("sent once unlocked") { p.s.done.any { it.s("type") == "ask.answer" } }
    }

    @Test fun `C-23 CS-61 a press on an old notification of a forgotten server is sent nowhere`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook"))
        val b = k.pair("vestry-mac", sessions = listOf("choirbook"))
        k.eventually("both posted") { k.byId(askId(a, "asked-7b")) != null && k.byId(askId(b, "asked-7b")) != null }
        val old = k.byId(askId(b, "asked-7b"))!!.opens
        k.app.servers.confirmForget(b.key)
        k.app.servers.answer(true)
        k.eventually("forgotten") { k.w.connections.server(b.key) == null }
        k.eventually("its notifications gone") { k.phone().none { it.server == b.key } }
        val r = k.app.alerts.press(old, Press.Allow)
        assertTrue("$r", r == PressResult.Ignored || r == PressResult.Dropped)
        k.never("sent", 300) { a.s.requests.any { it.s("type") == "ask.answer" } }
        assertTrue(b.s.requests.none { it.s("type") == "ask.answer" })
    }

    @Test fun `CS-62 a press for a server that isn't connected sends nothing and says so`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("posted") { k.byId(askId(p, "asked-7b")) != null }
        val opens = k.byId(askId(p, "asked-7b"))!!.opens
        p.g.refuse()
        p.live.drop()
        k.eventually("not live") { !k.w.view(p.key).live }
        assertEquals(PressResult.NotConnected, k.app.alerts.press(opens, Press.Allow))
        assertEquals(WordsAlerts.notConnected("attic-box"), k.byId(askId(p, "asked-7b"))!!.state)
    }

    // ---- what became of a session

    private fun Paired.change(session: JsonObject) = live.event(Kit.changed(session))

    @Test fun `V-2 finished is told only when truly at rest, once, after a quiet moment`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val outId = "out|${p.key.value}|${Kit.sid("spokes").value}"
        // The main agent stopped talking, helpers still read: still at work, no "finished".
        k.advance(5_000)
        assertNull(k.byId(outId))
        val s = Kit.session("spokes")
        Kit.state(s, "at_rest", "outcome" to "done")
        s["lastWords"] = jobj("text" to jstr("Exported 1,204 rows."), "cut" to nebrio.testing.jbool(false), "covered" to nebrio.testing.jbool(false), "cleaned" to nebrio.testing.jbool(false))
        s["lastReadableAt"] = jnum(T0 + 5_000)
        p.change(s)
        k.eventually("completed") { k.w.view(p.key).picture!!.sessions.values.first().group == nebrio.model.sessions.Group.Resting }
        k.caughtUp()
        assertNull("not in the gap", k.byId(outId))
        k.w.until("finished", 5_000) { k.byId(outId) != null }
        val n = k.byId(outId)!!
        assertEquals(PhoneNotification.Kind.Finished, n.kind)
        assertEquals("Exported 1,204 rows.", n.text)
        // A second picture of the same rest announces nothing new.
        val rested = k.w.view(p.key).picture
        p.resnap { snap -> snap.a("sessions").items.clear(); snap.a("sessions").items.add(s) }
        k.eventually("second picture") { k.w.view(p.key).picture !== rested }
        k.caughtUp()
        k.advance(3_000)
        k.caughtUp()
        assertEquals(1, k.phone().count { it.id == outId })
        assertFalse(k.byId(outId)!!.sound)
    }

    @Test fun `V-2 a turn that goes back to work within the quiet moment is not told as finished`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val outId = "out|${p.key.value}|${Kit.sid("spokes").value}"
        val s = Kit.session("spokes")
        Kit.state(s, "at_rest", "outcome" to "done")
        p.change(s)
        k.eventually("completed") { k.w.view(p.key).picture!!.sessions.values.first().state is nebrio.model.sessions.SessionState.Resting }
        k.caughtUp()
        k.advance(1_000)
        val w = Kit.session("spokes")
        p.change(w)
        k.eventually("at work again") { k.w.view(p.key).picture!!.sessions.values.first().state is nebrio.model.sessions.SessionState.Working }
        k.caughtUp()
        k.advance(3_000)
        k.caughtUp()
        k.never("finished", 300) { k.byId(outId) != null }
    }

    @Test fun `V-4 the agent ends with a question - waiting for the person, announced with the question`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val s = Fixtures.obj("session_changed~question-in-words").o("session")
        s["id"] = jstr(Kit.sid("spokes").value)
        p.change(s)
        k.eventually("needs input") { k.w.view(p.key).picture!!.sessions.values.first().group == nebrio.model.sessions.Group.Waiting }
        val outId = "out|${p.key.value}|${Kit.sid("spokes").value}"
        k.w.until("waiting for words", 5_000) { k.byId(outId) != null }
        assertEquals(PhoneNotification.Kind.WaitingForWords, k.byId(outId)!!.kind)
    }

    @Test fun `a choice at the terminal is told at once and goes with the menu, also when the session is at rest right after`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val outId = "out|${p.key.value}|${Kit.sid("spokes").value}"
        val s = Kit.session("spokes")
        Kit.state(s, "asks_you", "by" to "menu")
        s["menu"] = jobj("kind" to jstr("unreadable"), "showingId" to jstr("m1"))
        p.change(s)
        k.eventually("told") { k.byId(outId)?.kind == PhoneNotification.Kind.YoursNow }
        val after = Kit.session("spokes")
        Kit.state(after, "at_rest", "outcome" to "stopped")
        p.change(after)
        k.eventually("gone") { k.byId(outId) == null }
    }

    @Test fun `failed is told at once, a restart's old failure is not`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes", "garden"))
        val outId = "out|${p.key.value}|${Kit.sid("spokes").value}"
        val s = Kit.session("spokes")
        Kit.state(s, "at_rest", "outcome" to "failed")
        s["failure"] = jobj("text" to jstr("tests crashed"), "cut" to nebrio.testing.jbool(false), "covered" to nebrio.testing.jbool(false), "cleaned" to nebrio.testing.jbool(false))
        p.change(s)
        k.eventually("failed told") { k.byId(outId)?.kind == PhoneNotification.Kind.Failed }
        // garden was already cut off when the app first saw it: nothing is announced for it.
        assertNull(k.byId("out|${p.key.value}|${Kit.sid("garden").value}"))
    }

    // ---- accounts, providers, battery, updates

    @Test fun `A-1 A-3 a limit gives one quiet notification, a corrected end alerts nobody again`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val id = "acct|${p.key.value}|claude_code"
        k.caughtUp(); k.never("told while nothing stands still for it") { k.byId(id) != null }
        p.live.event(Kit.standsStill("spokes"))
        k.eventually("limit") { k.byId(id) != null }
        val n = k.byId(id)!!
        assertEquals(PhoneNotification.Kind.Limit, n.kind)
        assertTrue(n.quiet)
        assertTrue(n.text, n.text.contains("is reached") && n.text.contains("continue at"))
        val agent = nebrio.testing.Household.snapshot().a("agents").items.first() as JsonObject
        agent.o("account").o("trouble")["endsAt"] = jnum(1797247260000)
        p.live.event(jobj("type" to jstr("agent_changed"), "agent" to agent))
        k.eventually("time changed") { k.byId(id)!!.text != n.text }
        assertFalse(k.byId(id)!!.sound)
        assertEquals(1, k.app.store.value.announced.troubleOccurrences[p.key]!!.count { it.contains("oc-cc-1") })
    }

    @Test fun `A-11 a revoked sign-in gives one notification naming the server`() {
        val k = Kit().closing()
        val p = k.pair("Marlow", sessions = listOf("spokes"))
        p.live.event("agent_changed~signed-out"); p.live.event(Kit.standsStill("spokes", "stopped-sign-in"))
        val id = "acct|${p.key.value}|claude_code"
        k.eventually("signed out told") { k.byId(id)?.kind == PhoneNotification.Kind.Account }
        assertTrue(k.byId(id)!!.title.contains("Marlow"))
        p.live.event("agent_changed~signed-out")
        k.advance(1_000)
        assertEquals(1, k.app.store.value.announced.troubleOccurrences[p.key]!!.count { it.contains("oc-cc-1") })
    }

    @Test fun `AS-27 out of credit tells how many wait, topped up tells they can go on, and nothing starts`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val id = "prov|${p.key.value}|pv-basalt"
        k.eventually("credit") { k.byId(id) != null }
        assertTrue(k.byId(id)!!.text, k.byId(id)!!.text.contains("This holds up 2 sessions."))
        val ev = Fixtures.obj("providers_changed")
        ev.a("providers").items.map { it as JsonObject }.first { it.s("id") == "pv-basalt" }.members.remove("trouble")
        p.live.event(ev)
        k.eventually("credit back") { k.byId("credit|${p.key.value}|pv-basalt") != null }
        assertNull(k.byId(id))
        assertTrue(k.byId("credit|${p.key.value}|pv-basalt")!!.text.contains("Its 2 sessions continue when you say so"))
        assertTrue(p.s.requests.none { it.s("type") == "session.go_on" })
    }

    /** A provider that is rate limiting since this moment. */
    private fun pausedNow(since: Long = T0) = Fixtures.obj("providers_changed~paused").also { e -> e.a("providers").items.map { it as JsonObject }.first { it.s("id") == "pv-basalt" }.o("trouble")["since"] = jnum(since) }

    @Test fun `a rate limit for two minutes keeps the phone silent, AS-30 provider trouble is not account trouble`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        p.live.event(pausedNow())
        k.eventually("picture has it") { k.w.view(p.key).picture!!.providers!!.any { it.trouble?.kind == nebrio.model.accounts.ProviderHindrance.Kind.Paused } }
        // Judged only once Home has taken the picture in (before that the snapshot's no-credit notice is still up).
        k.caughtUp()
        k.never("rate limit alert") { k.byId("prov|${p.key.value}|pv-basalt") != null }
        assertTrue(k.app.store.value.announced.troubleOccurrences[p.key]!!.none { it.contains("oc-pv-paused") })
        assertTrue(k.phone().filter { it.kind == PhoneNotification.Kind.Account || it.kind == PhoneNotification.Kind.Limit }.none { it.text.contains("Basalt relay") })
    }

    @Test fun `order - the connection's picture has the rate limit before Home has taken it in`() {
        // The connection goes first and Home is held back. What the phone shows meanwhile is the snapshot's
        // no-credit notice, already posted under the same id; once Home takes in the rate limit it goes, and nothing sounds.
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val id = "prov|${p.key.value}|pv-basalt"
        k.eventually("no credit told") { k.byId(id) != null }
        val spentUp = k.byId(id)!!
        k.home.hold()
        try {
            p.live.event(pausedNow())
            k.eventually("picture has it") { k.w.view(p.key).picture!!.providers!!.any { it.trouble?.kind == nebrio.model.accounts.ProviderHindrance.Kind.Paused } }
            assertEquals("still the no-credit notice, untouched", spentUp, k.byId(id))
            assertTrue(spentUp.text, spentUp.text.contains("there is none left") && !spentUp.text.contains("is rate limiting"))
        } finally { k.home.release() }
        k.caughtUp()
        assertNull("the no-credit notice is withdrawn", k.byId(id))
        k.never("rate limit alert") { k.byId(id) != null }
        assertTrue(k.app.store.value.announced.troubleOccurrences[p.key]!!.none { it.contains("oc-pv-paused") })
    }

    @Test fun `a break that lasts is told after a quarter of an hour, while a session stands still for it`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes")); val id = "prov|${p.key.value}|pv-basalt"
        // It will have lasted a quarter of an hour in one minute.
        p.live.event(pausedNow(k.w.clock.now() - Alerts.PASSING_TROUBLE_MILLIS + 60_000))
        k.eventually("picture has it") { k.w.view(p.key).picture!!.providers!!.any { it.trouble?.kind == nebrio.model.accounts.ProviderHindrance.Kind.Paused } }
        k.caughtUp(); k.never("told before") { k.byId(id) != null }
        k.advance(61_000)
        k.eventually("told") { k.byId(id)?.text?.contains("is rate limiting") == true }; assertTrue("it ends by itself", k.byId(id)!!.quiet)
    }

    @Test fun `a cap the person set is told as a cap, and topping up isn't suggested`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        val ev = Fixtures.obj("providers_changed")
        (ev.a("providers").items.map { it as JsonObject }.first { it.s("id") == "pv-basalt" }.o("trouble"))["kind"] = jstr("cap_reached")
        p.live.event(ev)
        val id = "prov|${p.key.value}|pv-basalt"
        // Worded as the same card on Home: the cap set on the key, which topping up doesn't fix.
        k.eventually("cap") { k.byId(id)?.text?.contains("spending limit of the key") == true }
        assertTrue(k.byId(id)!!.text.contains("More credit wouldn't help"))
    }

    private fun battery(percent: Int, power: String): (JsonObject) -> Unit = { snap ->
        snap.o("server")["machine"] = jstr("mac")
        snap.o("server")["battery"] = jobj("kind" to jstr("reading"), "percent" to jnum(percent.toLong()), "power" to jstr(power), "enoughForMinutes" to jnum(50), "readAt" to jnum(T0))
    }

    @Test fun `A-52 a battery is told once when it gets low, once more when it is about to run out, and anew after charging`() {
        val k = Kit().closing()
        val p = k.pair("Fennel", sessions = listOf("docs"), edit = battery(31, "on_battery"))
        val id = "batt|${p.key.value}"
        fun seen(percent: Int) { k.eventually("$percent in the picture") { (k.w.view(p.key).picture!!.facts.battery as? nebrio.model.connection.Battery.Reading)?.percent == percent }; k.caughtUp() }
        k.never("alert at 31") { k.byId(id) != null }
        p.resnap(battery(30, "on_battery"))
        k.eventually("getting low") { k.byId(id)?.text?.contains("getting low") == true }
        k.app.alerts.swipedAway(id)
        p.resnap(battery(13, "on_battery")); seen(13)
        k.never("again at 13") { k.byId(id) != null }
        p.resnap(battery(12, "on_battery"))
        k.eventually("about to run out") { k.byId(id)?.text?.contains("about to run out") == true }
        k.app.alerts.swipedAway(id)
        p.resnap(battery(5, "on_battery")); seen(5)
        k.never("a third time") { k.byId(id) != null }
        p.resnap(battery(45, "on_battery")); seen(45); p.resnap(battery(18, "on_battery")); seen(18)
        k.never("again before it was charged") { k.byId(id) != null }
        p.resnap(battery(45, "charging")); seen(45)
        assertNotNull("not charged enough", k.app.store.value.announced.batteryWarned[p.key])
        p.resnap(battery(46, "charging"))
        k.eventually("re-armed") { k.app.store.value.announced.batteryWarned[p.key] == null }
        p.resnap(battery(20, "on_battery"))
        k.eventually("told anew") { k.byId(id)?.text == "Fennel: getting low, some 50 min left" }
        assertEquals("without the minutes the share stands there", "Fennel: getting low, 17% left", WordsAlerts.battery("Fennel", 17, null, out = false))
        p.resnap(battery(46, "on_battery"))
        k.eventually("gone once it isn't low any more") { k.byId(id) == null }
    }

    @Test fun `C-41 a failed server update is told once with reason and next try, and once more when it gives up`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        val id = "supd|${p.key.value}"
        p.live.event("server_update_changed~failed")
        k.eventually("failed told") { k.byId(id) != null }
        val first = k.byId(id)!!
        assertTrue(first.text, first.text.contains("didn't start within 2 minutes") && first.text.contains("Tried again"))
        p.live.event("server_update_changed~failed")
        k.advance(1_000)
        k.eventually("taken in again, without a sound") { k.byId(id)?.sound == false }
        k.caughtUp()
        assertFalse(k.byId(id)!!.sound)
        p.live.event("server_update_changed~gave-up")
        k.eventually("gave up told") { k.byId(id)!!.text.contains("Not tried again by itself") }
        assertEquals(2, k.app.store.value.announced.troubleOccurrences[p.key]!!.count { it.startsWith("supd|") })
        // News of a failure goes when it stops being true.
        p.resnap()
        k.eventually("gone") { k.byId(id) == null }
    }

    @Test fun `C-41 a failed server update is told in its own words when its card comes after the picture`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        val id = "supd|${p.key.value}"
        fun lateAfter(event: String, seen: () -> Unit) {
            k.standing.late.value = k.standing.cards(p.key).value
            p.live.event(event)
            k.eventually("Home has the picture") { k.app.inputs.value.views == k.w.connections.views.value && k.app.inputs.value.view(p.key)!!.picture!!.serverUpdate?.failure?.let { (it.nextTryAt == null) == event.endsWith("gave-up") } == true }
            k.caughtUp(); seen()
            k.standing.late.value = null
        }
        lateAfter("server_update_changed~failed") { assertNull(k.byId(id)) }
        k.eventually("failed told") { k.byId(id) != null }
        // Counted when it sounds, and kept; [sound] itself is over with the next picture.
        val told = k.byId(id)!!.announcement
        assertTrue("told with a sound", told > 0)
        lateAfter("server_update_changed~gave-up") {
            assertEquals(told, k.byId(id)!!.announcement); assertTrue(k.byId(id)!!.text.contains("Tried again"))
        }
        k.eventually("gave up told") { k.byId(id)!!.text.contains("Not tried again by itself") }
        assertTrue("told again with a sound", k.byId(id)!!.announcement > told)
    }

    @Test fun `C-37 an app offer is told once per version`() {
        val k = Kit(version = "0.9.0" to 9_000L).closing()
        val p = k.pair(sessions = listOf("docs"))
        k.eventually("offer") { k.byId("app|offer") != null }
        k.app.alerts.swipedAway("app|offer")
        val offered = k.w.view(p.key).picture
        p.resnap()
        k.eventually("second picture") { k.w.view(p.key).picture !== offered }
        k.caughtUp()
        k.never("repeated") { k.byId("app|offer") != null }
        assertEquals(setOf(1_000_000L), k.app.store.value.announced.appVersionsOffered)
        p.live.event("app_offer_changed")
        k.eventually("1.1.0 offered") { k.byId("app|offer")?.text?.contains("1.1.0") == true }
    }

    @Test fun `a new device paired with the server is told once`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        val ev = Fixtures.obj("devices_changed")
        if (ev.members["paired"] == null) ev["paired"] = (ev.a("devices").items.last() as JsonObject)
        p.live.event(ev)
        k.eventually("told") { k.phone().any { it.kind == PhoneNotification.Kind.DevicePaired } }
        p.live.event(Fixtures.obj("devices_changed").also { e -> e["paired"] = ev.members["paired"] })
        k.advance(500)
        assertEquals(1, k.phone().count { it.kind == PhoneNotification.Kind.DevicePaired })
    }

    // ---- banners, choices, keep-alive, desktop

    @Test fun `with the app on screen a banner takes the notification's place, a dismissed one doesn't pop straight back`() {
        val k = Kit().closing()
        k.parts.device.onScreenFlow.value = true
        val p = k.pair(sessions = listOf("ferry", "tariffs"), edit = withoutAsk("tariffs", "ask-8e2"))
        k.eventually("banner") { k.app.alerts.banner.value?.notification?.kind == PhoneNotification.Kind.Ask }
        assertTrue(k.phone().none { it.kind == PhoneNotification.Kind.Ask })
        k.app.alerts.dismissBanner()
        assertNull(k.app.alerts.banner.value)
        p.s.snapshotEdit = { Kit.keep(it, listOf("ferry", "tariffs")) }
        p.resnap()  // the plan's ask appears now
        k.eventually("plan in") { k.w.view(p.key).picture!!.sessions.values.any { s -> s.asks.any { it.id.value == "ask-8e2" } } }
        k.caughtUp()
        assertTrue("Home took the plan's ask in", k.app.store.value.announced.asks[p.key]!!.any { it.value == "ask-8e2" })
        k.never("same kind straight back") { k.app.alerts.banner.value != null }
    }

    @Test fun `CS-62 a banner offers nothing while its server isn't connected, says so, and offers it again after`() {
        val k = Kit().closing()
        k.parts.device.onScreenFlow.value = true
        val p = k.pair(sessions = listOf("tariffs"))
        fun shown() = k.app.alerts.banner.value?.notification
        k.eventually("banner") { shown()?.buttons?.any { it.press == Press.Approve } == true }
        p.g.refuse(); p.live.drop()
        k.eventually("no answer offered") { shown()?.buttons?.isEmpty() == true }
        assertEquals("Can't reach attic-box, so nothing can be done there now.", shown()!!.state)
        p.g.reopen()
        k.w.until("back on the line", 600_000) { k.w.view(p.key).live }
        k.eventually("offered again") { shown()?.buttons?.any { it.press == Press.Approve } == true && shown()?.state == null }
    }

    @Test fun `switched-off kinds are not delivered, now or later`() {
        val k = Kit().closing()
        k.app.alerts.prefs { it.copy(questions = false) }
        val p = k.pair(sessions = listOf("ferry"))
        k.never("question posted") { k.phone().any { it.kind == PhoneNotification.Kind.Ask } }
        k.app.alerts.prefs { it.copy(questions = true) }
        val off = k.w.view(p.key).picture
        p.resnap()
        k.eventually("second picture") { k.w.view(p.key).picture !== off }
        k.caughtUp()
        k.never("delivered later") { k.phone().any { it.kind == PhoneNotification.Kind.Ask } }
        // The one place the choice is kept, as the settings page reads it (it asks first before turning questions off).
        assertTrue(k.app.choices.prefs.value.questions)
    }

    @Test fun `C-21 the standing notification says how it stands, Disconnect keeps the phone quiet until the person connects again, also when the app is opened`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "spokes")) { s -> (s.a("agents").items.first() as JsonObject)["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan")) }
        k.eventually("keep alive") { k.app.alerts.keepAlive.value != null }
        val ka = k.app.alerts.keepAlive.value!!
        assertEquals("Print the alto parts needs input on attic-box", ka.says)
        assertEquals("Disconnect", ka.disconnect)
        k.app.alerts.disconnect()
        k.eventually("disconnected") { k.w.reach(p.key) == nebrio.model.connection.Reachability.DisconnectedByPerson }
        k.eventually("notice gone") { k.app.alerts.keepAlive.value == null }
        k.advance(60_000)
        assertEquals(nebrio.model.connection.Reachability.DisconnectedByPerson, k.w.reach(p.key))
        k.app.arrivals.appOpened()
        k.never("connected by opening the app") { k.w.view(p.key).live }
        val card = k.app.home.picture.value.notices.single { it.kind == NoticeCard.Kind.Disconnected }
        assertEquals(WordsHome.connectAgain, card.actions.single().label)
        k.app.home.act(card, card.actions.single())
        k.w.until("back on the line", 30_000) { k.w.view(p.key).live }
    }

    @Test fun `CS-35 the desktop's alert says who asks, never what would run, and carries no answer`() {
        val k = Kit(desktop = true).closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("desktop alert") { k.app.alerts.desktop.value.isNotEmpty() }
        val d = k.app.alerts.desktop.value
        assertTrue(d.any { it.text == "Print the alto parts on attic-box needs input" })
        assertTrue(d.none { it.text.contains("npm") || it.text.contains("curl") || it.text.contains("csv.ts") })
        assertTrue("no phone notifications on the desktop", k.phone().isEmpty())
        assertTrue(k.app.alerts.title.value.contains(WordsHome.needYou(1)))
        assertNotNull(k.app.alerts.desktopNote)
    }

    @Test fun `a desktop without a tray still counts in the window title and says alerts can't appear`() {
        val k = Kit(desktop = true, tray = false).closing()
        k.pair(sessions = listOf("choirbook", "ferry"))
        k.eventually("title") { k.app.alerts.title.value == "Nebrio (${WordsHome.needYou(2)})" }
        assertTrue(k.app.alerts.desktop.value.isEmpty())
        assertEquals(nebrio.window.WordsWindow.noTray, k.app.alerts.desktopNote)
    }

    @Test fun `on the phone every notification names its server once there is more than one`() {
        val k = Kit().closing()
        k.pair("attic-box", sessions = listOf("ferry"))
        k.pair("vestry-mac", sessions = listOf("tariffs"))
        k.eventually("both") { k.phone().count { it.kind == PhoneNotification.Kind.Ask } == 2 }
        assertTrue(k.phone().filter { it.kind == PhoneNotification.Kind.Ask }.all { it.title.contains("attic-box") || it.title.contains("vestry-mac") })
    }
}
