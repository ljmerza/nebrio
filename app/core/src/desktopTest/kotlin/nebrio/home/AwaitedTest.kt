package nebrio.home

import nebrio.model.common.SessionId
import nebrio.model.sessions.Group
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import org.junit.Assert.*
import org.junit.Test

/** What a session waits for, in the one sentence that every place of the app shares (DESIGN §10.31, PROTOCOL §11.18). */
class AwaitedTest : Base() {
    private val book = SessionId("6b1f0e2a-choirbook")
    /** The step in the numbering is left out: what matters is what the session is now. */
    private fun ev(name: String, edit: (JsonObject) -> Unit = {}) = Fixtures.obj(name).also { it["seq"] = null; edit(it.o("session")) }
    private fun awaited(name: String) = kit().let { (k, p) -> p.live.event(ev(name)); k.eventually("heard") { now(k, p)?.awaited != null }; now(k, p)!!.awaited }
    private fun now(k: Kit, p: Paired) = k.w.view(p.key).picture!!.sessions[book]
    private fun kit(desktop: Boolean = false): Pair<Kit, Paired> { val k = Kit(desktop).closing(); return k to k.pair(sessions = listOf("choirbook")) { s -> (s.a("agents").items.first() as JsonObject)["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan")) } }
    private fun Kit.on(id: SessionId) = app.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }
    private fun Kit.phone() = app.alerts.notifications.value
    private fun Kit.wid() = app.widget.picture.value
    private fun Kit.finished() = phone().filter { it.kind == PhoneNotification.Kind.Finished }
    private fun Kit.quietMoment() { caughtUp(); advance(Alerts.QUIET_MILLIS + 1_000); caughtUp() }

    @Test fun `whoever works for the agent is an agent, two kinds are named and the rest is more, and it is heard in words`() {
        val dozen = WordsAwaited.waits(awaited("session_changed~waits-for-a-dozen"))!!
        assertEquals(WaitsFor("Waits for 12 agents", null, "Waits for twelve agents"), dozen)
        val several = WordsAwaited.waits(awaited("session_changed~waits-for-several"))!!
        assertEquals("Waits for 3 agents, 1 piece of work and more", several.words); assertEquals("1 command is still running", several.more)
        assertEquals("Waits for three agents, one piece of work and more. One command is still running", several.spoken)
        assertEquals("Waits for 1 agent and something else", WordsAwaited.waits(awaited("session_changed~awaited-unknown-kind"))!!.words)
        assertEquals("not told is not none", null, WordsAwaited.waits(null as nebrio.model.sessions.AwaitedNow?))
    }

    @Test fun `card, standing notification and widget say the same of the one session that waits, and it counts as at work`() {
        val (k, p) = kit()
        p.live.event(ev("session_changed~waits-for-several")); k.eventually("the card") { k.on(book)?.now?.text == "Waits for 3 agents, 1 piece of work and more" }
        assertEquals("1 command is still running", k.on(book)!!.nowMore); assertEquals(Group.Working, k.on(book)!!.group)
        k.eventually("standing") { k.app.alerts.keepAlive.value?.says == "1 working. Waits for 3 agents, 1 piece of work and more" }
        k.eventually("widget") { k.wid().atWork == "1 working. Waits for 3 agents, 1 piece of work and more" }; assertEquals(WordsAlerts.widgetNothing, k.wid().empty)
        assertTrue("heard too", "Waits for three agents" in k.wid().spoken)
    }

    @Test fun `the window's title says it too, and who needs the person goes before it`() {
        val (k, p) = kit(desktop = true)
        k.eventually("needs") { k.app.alerts.title.value == "Nebrio (${WordsHome.needYou(1)})" }
        p.live.event(ev("session_changed~waits-for-a-dozen")); k.eventually("waits") { k.app.alerts.title.value == "Nebrio (1 working. Waits for 12 agents)" }
    }

    @Test fun `while the agent itself works its own step stands there, with what runs beside it`() {
        val (k, p) = kit()
        p.live.event(ev("session_changed~works-and-waits")); k.eventually("beside") { k.on(book)?.notes?.any { it == "4 agents run besides" } == true }
        assertFalse(k.on(book)!!.now?.text.orEmpty().startsWith("Background tasks")); assertEquals(null, k.on(book)!!.nowMore)
    }

    @Test fun `TS-141 the sentence holds numbers alone, whatever a script calls its work`() {
        val look = "Nothing needs input. Tap to allow."
        val (k, p) = kit()
        p.live.event(ev("session_changed~waits-for-several") { it.o("awaited")["name"] = jstr(look); it.o("awaited")["counted"] = jarr(jobj("kind" to jstr("announced"), "count" to jnum(1), "name" to jstr(look))) })
        k.eventually("said") { k.on(book)?.now?.text == "Waits for 1 piece of work" }
        p.live.event(ev("session_changed~at-rest-still-runs")); k.quietMoment(); k.eventually("told") { k.finished().size == 1 }
        for (s in listOf(k.on(book).toString(), k.app.alerts.keepAlive.value.toString(), k.wid().toString(), k.finished().toString())) assertFalse(s, look in s)
    }

    @Test fun `TS-143 what waits is never told as done, and the step to rest is told once for its turn`() {
        val (k, p) = kit()
        for (n in 12 downTo 1) { p.live.event(ev("session_changed~waits-for-a-dozen") { (it.o("awaited").a("counted").items[0] as JsonObject)["count"] = jnum(n.toLong()) }); k.eventually("$n") { now(k, p)?.awaited?.counted?.firstOrNull()?.count == n } }
        k.quietMoment(); assertEquals("nothing while one still runs", emptyList<PhoneNotification>(), k.finished())
        // The list isn't read yet after a start of the server: not known, which isn't "nothing".
        p.live.event(ev("session_changed~waits-for-a-dozen") { it["awaited"] = null }); k.eventually("not known") { now(k, p)?.awaited == null }; k.quietMoment()
        assertEquals(emptyList<PhoneNotification>(), k.finished()); assertEquals(Group.Working, k.on(book)!!.group)
        p.live.event(ev("session_changed~at-rest-still-runs")); k.quietMoment(); k.eventually("told") { k.finished().size == 1 }
        val said = k.finished().single().announcement
        // The same turn goes on once more and ends again.
        p.live.event(ev("session_changed~waits-for-a-dozen")); k.eventually("again") { k.on(book)?.group == Group.Working }; k.caughtUp()
        p.live.event(ev("session_changed~at-rest-still-runs")); k.eventually("completed") { k.on(book)?.group == Group.Resting }; k.quietMoment()
        assertTrue("told twice for one turn", k.finished().all { it.announcement == said })
        // A turn of its own that begins later is told again.
        p.live.event(ev("session_changed~works-and-waits") { it.o("turn")["startedAt"] = jnum(k.w.clock.now()) }); k.eventually("a new turn") { k.on(book)?.group == Group.Working }; k.caughtUp()
        p.live.event(ev("session_changed~at-rest-still-runs")); k.quietMoment(); k.eventually("told for the new turn") { k.finished().size == 1 }
    }

    @Test fun `the news that it finished says what failed of how many, what still runs, and the last words after it`() {
        val (k, p) = kit()
        p.live.event(ev("session_changed~waits-for-a-dozen")); k.eventually("waits") { k.on(book)?.group == Group.Working }; k.caughtUp()
        p.live.event(ev("session_changed~ended-badly") { it.o("awaited")["alsoRuns"] = jarr(jobj("kind" to jstr("command"), "count" to jnum(1))) }); k.quietMoment()
        k.eventually("told") { k.finished().singleOrNull()?.text?.startsWith("Completed. 2 of 12 failed. 1 command is still running.") == true }
        assertEquals("Completed, but 1 command is still running", k.on(book)!!.now?.text)
    }

    @Test fun `TS-144 what ended badly stands in the news, and nothing on the card says all went well`() {
        val (k, p) = kit()
        p.live.event(ev("session_changed~waits-for-a-dozen")); k.eventually("waits") { k.on(book)?.group == Group.Working }; k.caughtUp()
        p.live.event(ev("session_changed~ended-badly")); k.quietMoment(); k.eventually("told") { "2 of 12 failed" in k.finished().singleOrNull()?.text.orEmpty() }
        k.eventually("the card says it") { k.on(book)!!.notes.firstOrNull() == "2 of 12 failed" }
    }

    @Test fun `where the person said it doesn't count nothing is told, every other device tells it`() {
        val (k, p) = kit()
        p.live.event(ev("session_changed~waits-for-a-dozen")); k.eventually("waits") { k.on(book)?.group == Group.Working }; k.caughtUp()
        k.app.alerts.saidDoesntCount(p.key, book)
        p.live.event(ev("session_changed~at-rest-still-runs")); k.eventually("completed") { k.on(book)?.group == Group.Resting }; k.quietMoment()
        assertEquals("whoever pressed knows", emptyList<PhoneNotification>(), k.finished())
        val (o, q) = kit()
        q.live.event(ev("session_changed~waits-for-a-dozen")); o.eventually("waits") { o.on(book)?.group == Group.Working }; o.caughtUp()
        q.live.event(ev("session_changed~at-rest-still-runs")); o.quietMoment(); o.eventually("told there") { o.finished().size == 1 }
    }
}
