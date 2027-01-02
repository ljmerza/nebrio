package nebrio.app

import nebrio.model.common.SessionId
import nebrio.changes.*
import nebrio.home.*
import nebrio.manage.testing.*
import nebrio.model.common.*
import nebrio.model.device.LastScreen
import nebrio.model.wire.*
import nebrio.testing.*
import nebrio.testing.say.*
import nebrio.tools.WordsTools
import org.junit.Test

/** The ways to the pages, a comparison's pictures, and what outlives the system ending the app. */
class WaysToPagesTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun Bed.serverPage(): ServerPage { app.home.servers.openPage(key); until("page") { app.home.servers.picture.value.page != null }; return app.home.servers.picture.value.page!! }

    // ---- the ways there

    @Test fun `a server's page and the offer of an update lead to the pages`() {
        val b = bed(); b.serverPage()
        // The page is there a moment before all of it is read: waited for, then looked at.
        b.until("its update, drawn") { b.app.home.servers.picture.value.page?.let { it.sealed && it.waiting && it.update?.whatsNew?.can == true } == true }; val p = b.app.home.servers.picture.value.page!!
        assertTrue(p.sealed); assertTrue(p.waiting); assertTrue(p.update!!.whatsNew.can)
        val u = b.app.manage.ownUpdate
        b.until("offered, and drawn") { u.offer.value != null && u.picture.value.whatsNewFrom != null }; assertEquals(b.key, u.picture.value.whatsNewFrom)
    }

    @Test fun `what changed in a session's folder is in its card's menu, with the folder, and choosing it puts the menu away`() {
        val b = bed(); val h = b.app.home.home; h.longPress(b.key, SessionId("6b1f0e2a-choirbook")); b.until("menu") { h.picture.value.menu != null }
        val item = h.picture.value.menu!!.items.first { it.does == MenuItem.Does.Changes }
        assertEquals("/home/priya/code/choirbook", item.folder); assertTrue(item.available)
        h.choose(item); b.until("away") { h.picture.value.menu == null }
    }

    @Test fun `the card's menu on Home leads to the session's MCP servers, read there`() {
        val b = Bed().closing()
        eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
        val choirbook = b.home.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId.value.endsWith("choirbook") }
        b.home.home.longPress(b.key, choirbook.sessionId)
        eventually("menu") { b.home.home.picture.value.menu != null }
        val item = b.home.home.picture.value.menu!!.items.first { it.does == MenuItem.Does.ToolServers }
        b.home.home.choose(item)
        eventually("the session opened") { b.home.nav.now.value == LastScreen.Screen.Session(b.key, choirbook.sessionId) }
        val sc = b.app.session(b.key, choirbook.sessionId)
        eventually("its MCP servers") { sc.picture.value.toolServers.status.open && sc.picture.value.toolServers.servers.size == 2 }
        assertEquals(1, b.requestsOf("session.tool_servers").size)
    }

    @Test fun `a card on Home tells of calls refused while nobody looked, and leads to them`() {
        val b = Bed().closing()
        eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
        val cards = b.home.home.picture.value.groups.flatMap { it.cards }
        val choirbook = cards.first { it.sessionId.value.endsWith("choirbook") }
        assertEquals(nebrio.talk.WordsTalkPages.refusedLink(1), choirbook.refusedCalls)
        assertTrue(choirbook.notes.contains(choirbook.refusedCalls))
        assertTrue(cards.filter { it !== choirbook }.all { it.refusedCalls == null })
        b.home.home.openRefused(b.key, choirbook.sessionId)
        eventually("the session opened") { b.home.nav.now.value == LastScreen.Screen.Session(b.key, choirbook.sessionId) }
        val sc = b.app.session(b.key, choirbook.sessionId)
        eventually("its refused calls") { sc.picture.value.refused.status.open && sc.picture.value.refused.calls.size == 4 }
    }

    // ---- §1 2 pictures before and after

    private fun Bed.follows() = answer("changes.follow") { req -> ok("changes.follow.answer").also { it["target"] = req.members["target"] } }
    private fun Bed.blobs() = p.blobs.list().filter { it.startsWith("diff-") }
    private fun Bed.logo(): FilesAndCommitsScreen {
        follows(); answer("changes.diff") { ok("changes.diff.answer~picture") }
        s.pictures["before"] = byteArrayOf(1, 2, 3); s.pictures["after"] = byteArrayOf(4, 5)
        return app.changes(key, choirbook).also { x -> x.closing(); until("places") { x.picture.value.places.isNotEmpty() } }
    }
    private fun FilesAndCommitsScreen.first() = picture.value.places[0].ofSession!!.lines[0].key
    private fun FilesAndCommitsScreen.sides() = (picture.value.diff?.shown as? DiffShown.Pictures)?.let { it.before to it.after }

    @Test fun `§1 2 a picture has its before and after, each fetched once, and nothing of them stays when it is closed`() {
        val b = bed(); val x = b.logo()
        x.open(x.first()); b.until("both") { x.sides()?.let { it.first.blob != null && it.second.blob != null } == true }
        val (one, two) = x.sides()!!
        assertEquals(listOf<Byte>(1, 2, 3), b.p.blobs.read(one.blob!!)!!.toList()); assertEquals(listOf<Byte>(4, 5), b.p.blobs.read(two.blob!!)!!.toList())
        assertEquals(WordsChanges.before, one.label); assertEquals(WordsChanges.after, two.label)
        x.closeDiff(); assertEquals(emptyList<String>(), b.blobs())
        x.open(x.first()); b.until("again, with new tickets") { x.sides()?.second?.blob != null }
        x.close(); b.until("gone with the page") { b.blobs().isEmpty() }
    }

    @Test fun `§1 2 a side that isn't there isn't one that couldn't be read`() {
        val b = bed(); val x = b.logo()
        b.answer("changes.diff") { b.ok("changes.diff.answer~picture").also { it.members.remove("before") } }
        b.s.fault(FakeServer.Way.View, FakeServer.Fault.Refuse(404, jobj("cause" to jstr("gone"), "retry" to jstr("no"), "says" to jstr("Gone."))))
        x.open(x.first()); b.until("failed") { x.sides()?.second?.says != null }
        val (one, two) = x.sides()!!
        assertEquals(WordsChanges.noBefore, one.says); assertNull(two.blob); assertTrue(two.says != WordsChanges.noAfter && two.says != null)
        assertEquals(emptyList<String>(), b.blobs())
    }

    @Test fun `§1 2 closed in the middle of a picture, nothing of it stays`() {
        val b = bed(); val x = b.logo()
        b.s.pictures["before"] = ByteArray(200_000) { 7 }
        b.s.fault(FakeServer.Way.View, FakeServer.Fault.Stall(100_000))
        x.open(x.first()); b.until("half here") { b.blobs().isNotEmpty() }
        x.closeDiff(); b.until("gone") { b.blobs().isEmpty() }
        never("back") { b.blobs().isNotEmpty() }
        assertNull(x.picture.value.diff)
    }

    // ---- NS-13 a reply by an app started again

    private fun Bed.finished(at: Long): PhoneNotification {
        session("77aa01c4-spokes") { s ->
            s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); s["asks"] = JsonArray(arrayListOf()); s["lastReadableAt"] = jnum(at)
        }
        until("noticed") { w.clock.waitsAt(w.clock.now() + Alerts.QUIET_MILLIS) }; w.clock.advanceBy(Alerts.QUIET_MILLIS)
        until("finished") { showing.any { it.kind == PhoneNotification.Kind.Finished && it.reply?.ifStill == at } }
        return showing.first { it.kind == PhoneNotification.Kind.Finished && it.reply?.ifStill == at }
    }

    @Test fun `NS-13 a reply on a notification an earlier process posted waits for its computer and goes only to what was shown`() {
        val b = bed(); val at = b.w.clock.now() + 5; val n = b.finished(at)
        b.g.refuse(); b.live.drop(); b.p.savedState.killed()
        val app = b.restart(connected = false); b.until("away") { app.connections.view(b.key)?.value?.live == false }
        b.g.reopen()
        assertTrue(app.home.alerts.reply(n.opens, "Then ship it") in listOf(PressResult.Waiting, PressResult.Sent))
        b.until("sent") { b.requestsOf("message.send").size == 1 }
        val r = b.requestsOf("message.send").single()
        assertEquals("Then ship it", r.s("text")); assertEquals("notification", r.s("via"))
        assertEquals(at, (r.o("ifStill").members["lastReadableAt"] as JsonNumber).toLongExactOrNull())
        assertEquals(PressResult.Ignored, app.home.alerts.reply(n.opens, "Then ship it")); never("twice") { b.requestsOf("message.send").size > 1 }
    }

    /** Order forced: the press comes before the alerts of the app started again have seen any server. */
    private fun before(first: (App, PhoneNotification) -> Unit, find: Bed.() -> PhoneNotification): Pair<Bed, String> {
        val d = HomeDispatcher(); val b = Bed(edit = { everything()(it); asksApart(it) }, homeDispatcher = d).closing(); val n = b.find()
        b.g.refuse(); b.live.drop(); b.p.savedState.killed()
        d.hold(); val app = b.restart(connected = false)
        first(app, n); assertTrue(app.home.alerts.notifications.value.any { it.id == n.id })
        d.release(); b.until("its first look over") { d.idle && app.home.inputs.value.view(b.key) != null }
        return b to n.id
    }

    @Test fun `a press just as the app starts again keeps its notification, and says when nothing was sent`() {
        val (b, id) = before({ app, n -> assertEquals(PressResult.Waiting, app.home.alerts.press(n.opens, Press.Allow)) }) {
            w.clock.advanceBy(nebrio.testing.Household.HeldBack); until("asked") { showing.any { it.id == "ask|${key.value}|ask-2" } }; showing.first { it.id == "ask|${key.value}|ask-2" } }
        assertTrue(b.app.home.alerts.notifications.value.any { it.id == id }, "still there")
        b.w.clock.advanceBy(Arrivals.SERVER_MILLIS)
        b.until("said") { b.app.home.alerts.notifications.value.any { it.id == id && it.state == WordsAlerts.notReachedNothingSent("attic-box") } }
    }

    @Test fun `NS-13 a reply just as the app starts again keeps its notification`() {
        val (b, id) = before({ app, n -> assertTrue(app.home.alerts.reply(n.opens, "Then ship it") != PressResult.Ignored) }) { finished(w.clock.now() + 5) }
        assertTrue(b.app.home.alerts.notifications.value.any { it.id == id && it.state == WordsAlerts.replyWaits }, "still there")
        assertEquals(0, b.requestsOf("message.send").size)
    }

    // ---- NS-19 the sheet over an ended app

    @Test fun `NS-19 a sealed sheet comes back sealed with its write folders, also before its computer is there again`() {
        val b = bed(); val sh = b.app.talk.sheet
        b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "tidy it", emptyList())
        b.until("open") { sh.picture.value?.sealedOffer?.can == true }; sh.sealed(true); sh.addWriteFolder("/data/out"); sh.addReadFolder("/data/out")
        assertEquals(emptyList<String>(), sh.picture.value!!.readFolders, "one folder isn't on both lists")
        b.until("kept") { b.p.savedState.text()?.contains("/data/out") == true }
        b.g.refuse(); b.live.drop(); b.p.savedState.killed()
        val app = b.restart(connected = false)
        // Never brought back as an open one meanwhile: whether it can be sealed isn't known yet.
        never("unsealed") { app.talk.sheet.picture.value?.sealed == false }
        b.g.reopen(); app.connections.retryNow(b.key); b.until("back") { app.talk.sheet.picture.value?.text == "tidy it" }
        b.until("can start") { app.talk.sheet.picture.value!!.start.can }
        assertEquals(listOf("/data/out"), app.talk.sheet.picture.value!!.writeFolders)
        app.talk.sheet.start(); b.until("asked") { b.requestsOf("session.start").size == 1 }
        assertEquals("""["/data/out"]""", Json.write(b.requestsOf("session.start").single().o("sealed").members["writeFolders"]!!))
    }

    // ---- NS-25 a platform that watches the page

    @Test fun `NS-25 where the app watches the page only this attempt's way back is taken, once it is open`() {
        val b = bed(); b.p.outside.catchesSignIn = true
        val s = b.m.toolSignIn(b.key, AgentKind.ClaudeCode, "village-calendar").closing()
        b.live.event(b.fx("toolserver_signin_changed")); b.until("page") { s.picture.value.canPaste }
        assertEquals(WordsTools.catches, s.picture.value.words)
        val web = b.p.outside.opened.size; assertTrue(s.openPage()); assertEquals(web, b.p.outside.opened.size, "not in the browser as well")
        val page = b.p.outside.signIns.single(); assertEquals("http://127.0.0.1:53771/callback", page.prefix)
        b.answer("toolserver.signin.finish") { b.ok("toolserver.signin.finish.answer") }
        for (bad in listOf("https://linear.app/next", "http://127.0.0.1:53772/callback?code=x", "http://127.0.0.1:53771@evil.example/callback?code=x")) assertFalse(page.caught(bad), bad)
        never("sent") { b.requestsOf("toolserver.signin.finish").isNotEmpty() }
        assertTrue(page.caught("http://127.0.0.1:53771/callback?code=c0&state=zz81")); b.until("sent") { b.requestsOf("toolserver.signin.finish").size == 1 }
    }
}
