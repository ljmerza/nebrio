package nebrio.app

import nebrio.home.EndedItem
import nebrio.home.FindWord
import nebrio.home.HomeCard
import nebrio.home.HomePicture
import nebrio.home.WordsHanging
import nebrio.home.WordsHome
import nebrio.manage.testing.Bed
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.model.sessions.HangingLine
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/**
 * NEEDS-3 22.2: what a session started always stands indented under it: at any depth, for one computer and for all, sorted, looked for, folded,
 * with its starter ended or not. No card says "from".
 */
class StartedByTest : Base() {
    private val spokes = SessionId("77aa01c4-spokes")
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val works = jobj("kind" to jstr("under_way"), "because" to jstr("main"))
    private val done = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done"))
    private val asks = jobj("kind" to jstr("asks_you"), "by" to jstr("menu"))

    private val Bed.pic: HomePicture get() = home.home.picture.value
    private fun HomePicture.tops() = groups.flatMap { it.cards } + elsewhere
    private fun Bed.card(id: SessionId): HomeCard? = pic.tops().firstOrNull { it.sessionId == id && it.server == key }
    private fun Bed.rows(id: SessionId) = card(id)?.hanging?.rows.orEmpty()
    /** Its sessions; what else works for it or waits for a place isn't in question here. */
    private fun Bed.tree(id: SessionId) = rows(id).filter { it.line.opens is HangingLine.Opens.SessionPage }.map { it.line.name.text to it.depth }
    private fun groupOf(p: HomePicture, k: ServerKey, id: SessionId) = p.groups.firstOrNull { g -> g.cards.any { it.sessionId == id && it.server == k } }?.group

    /** As a word of its own; "last heard from" is another. */
    private val from = Regex("(^|[.,] )from ")
    private fun Bed.isolated(id: String, by: String?, name: String, state: JsonObject = works, edit: (JsonObject) -> Unit = {}) = live.event(fx("session_changed~ten-minutes-left") { e ->
        val s = e.o("session"); s["id"] = jstr(id); s["state"] = state; s.o("sealed")["endToldAt"] = null; s["asks"] = jarr()
        s["startedBy"] = by?.let { jobj("kind" to jstr("session"), "sessionId" to jstr(it)) }; s.o("name").o("text")["text"] = jstr(name); s.o("project")["name"] = jstr("orchard"); edit(s) })
    private fun Bed.gone(id: String) = live.event(jobj("type" to jstr("session_gone"), "sessionId" to jstr(id), "why" to jstr("ended")))

    /** No card for anybody whose starter is known, no "from" anywhere, and each line heard with the name it stands under. */
    private fun Bed.holds(what: String) {
        for (v in app.connections.views.value) {
            val sessions = v.picture?.sessions ?: continue
            for (c in pic.tops().filter { it.server == v.record.key }) {
                val s = sessions[c.sessionId]; val by = s?.let(nebrio.home.StartedBys::session)
                assertTrue(by == null || by !in sessions, "$what: ${c.title.text} stands by itself")
                assertFalse(from.containsMatchIn(c.spoken) || c.notes.any { it.startsWith("from ") }, "$what: ${c.spoken}")
                val path = ArrayList<String>(listOf(c.title.text))
                for (r in c.hanging?.rows.orEmpty()) {
                    while (path.size > r.depth + 1) path.removeAt(path.lastIndex)
                    assertTrue(WordsHanging.beneath(path.last()) in r.spoken, "$what: ${r.spoken}, under ${path.last()}")
                    assertFalse(from.containsMatchIn(r.spoken), r.spoken); path += r.line.name.text
                }
            }
        }
    }

    /** Runs [check] with one computer, and with two shown together. */
    private fun each(check: (Bed) -> Unit) {
        for (all in listOf(false, true)) {
            val b = Bed(edit = everything()).closing()
            if (all) { b.another("barn-pc"); b.home.servers.chooseAll(); b.until("both") { b.pic.tops().map { it.server }.toSet().size == 2 } }
            check(b)
        }
    }

    private fun Bed.three(deepest: JsonObject = works) {
        isolated("iso-1", spokes.value, "Prune the pears"); isolated("iso-2", "iso-1", "Sort the cuttings"); isolated("iso-3", "iso-2", "Label the bundles", deepest)
        until("three levels") { rows(spokes).map { it.line.name.text }.let { "Label the bundles" in it && "Sort the cuttings" in it } }
    }

