package nebrio.together

import nebrio.home.MenuItem
import nebrio.model.connection.PairingAttempt.Stage
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.device.HomeArrangement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The first page and the pages of a server and of the app: pairing again, two servers, a device removed, switches, logs, what ended. */
class HomeTest : Bed() {
    private fun failure(s: Stage) = (s as? Stage.Failed)?.failure ?: throw AssertionError("not failed: $s")

    @Test fun `a used, a made up and a worn out link let nobody in, and a phone that pairs twice stands in the list once`() {
        val h = host(); val p = phone(); val link = h.link()
        p.app.home.welcome.type("https://example.com/not-a-link"); p.app.home.welcome.submit()
        never("anything tried with what is no such link", 400) { p.app.connections.pairing.attempt.value.let { it != null && it.stage !is Stage.Failed } }
        val st = p.offer(link); assertTrue("$st", st is Stage.Paired)
        p.app.home.welcome.close(); val key = (st as Stage.Paired).server; p.connected(key)
        // The same link once more, from another phone.
        val q = phone("Second phone")
        val spent = failure(q.offer(link)); assertTrue("$spent", spent == PairingFailure.CodeSpent || spent == PairingFailure.NoCodeShowing)
        q.app.home.welcome.close()
        // A code that isn't the one on show: a code of our own in a good link.
        val good = h.link(); val code = Regex("([#&]code=)([^&]+)").find(good) ?: throw AssertionError("no code in the link's shape: ${good.replace(Regex("[A-Za-z0-9_-]{6,}"), "…")}")
        val wrong = good.replaceRange(code.groups[2]!!.range, code.groupValues[2].reversed().let { if (it == code.groupValues[2]) "A".repeat(it.length) else it })
        val f = failure(q.offer(wrong)); q.app.home.welcome.close()
        assertTrue("$f", f == PairingFailure.CodeWrong || f == PairingFailure.CodeSpent)
        // The real one goes in all the same, and pairing the first phone again keeps one place for it.
        q.pair(h)
        assertEquals(2, devices(h))
        val again = p.offer(h.link()); assertTrue("$again", again is Stage.Paired && again.replacedExisting && again.server == key)
        p.app.home.welcome.close(); p.connected(key)
        assertEquals("two phones, two entries", 2, devices(h))
    }

    @Test fun `a link that another app hands over is asked about first`() {
        val h = host(); val p = phone(); val link = h.link()
        p.app.link(link)
        eventually("asked about", more = { "${p.app.home.welcome.picture.value}" }) { p.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.Question }
        never("anything of it sent", 500) { p.app.connections.pairing.attempt.value != null }
        eventually("a yes that can be given", 20) { (p.app.home.welcome.picture.value.showing as nebrio.home.WelcomePicture.Showing.Question).canAgree }
        assertTrue(p.app.home.welcome.agree())
        eventually("paired", 30, { "${p.app.connections.pairing.attempt.value}" }) { p.app.connections.pairing.attempt.value?.stage is Stage.Paired }
        p.connected((p.app.connections.pairing.attempt.value!!.stage as Stage.Paired).server)
    }

