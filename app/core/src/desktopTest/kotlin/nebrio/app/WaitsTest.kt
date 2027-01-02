package nebrio.app

import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.sessions.Group
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** NEEDS-3 22.1: a question waits for ever. What the app says of one that has waited long, and that it tells it once. */
class WaitsTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val month = 30 * 86_400_000L
    private fun Bed.card(id: SessionId = choirbook) = home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }

    /** The household's choirbook with its first question alone, asked [ago] before now. */
    private fun Bed.asked(ago: Long, since: Long? = null, edit: (JsonObject) -> Unit = {}) = live.event(fx("session_changed") { e ->
        val was = Household.session("choirbook"); e["session"] = was; val at = (since ?: w.clock.now()) - ago
        val ask = was.a("asks").items[0] as JsonObject; ask["openedAt"] = jnum(at); ask["announceAt"] = jnum(at); ask["silence"] = jobj("then" to jstr("waits")); ask["leftStack"] = jbool(false)
        was["asks"] = jarr(ask); was["queue"] = jarr(); was["waitsSince"] = jnum(at); edit(was) })

    @Test fun `a question of thirty days stands without since when it waits, on the card and on its page, and is answered`() {
        val b = Bed().closing(); b.asked(month); b.until("asked") { b.card()?.ask != null }
        assertFalse("since" in b.card()!!.spoken || b.card()!!.duration.orEmpty().startsWith("since"), b.card()!!.spoken)
        val page = b.app.session(b.key, choirbook); b.until("asked") { page.picture.value.asks.cards.isNotEmpty() }
        val card = page.picture.value.asks.cards.first()
        assertTrue(page.picture.value.header.let { it.stateSays == null && "November" in it.waitsSince.orEmpty() }, "the time itself is in the details")
        assertNull(card.silence); assertNull(card.leftStack); assertTrue(card.canAnswer.can)
        b.home.home.answer(b.key, card.id, false); b.until("sent") { b.requestsOf("ask.answer").size == 1 }
    }

    @Test fun `a server of 1_0_0 that will give it up says when, as before`() {
        val b = Bed().closing(); b.asked(0) { s -> s["waitsSince"] = null; (s.a("asks").items[0] as JsonObject)["silence"] = jobj("then" to jstr("refused"), "at" to jnum(b.w.clock.now() + 60_000)) }
        val page = b.app.session(b.key, choirbook); b.until("counted down") { page.picture.value.asks.cards.firstOrNull()?.silence?.startsWith("Denied by itself in ") == true }
    }

    @Test fun `a menu is told once, also where the question was an ask before and goes on as its terminal's menu`() {
        val b = Bed().closing(); b.w.device.onScreenFlow.value = false; val at = b.w.clock.now(); b.asked(1_000, at)
        fun told() = b.posted.filter { it.announcement > 0 && it.sessionId == choirbook && !it.id.startsWith("wait|") }.map { it.announcement }.toSet().size
        b.until("told") { told() > 0 && b.app.connections.view(b.key)!!.value.picture!!.sessions[choirbook]!!.asks.size == 1 }; val before = told()
        val menu = jobj("kind" to jstr("asks_you"), "by" to jstr("menu"))
        b.asked(1_000, at) { it["asks"] = jarr(); it["state"] = menu }; b.until("a menu") { b.card()?.ask == null && b.card()?.group == Group.Waiting }
        never("told twice") { told() > before }
        // Answered at the terminal, and another one: that is news.
        b.asked(0) { it["asks"] = jarr(); it["waitsSince"] = null; it["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")) }; b.until("at work") { b.card()?.group == Group.Working }
        b.asked(0) { it["asks"] = jarr(); it["state"] = menu }; b.until("told of the next") { told() > before }
    }

    @Test fun `while an isolated session waits its time stands still, and the app says what is left`() {
        val b = Bed(edit = everything()).closing(); b.live.event(b.fx("session_changed~in-place-asks-the-person")); val s = b.fx("session_changed~in-place-asks-the-person").o("session")
        val id = SessionId(s.s("id")!!); val left = s.o("sealed").n("minutesLeft")!!
        fun said() = b.home.home.picture.value.groups.flatMap { it.cards }.firstNotNullOfOrNull { c -> c.isolated?.ends?.takeIf { c.sessionId == id } }
        b.live.event(b.fx("session_changed~in-place-asks-the-person") { it.o("session")["startedBy"] = null }); b.until("said") { said() != null }
        assertTrue(said()!!.startsWith("its time is paused: $left min"), said()!!)
        val page = b.app.session(b.key, id); b.until("on its page") { page.picture.value.facts?.ends?.startsWith("Its time is paused: $left min") == true }
    }
}