    @Test fun `at any depth, in every order, it stands under the one that started it`() = each { b ->
        b.three()
        for (o in HomeArrangement.Order.entries) {
            b.home.home.order(o); b.until("$o") { b.pic.arranging.order == o }
            assertEquals(listOf("Prune the pears" to 0, "Sort the cuttings" to 1, "Label the bundles" to 2), b.tree(spokes), "$o"); b.holds("$o")
        }
        assertEquals(Group.Working, groupOf(b.pic, b.key, spokes))
    }

    @Test fun `one below wants the person, and its starter's card comes up with all above it`() = each { b ->
        b.three(asks)
        b.until("up") { groupOf(b.pic, b.key, spokes) == Group.Waiting }
        val r = b.rows(spokes).last { it.line.name.text == "Label the bundles" }
        assertEquals(HangingLine.Says.Waiting, r.line.says); assertEquals(2, r.depth); assertEquals("needs input", r.state)
        val g = b.pic.groups.first { it.group == Group.Waiting }
        assertEquals(1, g.waitsUnder); assertTrue(g.spoken.endsWith(WordsHanging.under(1)), g.spoken); assertEquals(g.cards.size, g.count)
        b.holds("asked")
        // A list set to show no lines shows whoever waits all the same.
        b.home.home.hanging(false); b.until("only what waits is spread") { b.card(choirbook)?.hanging?.shown != true && b.card(spokes)!!.hanging!!.shown }
        b.home.home.hanging(true)
        b.isolated("iso-3", "iso-2", "Label the bundles"); b.until("back") { groupOf(b.pic, b.key, spokes) == Group.Working }
    }

    /** One ask as its session has it: [id], opened at [at]; [by] the sub-agent in it that wants it. */
    private fun ask(id: String, session: String, at: Long, by: String? = null, command: String = "rake the leaves $id") =
        Fixtures.obj("snapshot").a("sessions").items.map { it as JsonObject }.first { it.s("id") == choirbook.value }.a("asks").items.map { it as JsonObject }.first { it.s("id") == (if (by == null) "ask-3" else "ask-2") }.copyDeep().also {
            it["id"] = jstr(id); it["sessionId"] = jstr(session); it["openedAt"] = jnum(at); it["announceAt"] = jnum(at); it.o("short")["text"] = jstr(command)
            if (by != null) it.o("helper").o("purpose")["text"] = jstr(by)
        }
    private val asked = jobj("kind" to jstr("asks_you"), "by" to jstr("ask"))
    private val t = 1_797_238_620_000L
    private fun Bed.asks(id: String, by: String, name: String, vararg asks: JsonObject) = isolated(id, by, name, if (asks.isEmpty()) works else asked) { s -> s["asks"] = jarr(*asks) }
    private fun Bed.words(id: SessionId) = card(id)?.ask?.short?.text
    private fun Bed.answered(n: Int) { until("$n sent") { requestsOf("ask.answer").size == n } }

    @Test fun `what one two levels below asks is asked by the session at the top, and answered from its card`() = each { b ->
        b.isolated("iso-1", spokes.value, "Prune the pears"); b.asks("iso-2", "iso-1", "Sort the cuttings", ask("deep", "iso-2", t, by = "Count the twigs"))
        b.until("asked by the top") { b.words(spokes) != null }
        val c = b.card(spokes)!!
        assertEquals("rake the leaves deep", b.words(spokes)); assertEquals("Sub-agent: Count the twigs", c.whose); assertNull(c.moreAsks)
        assertEquals(Group.Waiting, groupOf(b.pic, b.key, spokes)); assertEquals(nebrio.home.SessionStateLine.Kind.YoursNow, c.state!!.kind)
        assertTrue(c.whose!! in c.spoken && b.words(spokes)!! in c.spoken, c.spoken)
        // The box below says only how it stands; nobody is said to wait for another.
        assertEquals("needs input", b.rows(spokes).first { it.line.name.text == "Sort the cuttings" }.state)
        assertFalse((listOf(c.spoken) + b.rows(spokes).map { it.spoken } + c.notes).any { "aits for its" in it || "since " in it })
        assertNotNull(c.ask!!.refuse); b.home.home.answer(b.key, c.ask!!.askId, true); b.answered(1)
        assertEquals("iso-2" to "deep", b.requestsOf("ask.answer").single().let { it.s("sessionId") to it.s("askId") })
        b.asks("iso-2", "iso-1", "Sort the cuttings"); b.until("gone") { b.words(spokes) == null && groupOf(b.pic, b.key, spokes) == Group.Working }
    }