    @Test fun `two servers are shown together, one goes away and comes back, and is forgotten`() {
        val a = host(Computer("attic-box")) { h -> h.project("shop", "a.txt" to "1"); h.play("claude", play(turn(null, say("From the attic.")))) }
        val b = host(Computer("barn-box")) { h -> h.project("mill", "b.txt" to "2"); h.play("claude", play(turn(null, say("From the barn.")))) }
        val p = phone(); val ka = p.pair(a); val kb = p.pair(b)
        val sa = p.begin(ka, "${a.projects}/shop", "in the attic"); sa.shows("the attic") { says("From the attic.") }
        val sb = p.begin(kb, "${b.projects}/mill", "in the barn"); sb.shows("the barn") { says("From the barn.") }
        val home = p.app.home.home; val servers = p.app.home.servers
        servers.chooseAll()
        eventually("both on one page", more = { "${home.picture.value.groups}" }) { home.picture.value.groups.flatMap { it.cards }.map { it.computer }.toSet() == setOf("attic-box", "barn-box") }
        b.stop()
        eventually("the barn's card dimmed, the attic's not", 30, { "${home.picture.value.groups}" }) { p.card(sb.sessionId.value)!!.faded && !p.card(sa.sessionId.value)!!.faded }
        sa.write("still there?"); eventually("the attic goes on") { sa.all<nebrio.talk.ChatRow.Reply>().size == 2 }
        b.start(); p.connected(kb, 60)
        eventually("the barn's card as before") { !p.card(sb.sessionId.value)!!.faded }
        // Forgotten on the phone: the server is told, and doesn't list it any more.
        servers.openPage(kb); eventually("its page") { servers.picture.value.page?.name == "barn-box" }
        assertEquals(1, devices(b))
        servers.confirmForget(kb); eventually("asked") { servers.picture.value.asking != null }; servers.answer(true)
        eventually("gone from the phone") { p.app.connections.view(kb) == null }
        eventually("gone from the server") { devices(b) == 0 }
        assertTrue(p.view(ka).live)
    }

    @Test fun `two computers' lists stand together, with what hangs under each session, and so do those that ended`() {
        fun computer(name: String, project: String, what: String) = host(Computer(name, docker = true)) { h -> h.project(project, "a.txt" to "1"); h.project("$project-inside", "a.txt" to "1"); h.play("claude", play(turn(null, say(what)))) }
        val a = computer("attic-box", "shop", "From the attic."); val b = computer("barn-box", "mill", "From the barn.")
        val p = phone(); val ka = p.pair(a); val kb = p.pair(b); a.turnIsolationOn(p, ka); b.turnIsolationOn(p, kb)
        val home = p.app.home.home; p.app.home.servers.chooseAll()
        val sa = p.begin(ka, "${a.projects}/shop", "in the attic").sessionId.value; val sb = p.begin(kb, "${b.projects}/mill", "in the barn").sessionId.value
        val ga = p.begin(ka, "${a.projects}/shop", "over soon").sessionId.value; val gb = p.begin(kb, "${b.projects}/mill", "over as well").sessionId.value
        // Each has an isolated one started by its agent, which waits for the person.
        for ((h, by, project) in listOf(Triple(a, sa, "shop"), Triple(b, sb, "mill"))) {
            val r = h.cli("sealed", "Work for ${h.has.name}: QUESTION", "--no-follow", cwd = java.io.File(h.projects, "$project-inside"), below = by); assertEquals("$r", 0, r.code)
        }
        p.app.home.nav.open(nebrio.model.device.LastScreen.Screen.Home)
        for ((h, id) in listOf(a to sa, b to sb)) eventually("what hangs under ${h.has.name}'s", 30, { "${home.picture.value.groups}" }) {
            val c = p.card(id)!!; c.computer == h.has.name && c.hanging!!.rows.single().line.name.text.contains("Work for ${h.has.name}")
        }
        assertEquals(setOf("attic-box", "barn-box"), home.picture.value.parts.parts.map { it.serverName }.toSet())
        for ((k, id) in listOf(ka to ga, kb to gb)) p.app.session(k, id).let { s ->
            s.shows("completed", 30) { all<nebrio.talk.ChatRow.AfterTurn>().isNotEmpty() }; s.changes.takeOff()
            eventually("off the list", 30) { s.now.changes.confirmation?.let { s.changes.confirm() }; p.session(k, id) == null }
        }
        home.side(HomeArrangement.Side.Ended)
        eventually("both computers' ended ones, by day", 20, { "${home.picture.value.ended}" }) {
            val e = home.picture.value.ended!!; e.parts.single().items.map { it.computer to it.sessionId }.toSet() == setOf("attic-box" to ga, "barn-box" to gb) && e.byServer.parts.all { it.rows.size == 1 }
        }
        home.find("barn"); eventually("one computer's", 20, { "${home.picture.value.ended}" }) { home.picture.value.ended!!.parts.flatMap { it.items }.map { it.sessionId } == listOf(gb) }
        home.find(""); b.stop()
        eventually("one that is away says so, and the other's stay", 30, { "${home.picture.value.ended}" }) { home.picture.value.ended!!.let { e -> e.notes.any { "barn-box" in it } && e.parts.flatMap { it.items }.any { it.sessionId == ga } } }
    }

