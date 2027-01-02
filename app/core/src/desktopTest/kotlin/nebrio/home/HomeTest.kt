package nebrio.home

import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeTest : Base() {
    private fun Kit.home() = app.home.picture.value
    private fun Kit.cards() = home().groups.flatMap { it.cards }
    private fun Kit.card(suffix: String) = cards().firstOrNull { it.sessionId.value.endsWith(suffix) }
    private fun text(t: String) = jobj("text" to jstr(t), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false))
    private fun confirmed(req: JsonObject) = (req.members["confirmed"] as? JsonArray)?.items?.isNotEmpty() == true

    @Test fun `V-1 two sessions with the same name are told apart by their projects`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook", "ferry"))
        k.eventually("cards") { k.cards().size == 2 }
        val two = k.cards().filter { it.title.text == "Print the alto parts" }
        assertEquals(setOf("choirbook", "ferry"), two.map { it.project }.toSet())
        assertTrue("no short id needed when projects differ", two.all { it.shortId == null })
        assertTrue(two.all { it.spoken.contains(it.project) })
    }

    @Test fun `two sessions with the same name in the same project show something short and unique`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook", "docs")) { snap ->
            val docs = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("docs") }
            docs.o("name")["text"] = text("Print the alto parts")
        }
        k.eventually("cards") { k.cards().size == 2 }
        assertEquals(setOf("6b1f", "5a5a"), k.cards().mapNotNull { it.shortId }.toSet())
    }

    @Test fun `groups come in their order, empty ones don't appear, and a folded group stays folded`() {
        val k = Kit().closing()
        k.pair()
        k.eventually("all") { k.cards().size == 7 }
        assertEquals(listOf(Group.Waiting, Group.PullRequestsWaiting, Group.Working, Group.Resting), k.home().groups.map { it.group })
        assertEquals("attic-box", k.home().top!!.name)
        k.app.home.fold(Group.Resting, true)
        k.eventually("folded") { k.home().groups.last().let { it.folded && it.cards.isEmpty() && it.count == 2 } }
        assertTrue(k.app.store.value.arrangement!!.folded.contains(Group.Resting))
        val w2 = k.w.restart()
        val k2 = Kit(world = w2).closing()
        assertTrue("kept on the phone", k2.app.store.value.arrangement!!.folded.contains(Group.Resting))
    }

    @Test fun `V-5 a turn that worked three minutes, waited forty, then worked two reads as five minutes, under a minute says nothing`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes"))
        k.eventually("card") { k.card("spokes") != null }
        assertNull("half a minute of work: nothing to say", k.card("spokes")!!.duration)
        val s = Kit.session("spokes")
        s["turn"] = jobj("startedAt" to jnum(T0 - 45 * 60_000), "waitedSeconds" to jnum(2400))
        p.live.event(Kit.changed(s))
        k.eventually("five minutes") { k.card("spokes")!!.duration == WordsHome.forTime(300) }
        assertTrue(k.card("spokes")!!.duration!!.contains("5"))
        // Once it waits for the person, the same five minutes are said to be work: "for 5 min" beside a question would be how long it has waited.
        s["state"] = jobj("kind" to jstr("asks_you"), "by" to jstr("menu"))
        s["turn"] = jobj("startedAt" to jnum(T0 - 45 * 60_000), "waitedSeconds" to jnum(0), "waitingSince" to jnum(T0 - 40 * 60_000))
        p.live.event(Kit.changed(s))
        k.eventually("of work") { k.card("spokes")!!.duration == "after 5 min of work" }
    }

    @Test fun `V-3 a session at rest with a command still running is at rest, with a quiet note`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("reports"))
        val s = Kit.session("reports")
        s["backgroundCommands"] = jobj("running" to jnum(1), "cantTell" to jnum(0))
        p.live.event(Kit.changed(s))
        k.eventually("note") { k.card("reports")?.notes?.contains(WordsHome.background(1)) == true }
        assertEquals(Group.Resting, k.card("reports")!!.group)
    }

    @Test fun `unread - on the first day everything counts as read, a new reply marks it, marking read or opening clears it`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs", "reports"))
        k.eventually("cards") { k.cards().size == 2 }
        assertTrue(k.cards().none { it.unread })
        val s = Kit.session("docs")
        s["lastReadableAt"] = jnum(T0 + 60_000)
        s["lastWords"] = text("Refreshed the docs.")
        p.live.event(Kit.changed(s))
        k.eventually("unread") { k.card("docs")!!.unread }
        assertTrue(k.card("docs")!!.spoken.contains(WordsHome.unread))
        k.app.home.markRead(p.key, k.card("docs")!!.sessionId)
        k.eventually("read") { !k.card("docs")!!.unread }
        val r = Kit.session("reports")
        r["lastReadableAt"] = jnum(T0 + 60_000)
        p.live.event(Kit.changed(r))
        k.eventually("reports unread") { k.card("reports")!!.unread }
        k.app.home.open(p.key, k.card("reports")!!.sessionId)
        k.eventually("opened is read") { !k.card("reports")!!.unread }
    }

    @Test fun `swipes do the natural thing for the group and nothing for a session at work`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("spokes", "garden", "ferry"))
        k.eventually("cards") { k.cards().size == 3 }
        assertEquals(SwipeAction.Nothing, k.card("spokes")!!.swipeLeft)
        assertEquals(SwipeAction.Nothing, k.card("spokes")!!.swipeRight)
        assertEquals(SwipeAction.TakeOff, k.card("garden")!!.swipeLeft)
        assertEquals(SwipeAction.Open, k.card("ferry")!!.swipeLeft)
        k.app.home.swipe(p.key, k.card("spokes")!!.sessionId, left = true)
        k.never("stopped by a slip", 200) { p.s.requests.any { it.s("type") == "session.stop" || it.s("type") == "session.take_off" } }
        k.app.home.swipe(p.key, k.card("garden")!!.sessionId, left = true)
        k.eventually("taken off") { p.s.done.any { it.s("type") == "session.take_off" } }
        k.app.home.swipes(SwipeAction.MarkRead, SwipeAction.Open)
        k.eventually("chosen") { k.card("spokes")!!.swipeLeft == SwipeAction.MarkRead }
    }

    @Test fun `holding a card offers the less common things, each that can't apply saying why`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("card") { k.card("choirbook") != null }
        k.app.home.longPress(p.key, k.card("choirbook")!!.sessionId)
        k.eventually("menu") { k.home().menu != null }
        val m = k.home().menu!!
        assertEquals(WordsHome.onlyJobsEnd, m.items.first { it.does == MenuItem.Does.End }.why)
        assertTrue(m.items.first { it.does == MenuItem.Does.Rename }.available)
        // Ending isn't offered: choosing it does nothing.
        k.app.home.choose(m.items.first { it.does == MenuItem.Does.End })
        k.never("sent", 150) { p.s.requests.any { it.s("type") == "session.end" } }
    }

    @Test fun `V-33 a new name while an ask is open is taken up later, and the card says so`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("tariffs"))
        k.eventually("card") { k.card("tariffs") != null }
        k.app.home.longPress(p.key, k.card("tariffs")!!.sessionId)
        k.eventually("menu") { k.home().menu != null }
        k.app.home.choose(k.home().menu!!.items.first { it.does == MenuItem.Does.Rename })
        k.eventually("renaming") { k.home().renaming != null }
        k.app.home.renameText("Winter tariffs 2")
        k.app.home.saveName()
        k.eventually("sent") { p.s.done.any { it.s("type") == "session.rename" && it.s("name") == "Winter tariffs 2" } }
        k.eventually("said later") { k.app.notes.now.value?.words == WordsHome.renamedLater }
    }

    @Test fun `a server's demand for a yes is shown in full and sent again only on yes`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        val refusal = Fixtures.obj("session.restart.answer~needs-confirmation").o("refused")
        p.s.policy = { req -> if (req.s("type") == "session.restart" && !confirmed(req)) FakeServer.Policy.Refuse(refusal) else FakeServer.Policy.Answer }
        k.eventually("card") { k.card("choirbook") != null }
        k.app.home.longPress(p.key, k.card("choirbook")!!.sessionId)
        k.eventually("menu") { k.home().menu != null }
        k.app.home.choose(k.home().menu!!.items.first { it.does == MenuItem.Does.Restart })
        k.eventually("asking") { k.home().confirming != null }
        assertEquals(refusal.o("confirmation").s("says"), k.home().confirming!!.says)
        assertTrue(p.s.done.none { it.s("type") == "session.restart" })
        k.app.home.confirm(true)
        k.eventually("restarted") { p.s.done.any { it.s("type") == "session.restart" && confirmed(it) } }
    }

    @Test fun `VS-2 allowing on a card goes to that ask, via the app, and shows on its way`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("card") { k.card("choirbook")?.ask != null }
        val ask = k.card("choirbook")!!.ask!!
        assertTrue(ask.short.cut && ask.short.covered)
        assertNotNull(ask.allow); assertNotNull(ask.refuse)
        k.app.home.answer(p.key, ask.askId, allow = true)
        k.eventually("sent") { p.s.done.any { it.s("type") == "ask.answer" && it.s("via") == "app" && it.s("askId") == "asked-7b" } }
    }

    @Test fun `V-11 V-12 the desktop's card offers only refusing and opening beside a cut or cleaned command`() {
        val k = Kit(desktop = true).closing()
        val p = k.pair(sessions = listOf("choirbook", "docs")) { snap ->
            // docs gets a whole, short command that holds a direction-changing character (cleaned).
            val choirbook = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("choirbook") }
            val docs = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("docs") }
            val ask = (choirbook.a("asks").items[1] as JsonObject).let { nebrio.model.wire.Json.parse(nebrio.model.wire.Json.write(it)) as JsonObject }
            ask["sessionId"] = docs.members["id"]; ask["id"] = jstr("ask-cl1"); ask.members.remove("helper"); ask["cleaned"] = jbool(true)
            docs["state"] = jobj("kind" to jstr("asks_you"), "by" to jstr("ask"))
            docs["asks"] = jarr(ask)
        }
        k.eventually("cards") { k.card("choirbook")?.ask != null && k.card("docs")?.ask != null }
        assertNull("cut: no allow on the desktop", k.card("choirbook")!!.ask!!.allow)
        assertNotNull(k.card("choirbook")!!.ask!!.refuse)
        assertNull("cleaned: no allow on the desktop", k.card("docs")!!.ask!!.allow)
        // Breaking it: a press of allow anyway sends nothing.
        k.app.home.answer(p.key, k.card("choirbook")!!.ask!!.askId, allow = true)
        k.never("sent", 200) { p.s.requests.any { it.s("type") == "ask.answer" } }
    }

    @Test fun `C-24 CS-62 an offline server's sessions stay faded and marked, can't be answered or swiped, starting offers only the connected one`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook", "docs", "spokes", "garden"))
        val b = k.pair("vestry-mac", sessions = listOf("ferry"))
        k.app.servers.chooseAll()
        k.eventually("combined") { k.cards().size == 5 }
        a.g.refuse(); a.live.drop()
        k.eventually("attic faded") { k.cards().filter { it.server == a.key }.all { it.faded } }
        val faded = k.cards().filter { it.server == a.key }
        assertEquals(4, faded.size)
        assertTrue(faded.all { it.outOfReach == WordsHome.outOfReach("attic-box") && it.computer == "attic-box" })
        assertTrue(faded.all { it.swipeLeft == SwipeAction.Nothing && it.swipeRight == SwipeAction.Nothing })
        val choirbookAsk = faded.first { it.sessionId.value.endsWith("choirbook") }.ask!!
        assertNull(choirbookAsk.allow); assertNull(choirbookAsk.refuse)
        k.app.home.answer(a.key, choirbookAsk.askId, true)
        k.app.home.swipe(a.key, faded.first { it.sessionId.value.endsWith("docs") }.sessionId, true)
        k.never("sent", 200) { a.s.requests.any { it.s("type") == "ask.answer" || it.s("type") == "session.take_off" } }
        // The other computer's can still be answered.
        assertNotNull(k.cards().first { it.server == b.key }.ask)
        assertEquals(WordsHome.notConnected(listOf("attic-box")), k.home().top!!.notConnected)
        k.app.home.newSession()
        assertEquals(null, k.newSessions.begun.single().server)  // the sheet asks which, of the connected only
        // It can still be opened to read.
        k.app.home.open(a.key, faded.first().sessionId)
        assertEquals(LastScreen.Screen.Session(a.key, faded.first().sessionId), k.app.nav.now.value)
    }

    @Test fun `C-22 with one server on screen the top shows what waits on the others`() {
        val k = Kit().closing()
        k.pair("attic-box", sessions = listOf("docs"))
        k.pair("vestry-mac", sessions = listOf("choirbook"))
        k.app.servers.choose(k.app.inputs.value.views.first { it.name == "attic-box" }.record.key)
        k.eventually("elsewhere") { k.home().top?.waitingElsewhere == WordsHome.waitingElsewhere(1) }
    }

    @Test fun `C-25 opening a session from the combined view works on its server and coming back returns to the combined view`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        val b = k.pair("vestry-mac", sessions = listOf("choirbook"))
        k.app.servers.choose(a.key)
        k.app.servers.chooseAll()
        k.eventually("combined") { k.app.inputs.value.combined && k.cards().size == 2 }
        val id = k.cards().first { it.server == b.key }.sessionId
        k.app.home.open(b.key, id)
        k.eventually("visiting") { k.app.inputs.value.chosen == b.key }
        assertTrue(k.app.nav.back())
        k.eventually("combined again") { k.app.inputs.value.combined && k.app.inputs.value.chosen == null }
        k.app.servers.choose(a.key)
        k.eventually("her choice") { k.home().top?.name == "attic-box" }
    }

    @Test fun `narrowing says how many aren't shown, never hides whose turn is the person's, and showing all brings them back`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook", "docs", "spokes"))
        k.eventually("cards") { k.cards().size == 3 }
        val sky = FindWord(FindWord.Kind.Project, "spokes", "spokes")
        k.app.home.take(sky)
        k.eventually("narrowed") { k.home().finding.others != null }
        assertEquals(listOf("spokes"), k.cards().map { it.project })
        val asks = k.home().elsewhere.single()
        assertTrue(asks.sessionId.value.endsWith("choirbook")); assertEquals(WordsHome.elsewhere("choirbook", null), asks.elsewhere); assertTrue(asks.spoken.contains(asks.elsewhere!!))
        assertNotNull("answered there as anywhere", asks.ask!!.allow)
        assertEquals(WordsHome.othersHidden(1), k.home().finding.others)
        k.app.home.find("nothing goes by this")
        k.eventually("nothing matches") { k.home().empty == WordsHome.nothingMatches }
        assertEquals(1, k.home().elsewhere.size); assertEquals(WordsHome.othersHidden(2), k.home().finding.others)
        k.app.home.widen()
        k.eventually("all back") { k.cards().size == 3 && k.home().finding.empty && k.home().finding.others == null && k.home().elsewhere.isEmpty() }
    }

    @Test fun `a project that is gone stays in the field, greyed, and narrows nothing`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook", "spokes"))
        k.eventually("cards") { k.cards().size == 2 }
        k.app.home.take(FindWord(FindWord.Kind.Project, "sold-boat", "sold-boat"))
        k.eventually("greyed") { k.home().finding.words.singleOrNull()?.gone == true }
        assertEquals(2, k.cards().size); assertNull(k.home().finding.others)
    }

    @Test fun `while a finger is on the list nothing changes its place, and a moment after it does`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("garden", "reports"))
        k.app.home.order(HomeArrangement.Order.LatestFirst)
        k.eventually("cards") { k.cards().size == 2 && k.home().arranging.order == HomeArrangement.Order.LatestFirst }
        val before = k.cards().map { it.sessionId }
        k.app.home.touched(true)
        val last = Kit.session(before.last().value.substringAfter('-')); last["stirredAt"] = jnum(T0 + 60_000)
        p.live.event(Kit.changed(last)); k.caughtUp()
        k.never("moved under the finger", 400) { k.cards().map { it.sessionId } != before }
        k.app.home.touched(false); k.advance(Home.STILL_MILLIS + 100)
        k.eventually("in its place") { k.cards().map { it.sessionId } == before.reversed() }
    }

    @Test fun `cards are by name in every group, and latest first is offered`() {
        val k = Kit().closing()
        k.pair()
        k.eventually("all") { k.cards().size == 7 }
        val needs = k.home().groups.first { it.group == Group.Waiting }.cards.map { it.title.text }
        assertEquals(needs.sorted(), needs)
        val resting = k.home().groups.first { it.group == Group.Resting }.cards.map { it.sessionId.value }
        assertEquals(listOf("99c0ffee-garden", "5a5a5a5a-docs", "0d9e8f7a-reports").filter { it in resting }, resting)
        assertTrue(k.home().arranging.orders.map { it.first }.contains(HomeArrangement.Order.LatestFirst))
        assertEquals(setOf(HomeArrangement.Order.ByName, HomeArrangement.Order.ByProject, HomeArrangement.Order.LatestFirst), k.home().arranging.orders.map { it.first }.toSet())
    }

    @Test fun `C-36 names match at once, and in the ended ones what was said a moment later, with the words around it and a note that some weren't reached`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry", "docs"))
        k.eventually("cards") { k.cards().size == 3 }
        k.app.home.find("alto")
        k.eventually("names at once") { k.cards().size == 2 }
        k.advance(2_000); k.never("asked for on the live page", 300) { p.s.requests.any { it.s("type") == "search.history" } }
        k.app.home.side(HomeArrangement.Side.Ended)
        k.app.home.find("ferry timetable")
        assertTrue(p.s.requests.none { it.s("type") == "search.history" && it.s("query") == "ferry timetable" })
        k.w.until("server searched", 2_000, 100) { p.s.done.any { it.s("type") == "search.history" && it.s("query") == "ferry timetable" } }
        k.eventually("found") { k.home().ended!!.said!!.found.isNotEmpty() }
        val f = k.home().ended!!.said!!.found.single()
        assertTrue(f.extract.contains("barcode"))
        assertTrue(k.home().ended!!.said!!.notes.contains(WordsHome.mayHaveMissed))
        k.app.home.find("")
        k.eventually("gone") { k.home().ended!!.said == null }
    }

    @Test fun `what was said is asked for from three letters on`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.home.side(HomeArrangement.Side.Ended); k.app.home.find("fe")
        k.eventually("says so") { k.home().ended?.said?.notes == listOf(WordsHome.searchTooShort) }
        k.advance(1_000)
        k.never("sent", 200) { p.s.requests.any { it.s("type") == "search.history" } }
        k.app.home.find("fer"); k.w.until("asked", 2_000, 100) { p.s.requests.any { it.s("type") == "search.history" } }
    }

    @Test fun `the ended ones stand on a page of their own, by when they ended, with more to load, and Back leads to the open ones`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.home.side(HomeArrangement.Side.Ended)
        k.eventually("history") { k.home().ended?.parts?.isNotEmpty() == true }
        // The one it started stands under it.
        assertEquals(listOf(0 to null, 1 to "Scanner service"), k.home().ended!!.parts.first().items.map { it.depth to it.under })
        val item = k.home().ended!!.parts.first().items.first()
        assertEquals("Scanner service", item.title.text)
        assertTrue(item.last!!.covered)
        assertEquals(WordsHome.loadMore, k.home().ended!!.more)
        k.app.home.moreEnded()
        k.eventually("second page asked") { p.s.done.count { it.s("type") == "history.page" } >= 2 }
        // Back from the ended side returns to the live one.
        assertTrue(k.app.nav.back())
        k.eventually("live") { k.home().side == HomeArrangement.Side.Live }
    }

    @Test fun `ended sessions that couldn't be fetched aren't called none, and are asked for again on a press`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.s.policy = { if (it.s("type") == "history.page") FakeServer.Policy.Refuse(FakeServer.cause("server_broke")) else FakeServer.Policy.Answer }
        k.app.home.side(HomeArrangement.Side.Ended)
        k.eventually("said") { k.home().ended?.notes == listOf(WordsHome.endedNotFetched(listOf("attic-box"))) }
        assertNull(k.home().ended!!.empty)
        assertEquals(WordsHome.endedAgain, k.home().ended!!.more)
        p.s.policy = { FakeServer.Policy.Answer }
        k.app.home.moreEnded()
        k.eventually("fetched") { k.home().ended!!.let { it.parts.isNotEmpty() && it.notes.isEmpty() } }
        assertEquals(WordsHome.loadMore, k.home().ended!!.more)
    }

    @Test fun `a search a computer couldn't make isn't told as nothing found`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        p.s.policy = { if (it.s("type") == "search.history") FakeServer.Policy.Refuse(FakeServer.cause("server_broke")) else FakeServer.Policy.Answer }
        k.app.home.side(HomeArrangement.Side.Ended); k.app.home.find("ferry timetable")
        k.w.until("said", 2_000, 100) { k.home().ended?.said?.notes == listOf(WordsHome.searchFailed(listOf("attic-box"))) }
        assertNull(k.home().ended!!.said!!.nothing)
    }

    @Test fun `new session starts on the server on screen when connected, and is refused when it isn't`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.home.newSession()
        assertEquals(p.key, k.newSessions.begun.single().server)
        p.g.refuse(); p.live.drop()
        k.eventually("offline") { !k.home().start.can }
        k.app.home.newSession()
        assertEquals(1, k.newSessions.begun.size)
        assertEquals(WordsHome.cantStart("attic-box"), k.app.notes.now.value?.words)
    }

    @Test fun `A-53 sessions cut off by a power loss are at rest and marked as cut off, not taken for success`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("garden"))
        k.eventually("card") { k.card("garden") != null }
        val c = k.card("garden")!!
        assertEquals(Group.Resting, c.group)
        assertTrue(c.marks.contains(WordsHome.withCutText))
        assertEquals(WordsHome.withCutText, c.now!!.text)
        k.caughtUp()
        assertTrue(k.app.alerts.notifications.value.none { it.sessionId == c.sessionId })
    }

    @Test fun `a card for a session with an unknown state says so and isn't taken for success`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        val s = Kit.session("docs")
        s["state"] = jobj("kind" to jstr("pondering"))
        p.live.event(Kit.changed(s))
        k.eventually("unknown") { k.card("docs")?.marks?.contains(WordsHome.stateUnknown) == true }
    }
}