    @Test fun `its own and those from below at once - the oldest on the card, all on its page, each with the one who wants it`() = each { b ->
        b.isolated(spokes.value, null, "Night rides", asked) { s -> s.members.remove("sealed"); s["asks"] = jarr(ask("own", spokes.value, t + 2_000), ask("helper", spokes.value, t + 1_000, by = "Oil the chain")) }
        b.asks("iso-1", spokes.value, "Prune the pears", ask("below", "iso-1", t))
        b.until("the oldest") { b.card(spokes)?.let { it.whose == "Isolated: Prune the pears" && it.moreAsks == "and 2 more" } == true }
        assertEquals("rake the leaves below", b.words(spokes))
        val page = b.app.session(b.key, spokes)
        b.until("all three") { page.picture.value.asks.cards.size == 3 }
        assertEquals(listOf("below" to "Isolated: Prune the pears", "helper" to "Sub-agent: Oil the chain", "own" to null), page.picture.value.asks.cards.map { it.id.value to it.whose })
        // Answered on the page, it goes to exactly the one who asked, and is gone from the card as well.
        page.asks.allowOnce(nebrio.model.common.AskId("below")); b.answered(1)
        assertEquals("iso-1", b.requestsOf("ask.answer").single().s("sessionId"))
        b.asks("iso-1", spokes.value, "Prune the pears")
        b.until("the next") { b.card(spokes)?.whose == "Sub-agent: Oil the chain" && page.picture.value.asks.cards.size == 2 }
        assertEquals("and 1 more", b.card(spokes)!!.moreAsks)
    }

    @Test fun `an isolated session's own page answers it as well, and then it is gone above`() = each { b ->
        b.asks("iso-1", spokes.value, "Prune the pears", ask("below", "iso-1", t)); b.until("above") { b.words(spokes) != null }
        val own = b.app.session(b.key, SessionId("iso-1"))
        b.until("there as well") { own.picture.value.asks.cards.map { it.whose } == listOf(null) }
        own.asks.refuse(own.picture.value.asks.cards.single().id); b.answered(1)
        b.asks("iso-1", spokes.value, "Prune the pears"); b.until("gone from both") { b.words(spokes) == null && own.picture.value.asks.cards.isEmpty() }
    }

    @Test fun `one that lapses while it is on the card is taken from it, and the next one stands there`() = each { b ->
        b.asks("iso-1", spokes.value, "Prune the pears", ask("first", "iso-1", t), ask("second", "iso-1", t + 1_000)); b.until("the first") { b.card(spokes)?.ask?.askId?.value == "first" }
        b.live.event(b.fx("ask_settled~silence") { it["sessionId"] = jstr("iso-1"); it["askId"] = jstr("first") })
        b.until("the second") { b.card(spokes)?.let { it.ask?.askId?.value == "second" && it.moreAsks == null } == true }
        b.home.home.answer(b.key, nebrio.model.common.AskId("first"), true); never("an answer to what has lapsed") { b.requestsOf("ask.answer").isNotEmpty() }
    }

    @Test fun `a parent that has ended asks for what works under it all the same`() = each { b ->
        b.asks("iso-1", choirbook.value, "Prune the pears", ask("below", "iso-1", t)); b.live.event(b.fx("session_changed~over-but-for-its-own"))
        b.until("asked") { b.card(choirbook)?.let { it.ask?.askId?.value == "below" && WordsHome.ended in it.marks } == true }
        assertEquals(Group.Waiting, groupOf(b.pic, b.key, choirbook)); assertEquals("Isolated: Prune the pears", b.card(choirbook)!!.whose)
        b.home.home.answer(b.key, b.card(choirbook)!!.ask!!.askId, false); b.answered(1); assertEquals("iso-1", b.requestsOf("ask.answer").single().s("sessionId"))
    }

