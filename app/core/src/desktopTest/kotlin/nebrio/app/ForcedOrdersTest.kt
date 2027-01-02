package nebrio.app

import nebrio.home.Kit
import nebrio.home.Press
import nebrio.home.PressResult
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** Orders of events that once in a while come about by themselves, each made every time. */
class ForcedOrdersTest : Base() {
    private fun Bed.lookups() = requestsOf("session.lookup").size
    private fun moved(to: String) = jobj("kind" to jstr("moved"), "moved" to jobj("to" to jstr(to), "how" to jstr("cleared"), "old" to jstr("gone"), "at" to jnum(1797152400000)))
    /** Every tick draws the picture again. */
    private fun Bed.redraws(sc: nebrio.talk.ViewedSession, times: Int = 6) = repeat(times) {
        val now = app.ticker.now.value; w.clock.advanceBy(1_000); until("ticked") { app.ticker.now.value > now }
        sc.poke(); Thread.sleep(60)
    }

    /** Asked about once since [before], and then no more however often it is drawn again. */
    private fun Bed.askedAndNoMore(sc: nebrio.talk.ViewedSession, before: Int = 0): Int {
        until("asked") { lookups() > before }; redraws(sc)
        val n = lookups(); assertEquals(1, n - before, "asked ${n - before} times")
        redraws(sc); assertEquals(n, lookups()); return n
    }

    @Test fun `a session told it moved to itself is asked about once on a connection`() {
        val b = Bed().closing()
        b.answer("session.lookup") { moved("f1e2d3c4-new") }
        val sc = b.app.session(b.key, SessionId("f1e2d3c4-new"))
        b.until("told") { sc.lookupFlow.value != null }
        val n = b.askedAndNoMore(sc)
        val l = b.live; l.close(4130)
        b.w.until("back on the line", 600_000) { b.s.lives.size > 1 && b.app.connections.canAct(b.key) }
        b.askedAndNoMore(sc, before = n)   // once more, on the new one
    }

    @Test fun `moves that go round end after each was asked about once`() {
        val b = Bed().closing()
        b.answer("session.lookup") { r -> moved(if (r.s("sessionId") == "a-1") "b-2" else "a-1") }
        val sc = b.app.session(b.key, SessionId("a-1"))
        b.until("it stops at the second") { sc.idFlow.value == SessionId("b-2") && sc.lookupFlow.value != null }
        b.redraws(sc)
        val asked = b.requestsOf("session.lookup").map { it.s("sessionId") }
        assertEquals(listOf("a-1", "b-2"), asked)
        b.redraws(sc); assertEquals(asked.size, b.lookups())
    }

