package nebrio.isolated

import nebrio.manage.Press
import nebrio.manage.local
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.sealed.SealedRunMore
import nebrio.model.sealed.TurnedInto
import nebrio.model.sealed.TurnedOutcome
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** An isolated session that does the work an agent asked a helper for: on its page, its card, in the chat that asked, and among what a session waits for. */
class InPlaceTest : Base() {
    private val id = SessionId("c41e77a0-turned")
    private fun bed(session: String, edit: (JsonObject) -> Unit = {}): Bed {
        val b = Bed(edit = everything()).closing(); b.live.event(b.fx("session_changed~$session") { edit(it.o("session")) })
        b.until("listed") { b.app.connections.view(b.key)!!.value.picture!!.sessions.containsKey(id) }; return b
    }
    private fun Bed.page() = app.isolated(key, id).closing().also { sc -> until("its page") { sc.picture.value.asHelper != null } }
    private fun JsonObject.asHelper() = o("sealed").o("inPlaceOf")

    @Test fun `the page says who asked, in the agent's own words, and nothing more while that one waits`() {
        val b = bed("in-place-of-a-helper"); val sc = b.page(); val i = sc.picture.value.asHelper!!
        assertEquals("In place of a sub-agent", i.title); assertEquals("Repair the tuner", i.askedAs.text); assertTrue(i.asker.startsWith("The agent of “"), i.asker); assertEquals("Sub-agent type: general-purpose", i.helperType)
        assertEquals(null, i.runsFor); assertEquals(null, i.given); assertFalse(i.done); assertFalse(i.keep.can || i.stop.can); assertTrue(i.title in sc.picture.value.spoken && i.askedAs.text in sc.picture.value.spoken)
    }

    @Test fun `it runs for the person once the agent has gone on or the person wrote to it, not while it only asks`() {
        val says = "It works for you now; the agent that asked has moved on."
        val b = bed("in-place-asks-the-person"); val sc = b.page(); assertEquals(null, sc.picture.value.asHelper!!.runsFor)
        b.live.event(b.fx("session_changed~in-place-asks-the-person") { it.o("session").asHelper()["given"] = jobj("outcome" to jstr("asks"), "at" to jnum(b.w.clock.now()), "how" to jstr("in_place")) }); b.until("gone on") { sc.picture.value.asHelper!!.runsFor == says }
        val c = bed("in-place-of-a-helper") { it.asHelper()["waits"] = jobj("kind" to jstr("person"), "since" to jnum(1_797_238_740_000)) }; assertEquals(says, c.page().picture.value.asHelper!!.runsFor)
    }

    @Test fun `TS-129 one nobody waits for says when it ends, and is kept by a message or stopped, once for a press`() {
        val b = bed("in-place-nobody-waits"); val sc = b.page(); val i = { sc.picture.value.asHelper!! }
        val at = nebrio.manage.WordsCommon.clock(b.t(1_797_239_040_000), b.p.platform.device.zone)
        assertEquals("Nobody waits for its result. It ends at $at.", i().runsFor); assertTrue(i().asker.startsWith("A sub-agent of “")); assertEquals("ends ${nebrio.manage.WordsCommon.countdown(b.t(1_797_239_040_000), b.w.clock.now())}", sc.picture.value.words!!.ends, "the sooner end is the one that is said, on the card too"); assertEquals("Keep it running", i().keepLabel); assertEquals("Stop", i().stopLabel)
        sc.keepRunning(); sc.keepRunning(); b.until("kept") { i().keepPress is Press.Done }; val m = b.requestsOf("message.send").single(); assertEquals(id.value, m.s("sessionId")); assertEquals(WordsIsolated.keepMessage, m.s("text"))
        b.live.event(b.fx("session_changed~in-place-of-a-helper") { it.o("session").asHelper()["waits"] = jobj("kind" to jstr("person"), "since" to jnum(b.w.clock.now())) }); b.until("the person's") { !i().keep.can && !i().stop.can && i().runsFor!!.startsWith("It works for you now") }
        sc.keepRunning(); sc.stop(); never("no longer offered") { b.requestsOf("message.send").size > 1 || b.requestsOf("session.stop").isNotEmpty() }
        val c = bed("in-place-nobody-waits"); val sd = c.page(); sd.stop(); c.until("stopped") { c.requestsOf("session.stop").size == 1 }; assertEquals(0, c.requestsOf("message.send").size)
        val d = bed("in-place-nobody-waited"); val e = d.page().picture.value; assertEquals(WordsIsolated.endSaid(SealedRunMore.OverBecause.NobodyWaited), e.cameToEnd); assertFalse(e.asHelper!!.done || e.asHelper.keep.can); assertEquals(WordsIsolated.toCome, e.asHelper.beside)
    }