    @Test fun `a device the owner removes is told so, and can be paired again`() {
        val h = host(); val p = phone(); val q = phone("Second phone"); val key = p.pair(h); val qk = q.pair(h)
        val servers = p.app.home.servers; servers.openPage(key)
        eventually("both devices on its page", more = { "${servers.picture.value.page?.devices}" }) { servers.picture.value.page?.devices?.size == 2 }
        val id = org.json.JSONArray(h.cli("devices", "--json").out.let { it.substring(it.indexOf('[')).substringBeforeLast(']') + "]" }).objects().first { it.toString().contains("Second phone") }
        val removed = h.cli("devices", "remove", id.optString("deviceId", id.optString("id")), "--yes"); assertEquals(removed.toString(), 0, removed.code)
        eventually("the first sees it go") { servers.picture.value.page?.devices?.size == 1 }
        eventually("the second is told", 30, { "${q.view(qk).reachability}\n${q.story()}" }) { q.view(qk).reachability is Reachability.Unpaired }
        eventually("and says so") { q.app.home.home.picture.value.let { it.whole != null || it.notices.isNotEmpty() } }
        q.pair(h)
        eventually("listed again") { servers.picture.value.page?.devices?.size == 2 }
    }

    @Test fun `a server's folders beside the projects, its detailed log and the app's own log`() {
        val h = host(Computer(battery = 80)) { h -> File(h.home, "music").mkdirs(); File(h.home, "music/hymn.txt").writeText("Sing on\n") }; val p = phone(); val key = p.pair(h)
        val servers = p.app.home.servers; servers.openPage(key)
        eventually("its page", more = { "${servers.picture.value}" }) { servers.picture.value.page?.let { it.folders != null && it.serverLog != null } == true }
        // A folder beside the projects opens with a yes given once, for every device, and closes when that is taken back.
        fun folders() = servers.picture.value.page!!.folders!!.rows.map { it.folder }
        val q = phone("Second phone"); val other = q.pair(h); val music = File(h.home, "music").path
        assertEquals("nobody has said yes to any", emptyList<String>(), folders())
        val look = p.app.manage.folder(key, path = music); eventually("asked first", more = { "${look.picture.value}" }) { look.picture.value.question != null }
        assertEquals("not before the yes", emptyList<String>(), folders()); look.yes()
        eventually("what is in it", more = { "${look.picture.value}" }) { look.picture.value.rows.any { it.name == "hymn.txt" } }
        eventually("listed", more = { "${servers.picture.value}" }) { folders() == listOf(music) }
        val there = q.app.manage.folder(other, path = music)
        eventually("open to the other phone as well", more = { "${there.picture.value}" }) { there.picture.value.rows.any { it.name == "hymn.txt" } }; assertNull(there.picture.value.question)
        servers.takeBack(key, music); eventually("off the list", more = { "${servers.picture.value}" }) { folders().isEmpty() }
        eventually("closed for the other phone, too", more = { "${there.picture.value}" }) { there.picture.value.rows.isEmpty() }
        servers.serverLog(key, true); eventually("asked, or on", more = { "${servers.picture.value}" }) { servers.picture.value.asking?.let { servers.answer(true) }; servers.picture.value.page!!.serverLog!!.switch.on }
        assertTrue(h.cli("debug", "status").toString(), h.cli("debug", "status").out.contains("on"))
        servers.serverLog(key, false); eventually("the log off") { !servers.picture.value.page!!.serverLog!!.switch.on }
        // The app's own log, given to the server on a tap.
        val set = p.app.settings()
        set.logOn(); eventually("the app's log on") { set.picture.value.logOn }
        p.app.connections.retryNow(key); eventually("something to send", 20) { set.picture.value.canSend && set.picture.value.servers.any { it.first == key } }
        set.sendLog(key); eventually("sent", 20, { "${set.picture.value.press} ${set.picture.value.question}" }) { set.picture.value.question?.let { set.yes() }; set.picture.value.sent != null }
        val logs = h.cli("logs", "--device", "Test phone"); assertEquals(logs.toString(), 0, logs.code)
        // The battery, as its page says it; and what the connection's own log says.
        eventually("the battery", more = { "${servers.picture.value.page?.battery}" }) { servers.picture.value.page?.battery?.contains("80") == true }
        h.order("battery", "percent" to 9); h.later(10 * 60_000L)
        eventually("a low one", 20, { "${servers.picture.value.page?.battery}" }) { servers.picture.value.page?.battery?.contains("9") == true }
        servers.openLog(key); eventually("its log") { servers.picture.value.log?.stretches?.isNotEmpty() == true }
        set.close()
    }

