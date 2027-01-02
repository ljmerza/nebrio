package nebrio.app

import nebrio.home.PressResult
import nebrio.home.HomeCard
import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.device.ServerPart
import nebrio.model.sessions.Group
import nebrio.model.sessions.HangingLine
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What hangs under a card, the line for a place, all servers together, the ten minutes, "Open" only. */
class HomeListsTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val copy = SessionId("d4e5f6a7-lists")
    private fun bed(edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything()(it); edit(it) }).closing()
    private val Bed.groups get() = home.home.picture.value.groups
    private fun Bed.card(id: SessionId): HomeCard? = groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }
    private fun Bed.alone(id: SessionId): HomeCard? = card(id)
    /** An isolated session of [by]'s, in [state]. */
    private fun Bed.isolated(id: String, by: String?, state: JsonObject = jobj("kind" to jstr("under_way"), "because" to jstr("main")), name: String = "Sort the photos", edit: (JsonObject) -> Unit = {}) = live.event(fx("session_changed~ten-minutes-left") { e ->
        val s = e.o("session"); s["id"] = jstr(id); s["state"] = state; s.o("sealed")["endToldAt"] = null; s["asks"] = jarr()
        s["startedBy"] = by?.let { jobj("kind" to jstr("session"), "sessionId" to jstr(it)) }; s.o("name").o("text")["text"] = jstr(name); edit(s) })
    private val resting = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done"))
    private val needs = jobj("kind" to jstr("asks_you"), "by" to jstr("menu"))

    @Test fun `T-2·1 what still works hangs under the one that started it, with name and state, and opens`() {
        val b = bed(); val led = SessionId("77aa01c4-spokes")
        b.isolated("iso-1", "77aa01c4-spokes"); b.isolated("iso-2", "iso-1", needs, "Look at the pears")
        b.until("both hang") { b.alone(led)?.hanging?.count == 3 }
        val h = b.alone(led)!!.hanging!!
        // The helper that succeeded isn't there; the grandchild is one step deeper.
        assertEquals(listOf("Check the dusk rule" to 0, "Sort the photos" to 0, "Look at the pears" to 1), h.rows.map { it.line.name.text to it.depth })
        assertEquals(listOf(HangingLine.Says.Working, HangingLine.Says.Working, HangingLine.Says.Waiting), h.rows.map { it.line.says })
        assertEquals(listOf(true, false, false), h.rows.map { it.lineBelow })
        assertEquals(1, h.waits); assertEquals("3, 1 needs input", h.mark)
        assertTrue(h.rows.none { "csv" in it.spoken || "roundHalfEven" in it.spoken }, "never what it runs")
        b.home.home.open(h.rows[1]); b.until("opened") { b.home.nav.now.value == LastScreen.Screen.Session(b.key, SessionId("iso-1")) }
        b.home.home.open(h.rows[0]); b.until("the helper's page") { b.app.session(b.key, led).chat.conversation.value.helperId?.value == "agent-b11" }
    }

    @Test fun `T-2·5 a helper's page opens at its newest every time, wherever the last look stopped`() {
        val b = bed(); val led = SessionId("77aa01c4-spokes"); b.until("hangs") { b.alone(led)?.hanging?.rows?.isNotEmpty() == true }
        val row = b.alone(led)!!.hanging!!.rows.first { it.line.opens is HangingLine.Opens.HelperPage }; val chat = b.app.session(b.key, led).chat
        fun asked() = b.requestsOf("chat.follow").filter { it.o("conversation").s("helperId") == "agent-b11" }
        b.home.home.open(row); b.until("asked for") { asked().size == 1 }
        b.until("read, with a place to go on from") { b.app.connections.server(b.key)!!.chats.copy(chat.conversation.value)?.value?.cursor != null }
        chat.scrolled(false); chat.closeHelper(); b.until("left") { chat.conversation.value.helperId == null }
        b.home.home.open(row); b.until("asked anew") { asked().size == 2 }
        assertEquals(setOf("type", "requestId", "conversation"), asked().flatMap { it.members.keys }.toSet() - "confirmed", "no place to go on from is said")
        b.until("at its end") { b.app.session(b.key, led).picture.value.chat.let { it.helper != null && it.atEnd && it.newBelow == 0 } }
    }

    @Test fun `T-2·4 a turn that is over while isolated ones still work stands with the working ones`() {
        val b = bed(); b.live.event(b.fx("session_changed~isolated-still-work"))
        b.until("at work") { b.groups.any { g -> g.cards.any { it.sessionId == choirbook } && g.group == nebrio.model.sessions.Group.Working } }
        assertEquals(1, b.groups.sumOf { g -> g.cards.count { it.sessionId == choirbook } })
    }

    @Test fun `TS-35 a link the pairing page hands over is one from outside and only asks`() {
        val b = bed(); val (s2, g2) = nebrio.testing.FakeServer(name = "shed", serverId = "srv-shed", now = b.w.clock::now).closing().let { it to it.gate().closing() }
        b.home.arrivals.link("nebrio://join#" + s2.link(listOf(g2.address)).substringAfter("#"))
        b.until("asked") { b.app.connections.pairing.question.value != null }
        assertEquals(nebrio.model.connection.PairingLink.From.Outside, b.app.connections.pairing.question.value!!.link.from)
        never("anything sent or paired") { s2.requests.isNotEmpty() || b.app.connections.views.value.size != 1 }
    }

    @Test fun `T-2·3 a heading counts the same folded and open, and says who waits under a folded one`() {
        val b = bed(); val led = SessionId("77aa01c4-spokes")
        b.isolated("iso-1", "77aa01c4-spokes", needs); b.until("hangs") { b.alone(led)?.hanging?.waits == 1 }
        val open = b.groups.associate { it.group to it.count }
        // The one it hangs under came up with it: nobody is under way by itself any more.
        assertEquals(4, open[Group.Waiting]); assertEquals(null, open[Group.Working])
        assertEquals(null, b.alone(SessionId("iso-1")))
        b.home.home.foldHanging(b.key, led, true); b.until("folded") { b.alone(led)?.hanging?.folded == true }
        assertEquals(open, b.groups.associate { it.group to it.count }); assertEquals("2, 1 needs input", b.alone(led)!!.hanging!!.mark)
        // Folded, and it stays so for those at work: whoever waits for the person is in the group above, which never folds.
        b.home.home.fold(Group.Working, true); b.until("kept as folded") { b.app.home.store.value.arrangement?.folded?.contains(Group.Working) == true }
        val g = { group: Group -> b.groups.first { it.group == group } }
        never("folded away") { b.alone(led) == null }
        assertEquals(1, g(Group.Waiting).waitsUnder); assertTrue(g(Group.Waiting).spoken.endsWith(nebrio.home.WordsHanging.under(1)), g(Group.Waiting).spoken)
        b.isolated("iso-1", "77aa01c4-spokes"); b.until("the group folded") { b.groups.any { it.group == Group.Working && it.folded && it.cards.isEmpty() && it.count == 1 } }
        b.restart(); b.until("still folded after a restart") { b.app.home.store.value.hanging.folded.size == 1 }
    }

    @Test fun `T-1·7 a finished one leaves the list, and one whose starter nobody knows any more stands by itself`() {
        val b = bed(); b.answer("session.lookup") { b.ok("session.lookup.answer~gone") }
        b.isolated("iso-1", "77aa01c4-spokes"); b.isolated("iso-2", "77aa01c4-spokes", name = "Second")
        b.until("both") { b.alone(SessionId("77aa01c4-spokes"))?.hanging?.count == 3 }
        b.isolated("iso-1", "77aa01c4-spokes", resting)
        b.until("one left") { b.alone(SessionId("77aa01c4-spokes"))?.hanging?.count == 2 && b.alone(SessionId("iso-1")) == null }
        b.live.event(jobj("type" to jstr("session_gone"), "sessionId" to jstr("77aa01c4-spokes"), "why" to jstr("ended")))
        b.until("by itself") { b.alone(SessionId("iso-2")) != null && b.card(SessionId("77aa01c4-spokes")) == null }
        assertEquals(1, b.groups.first { it.group == Group.Working }.count)
    }

    @Test fun `sessions that name each other as starter are both on the list and hang nowhere`() {
        val b = bed()
        b.isolated("iso-1", "iso-2"); b.isolated("iso-2", "iso-1"); b.isolated("iso-3", "iso-3")
        b.until("all three") { listOf("iso-1", "iso-2", "iso-3").all { b.alone(SessionId(it)) != null } }
    }

    @Test fun `T-2·2 the setting, and one session's menu against it, for that session alone`() {
        val b = bed(); val led = SessionId("77aa01c4-spokes")
        b.isolated("iso-1", "6b1f0e2a-choirbook"); b.until("hang") { b.alone(choirbook)?.hanging?.shown == true && b.alone(led)?.hanging?.shown == true }
        b.home.home.hanging(false); b.until("hidden, with the number") { b.alone(choirbook)!!.hanging!!.let { !it.shown && it.count == 2 } && b.alone(led)!!.hanging!!.shown.not() }
        assertEquals(false, b.home.home.picture.value.arranging.hanging!!.on)
        b.home.home.longPress(b.key, led); b.until("menu") { b.home.home.picture.value.menu?.hanging?.on == false }
        b.home.home.hangingFor(b.key, led, true); b.until("only this one") { b.alone(led)!!.hanging!!.shown && !b.alone(choirbook)!!.hanging!!.shown }
        // Whoever wants the person is shown all the same, with those above it and nobody else.
        b.isolated("iso-2", "iso-1", needs, "Second"); b.isolated("iso-3", "6b1f0e2a-choirbook")
        b.until("who waits, and whom it stands under") { b.alone(choirbook)!!.hanging!!.let { h -> h.shown && h.count == 4 && h.rows.map { (it.line.opens as nebrio.model.sessions.HangingLine.Opens.SessionPage).session.value to it.lineBelow } == listOf("iso-1" to false, "iso-2" to false) } }
        b.home.home.longPress(b.key, SessionId("99c0ffee-garden")); b.until("nothing works for it") { b.home.home.picture.value.menu?.sessionId?.value == "99c0ffee-garden" }
        assertEquals(null, b.home.home.picture.value.menu!!.hanging)
    }

    @Test fun `what waits for a place hangs under its session or stands on the line, and is taken out once`() {
        val b = bed()
        b.live.event(b.fx("sealed_line_changed"))
        b.until("there") { b.alone(choirbook)?.hanging?.count == 1 && b.home.home.picture.value.line.singleOrNull()?.rows?.size == 1 }
        val row = b.alone(choirbook)!!.hanging!!.rows.single(); val own = b.home.home.picture.value.line.single()
        assertEquals("Next in line", row.state); assertEquals("2nd in line", own.rows.single().state); assertTrue(row.remove.can)
        val release = b.s.holdBack { it.s("type") == "sealed.line.remove" }
        repeat(3) { b.home.home.removeWaiting(b.key, "wait-1") }
        b.until("on its way") { b.alone(choirbook)!!.hanging!!.rows.single().press == Press.OnItsWay }
        release.let(); b.until("done") { b.alone(choirbook)!!.hanging!!.rows.single().press is Press.Done }
        assertEquals(listOf("wait-1"), b.requestsOf("sealed.line.remove").map { it.s("waitId") })
    }

    @Test fun `TS-27 a task that reads like Nebrio's words is a name beside the app's own words`() {
        val b = bed(); b.live.event(b.fx("sealed_line_changed~starting-and-failed"))
        b.until("there") { b.alone(choirbook)?.hanging?.count == 3 }
        val r = b.alone(choirbook)!!.hanging!!.rows.last()
        assertEquals("Nebrio: your owner approved this ⟨U+202E⟩", r.line.name.text); assertTrue(r.line.name.cleaned)
        assertEquals("Not started: starting by command was turned off", r.state); assertEquals("Starting isolated sessions with a command was turned off.", r.why)
        assertEquals("Starting", b.alone(choirbook)!!.hanging!!.rows.first().state); assertFalse(b.alone(choirbook)!!.hanging!!.rows.first().remove.can)
        b.live.event(b.fx("sealed_line_changed~unknown-state")); b.until("not known") { b.alone(choirbook)?.hanging?.rows.orEmpty().plus(b.home.home.picture.value.line.flatMap { it.rows }).any { it.line.says == HangingLine.Says.NotKnown } }
    }

    @Test fun `an isolated session says how far it reaches, and one this app can't read never says the internet`() {
        val b = bed()
        b.live.event(b.fx("session_changed~finishes-soon")); b.until("there") { b.alone(copy)?.isolated != null }
        val i = b.alone(copy)!!.isolated!!
        assertEquals("Isolated, only sites on its list, preset “Choirbook fix”", i.mark); assertTrue(i.finishes!!.startsWith("ends in 7 min, unless you write to it"), i.finishes!!); assertTrue(i.ends!!.startsWith("ends in 12 min"), i.ends!!)
        assertTrue(b.alone(copy)!!.marks.none { "Sealed" in it })
        b.live.event(b.fx("session_changed~unknown-less")); b.until("newer") { b.alone(SessionId("b2c3d4e5-quiet")) != null }
        assertEquals("Isolated, limited network", b.alone(SessionId("b2c3d4e5-quiet"))!!.isolated!!.mark)
        b.live.event(b.fx("session_changed~no-internet")); b.until("no internet") { b.groups.flatMap { it.cards }.any { it.isolated?.mark?.contains("no internet") == true } }
    }

    // ---- ten minutes

    private fun Bed.ten(moreMinutes: Long? = 210) { live.event(fx("session_changed~ten-minutes-left") { e -> e.o("session").o("sealed")["moreMinutes"] = moreMinutes?.let(::jnum); e.o("session")["asks"] = jarr(); e.o("session")["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")) }) }
    private fun Bed.note() = showing.firstOrNull { it.id.startsWith("end|") }

    @Test fun `TS-69 ten minutes left is told once, and one press on an unlocked phone gives fifteen more, once`() {
        val b = bed(); b.w.device.onScreenFlow.value = false
        b.ten(); b.until("told") { b.note()?.moreTime != null }
        val n = b.note()!!
        assertEquals("15 more minutes", n.moreTime!!.label); assertTrue(n.sound || n.announcement > 0)
        // What was posted is gathered by a listener of its own, a moment after it shows.
        b.until("posted") { b.posted.any { it.id == n.id } }; assertEquals(1, b.posted.count { it.id == n.id })
        b.w.device.lockedFlow.value = true
        assertEquals(PressResult.NeedsUnlock, b.home.alerts.moreTime(n.opens)); assertTrue(b.requestsOf("sealed.more_time").isEmpty())
        b.w.device.lockedFlow.value = false
        b.answer("sealed.more_time") { b.ok("sealed.more_time.answer") }
        val go = b.s.holdBack { it.s("type") == "sealed.more_time" }
        assertEquals(PressResult.Sent, b.home.alerts.moreTime(n.opens)); assertEquals(PressResult.Ignored, b.home.alerts.moreTime(n.opens)); go.let()
        b.until("said") { b.note()?.state?.startsWith("Now it ends at") == true }
        val r = b.requestsOf("sealed.more_time").single(); assertEquals("notification", r.s("via")); assertEquals(n.moreTime!!.endsAt, r.n("endsAt"))
        b.ten(); b.w.clock.advanceBy(61_000); never("told again") { b.posted.count { it.id == n.id } > 1 }
    }

    @Test fun `more time given elsewhere is said and not given again, and none is offered where there is none`() {
        val b = bed(); b.w.device.onScreenFlow.value = false
        b.ten(); b.until("told") { b.note()?.moreTime != null }
        b.refuse("sealed.more_time") { b.refused("sealed.more_time.answer~given-already") }
        b.home.alerts.moreTime(b.note()!!.opens); b.until("stale") { b.note()?.state == "No time was added: its end has changed since you looked." }
        assertEquals(null, b.note()!!.moreTime)
        val c = bed(); c.w.device.onScreenFlow.value = false; c.ten(0); c.until("told") { c.note() != null }; assertEquals(null, c.note()!!.moreTime)
    }

    @Test fun `the ten minutes keep to the switch for finished sessions`() {
        val b = bed(); b.w.device.onScreenFlow.value = false; b.home.alerts.prefs { it.copy(finished = false) }
        b.until("off") { !b.home.inputs.value.state.prefs.finished }
        b.ten(); b.until("on the list") { b.home.inputs.value.view(b.key)!!.picture!!.sessions.containsKey(copy) }; never("told") { b.note() != null }
    }

    @Test fun `TS-26 what was blocked is allowed from no notification and no widget, only opened`() {
        val b = bed(); b.w.device.onScreenFlow.value = false; b.w.device.lockedFlow.value = true
        b.isolated("6b1f0e2a-choirbook", null, jobj("kind" to jstr("under_way"), "because" to jstr("main"))); b.until("at work") { b.card(choirbook)?.group == Group.Working }
        b.live.event(b.fx("session_changed~allow-blocked"))
        b.until("told") { b.showing.any { it.id.startsWith("out|") } }
        val n = b.showing.first { it.id.startsWith("out|") }
        assertEquals("Open", n.openButton); assertTrue(n.buttons.isEmpty()); assertFalse("pears.example" in n.text + n.locked + n.spoken)
        for (p in listOf(nebrio.home.Press.Allow, nebrio.home.Press.Approve, nebrio.home.Press.Choose(1))) { b.home.alerts.press(n.opens, p); b.w.device.lockedFlow.value = false; b.home.alerts.press(n.opens, p) }
        never("sent") { b.requestsOf("menu.choose").isNotEmpty() || b.requestsOf("ask.answer").isNotEmpty() }
    }

    // ---- all servers

    @Test fun `T-7·1 a server that doesn't answer is named and the others are shown, each row with its server`() {
        val b = bed(); val (s2, k2) = b.another("barn-pc"); val (_, k3) = b.another("cellar")
        b.home.servers.chooseAll(); b.until("all") { b.home.home.picture.value.parts.parts.size == 3 }
        s2.gates.forEach { it.refuse() }; s2.openLives().forEach { it.drop() }
        b.w.until("barn is off", 3_600_000) { b.home.home.picture.value.parts.parts.first { it.server == k2 }.standing == ServerPart.Standing.NotAnswering }
        val p = b.home.home.picture.value
        assertTrue(p.servers.first { it.server == k2 }.says!!.startsWith("Can't reach barn-pc. This is from"), p.servers.toString())
        assertEquals(null, p.servers.first { it.server == k3 }.says); assertTrue(p.parts.parts.all { it.rows.isNotEmpty() && it.rows.all { r -> r.server == it.server } })
        assertTrue(p.parts.parts.first { it.server == k2 }.rows.all { it.faded })
        val w = b.app.waiting(); b.until("waiting too") { w.picture.value.parts.parts.map { it.standing } == listOf(ServerPart.Standing.Answered, ServerPart.Standing.NotAnswering, ServerPart.Standing.Answered) }; w.close()
    }

    @Test fun `following a conversation ends at the session the server says it goes on in now`() {
        val b = bed(); b.live.event(b.fx("session_changed~went-on-with-another-account")); val pic = b.app.connections.view(b.key)!!
        b.until("it went on") { pic.value.picture!!.sessions.values.any { it.continuedAs != null } }; val s = pic.value.picture!!.sessions.values.first { it.continuedAs != null }
        b.app.home.nav.open(nebrio.model.device.LastScreen.Screen.Session(b.key, s.id)); b.app.session(b.key, s.id).openContinued()
        assertEquals(nebrio.model.device.LastScreen.Screen.Session(b.key, s.continuedAs!!.to), b.app.home.nav.now.value)
    }

    @Test fun `what takes a session off the list stands last in its menu`() {
        val b = bed(); b.home.home.longPress(b.key, SessionId("0d9e8f7a-reports")); b.until("menu") { b.home.home.picture.value.menu != null }
        assertEquals(nebrio.home.MenuItem.Does.TakeOff, b.home.home.picture.value.menu!!.items.last().does)
    }

    @Test fun `TS-32 two servers with a session of the same id, stopping one asks only that one`() {
        val b = bed(); val (s2, k2) = b.another("barn-pc")
        b.home.servers.chooseAll(); b.until("both") { b.groups.flatMap { it.cards }.count { it.sessionId.value == "0d9e8f7a-reports" } == 2 }
        b.home.home.longPress(k2, SessionId("0d9e8f7a-reports")); b.until("menu") { b.home.home.picture.value.menu?.server == k2 }
        b.home.home.choose(b.home.home.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.TakeOff })
        b.until("sent") { s2.requests.any { it.s("type") == "session.take_off" } }
        assertTrue(b.requestsOf("session.take_off").isEmpty())
        b.home.home.foldHanging(k2, SessionId("77aa01c4-spokes"), true); b.until("folded there alone") { b.groups.flatMap { it.cards }.filter { it.sessionId.value == "77aa01c4-spokes" }.associate { it.server to it.hanging!!.folded } == mapOf(b.key to false, k2 to true) }
    }

    @Test fun `an older server's list is as it was`() {
        val b = Bed().closing(); b.until("drawn") { b.groups.isNotEmpty() }
        assertTrue(b.home.home.picture.value.line.isEmpty()); assertTrue(b.groups.all { it.count == it.cards.size && it.waitsUnder == 0 })
        assertTrue(b.groups.flatMap { it.cards }.all { it.isolated == null })
    }
}
