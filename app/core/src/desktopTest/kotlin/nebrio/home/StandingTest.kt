package nebrio.home

import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import org.junit.Assert.*
import org.junit.Test

/** What stands and what is told: the standing notification, the server's own words, what is put away, and news while nobody looks. */
class StandingTest : Base() {
    private val book = SessionId("6b1f0e2a-choirbook")
    private fun Kit.phone() = app.alerts.notifications.value
    private fun Kit.stands() = app.alerts.keepAlive.value
    private fun Kit.notices() = app.home.picture.value.notices
    private fun ev(name: String, edit: (JsonObject) -> Unit = {}) = Fixtures.obj(name).also { it["seq"] = null; edit(it) }
    /** Claude Code with nothing wrong with its account. */
    private fun fine(snap: JsonObject) { val a = snap.a("agents").items.first() as JsonObject; a["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr("Max")); a["signInEnds"] = null }
    private fun resting(snap: JsonObject) { fine(snap); (snap.a("sessions").items.single() as JsonObject).let { Kit.state(it, "at_rest", "outcome" to "done"); it["turn"] = null; it["queue"] = jarr() } }

    @Test fun `the standing notification says the first of seven that holds, and how many others do too`() {
        val k = Kit().closing()
        val battery = { percent: Int -> { snap: JsonObject -> resting(snap); snap.o("server")["battery"] = jobj("kind" to jstr("reading"), "percent" to jnum(percent.toLong()), "power" to jstr("on_battery"), "readAt" to jnum(T0)) } }
        fun says(w: String, more: Int?) = k.eventually("$w, $more: ${k.stands()}", 30) { k.advance(1_000); k.stands()?.let { w in it.says && it.more == more?.let(WordsAlerts::standingMore) } == true }
        val a = k.pair("attic-box", sessions = listOf("choirbook"), edit = battery(60))
        says(WordsAlerts.standingQuiet, null)
        assertEquals("Disconnect", k.stands()!!.disconnect); assertEquals(LastScreen.Screen.Home, k.stands()!!.opens)
        // 6: something is under way, and what it waits for.
        a.live.event(ev("session_changed~waits-for-a-dozen")); says("12 agents", null)
        // 5: an agent stands still for a time; 4: a computer can't be reached.
        a.live.event(ev("agent_changed")); says("Claude Code", 1)
        val b = k.pair("garage-pi", sessions = listOf("choirbook"), edit = ::resting)
        b.g.refuse(); b.live.drop(); k.w.until("not reached", 120_000, 1_000) { k.w.reach(b.key) is nebrio.model.connection.Reachability.Offline }
        says("Can't reach garage-pi", 2)
        // 3: a battery about to run out; 2: an agent only the person can put right; 1: a session whose turn is the person's.
        a.resnap(battery(9)); says("9%", 1); assertEquals(LastScreen.Screen.ServerPage(a.key), k.stands()!!.opens)
        a.live.event(ev("agent_changed~signed-out")); says("Sign in to Claude Code", 2)
        a.live.event(Kit.changed(Kit.session("choirbook"))); says("Print the alto parts needs input on attic-box", 3)
        assertEquals("a tap opens what the line speaks of", LastScreen.Screen.Session(a.key, Kit.sid("choirbook")), k.stands()!!.opens)
    }

    @Test fun `what was disconnected stays so after a restart, without a notification, and the card connects it again`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("docs"))
        k.eventually("stands") { k.stands() != null }; k.app.alerts.disconnect(); k.eventually("gone") { k.stands() == null }
        val again = Kit(world = k.w.restart()).closing()
        again.w.connections.appOpened(); again.never("connected by itself", 500) { again.w.view(p.key).live }
        assertEquals(null, again.stands())
        val card = again.notices().single { it.kind == NoticeCard.Kind.Disconnected }; assertEquals("Connect", card.actions.single().label)
        again.app.home.act(card, card.actions.single()); again.eventually("connected") { again.w.view(p.key).live }
        again.eventually("stands again") { again.stands() != null }
    }