    @Test fun `what ended is listed by day and found by its words, a card renamed, swiped and read`() {
        val h = host { h ->
            h.project("shop", "a.txt" to "1")
            h.play("claude", play(turn("walnut", say("A walnut table it is.")), turn("restart", say("Fresh.")), turn(null, say("Yes."))))
        }
        val p = phone(); val key = p.pair(h); val home = p.app.home.home
        val s = p.begin(key, "${h.projects}/shop", "make a walnut table"); s.shows("an answer") { says("A walnut table it is.") }
        val id = s.sessionId.value
        p.app.home.nav.open(nebrio.model.device.LastScreen.Screen.Home)
        home.longPress(key, id); eventually("its menu", more = { "${home.picture.value.menu}" }) { home.picture.value.menu != null }
        home.choose(home.picture.value.menu!!.items.first { it.does == MenuItem.Does.Rename })
        eventually("its name to write") { home.picture.value.renaming != null }
        home.renameText("The table"); home.saveName()
        eventually("renamed", more = { "${p.card(id)}" }) { p.card(id)?.title?.text == "The table" }
        home.markRead(key, id)
        // Its name has the word no longer: it is found by what was said inside, which the page of the ended ones asks of the server.
        home.side(HomeArrangement.Side.Ended); home.find("walnut")
        eventually("found inside it", 20, { "${home.picture.value.ended}" }) { home.picture.value.ended?.said?.let { it.searching == null && it.found.any { f -> f.extract.contains("walnut") } } == true }
        home.find(""); home.side(HomeArrangement.Side.Live)
        // Taken off the list, it is among what ended, by its day.
        home.longPress(key, id); eventually("its menu again") { home.picture.value.menu != null }
        home.choose(home.picture.value.menu!!.items.first { it.does == MenuItem.Does.TakeOff })
        eventually("off the list", 30, { "${p.card(id)} ${home.picture.value.confirming}" }) { home.picture.value.confirming?.let { home.confirm(true) }; p.card(id) == null }
        home.side(HomeArrangement.Side.Ended)
        eventually("among those that ended", 20, { "${home.picture.value.ended}" }) { home.picture.value.ended?.parts?.flatMap { it.items }?.any { it.sessionId == id } == true }
        home.moreEnded()
        home.side(HomeArrangement.Side.Live)
    }

    private fun devices(h: Host): Int = h.cli("devices", "--json").out.let { o -> Regex("\"pairedAt\"").findAll(o).count() }
}
