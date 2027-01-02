package nebrio.app

import nebrio.home.FindWord
import nebrio.home.HangingRow
import nebrio.home.HomePicture
import nebrio.manage.testing.Bed
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement.Order
import nebrio.model.sessions.Group
import nebrio.model.sessions.HangingLine
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/**
 * Home with two computers at once. Both have the same session, helper and entry ids, as copies of one folder on two computers have, so a
 * line that was looked up by its id alone would stand under the other computer's session. What each computer's cards hold is compared
 * with what the same list holds when that computer is on screen by itself.
 */
class TwoComputersListTest : Base() {
    private val first = SessionId("77aa01c4-spokes"); private val second = SessionId("se-second"); private val isolated = SessionId("se-isolated")

    private fun text(t: String) = jobj("text" to jstr(t), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false))
    private fun by(id: String) = jobj("kind" to jstr("session"), "sessionId" to jstr(id))
    private fun helper(id: String, purpose: String, parent: String? = null) =
        jobj("helperId" to jstr(id), "purpose" to text(purpose), "startedAt" to jnum(1), "state" to jstr("running"), "tokens" to jnum(100)).also { h -> if (parent != null) h["parent"] = jstr(parent) }
    private fun entry(id: String, place: Int, name: String, by: JsonObject) = jobj("waitId" to jstr(id), "place" to jnum(place.toLong()), "name" to text(name), "folder" to jstr("/home/priya/code/spokes"),
        "minutes" to jnum(30), "onCopy" to jbool(true), "startedBy" to by, "joinedAt" to jnum(1_797_238_500_000), "state" to jobj("kind" to jstr("waiting")))

    /**
     * One computer's sessions, each name beginning with [n]: two that set others going, under the first a helper with one of its own, an
     * isolated session with another below it, and an entry in the line; under the second one of each. [asks]: the deepest one waits for the person.
     */
    private fun computer(n: String, asks: Boolean, later: Long): (JsonObject) -> Unit = { snap ->
        everything()(snap)
        val list = snap.a("sessions").items; val model = list.map { it as JsonObject }.first { it.s("id") == first.value }
        val sample = Fixtures.obj("session_changed~ten-minutes-left").o("session").o("sealed"); val at = (model.members["stirredAt"] as nebrio.model.wire.JsonNumber).toString().toLong()
        fun one(id: String, name: String, project: String, minutes: Long, starter: String?, sealed: Boolean, waits: Boolean = false) = model.copyDeep().also { s ->
            s["id"] = jstr(id); s["shortId"] = jstr(id.takeLast(4)); s.o("name").o("text")["text"] = jstr("$n $name"); s["asks"] = jarr(); s["startedBy"] = starter?.let(::by)
            s["state"] = if (waits) jobj("kind" to jstr("asks_you"), "by" to jstr("menu")) else jobj("kind" to jstr("under_way"), "because" to jstr("main"))
            s["stirredAt"] = jnum(at - (minutes * 2 + later) * 60_000)
            s.o("project").let { p -> p["name"] = jstr(project) }
            if (sealed) s["sealed"] = sample.copyDeep().also { it["endToldAt"] = null }
        }
        val all = listOf(one(first.value, "Read the dusk rule", "spokes", 3, null, false), one(second.value, "Bind the old index", "almanac", 1, null, false),
            one(isolated.value, "Draw the icons", "spokes", 2, first.value, true), one("se-deeper", "Shrink the pictures", "spokes", 4, isolated.value, true, asks), one("se-other", "Count the pages", "almanac", 5, second.value, true))
        list.clear(); list.addAll(all)
        val act = snap.o("activity"); val was = (act.members[first.value] as JsonObject).copyDeep(); act.members.clear()
        for (s in all) act[s.s("id")!!] = was.copyDeep().also { it["helpers"] = jarr() }
        (act.members[first.value] as JsonObject)["helpers"] = jarr(helper("agent-1", "$n checks the rounding"), helper("agent-2", "$n reads the exporter", "agent-1"))
        (act.members[second.value] as JsonObject)["helpers"] = jarr(helper("agent-1", "$n looks for the binding"))
        snap["sealedLine"] = jobj("running" to jnum(3), "waiting" to jarr(entry("wait-1", 1, "$n writes the change log", by(first.value)), entry("wait-2", 2, "$n updates the readme", jobj("kind" to jstr("computer"))), entry("wait-3", 3, "$n sorts the plates", by(second.value))))
    }

    /** A line as it is read, without the computer it belongs to. */
    private fun said(r: HangingRow) = listOf(r.line.name.text, r.depth, r.lineBelow, r.line.says, r.line.opens, r.state, r.marks)
    /** What one computer has on the list: by group its cards in their order, each with all that hangs under it, and the entries under none. */
    private fun HomePicture.of(k: ServerKey): List<Any?> = groups.flatMap { g -> g.cards.filter { it.server == k }.map { c -> listOf(g.group, c.title.text, c.hanging?.let { h -> listOf(h.rows.map(::said), h.count, h.waits, h.folded, h.shown, h.mark) }) } } +
        elsewhere.filter { it.server == k }.map { it.title.text } + line.filter { it.server == k }.map { l -> l.rows.map(::said) }

    private class Two(val b: Bed, val k1: ServerKey, val k2: ServerKey) {
        val home get() = b.app.home.home; val pic get() = home.picture.value
        /** [read] of the list once it stands still with [servers] on screen. */
        fun <T> on(servers: Set<ServerKey>, read: (HomePicture) -> T): T {
            if (servers.size == 1) b.home.servers.choose(servers.single()) else b.home.servers.chooseAll()
            b.until("on screen") { pic.lineServers() == servers }
            var last: T? = null; var same = 0
            b.until("standing still") { val now = read(pic); if (now == last) same++ else { same = 0; last = now }; same > 8 }
            return last!!
        }
        private fun HomePicture.lineServers() = line.map { it.server }.toSet()
    }

    private fun two(asksHere: Boolean = false, asksThere: Boolean = false): Two {
        val b = Bed(edit = computer("Attic", asksHere, 0)).closing(); val (_, k2) = b.another("barn-pc", computer("Barn", asksThere, 1))
        return Two(b, b.key, k2)
    }

    /** Both computers together hold what each holds by itself, and nothing stands under a card of the other. */
    private fun Two.same(what: String) {
        val alone = listOf(k1, k2).associateWith { k -> on(setOf(k)) { it.of(k) } }
        val both = on(setOf(k1, k2)) { p -> listOf(k1, k2).associateWith { p.of(it) } }
        for (k in listOf(k1, k2)) assertEquals(alone[k], both[k], what)
        for (c in pic.groups.flatMap { it.cards }) for (r in c.hanging?.rows.orEmpty()) { assertEquals(c.server, r.server, what); assertEquals(c.title.text.substringBefore(' '), r.line.name.text.substringBefore(' '), what) }
        for (l in pic.line) for (r in l.rows) assertEquals(l.server, r.server, what)
    }

    @Test fun `with two computers each session has its own helpers, isolated sessions and entries under it, in every order`() {
        val t = two(asksThere = true)
        for (o in Order.entries) {
            t.home.order(o); t.b.until("$o") { t.pic.arranging.order == o }; t.same("$o")
            val cards = t.pic.groups.flatMap { it.cards }
            assertEquals(4, cards.size, "$o"); assertEquals(setOf(t.k1 to first, t.k1 to second, t.k2 to first, t.k2 to second), cards.map { it.server to it.sessionId }.toSet())
            for (n in listOf("Attic", "Barn")) {
                assertEquals(listOf("$n checks the rounding" to 0, "$n reads the exporter" to 1, "$n Draw the icons" to 0, "$n Shrink the pictures" to 1, "$n writes the change log" to 0), cards.first { it.title.text == "$n Read the dusk rule" }.hanging!!.rows.map { it.line.name.text to it.depth })
                assertEquals(listOf("$n looks for the binding", "$n Count the pages", "$n sorts the plates"), cards.first { it.title.text == "$n Bind the old index" }.hanging!!.rows.map { it.line.name.text })
            }
            assertEquals(listOf(listOf("Attic updates the readme"), listOf("Barn updates the readme")), t.pic.line.map { l -> l.rows.map { it.line.name.text } })
            assertEquals(listOf(0, 1), listOf(t.k1, t.k2).map { k -> cards.first { it.server == k && it.sessionId == first }.hanging!!.waits }, "who waits is counted on its own computer")
        }
        // By name and by the last sign of life the two computers' cards stand mixed: the order is one for both.
        t.home.order(Order.LatestFirst); t.b.until("mixed") { t.pic.groups.flatMap { it.cards }.map { it.title.text } == listOf("Barn Read the dusk rule", "Attic Bind the old index", "Barn Bind the old index", "Attic Read the dusk rule") }
    }

    @Test fun `narrowed, what is left keeps its own under it, on both computers and on one`() {
        val t = two(asksThere = true)
        for (o in Order.entries) {
            t.home.order(o)
            // By words typed, by a project, by the name of a line whose card doesn't match.
            for (w in listOf("dusk", "index", "icons", "pictures", "nothing has this")) { t.home.find(w); t.b.until(w) { t.pic.finding.typed == w }; t.same("$o, narrowed to $w") }
            t.home.find("")
            fun take(what: String, which: (FindWord) -> Boolean): FindWord { t.home.find(what); t.b.until("$what is offered") { t.pic.finding.offers.any(which) }; return t.pic.finding.offers.first(which).also(t.home::take) }
            t.on(setOf(t.k1, t.k2)) { it.of(t.k1) }
            take("alman") { it.kind == FindWord.Kind.Project }; t.same("$o, one project")
            assertEquals(setOf("Attic Bind the old index", "Barn Bind the old index"), t.pic.groups.filter { it.group != Group.Waiting }.flatMap { it.cards }.map { it.title.text }.toSet())
            t.home.widen()
            val alone = t.on(setOf(t.k2)) { it.of(t.k2) }; t.on(setOf(t.k1, t.k2)) { it.of(t.k2) }
            take("barn") { it.kind == FindWord.Kind.Computer }; t.b.until("one computer") { t.pic.groups.flatMap { it.cards }.all { it.server == t.k2 } }
            assertEquals(alone, t.pic.of(t.k2), "$o, one computer"); t.home.widen()
        }
    }

    @Test fun `folded, only the one meant folds, and a group opens for whoever waits on either computer`() {
        val t = two(asksThere = true)
        fun folded() = t.pic.groups.flatMap { it.cards }.filter { it.hanging?.folded == true }.map { it.server to it.sessionId }
        for (o in Order.entries) {
            t.home.order(o); t.home.foldHanging(t.k1, first, true); t.same("$o, one folded"); assertEquals(listOf(t.k1 to first), folded(), "$o")
            t.home.foldHanging(t.k2, second, true); t.same("$o, two folded"); assertEquals(setOf(t.k1 to first, t.k2 to second), folded().toSet(), "$o")
            t.home.foldHanging(t.k1, first, false); t.home.foldHanging(t.k2, second, false); t.same("$o, open again"); assertTrue(folded().isEmpty())
            t.home.hangingFor(t.k2, first, false); t.same("$o, one not shown"); t.home.hangingFor(t.k2, first, true)
            t.home.hanging(false); t.same("$o, none shown"); t.home.hanging(true)
        }
        // Somebody waits in the barn: its starter is up among those who wait, open on one and on both; whoever only works is folded on either.
        t.home.fold(Group.Working, true)
        fun working() = t.pic.groups.first { it.group == Group.Working }
        for ((on, folded) in listOf(setOf(t.k1) to 2, setOf(t.k2) to 1, setOf(t.k1, t.k2) to 3)) {
            t.on(on) { p -> on.map { p.of(it) } }; assertTrue(working().folded); assertEquals(folded, working().count)
            val up = t.pic.groups.firstOrNull { it.group == Group.Waiting }
            if (t.k2 in on) { assertEquals(listOf(t.k2 to first), up!!.cards.map { it.server to it.sessionId }); assertEquals(1, up.waitsUnder); assertFalse(up.folded) } else assertEquals(null, up)
        }
    }

    @Test fun `a folded group with nobody waiting under it stays folded for both computers and counts both`() {
        val t = two(); t.home.fold(Group.Working, true); t.same("folded")
        t.pic.groups.single().let { assertTrue(it.folded); assertEquals(4, it.count); assertTrue(it.cards.isEmpty()) }
        assertEquals(2, t.pic.line.size, "the line of each computer stands on its own")
    }

    @Test fun `an isolated session that ends leaves its own computer's list alone`() {
        val t = two(); t.on(setOf(t.k1, t.k2)) { it.of(t.k1) }; val before = t.pic.of(t.k2)
        t.b.live.event(t.b.fx("session_changed~ten-minutes-left") { e -> e["seq"] = null; val s = e.o("session"); s["id"] = jstr(isolated.value); s["asks"] = jarr(); s["startedBy"] = by(first.value); s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) })
        t.b.until("ended in the attic") { t.pic.groups.flatMap { it.cards }.first { it.server == t.k1 && it.sessionId == first }.hanging!!.rows.first { it.line.opens == HangingLine.Opens.SessionPage(isolated) }.line.says == HangingLine.Says.Ended }
        assertEquals(before, t.pic.of(t.k2))
    }
}