    @Test fun `an answer that comes while the news leads the screen on says nothing of the conversation it is at then`() {
        val b = Bed().closing(); val held = b.s.holdBack { it.s("type") == "session.lookup" && it.s("sessionId") == "a-1" }
        b.answer("session.lookup") { r -> if (r.s("sessionId") == "a-1") moved("b-2") else Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = r.members["sessionId"] } }
        val sc = b.app.session(b.key, SessionId("a-1")); b.until("asked") { held.count == 1 }; sc.box.type("said after it was cleared")
        // The answer is judged at the moment the screen is between the two, every time.
        val threads = java.lang.management.ManagementFactory.getThreadMXBean()
        sc.following = {
            sc.following = null; val me = Thread.currentThread().id; held.let()
            b.until("the answer waits for the screen") { threads.getThreadInfo(threads.allThreadIds, 64).any { t -> t != null && t.lockOwnerId == me && t.stackTrace.any { it.methodName.startsWith("lookedUp") } } }
        }
        sc.followTo(SessionId("b-2")); b.redraws(sc)
        assertEquals(SessionId("b-2"), sc.idFlow.value); assertFalse(sc.lookupFlow.value == nebrio.model.sessions.Lookup.Gone)
        sc.box.send(); b.until("sent there") { b.requestsOf("message.send").any { it.s("sessionId") == "b-2" } }
    }

    @Test fun `a connection's picture told late starts no second round on that connection`() {
        val b = Bed().closing()
        b.answer("session.lookup") { r -> moved(if (r.s("sessionId") == "a-1") "b-2" else "a-1") }
        val sc = b.app.session(b.key, SessionId("a-1"))
        b.until("it stops at the second") { sc.idFlow.value == SessionId("b-2") && sc.lookupFlow.value != null }
        sc.news(nebrio.connection.News.Replaced(b.app.connections.view(b.key)!!.value.picture!!))
        b.redraws(sc)
        assertEquals(listOf("a-1", "b-2"), b.requestsOf("session.lookup").map { it.s("sessionId") }); assertEquals(SessionId("b-2"), sc.idFlow.value)
    }

    @Test fun `a server that refuses to look is asked once on a connection`() {
        val b = Bed().closing()
        b.refuse("session.lookup") { FakeServer.cause("server_broke") }
        val sc = b.app.session(b.key, SessionId("a-1"))
        b.askedAndNoMore(sc)
    }

    @Test fun `a connection made before the renewal's date isn't renewed, the next one after it is, once`() {
        val t = Setup()
        t.s.certificateDays = 31; t.s.renewDaysBefore = 30
        t.live.close(4220); t.reconnected(1)
        val issued = t.s.certificatesIssued.get(); val renewFrom = t.view.record.certificate!!.renewFrom
        t.live.close(4130)
        t.w.until("connected on the way", 600_000) { t.s.lives.size == 3 && t.view.live }
        assertTrue(t.w.clock.now() < renewFrom); assertEquals(issued, t.s.certificatesIssued.get())
        t.w.clock.advanceTo(renewFrom + 1)
        t.eventually("renewed") { t.view.record.certificate!!.renewFrom > renewFrom && t.view.live }
        assertEquals(issued + 1, t.s.certificatesIssued.get())
    }

    @Test fun `what was typed is in the box after a kept prompt went, however late it is drawn`() {
        val b = Bed().closing()
        val sc = b.app.session(b.key, SessionId("6b1f0e2a-choirbook"))
        b.app.talk.store.addPrompt("Verses", "List every song in the book without a second verse.")
        b.until("a kept one") { sc.picture.value.box.prompts.isNotEmpty() && sc.picture.value.box.promptSend.can }
        val p = sc.picture.value.box.prompts.first()
        synchronized(sc) {   // no drawing meanwhile
            sc.box.type("half typed"); sc.box.sendPrompt(p.id)
            b.until("sent") { b.requestsOf("message.send").any { it.s("text") == p.text } }
            assertEquals("", sc.picture.value.box.text)
        }
        b.until("drawn") { sc.picture.value.box.text == "half typed" }
    }

    @Test fun `a press on the old picture sends nothing when the line was given up before`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry"))
        k.eventually("kept") { k.app.store.value.widget?.servers?.singleOrNull()?.rows?.any { it.askId != null } == true }
        val row = k.app.store.value.widget!!.servers.single().rows.first { it.askId != null }
        p.g.refuse(); p.live.drop(); k.advance(3 * 60_000)
        assertTrue(p.s.openLives().isEmpty())
        val r = k.app.widget.press(p.key, row.sessionId, row.askId!!, Press.Allow)
        assertTrue(r == PressResult.Ignored || r == PressResult.NotConnected, "$r")
        assertTrue(p.s.requests.none { it.s("type") == "ask.answer" })
    }

    @Test fun `a notification pressed before Home knows its session moved on still comes to the new one`() {
        val home = nebrio.home.HomeDispatcher()
        val b = Bed(homeDispatcher = home).closing()
        b.w.device.onScreenFlow.value = false
        val ferry = SessionId("9c2d7e10-ferry")
        val id = b.app.connections.view(b.key)!!.value.picture!!.sessions.keys.firstOrNull { it.value.endsWith("ferry") } ?: ferry
        b.until("posted") { b.showing.any { it.id.endsWith("ask-7d0") } }
        val opens = b.showing.first { it.id.endsWith("ask-7d0") }.opens
        b.answer("session.lookup") { b.ok("session.lookup.answer") }
        home.hold()
        try {
            b.live.event(jobj("type" to jstr("session_gone"), "sessionId" to jstr(id.value), "why" to jstr("ended")))
            b.until("the connection knows") { id !in b.app.connections.view(b.key)!!.value.picture!!.sessions }
            assertTrue(id in b.home.inputs.value.view(b.key)!!.picture!!.sessions)
            b.home.arrivals.arrive(opens)
        } finally { home.release() }
        b.w.until("at the session, or on", 60_000) { b.home.nav.now.value is LastScreen.Screen.Session }
        if (b.home.nav.now.value == LastScreen.Screen.Session(b.key, id)) b.app.session(b.key, id)
        b.until("in the new one") { b.home.nav.now.value == LastScreen.Screen.Session(b.key, SessionId("f00dfeed-choirbook2")) }
    }
}
