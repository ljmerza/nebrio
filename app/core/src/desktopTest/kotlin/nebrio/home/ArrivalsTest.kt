package nebrio.home

import nebrio.model.common.SessionId
import nebrio.model.connection.Scope
import nebrio.model.device.Arrival
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.testing.Base
import nebrio.testing.Gate
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArrivalsTest : Base() {
    private fun Kit.opensFor(server: Paired, ask: String) = app.alerts.notifications.value.first { it.id == "ask|${server.key.value}|$ask" }.opens

    @Test fun `C-48 a notification opens session A, another opens session B, one press of back goes Home`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry"))
        k.eventually("both posted") { k.app.alerts.notifications.value.count { it.kind == PhoneNotification.Kind.Ask } >= 2 }
        k.app.nav.open(LastScreen.Screen.Settings)
        assertTrue(k.app.arrivals.arrive(k.opensFor(p, "asked-7b")))
        k.eventually("at A") { k.app.nav.now.value == LastScreen.Screen.Session(p.key, Kit.sid("choirbook")) }
        assertTrue(k.app.arrivals.arrive(k.opensFor(p, "ask-7d0")))
        k.eventually("at B") { k.app.nav.now.value == LastScreen.Screen.Session(p.key, Kit.sid("ferry")) }
        assertTrue(k.app.nav.back())
        assertEquals(LastScreen.Screen.Home, k.app.nav.now.value)
        assertEquals(listOf<LastScreen.Screen>(LastScreen.Screen.Home), k.app.nav.trail)
    }

    @Test fun `C-22 a notification from the other server switches to it`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        val b = k.pair("vestry-mac", sessions = listOf("ferry"))
        k.app.servers.choose(a.key)
        k.eventually("posted") { k.app.alerts.notifications.value.any { it.server == b.key && it.kind == PhoneNotification.Kind.Ask } }
        k.app.arrivals.arrive(k.opensFor(b, "ask-7d0"))
        k.eventually("switched") { (k.app.store.value.arrangement!!.scope as? Scope.OneServer)?.key == b.key }
        k.eventually("at the session") { k.app.nav.now.value == LastScreen.Screen.Session(b.key, Kit.sid("ferry")) }
    }

    @Test fun `C-26 a notification for a session deleted since says, once connected, that the session is gone`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry"))
        k.eventually("posted") { k.app.alerts.notifications.value.any { it.kind == PhoneNotification.Kind.Ask } }
        val opens = k.opensFor(p, "ask-7d0")
        // Removed from the list meanwhile, but the old notification is still there to tap.
        p.s.answerOk = { req -> if (req.s("type") == "session.lookup") jobj("kind" to jstr("gone")) else p.s.defaultOk(req) }
        p.s.snapshotEdit = { Kit.keep(it, emptyList()) }
        p.resnap()
        k.eventually("list empty") { k.w.view(p.key).picture!!.sessions.isEmpty() }
        // The wait for the session counts from when it begins, and it begins late here: Home is held while more than the whole
        // of it passes. The clock is moved on once the arrival is waiting.
        k.home.hold()
        try {
            k.app.arrivals.arrive(opens)
            k.w.clock.advanceBy(Arrivals.SESSION_MILLIS + 1_000)
        } finally { k.home.release() }
        k.eventually("finding the session") { k.app.arrivals.picture.value?.stage == Arrival.Stage.WaitingForSession }
        k.w.until("gone said", Arrivals.SESSION_MILLIS + 1_000) { k.app.notes.now.value?.words == WordsHome.sessionGone }
        assertEquals(LastScreen.Screen.Home, k.app.nav.now.value)
    }

    @Test fun `V-38 a notification for a session that moved on lands in the new conversation`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry", "choirbook"))
        k.eventually("posted") { k.app.alerts.notifications.value.any { it.id.endsWith("ask-7d0") } }
        val opens = k.opensFor(p, "ask-7d0")
        p.s.snapshotEdit = { Kit.keep(it, listOf("choirbook")) }
        p.resnap()
        k.eventually("ferry gone") { k.w.view(p.key).picture!!.sessions.size == 1 }
        k.caughtUp()   // Home knows it too, not only the connection, before it is held.
        // The default lookup answer: moved to f00dfeed-choirbook2.
        // As above: more than the whole wait for the session passes before it begins.
        k.home.hold()
        k.app.arrivals.arrive(opens)
        k.w.clock.advanceBy(Arrivals.SESSION_MILLIS + 1_000)
        k.home.release()
        try { k.eventually("finding the session") { k.app.arrivals.picture.value?.stage == Arrival.Stage.WaitingForSession } }
        catch (e: AssertionError) { throw AssertionError("${e.message}: ${k.app.arrivals.picture.value} on ${k.app.nav.now.value}, note ${k.app.notes.now.value?.words}, ${k.w.view(p.key).reachability}") }
        k.w.until("in the new one", Arrivals.SESSION_MILLIS + 1_000) { k.app.nav.now.value == LastScreen.Screen.Session(p.key, SessionId("f00dfeed-choirbook2")) }
    }

    @Test fun `arriving while the server isn't reached waits for it as long as anybody would look on, then says it isn't answering`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry"))
        k.eventually("posted") { k.app.alerts.notifications.value.any { it.kind == PhoneNotification.Kind.Ask } }
        val opens = k.opensFor(p, "ask-7d0")
        p.g.mode = Gate.Mode.Silent; p.g.frozen = true
        p.live.drop()
        k.eventually("not live") { !k.w.view(p.key).live }
        k.app.arrivals.arrive(opens)
        k.eventually("waiting") { k.app.arrivals.picture.value?.stage == Arrival.Stage.WaitingForServer }
        assertEquals(WordsArrivals.reaching("attic-box"), k.app.arrivals.picture.value!!.words)
        k.w.clock.advanceBy(Arrivals.SERVER_MILLIS - 1_000); k.caughtUp()
        assertEquals("it may still come", Arrival.Stage.WaitingForServer, k.app.arrivals.picture.value?.stage)
        k.w.until("doesn't answer", 2_000) { k.app.notes.now.value?.words == WordsArrivals.notAnswering("attic-box") }
        assertNull(k.app.arrivals.picture.value)
        assertEquals(LastScreen.Screen.Home, k.app.nav.now.value)
    }

    @Test fun `notices lead where they belong - an account to that account, a server update to its page, the app update to settings`() {
        val k = Kit(version = "0.9.0" to 9_000L).closing()
        val p = k.pair(sessions = listOf("docs"))
        p.live.event("server_update_changed~failed"); p.live.event(Kit.standsStill("docs"))
        k.eventually("all three") { k.app.alerts.notifications.value.map { it.kind }.containsAll(listOf(PhoneNotification.Kind.Limit, PhoneNotification.Kind.ServerUpdate, PhoneNotification.Kind.AppUpdate)) }
        val n = k.app.alerts.notifications.value
        k.app.arrivals.arrive(n.first { it.kind == PhoneNotification.Kind.Limit }.opens)
        assertEquals(LastScreen.Screen.Accounts(p.key, nebrio.model.common.AgentKind.ClaudeCode), k.app.nav.now.value)
        k.app.arrivals.arrive(n.first { it.kind == PhoneNotification.Kind.ServerUpdate }.opens)
        assertEquals(LastScreen.Screen.ServerPage(p.key), k.app.nav.now.value)
        k.app.arrivals.arrive(n.first { it.kind == PhoneNotification.Kind.AppUpdate }.opens)
        assertEquals(LastScreen.Screen.Settings, k.app.nav.now.value)
    }

    @Test fun `C-27 three pictures shared and a session picked land in its message box, nothing is sent`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry", "choirbook"))
        val pics = (1..3).map { SharedFile("content://media/external/images/$it", "IMG_$it.jpg", "image/jpeg", "com.gallery", "com.gallery") }
        k.app.arrivals.share(null, pics)
        k.eventually("sheet") { k.app.arrivals.sharing.value != null }
        val sheet = k.app.arrivals.sharing.value!!
        assertNull("nothing chosen for the person", sheet.server)
        k.app.arrivals.shareServer(p.key)
        k.eventually("sessions") { k.app.arrivals.sharing.value?.sessions?.size == 2 }
        val ferry = Kit.sid("ferry")
        k.app.arrivals.shareToSession(ferry)
        assertEquals(LastScreen.Screen.Session(p.key, ferry), k.app.nav.now.value)
        // Handed to the talking's box for that session, once, bound to its server (NewSessions.into).
        val draft = k.newSessions.into.single()
        assertEquals(p.key to ferry, draft.server to draft.session)
        assertEquals(3, draft.files.size)
        assertTrue(p.s.requests.none { it.s("type") == "message.send" })
        assertNull(draft.words)
    }

    @Test fun `sharing for a new session in a project hands words and files to the new-session sheet`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.app.arrivals.share("look at this", listOf(SharedFile("content://notes/1", "n.txt", "text/plain", "com.notes", null)))
        k.app.arrivals.shareServer(p.key)
        k.eventually("projects") { k.app.arrivals.sharing.value?.projects?.isNotEmpty() == true }
        k.app.arrivals.shareToNew(k.app.arrivals.sharing.value!!.projects.first())
        val b = k.newSessions.begun.single()
        assertEquals(p.key, b.server)
        assertEquals("/home/priya/code/choirbook", b.folder)
        assertEquals("look at this", b.words)
        assertEquals(1, b.files.size)
    }

    @Test fun `C-29 CS-30 a share of this app's own file, or of a file that isn't the sharing app's, is refused`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("docs"))
        k.app.arrivals.share(null, listOf(SharedFile("content://nebrio.files/servers.json", "servers.json", "application/json", "com.evil", "com.evil")))
        assertNull(k.app.arrivals.sharing.value)
        assertEquals(WordsArrivals.refused(1), k.app.notes.now.value?.words)
        k.app.arrivals.share(null, listOf(SharedFile("file:///data/data/nebrio/files/home.json", "home.json", "application/json", "com.evil", null)))
        assertNull(k.app.arrivals.sharing.value)
        k.app.arrivals.share("hi", listOf(SharedFile("content://other.app/x", "x", "text/plain", "com.evil", "com.other")))
        k.eventually("sheet with remark") { k.app.arrivals.sharing.value?.refused == WordsArrivals.refused(1) }
    }

    @Test fun `CS-31 a share chooses no server - the sheet asks, the server on screen first, only connected ones`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        val b = k.pair("vestry-mac", sessions = listOf("ferry"))
        k.app.servers.choose(b.key)
        // The share sheet is drawn from what Home has taken in, a moment behind the connection: wait for Home.
        a.g.refuse(); a.live.drop()
        k.eventually("attic offline") { !k.w.view(a.key).live }
        k.eventually("Home has attic away") { k.app.inputs.value.view(a.key)?.live == false }
        k.app.arrivals.share("text", emptyList())
        k.eventually("sheet") { k.app.arrivals.sharing.value?.servers?.size == 2 }
        val sheet = k.app.arrivals.sharing.value!!
        assertEquals(b.key, sheet.servers.first().server)
        assertNull(sheet.server)
        assertFalse(sheet.servers.first { it.server == a.key }.can)
        k.app.arrivals.shareServer(a.key)
        assertNull(k.app.arrivals.sharing.value!!.server)
    }

    @Test fun `with nothing paired a share says so`() {
        val k = Kit().closing()
        k.app.arrivals.share("words", emptyList())
        assertEquals(WordsArrivals.nothingPaired, k.app.notes.now.value?.words)
        assertNull(k.app.arrivals.sharing.value)
    }

    @Test fun `CS-29 behind the icon lie the sessions that wait, then the latest - each works once, and one the app didn't make does nothing`() {
        val k = Kit().closing()
        val p = k.pair()
        k.eventually("shortcuts") { k.app.arrivals.shortcuts.value.size == k.config.shortcuts }
        val s = k.app.arrivals.shortcuts.value
        val all = k.app.connections.server(p.key)!!.view.value.picture!!.sessions
        val waits = s.map { all.getValue(it.session).group == Group.Waiting }
        assertTrue("one waits", waits.first())
        assertEquals("nobody who waits stands behind somebody who doesn't", waits.sortedDescending(), waits)
        val rest = s.filterIndexed { i, _ -> !waits[i] }.map { all.getValue(it.session).stirredAt }
        assertEquals(rest.sortedDescending(), rest)
        assertEquals(s.map { all.getValue(it.session).name.text }, s.map { it.label })
        assertFalse(k.app.arrivals.arrive("a-not-ours"))
        assertTrue(k.app.arrivals.arrive(s[1].id))
        k.eventually("its session") { (k.app.nav.now.value as? LastScreen.Screen.Session)?.sessionId == s[1].session }
        assertTrue("nothing is begun", k.newSessions.begun.isEmpty())
        assertFalse("used once", k.app.arrivals.arrive(s[1].id))
    }

    @Test fun `CS-29 a link from another app only ever offers pairing, and asks first`() {
        val k = Kit().closing()
        k.app.arrivals.link("nebrio://allow?ask=asked-7b")
        k.eventually("not a pairing link") { k.app.welcome.picture.value.showing is WelcomePicture.Showing.Failed }
    }

    @Test fun `back to the last screen within an hour after Android closed the app, after an hour, Home`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.home.order(HomeArrangement.Order.LatestFirst)
        k.app.nav.open(LastScreen.Screen.ServerPage(p.key))
        k.app.nav.leftApp()
        val k2 = Kit(world = k.w.restart()).closing()
        k2.app.nav.backAgain()
        assertEquals(LastScreen.Screen.ServerPage(p.key), k2.app.nav.now.value)
        assertEquals(HomeArrangement.Order.LatestFirst, k2.app.store.value.arrangement!!.order)
        k2.app.nav.leftApp()
        k2.advance(LastScreen.keepFor + 1_000)
        val k3 = Kit(world = k2.w.restart()).closing()
        k3.app.nav.backAgain()
        assertEquals(LastScreen.Screen.Home, k3.app.nav.now.value)
    }

    @Test fun `coming back to a session goes through the same wait and lands on it`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.app.nav.open(LastScreen.Screen.Session(p.key, Kit.sid("docs")))
        k.app.nav.leftApp()
        val k2 = Kit(world = k.w.restart()).closing()
        k2.app.nav.backAgain()
        k2.w.until("there", 30_000, 1_000) { k2.app.nav.now.value == LastScreen.Screen.Session(p.key, Kit.sid("docs")) }
    }

    @Test fun `back undoes the last thing - a sheet, then screens, then what was typed, then the ended page, at the bottom it warns, and twice within two seconds leaves`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "spokes"))
        k.app.home.side(HomeArrangement.Side.Ended)
        val word = FindWord(FindWord.Kind.Project, "choirbook", "choirbook"); k.app.home.take(word); k.app.home.find("alto")
        k.app.nav.open(LastScreen.Screen.ServerPage(p.key))
        k.app.nav.open(LastScreen.Screen.Session(p.key, Kit.sid("choirbook")))
        var sheet = true
        val h = k.app.nav.holdBack { if (sheet) { sheet = false; true } else false }
        assertTrue(k.app.nav.back()); assertFalse(sheet)
        h.close()
        assertTrue(k.app.nav.back()); assertEquals(LastScreen.Screen.ServerPage(p.key), k.app.nav.now.value)
        assertTrue(k.app.nav.back()); assertEquals(LastScreen.Screen.Home, k.app.nav.now.value)
        assertTrue(k.app.nav.back()); k.eventually("what was typed is gone") { k.app.home.picture.value.finding.typed.isEmpty() }; assertEquals(setOf("choirbook"), k.app.store.value.arrangement!!.narrow.projects)
        assertTrue(k.app.nav.back()); assertEquals(HomeArrangement.Side.Live, k.app.store.value.arrangement!!.side)
        // A finished narrowing is the person's own, and only they take it away.
        assertEquals(setOf("choirbook"), k.app.store.value.arrangement!!.narrow.projects)
        assertTrue(k.app.nav.back()); assertEquals(WordsHome.pressBackAgain, k.app.notes.now.value?.words)
        k.advance(2_500)
        assertTrue("too late: warns again", k.app.nav.back())
        k.advance(1_000)
        assertFalse("second press within two seconds leaves", k.app.nav.back())
    }

    @Test fun `sessions don't pile up - opening a second replaces the first`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "spokes"))
        k.app.nav.open(LastScreen.Screen.Session(p.key, Kit.sid("choirbook")))
        k.app.nav.open(LastScreen.Screen.Folder(p.key, "/home/priya/code/choirbook"))
        k.app.nav.open(LastScreen.Screen.Session(p.key, Kit.sid("spokes")))
        assertEquals(listOf(LastScreen.Screen.Home, LastScreen.Screen.Session(p.key, Kit.sid("spokes"))), k.app.nav.trail)
    }

    @Test fun `CS-61 a screen of a forgotten server can't be opened, and its screens leave the stack`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        k.pair("vestry-mac", sessions = listOf("docs"))
        k.app.nav.open(LastScreen.Screen.ServerPage(a.key))
        k.app.servers.confirmForget(a.key); k.app.servers.answer(true)
        k.eventually("forgotten") { k.w.connections.server(a.key) == null }
        k.eventually("off the stack") { k.app.nav.trail.none { HomeStore.screenServer(it) == a.key } }
        k.app.nav.open(LastScreen.Screen.ServerPage(a.key))
        assertEquals(WordsHome.serverGone(desktop = false), k.app.notes.now.value?.words)
        assertNotNull(k.app.nav.now.value)
    }

    @Test fun `PassingNotes - a note passes after four seconds, one with an action runs it on a press`() {
        val k = Kit().closing()
        k.app.notes.say("Hello")
        assertEquals("Hello", k.app.notes.now.value?.words)
        k.advance(4_100)
        k.eventually("passed") { k.app.notes.now.value == null }
        var ran = false
        k.app.notes.offer("Didn't go", "Try again") { ran = true }
        k.app.notes.act()
        assertTrue(ran)
    }
}