    @Test fun `TS-127 only what came to its end by itself is done, and other words of the helper are said to have differed`() {
        val b = bed("in-place-given"); assertTrue(b.page().picture.value.asHelper!!.let { it.done && it.beside == null })
        val c = bed("in-place-beside"); val i = c.page().picture.value.asHelper!!; assertFalse(i.done); assertEquals("The sub-agent said something else. This is what happened.", i.beside); assertTrue("isn't completed" in i.given!!)
        val u = bed("unknown-in-place-words") { it["id"] = jstr(id.value) }.page().picture.value.asHelper!!; assertFalse(u.done); assertTrue("newer app" in u.given!!); assertEquals(WordsIsolated.runsForUnknown, u.runsFor); assertFalse("half_done" in u.spoken || "another_server" in u.spoken || "by_letter" in u.spoken)
        for (o in TurnedOutcome.entries) for (s in listOf(id, null)) for (running in listOf(true, false)) { val t = AsHelper.entry(TurnedInto(s, o), running); assertEquals(o == TurnedOutcome.Finished, t.done); assertEquals(o == TurnedOutcome.Finished, t.state == "completed", "$o"); assertTrue(t.says.isNotBlank()) }
        assertEquals(TurnedOutcome.entries.size, TurnedOutcome.entries.map(WordsIsolated::given).toSet().size)
    }

    @Test fun `the helper's place in the chat leads to the isolated session, or says why there is none`() {
        val b = bed("in-place-of-a-helper"); val asker = SessionId("6b1f0e2a-choirbook"); val s = b.app.session(b.key, asker); b.until("its chat") { b.requestsOf("chat.follow").isNotEmpty() }
        fun rows() = s.picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Helper>().filter { it.turned != null }
        b.live.event(b.fx("chat_update~turned-helpers") { it["epoch"] = jstr("ep-5"); it["revision"] = jnum(2) }); b.until("four") { rows().size == 4 }
        assertEquals(listOf("working", "working", "not started", "completed"), rows().map { it.state }); assertEquals(listOf(id, null, null, SessionId("d02b11aa-turned")), rows().map { it.turned!!.session })
        assertEquals("Waiting to start as an isolated session", rows()[1].turned!!.says); assertTrue("no isolated session could be started" in rows()[2].turned!!.says)
        s.openRelative(id); assertEquals(nebrio.model.device.LastScreen.Screen.Session(b.key, id), b.app.home.nav.now.value)
        s.openRelative(SessionId("somebody-elses")); assertEquals(nebrio.model.device.LastScreen.Screen.Session(b.key, id), b.app.home.nav.now.value)
    }

    @Test fun `its card and its line say that it stands for a helper, and the agent's words only where its name doesn't`() {
        val b = bed("in-place-of-a-helper"); val v = { b.app.connections.view(b.key)!!.value }; fun s() = v().picture!!.sessions[id]!!
        fun words() = nebrio.home.IsolatedCards.of(s(), v()::local, b.w.clock.now(), true)!!
        assertEquals("Isolated, in place of a sub-agent", words().mark); assertEquals(null, words().asked)
        b.live.event(b.fx("session_changed~in-place-of-a-helper") { it.o("session").o("name").o("text")["text"] = jstr("Tuner") }); b.until("another name") { s().name.text == "Tuner" }
        assertEquals("Repair the tuner", words().asked!!.text); assertTrue("Repair the tuner" in words().spoken)
    }
}
