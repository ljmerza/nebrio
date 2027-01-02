package nebrio.app

import nebrio.connection.LinkFinding
import nebrio.connection.PairingLinks
import nebrio.home.WordsPairing
import nebrio.manage.testing.Bed
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.PairingLink
import nebrio.model.device.LastScreen
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sessions.ToolCallNow
import nebrio.model.wire.*
import nebrio.sending.RequestPolicies
import nebrio.sending.WhenLost
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What an app asks a server for, what one without a feature gets of it, the picture, the last screen (PROTOCOL.md §7, TS-99, T-15.4). */
class LineAndLastScreenTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val Bed.pic get() = app.connections.view(key)!!.value.picture!!
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun <X> ok(d: Decoded<X>): Decoded.Ok<X> = d as? Decoded.Ok<X> ?: throw AssertionError("$d")
    private fun req(n: String) = ok(Interpreter.readRequest(Fixtures.text(n))).value

    // ---- the messages

    @Test fun `TS-101 TS-104 no second try by itself for typing and answering in the person's name, the list being read once more instead`() {
        for (t in listOf("session.tool_call.stop", "isolated_answers.give", "isolated_answers.take_back")) assertEquals(WhenLost.SayNotKnown, RequestPolicies.whenLost(t), t)
        assertEquals(WhenLost.Reread, RequestPolicies.whenLost("session.tool_calls"))
    }

    @Test fun `TS-99 what a call was given and gave back has no place in the app, even if a server sends it`() {
        val places = ToolCallNow::class.java.declaredFields.map { it.name.lowercase() }; assertTrue(places.none { p -> listOf("input", "argument", "given", "answer", "result", "output", "content").any { it in p } }, "$places")
        val o = Fixtures.obj("session.tool_calls.answer"); (o.o("ok").a("calls").items[0] as JsonObject).let { it["arguments"] = jstr("MARKED-WORD"); it["result"] = jstr("MARKED-WORD") }
        val r = req("session.tool_calls.request"); o["requestId"] = jstr(r.requestId.value); val d = ok(Interpreter.readAnswer(o.text(), r)); assertFalse("MARKED-WORD" in d.value.toString()); assertFalse("MARKED-WORD" in d.notes.toString())
        val b = bed(); b.answer("session.tool_calls") { b.ok("session.tool_calls.answer").also { ok -> (ok.a("calls").items[0] as JsonObject)["arguments"] = jstr("MARKED-WORD") } }
        b.part().show(nebrio.talk.SessionPage.Background); b.until("listed") { b.part().picture.value.runningCalls?.calls?.size == 3 }; assertFalse("MARKED-WORD" in b.part().picture.value.toString())
        for (f in b.w.files.list()) assertFalse("MARKED-WORD" in String(b.w.files.read(f)!!), f)
    }
    private fun Bed.part() = app.session(key, choirbook)

    private fun unknownImage(o: JsonObject) { for (k in o.members.keys.toList()) { val v = o.members[k]; if (k == "image") o[k] = jstr("mine") else if (v is JsonObject) unknownImage(v) } }
    @Test fun `TS-113 an image only a newer server knows is read and never written`() {
        val r = Fixtures.obj("session.start.request~small-image").also(::unknownImage)
        val back = ok(Interpreter.readRequest(r.text())).value; assertIs<WireWriteException>(runCatching { Interpreter.write(back) }.exceptionOrNull(), "nothing goes in its place")
    }

    @Test fun `something to take back that no app sends is refused by the reader, not taken for all of it`() {
        val d = Interpreter.readRequest(Fixtures.text("isolated_answers.take_back.request~unknown-kind")); assertFalse(d is Decoded.Ok); assertTrue("never sends" in d.toString(), "$d")
    }

    // ---- the picture

    @Test fun `the agent's own questions and lost schedules are in the picture, kept over a restart`() {
        val b = bed(); assertEquals(listOf(OwnQuestion.Welcome, OwnQuestion.WorksUnasked), b.pic.isolatedAnswers!!.single().questions.map { it.question }); assertNull(b.pic.schedulesLost)
        b.live.event("isolated_answers_changed~nothing-answered"); b.live.event("schedules_changed~lost"); b.until("each") { b.pic.isolatedAnswers!!.single().questions.all { it.answered == null } && b.pic.schedulesLost == 4 }
        val was = b.pic.isolatedAnswers; val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop(); b.until("away") { !b.app.connections.view(b.key)!!.value.live }; b.restart(connected = false)
        b.until("kept") { b.app.connections.view(b.key)!!.value.picture != null }; assertEquals(was, b.pic.isolatedAnswers)
    }

    // ---- a link that is too long

    @Test fun `a link that is too long says so, and with which limit`() {
        val long = "nebrio://join?" + "a".repeat(100_000); val d = PairingLinks.find(long, PairingLink.From.Pasted); val t = d as? LinkFinding.TooLong ?: throw AssertionError("$d")
        val f = t.failure as nebrio.model.connection.PairingFailure.LinkTooLong; assertEquals(t.limit, f.limit); val w = WordsPairing.failure(f, "attic-box").toString(); assertTrue("it wasn't read" in w && "%,d".format(t.limit) in w, w)
    }

    // ---- the last screen

    private fun Bed.kept() = home.store.value.lastScreen

    @Test fun `the screen is kept as soon as it is gone to, so an app ended without a word comes back to it`() {
        val b = bed(); b.home.nav.open(LastScreen.Screen.ServerPage(b.key)); b.until("kept") { b.kept()?.screen == LastScreen.Screen.ServerPage(b.key) }
        // Nothing is said on leaving: the system ends the app.
        b.restart(); b.until("back there") { b.home.nav.now.value == LastScreen.Screen.ServerPage(b.key) }
        b.home.nav.back(); b.w.clock.advanceBy(1_000); b.until("Home kept too") { b.kept()?.screen == LastScreen.Screen.Home }
    }

    @Test fun `hurrying through screens costs a write a second, and the one the person stops at, leaves or closes is always written`() {
        val b = bed(); b.w.device.onScreenFlow.value = true; b.until("in front") { b.app.inFront.value }; b.w.clock.advanceBy(2_000); b.until("nothing waits") { b.app.ticker.caughtUpWith(b.w.clock) }
        b.home.nav.open(LastScreen.Screen.Settings); assertEquals(LastScreen.Screen.Settings, b.kept()!!.screen)
        b.home.nav.open(LastScreen.Screen.ServerPage(b.key)); b.home.nav.openLog(b.key); b.w.clock.advanceBy(400); never("written within the second", 200) { b.kept()!!.screen != LastScreen.Screen.Settings }
        b.w.clock.advanceBy(600); b.until("the last one, once it is over") { b.kept()!!.screen == LastScreen.Screen.ConnectionLog(b.key) }
        b.home.nav.back(); b.w.device.onScreenFlow.value = false; b.until("left") { !b.app.inFront.value }; assertEquals(LastScreen.Screen.ServerPage(b.key), b.kept()!!.screen)
        b.w.device.onScreenFlow.value = true; b.until("in front again") { b.app.inFront.value }; b.w.clock.advanceBy(100); b.home.nav.open(LastScreen.Screen.Settings)
        b.restart(); b.until("closed from the front") { b.home.nav.now.value == LastScreen.Screen.Settings }
    }

    @Test fun `what waits is over all servers, one server's when opened from its page, and gone from the trail with that server`() {
        val b = bed(); val nav = b.home.nav; fun of(k: ServerKey?) = assertEquals(LastScreen.Screen.Waiting(k), nav.now.value)
        nav.open(LastScreen.Screen.ServerPage(b.key)); nav.openWaiting(b.key); of(b.key)
        nav.open(LastScreen.Screen.Settings); nav.back(); of(b.key)
        nav.openWaiting(null); of(null); nav.back(); of(b.key)
        b.home.servers.confirmForget(b.key); b.home.servers.answer(true); b.until("gone") { nav.now.value == LastScreen.Screen.Home }
        nav.openWaiting(b.key); assertEquals(LastScreen.Screen.Home, nav.now.value)
    }

    @Test fun `an hour of reading isn't an hour away, and an hour away is one though the clock runs`() {
        val b = bed(); b.w.device.onScreenFlow.value = true; b.until("in front") { b.app.inFront.value }; b.home.nav.open(LastScreen.Screen.ServerPage(b.key))
        // Two hours in front, a minute at a time.
        val from = b.w.clock.now(); repeat(12) { i -> b.w.clock.advanceBy(11 * 60_000L); b.until("brought up to date $i") { b.w.clock.now() - b.kept()!!.savedAt < 11 * 60_000L } }; assertTrue(b.w.clock.now() - from > LastScreen.keepFor)
        b.restart(); b.until("back there") { b.home.nav.now.value == LastScreen.Screen.ServerPage(b.key) }
        val c = bed(); c.w.device.onScreenFlow.value = true; c.until("in front") { c.app.inFront.value }; c.home.nav.open(LastScreen.Screen.ServerPage(c.key)); c.w.device.onScreenFlow.value = false; c.until("left") { !c.app.inFront.value }; val at = c.kept()!!.savedAt
        repeat(7) { val to = c.w.clock.now() + 10 * 60_000L; c.app.ticker.at(to); c.w.clock.advanceBy(10 * 60_000L); c.until("the ticker goes on") { c.app.ticker.now.value >= to } }; never("counted on in the background") { c.kept()!!.savedAt != at }; c.restart(); never("back there") { c.home.nav.now.value != LastScreen.Screen.Home }
    }

    @Test fun `a screen that brought the app down isn't come back to`() {
        val b = bed(); b.home.nav.open(LastScreen.Screen.ServerPage(b.key)); b.until("kept") { b.kept() != null }; b.app.crashed(IllegalStateException("made up")); assertNull(b.kept())
        b.restart(); never("the same screen") { b.home.nav.now.value != LastScreen.Screen.Home }
    }
}