    @Test fun `one notification for the session at the top, named after it, and none for the one below`() {
        val b = Bed(edit = everything()).closing()
        b.isolated("iso-1", spokes.value, "Prune the pears"); b.asks("iso-2", "iso-1", "Sort the cuttings", ask("deep", "iso-2", t))
        fun of() = b.home.alerts.notifications.value.filter { it.kind == nebrio.home.PhoneNotification.Kind.Ask && (it.sessionId == spokes || it.sessionId?.value?.startsWith("iso-") == true) }
        b.until("told") { of().isNotEmpty() }
        val n = of().single()
        assertEquals(spokes, n.sessionId); assertTrue("Night rides" in n.title, n.title); assertEquals("Isolated: Sort the cuttings", n.whose); assertTrue("rake the leaves deep" in n.text, n.text)
        never("a second") { of().size > 1 }
        b.asks("iso-2", "iso-1", "Sort the cuttings"); b.until("taken back") { of().isEmpty() }
    }

    @Test fun `its starter has ended and stays, as ended, until what works under it is over`() = each { b ->
        b.isolated("iso-1", choirbook.value, "Prune the pears"); b.isolated("iso-2", "iso-1", "Sort the cuttings")
        b.live.event(b.fx("session_changed~over-but-for-its-own"))
        b.until("over") { b.card(choirbook)?.state?.words == WordsHome.ended }
        val c = b.card(choirbook)!!
        assertTrue(WordsHome.ended in c.marks); assertTrue(WordsHome.ended in c.spoken, c.spoken); assertEquals(listOf("Prune the pears" to 0, "Sort the cuttings" to 1), b.tree(choirbook)); b.holds("ended")
        b.home.home.longPress(b.key, choirbook); b.until("menu") { b.pic.menu != null }
        assertTrue(b.pic.menu!!.items.none { it.does == nebrio.home.MenuItem.Does.TakeOff || it.does == nebrio.home.MenuItem.Does.StopTurn })
        // The one between is over too: it stands there for the one below it, as ended.
        b.isolated("iso-1", choirbook.value, "Prune the pears", done); b.until("ended between") { b.rows(choirbook).firstOrNull()?.line?.says == HangingLine.Says.Ended }
        assertEquals(b.rows(choirbook).size - 1, b.card(choirbook)!!.hanging!!.count, "the ended one isn't counted among those that work")
        b.isolated("iso-2", "iso-1", "Sort the cuttings", done); b.until("nothing left") { b.tree(choirbook).isEmpty() }
        b.gone(choirbook.value); b.until("gone") { b.card(choirbook) == null }
        never("a card of its own") { b.pic.tops().any { it.sessionId.value.startsWith("iso-") } }
    }

    @Test fun `a server of 1_0_0 lists the ended starter no more, and its card stands there all the same`() = each { b ->
        b.answer("session.lookup") { q -> b.ok("session.lookup.answer~history").also { o -> (o.members["item"] as JsonObject)["sessionId"] = jstr(q.s("sessionId")!!) } }
        b.isolated("iso-1", spokes.value, "Prune the pears"); b.isolated("iso-2", "iso-1", "Sort the cuttings"); b.until("under it") { b.tree(spokes).size == 2 }
        b.gone(spokes.value); b.until("ended") { b.card(spokes)?.title?.text == "Old page breaks" }
        val c = b.card(spokes)!!
        assertEquals(WordsHome.ended, c.state!!.words); assertEquals(listOf("Prune the pears" to 0, "Sort the cuttings" to 1), b.tree(spokes)); assertEquals(Group.Working, groupOf(b.pic, b.key, spokes))
        assertEquals(1, b.requestsOf("session.lookup").count { it.s("sessionId") == spokes.value }); b.holds("looked up")
        b.home.home.open(b.key, spokes); assertEquals(LastScreen.Screen.Session(b.key, spokes), b.home.nav.now.value)
        b.isolated("iso-2", "iso-1", "Sort the cuttings", done); b.isolated("iso-1", spokes.value, "Prune the pears", done)
        b.until("off the list") { b.card(spokes) == null }
    }