    @Test fun `NS-5 what the server found in its files is one card in its own words, shown once each, also of a kind the app doesn't know`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("docs"))
        fun said() = k.notices().filter { it.kind == NoticeCard.Kind.ServerSays }
        p.live.event(ev("server_changed~changed-outside")); k.eventually("one card") { said().singleOrNull()?.lines?.size == 3 }
        assertTrue(said().single().lines.first().startsWith("The server's settings were changed outside Nebrio."))
        assertFalse("its words are no title", said().single().title.contains("settings"))
        p.live.event(ev("server_changed~changed-outside")); p.live.event(ev("server_changed~unknown-notice")); k.eventually("the unknown one too") { said().single().lines.size == 4 }
        assertTrue(said().single().lines.any { it == "The server's files were moved to another disk." })
        k.app.home.putAway(said().single().key); k.eventually("put away") { said().single().away }
        p.live.event(ev("server_changed~unknown-notice")); k.caughtUp(); k.never("shown twice", 300) { said().any { !it.away } }
    }

    @Test fun `a card put away comes back with another end, and when its notification is opened, not with time`() {
        val k = Kit().closing()
        fun limit(until: Long): (JsonObject) -> Unit = { s -> fine(s); (s.a("agents").items.first() as JsonObject)["account"] = jobj("state" to jstr("stopped"), "since" to jnum(T0), "trouble" to jobj("kind" to jstr("wait"), "window" to jstr("week"), "endsAt" to jnum(until)), "occurrence" to jstr("oc-2"), "says" to jstr("Limit reached")) }
        val end = T0 + 4 * Notices.DAY
        val p = k.pair(sessions = listOf("docs"), edit = limit(end))
        fun card() = k.notices().firstOrNull { it.kind == NoticeCard.Kind.Account && it.agent == AgentKind.ClaudeCode && !it.away }
        k.eventually("card") { card() != null }; k.app.home.putAway(card()!!.key); k.eventually("away") { card() == null }
        k.advance(60_000); k.never("back with time", 300) { card() != null }
        p.live.event(Kit.standsStill("docs")); k.eventually("told") { k.phone().any { it.kind == PhoneNotification.Kind.Limit } }
        val told = k.phone().first { it.kind == PhoneNotification.Kind.Limit }
        k.app.arrivals.arrive(told.opens); k.eventually("back as its notification is opened") { card() != null }
        k.app.home.putAway(card()!!.key); k.eventually("away again") { card() == null }
        p.resnap { s -> Kit.keep(s, listOf("docs")); limit(end + 3_600_000)(s) }; k.eventually("back with another end") { card() != null }
    }

    @Test fun `TS-129 an isolated session nobody waits for is told of once, quietly, and says until when`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("docs"))
        fun told() = k.phone().filter { it.id.startsWith("nobody|") }
        p.live.event(ev("session_changed~in-place-nobody-waits")); k.eventually("told") { told().size == 1 }
        val n = told().single(); assertTrue(n.quiet); assertTrue(n.text, n.text.startsWith("Keep it, or let it end at "))
        k.eventually("on its card or line") { "Nobody waits for its result. It ends at " in k.app.home.picture.value.toString() }
        p.live.event(ev("session_changed~in-place-nobody-waited")); k.caughtUp(); k.never("a second one", 300) { told().size > 1 || told().any { it.announcement != n.announcement } }
        // One the person has taken over runs for them.
        p.live.event(ev("session_changed~in-place-asks-the-person")); k.caughtUp(); k.never("while the agent that asked still follows", 300) { "It works for you now" in k.app.home.picture.value.toString() }
        p.live.event(ev("session_changed~in-place-asks-the-person") { it.o("session").o("sealed").o("inPlaceOf")["given"] = jobj("outcome" to jstr("asks"), "at" to jnum(k.w.clock.now()), "how" to jstr("in_place")) }); k.eventually("for the person") { "It works for you now; the agent that asked has moved on." in k.app.home.picture.value.toString() }
    }

    @Test fun `an isolated session that has ended neither ends nor finishes, on its card and heard`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("docs"))
        // Nobody known started it, so it is on the list for its own sake.
        p.live.event(ev("session_changed~in-place-nobody-waited") { it.o("session")["startedBy"] = null }); k.eventually("there") { k.app.home.picture.value.groups.flatMap { it.cards }.any { it.isolated != null } }
        val i = k.app.home.picture.value.groups.flatMap { it.cards }.single { it.isolated != null }.isolated!!
        assertEquals(null, i.ends); assertEquals(null, i.finishes); assertFalse(i.spoken, "ends in" in i.spoken || "finishes" in i.spoken); assertTrue(i.mark.startsWith("Isolated"))
    }

    @Test fun `an update an agent gave up is a card and told once, one that waits for a quiet moment too`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("docs"))
        fun cards() = k.notices().filter { it.kind == NoticeCard.Kind.AgentUpdate }
        p.live.event(ev("agent_changed~update-gave-up")); k.eventually("given up") { cards().size == 1 && k.phone().count { it.kind == PhoneNotification.Kind.AgentUpdate } == 1 }
        assertTrue(cards().single().toString(), "2.1.342" in cards().single().toString())
        val was = cards().single().key
        p.live.event(ev("agent_changed~update-waiting")); k.eventually("waits") { cards().singleOrNull()?.key.let { it != null && it != was } }
    }

    @Test fun `with everything put away and the app closed an ask is still told, and one that is gone opens its session and answers nothing`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("choirbook"), edit = ::resting)
        k.eventually("cards") { k.notices().isNotEmpty() }
        while (true) { val n = k.notices().firstOrNull { it.canPutAway && !it.away } ?: break; k.app.home.putAway(n.key); k.eventually("away") { k.notices().single { it.key == n.key }.away } }
        k.app.alerts.dismissBanner(); k.parts.device.onScreenFlow.value = false; k.caughtUp()
        val ask = Kit.session("choirbook"); p.live.event(Kit.changed(ask)); k.eventually("told") { k.phone().any { it.kind == PhoneNotification.Kind.Ask } }
        val n = k.phone().first { it.kind == PhoneNotification.Kind.Ask }
        // Answered on another device while its notification still hangs.
        val done = Kit.session("choirbook"); Kit.state(done, "under_way", "because" to "main"); p.live.event(Kit.changed(done)); k.eventually("gone") { k.phone().none { it.id == n.id } }
        assertNotEquals(PressResult.Sent, k.app.alerts.press(n.opens, Press.Allow)); assertTrue("nothing sent", k.replies.sent.isEmpty())
        assertTrue(k.app.arrivals.arrive(n.opens)); k.eventually("its session") { k.app.nav.now.value == LastScreen.Screen.Session(p.key, book) }
    }

    @Test fun `TS-32 two servers with a session of the same id are two cards, two notifications, and a press goes to its own`() {
        val k = Kit().closing(); val a = k.pair("attic-box", sessions = listOf("choirbook")); val b = k.pair("garage-pi", sessions = listOf("choirbook"))
        k.app.servers.chooseAll(); k.eventually("both") { k.app.home.picture.value.groups.flatMap { it.cards }.filter { it.sessionId == book }.map { it.server }.toSet() == setOf(a.key, b.key) }
        k.eventually("told of both") { k.phone().filter { it.kind == PhoneNotification.Kind.Ask && it.sessionId == book }.map { it.server }.toSet() == setOf(a.key, b.key) }
        val asks = k.phone().filter { it.kind == PhoneNotification.Kind.Ask && it.sessionId == book }; assertEquals(asks.size, asks.map { it.id }.toSet().size)
        // On every row the server's name; the one that doesn't answer is named, and its cards offer nothing.
        assertTrue(k.app.home.picture.value.groups.flatMap { it.cards }.all { it.computer != null })
        b.g.refuse(); b.live.drop(); k.eventually("only the other answers") { k.app.home.picture.value.groups.flatMap { it.cards }.all { it.faded == (it.server == b.key) } }
        k.eventually("named") { "garage-pi" in k.app.home.picture.value.frame.toString() + k.app.home.picture.value.notices.toString() }
        val refuse = k.app.home.picture.value.groups.flatMap { it.cards }.first { it.server == a.key }.ask!!
        k.app.home.answer(a.key, refuse.askId, false); k.eventually("sent") { k.replies.sent.size == 1 }; assertEquals(a.key, k.replies.sent.single().first)
    }
}
