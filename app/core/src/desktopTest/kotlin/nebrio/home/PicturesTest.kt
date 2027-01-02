package nebrio.home

import nebrio.model.device.HomeArrangement
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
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

/** Each picture with the server offline, old, newer than the app, and with words and lists as long as they get. */
class PicturesTest : Base() {
    private fun Kit.allPictures(): List<Any?> = listOf(app.welcome.picture.value, app.home.picture.value, app.servers.picture.value,
        app.alerts.notifications.value, app.alerts.keepAlive.value, app.alerts.title.value, app.widget.picture.value, app.arrivals.shortcuts.value, debugLog.now.value)

    @Test fun `an old server without the newer features - no switch it can't work, search on the phone only, the rest as usual`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry", "docs")) { snap ->
            snap.o("server")["features"] = jarr()
            snap.members.remove("serverUpdate"); snap.members.remove("serverLog"); snap.members.remove("providers")
            snap.a("agents").items.map { it as JsonObject }.forEach { it.members.remove("health"); it.members.remove("signInEnds") }
        }
        k.eventually("cards") { k.app.home.picture.value.groups.sumOf { it.cards.size } == 3 }
        k.app.servers.openPage(p.key)
        k.eventually("page") { k.app.servers.picture.value.page != null }
        val page = k.app.servers.picture.value.page!!
        assertNull("no switch for an unknown feature", page.update)
        assertNull(page.serverLog)
        k.app.home.side(HomeArrangement.Side.Ended); k.app.home.find("timetable")
        k.advance(500)
        k.eventually("phone only") { k.app.home.picture.value.ended?.said?.notes?.contains(WordsHome.searchedPhoneOnly(desktop = false)) == true }
        k.never("sent", 150) { p.s.requests.any { it.s("type") == "search.history" } }
        assertEquals(9, k.allPictures().size)
    }

    @Test fun `a server newer than the app - unknown kinds and extra fields show as unknown, never as fine, and nothing breaks`() {
        val k = Kit().closing()
        val unknown = Fixtures.obj("session_changed~unknown-state-and-ask").o("session")
        val extras = Fixtures.obj("snapshot~unknown-words")
        val p = k.pair(sessions = listOf("docs")) { snap ->
            snap.a("sessions").items.add(unknown)
            snap["hologram"] = jobj("x" to jnum(1))
            (snap.o("server").a("features")).items.add(jstr("holograms"))
            snap.o("server")["cpu"] = jstr("M4")
            snap.a("agents").items.add(extras.a("agents").items.first())
        }
        k.eventually("cards") { k.app.home.picture.value.groups.sumOf { it.cards.size } >= 1 }
        assertEquals(9, k.allPictures().size)
        k.eventually("the unknown session is listed") { k.app.home.picture.value.groups.flatMap { it.cards }.any { it.sessionId.value == unknown.s("id") } }
        val u = k.app.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId.value == unknown.s("id") }
        assertTrue(u.spoken, u.marks.contains(WordsHome.stateUnknown))
        assertTrue(k.w.view(p.key).live)
    }

    @Test fun `offline - every picture still draws from what was last known, and offers nothing that would go nowhere`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry"))
        k.eventually("in") { k.app.widget.picture.value.servers.flatMap { it.rows }.size == 2 }
        p.g.refuse(); p.live.drop()
        k.eventually("not live") { !k.w.view(p.key).live }
        k.eventually("home faded") { k.app.home.picture.value.groups.flatMap { it.cards }.all { it.faded && it.ask?.allow == null } }
        k.eventually("widget named") { k.app.widget.picture.value.servers.single().note != null }
        k.eventually("chooser old") { k.app.servers.picture.value.chooser.rows.single().old }
        k.app.servers.openPage(p.key)
        k.eventually("basic page") { k.app.servers.picture.value.page?.basic != null }
        assertEquals(WordsHome.cantStart("attic-box"), k.app.home.picture.value.start.why)
        assertNotNull(k.app.alerts.keepAlive.value)
        assertTrue(k.app.alerts.keepAlive.value!!.says.isNotBlank())
    }

    @Test fun `long words and long lists - three servers with long names, two hundred and forty sessions with long names`() {
        val k = Kit().closing()
        val longName = "s".repeat(64)
        fun many(tag: String): (JsonObject) -> Unit = { snap ->
            val base = snap.a("sessions").items.map { it as JsonObject }
            val out = ArrayList<nebrio.model.wire.JsonValue>()
            for (n in 0 until 80) {
                val s = Json.parse(Json.write(base[n % base.size])) as JsonObject
                val id = "%08x-$tag-%03d".format(n, n)
                s["id"] = jstr(id)
                (s.members["asks"] as? JsonArray)?.items?.forEach { (it as JsonObject)["sessionId"] = jstr(id); it["id"] = jstr("ask-$tag-$n-" + it.s("id")) }
                s.o("name")["text"] = jobj("text" to jstr("A session with a very long name that goes on and on $n…".padEnd(200, 'x')), "cut" to jbool(true), "covered" to jbool(false), "cleaned" to jbool(false))
                s.o("project")["name"] = jstr("project-${n % 12}-" + "p".repeat(40))
                out += s
            }
            snap["sessions"] = JsonArray(out)
            snap.o("activity").members.clear()
        }
        k.pair("a$longName".take(64), edit = many("a"))
        k.pair("b$longName".take(64), edit = many("b"))
        k.pair("c$longName".take(64), edit = many("c"))
        k.app.servers.chooseAll()
        k.eventually("all cards", 30) { k.app.home.picture.value.groups.sumOf { it.cards.size } == 240 }
        val cards = k.app.home.picture.value.groups.flatMap { it.cards }
        assertTrue(cards.all { it.title.cut && it.computer != null && it.spoken.contains(it.computer!!) })
        k.app.home.order(HomeArrangement.Order.ByProject)
        k.eventually("ordered") { k.app.home.picture.value.arranging.order == HomeArrangement.Order.ByProject }
        k.eventually("widget rows", 30) { k.app.widget.picture.value.servers.sumOf { it.rows.size } > 100 }
        k.eventually("chooser") { k.app.servers.picture.value.chooser.rows.size == 3 }
        assertTrue(k.app.alerts.notifications.value.size > 100)
        assertTrue(k.app.alerts.notifications.value.all { it.title.contains("…") || it.title.length > 64 })
        k.app.home.find("very long")
        k.eventually("found among many", 30) { k.app.home.picture.value.finding.typed == "very long" && k.app.home.picture.value.groups.sumOf { it.cards.size } == 240 }
        // Offered as whole words, never more than the field has room for.
        k.app.home.find("a"); k.eventually("offers") { k.app.home.picture.value.finding.offers.size in 1..6 }
        k.app.home.widen()
        val start = System.nanoTime()
        k.app.home.fold(nebrio.model.sessions.Group.Resting, true)
        k.eventually("folded quickly") { k.app.home.picture.value.groups.any { it.folded } }
        assertTrue("a change redraws in good time", (System.nanoTime() - start) / 1_000_000 < 5_000)
    }
}