    @Test fun `a starter its server doesn't know leaves it by itself, isolated and no more`() = each { b ->
        b.answer("session.lookup") { b.ok("session.lookup.answer~gone") }
        b.isolated("iso-1", "deadbeef-unknown", "Prune the pears"); b.isolated("iso-2", "iso-1", "Sort the cuttings")
        b.until("by itself") { b.tree(SessionId("iso-1")).isNotEmpty() && b.requestsOf("session.lookup").isNotEmpty() }
        val c = b.card(SessionId("iso-1"))!!
        assertTrue(c.isolated!!.mark.startsWith("Isolated")); assertNull(c.startedBy); assertTrue(c.notes.isEmpty(), c.notes.toString()); assertEquals(listOf("Sort the cuttings" to 0), b.tree(SessionId("iso-1"))); b.holds("unknown")
        never("asked again") { b.requestsOf("session.lookup").size > 1 }
    }

    @Test fun `only the one below is found, and all above it stand dimmed over it`() = each { b ->
        b.three()
        b.home.home.find("label"); b.until("found") { b.pic.tops().filter { it.group != Group.Waiting }.map { it.sessionId } == listOf(spokes) }
        val c = b.card(spokes)!!
        assertTrue(c.dimmed); assertTrue(WordsHanging.notFound in c.spoken)
        assertEquals(listOf(Triple("Prune the pears", 0, true), Triple("Sort the cuttings", 1, true), Triple("Label the bundles", 2, false)), c.hanging!!.rows.map { Triple(it.line.name.text, it.depth, it.dimmed) })
        b.holds("found")
        // Folded away it wouldn't be found: a search opens it.
        b.home.home.foldHanging(b.key, spokes, true); never("folded over what was found") { b.card(spokes)?.hanging?.folded == true }
        // By its project just so.
        b.home.home.widen(); b.home.home.take(FindWord(FindWord.Kind.Project, "orchard", "orchard")); b.until("the project's") { b.card(spokes)?.dimmed == true && b.tree(spokes).size == 3 && b.rows(spokes).none { it.dimmed } }
        b.holds("project"); b.home.home.widen()
        // The starter found: all of its own stays under it, and isn't what was looked for.
        b.home.home.find("night"); b.until("the starter") { b.card(spokes)?.dimmed == false }
        assertTrue(b.tree(spokes).map { it.first }.containsAll(listOf("Prune the pears", "Sort the cuttings", "Label the bundles"))); b.holds("starter")
    }

    @Test fun `whoever wants the person and isn't found stands elsewhere, under all above it`() = each { b ->
        b.three(asks)
        b.home.home.find("nothing is called this"); b.until("elsewhere") { b.pic.elsewhere.any { it.sessionId == spokes && it.server == b.key } }
        assertEquals(listOf("Prune the pears" to 0, "Sort the cuttings" to 1, "Label the bundles" to 2), b.tree(spokes)); assertFalse(b.rows(spokes).last().dimmed); assertNotNull(b.card(spokes)!!.elsewhere)
        assertTrue(b.pic.groups.isEmpty()); b.holds("elsewhere")
    }

    @Test fun `a folded group says and shows that somebody in it wants the person`() = each { b ->
        // One below has a pull request that needs the person: its starter comes up into that group, which can be folded.
        b.isolated("iso-1", spokes.value, "Prune the pears", done) { s -> s["place"] = jstr("background_job"); s["control"] = jstr("watches"); s["pullRequests"] = jobj("count" to jnum(1), "needingYou" to jnum(1), "why" to jarr(jstr("failing_check")), "tendsThemItself" to jbool(false)) }
        b.until("up") { groupOf(b.pic, b.key, spokes) == Group.PullRequestsWaiting }
        b.home.home.fold(Group.PullRequestsWaiting, true); b.until("kept as folded") { b.home.store.value.arrangement?.folded?.contains(Group.PullRequestsWaiting) == true }
        val g = b.pic.groups.first { it.group == Group.PullRequestsWaiting }
        assertFalse(g.folded); assertTrue(g.waitsUnder >= 1); assertTrue(WordsHanging.under(g.waitsUnder) in g.spoken, g.spoken); b.holds("folded")
        b.home.home.fold(Group.Working, true); b.isolated("iso-1", spokes.value, "Prune the pears"); b.until("folded, nobody waits") { b.pic.groups.first { it.group == Group.Working }.let { it.folded && it.waitsUnder == 0 } }
        assertTrue(b.pic.tops().none { it.sessionId.value == "iso-1" })
    }

    @Test fun `finished, it leaves the list and stands under its starter among the ended ones`() = each { b ->
        b.isolated("iso-1", spokes.value, "Prune the pears", done); b.isolated("iso-2", "iso-1", "Sort the cuttings", done)
        b.home.home.side(HomeArrangement.Side.Ended)
        fun items(): List<EndedItem> = b.pic.ended?.parts.orEmpty().flatMap { it.items }.filter { it.server == b.key }
        b.until("both") { items().any { it.title.text == "Sort the cuttings" } && items().any { it.title.text == "Sort the scans by shelf" } }
        never("on the list") { b.pic.tops().any { it.sessionId.value.startsWith("iso-") } }
        fun said() = items().map { listOf(it.title.text, it.depth, it.dimmed, it.how != null, it.under) }
        val at = said().indexOfFirst { it[0] == "Night rides" }
        assertEquals(listOf(listOf("Night rides", 0, true, false, null), listOf("Prune the pears", 1, false, true, "Night rides"), listOf("Sort the cuttings", 2, false, true, "Prune the pears")), said().subList(at, at + 3))
        // From the computer's own history, as it says who started what; looked for, the one above is shown dimmed.
        fun scans() = said().let { l -> val x = l.indexOfFirst { it[0] == "Scanner service" }; l.subList(x, minOf(x + 2, l.size)) }
        assertEquals(listOf(listOf("Scanner service", 0, false, true, null), listOf("Sort the scans by shelf", 1, false, true, "Scanner service")), scans())
        b.home.home.find("shelf"); b.until("found") { items().size == 2 }
        assertEquals(listOf(listOf("Scanner service", 0, true, true, null), listOf("Sort the scans by shelf", 1, false, true, "Scanner service")), scans())
    }

    @Test fun `on hold it isn't over, and stays under its starter`() = each { b ->
        b.isolated("iso-1", spokes.value, "Prune the pears", done) { s -> s["stop"] = Fixtures.obj("session_changed~stopped-limit-goes-on").o("session").members["stop"] }
        b.until("on hold") { b.rows(spokes).any { it.line.says == HangingLine.Says.Held } }; b.holds("on hold")
    }

    @Test fun `sessions in a circle stand by themselves, and what one of them started under it`() = each { b ->
        b.isolated("iso-1", "iso-2", "Prune the pears"); b.isolated("iso-2", "iso-1", "Sort the cuttings"); b.isolated("iso-3", "iso-3", "Label the bundles"); b.isolated("iso-4", "iso-1", "Oil the shears")
        b.until("all") { listOf("iso-1", "iso-2", "iso-3").all { b.card(SessionId(it)) != null } && b.tree(SessionId("iso-1")) == listOf("Oil the shears" to 0) }
    }

    @Test fun `the page of a starter and that of the one it started lead to each other`() {
        val b = Bed(edit = everything()).closing(); b.isolated("iso-1", spokes.value, "Prune the pears"); b.until("there") { b.tree(spokes).any { it.first == "Prune the pears" } }
        val l = b.app.session(b.key, spokes); b.until("family") { l.picture.value.family?.started?.isNotEmpty() == true }
        assertEquals("Prune the pears", l.picture.value.family!!.started.single().name); l.openRelative(SessionId("iso-1"))
        b.until("there") { b.app.screen.value == LastScreen.Screen.Session(b.key, SessionId("iso-1")) }
        val g = b.app.session(b.key, SessionId("iso-1")); b.until("its starter") { g.picture.value.family?.startedBy?.session == spokes }
    }

    @Test fun `taken off while something works under it, the app says why it stays`() {
        val b = Bed(edit = everything()).closing(); b.isolated("iso-1", spokes.value, "Prune the pears"); b.until("there") { b.tree(spokes).any { it.first == "Prune the pears" } }
        b.answer("session.take_off") { b.ok("session.take_off.answer").also { it["stillRunsInTerminal"] = nebrio.testing.jbool(false) } }
        b.home.home.longPress(b.key, spokes); b.until("menu") { b.pic.menu != null }
        b.home.home.choose(b.pic.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.TakeOff }); b.until("said") { b.requestsOf("session.take_off").isNotEmpty() }
        b.until("why") { b.home.notes.now.value?.words == WordsHome.staysFor("Night rides") }
    }
}
