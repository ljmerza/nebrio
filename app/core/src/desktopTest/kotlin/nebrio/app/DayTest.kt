package nebrio.app

import nebrio.home.Press
import nebrio.home.PressResult
import nebrio.home.PhoneNotification
import nebrio.home.SharedFile
import nebrio.home.NoticeCard
import nebrio.manage.testing.FixtureNow
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.PairingAttempt
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.KeptOutOfBackups
import nebrio.platform.VirtualClock
import nebrio.talk.LocalFileRef
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.a
import nebrio.testing.o
import nebrio.testing.s
import org.junit.After
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random
import nebrio.testing.set

/**
 * A whole day of one [App] with two made-up servers: pairing both, a session started, an ask on a locked phone
 * answered from its notification, a message written with a file, a limit reached, the second server gone and back, a
 * share from another app, and the app killed half-way through and started again. The app is made from the platform's
 * in-memory parts alone; the made-up servers answer over loopback with the real pinned TLS. The clock is the fixtures'
 * own, so every time in them is "now".
 */
class DayTest {
    private val w = World(clock = VirtualClock(FixtureNow))
    private val a = FakeServer(name = "attic-box", now = w.clock::now)
    private val b = FakeServer(name = "vestry-mac", serverId = "srv-vestry-mac", now = w.clock::now)
    private val ga = a.gate()
    private val gb = b.gate()
    /** Home's own dispatcher in the first app, so the day can hold Home back a moment. */
    private val home = nebrio.home.HomeDispatcher()
    private val homeScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + home)
    private var app = newApp(7)

    private fun newApp(seed: Int) = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(seed)), if (seed == 7) homeScope else null)

    @After fun close() {
        runCatching { kotlinx.coroutines.runBlocking { app.closeAndWait() } }   // So that nothing of this day writes into the next test's
        home.release(); homeScope.cancel()
        listOf(ga, gb, a, b).forEach { runCatching { it.close() } }
        w.close()
    }

    /** Both servers start the day with the account fine (until the limit is reached) and nothing asked. */
    @Volatile private var limitReached = false
    private fun calm(snap: JsonObject) {
        if (!limitReached) snap.a("agents").items.map { it as JsonObject }.first { it.s("agent") == "claude_code" }["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr("Max"))
        snap.a("sessions").items.forEach { (it as JsonObject)["asks"] = JsonArray(arrayListOf()) }
    }

    private fun key(name: String): ServerKey = app.connections.views.value.first { it.name == name }.record.key
    private fun live(k: ServerKey) = app.connections.view(k)?.value?.live == true && app.connections.server(k)?.connection?.live?.value != null
    private fun byId(id: String): PhoneNotification? = app.home.alerts.notifications.value.firstOrNull { it.id == id }
    private fun requests(s: FakeServer, type: String) = s.done.filter { it.s("type") == type }

    @Test fun `a day with two servers`() {
        listOf(a to ga, b to gb).forEach { (s, g) -> s.reportedAddresses = listOf(g.address); s.snapshotEdit = ::calm }
        app.start()

        // ---- Morning: the first server paired by pasting its link on the welcome screen.
        assertTrue(app.home.home.picture.value.nothingPaired)
        app.home.welcome.type(a.link(listOf(ga.address)))
        app.home.welcome.submit()
        eventually("paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        app.home.welcome.close()
        val ka = key("attic-box")
        eventually("attic-box live") { live(ka) }

        // The second from a link another app handed over: asked first, a moment's pause, then agreed.
        app.link(b.link(listOf(gb.address)))
        eventually("asked") { app.connections.pairing.question.value != null }
        w.clock.advanceBy(2_000)
        assertTrue(app.home.welcome.agree())
        eventually("second paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        app.home.welcome.close()
        val kb = key("vestry-mac")
        eventually("vestry-mac live") { live(kb) }
        eventually("Home knows both") { app.home.inputs.value.keys.toSet() == setOf(ka, kb) && !app.home.home.picture.value.nothingPaired }

        // ---- A session started on attic-box from the new-session sheet.
        app.talk.newSessions.begin(ka, "/home/priya/code/choirbook", "fix the importer", emptyList())
        eventually("sheet can start") { app.talk.sheet.picture.value?.start?.can == true }
        app.talk.sheet.start()
        val started = SessionId("f1e2d3c4-new")
        eventually("went to the new session") { app.screen.value == LastScreen.Screen.Session(ka, started) }
        assertEquals("fix the importer", requests(a, "session.start").single().o("firstMessage").s("text"))

        // ---- An ask arrives while the phone is locked: the lock screen says only that something wants the person.
        w.parts.device.lockedFlow.value = true
        val choirbook = Fixtures.obj("snapshot").a("sessions").items.map { it as JsonObject }.first { it.s("id") == "6b1f0e2a-choirbook" }
        a.change(jobj("type" to jstr("session_changed"), "session" to choirbook))
        val askId = "ask|${ka.value}|asked-7b"
        eventually("announced") { byId(askId) != null }
        val n = byId(askId)!!
        assertTrue("announced with a sound", n.announcement > 0)
        assertEquals("Needs input on attic-box", n.locked)
        assertEquals(PressResult.NeedsUnlock, app.home.alerts.press(n.opens, Press.Allow))
        never("sent while locked") { requests(a, "ask.answer").isNotEmpty() }
        // Answered from the notification once unlocked; the computer settles it and the notification goes.
        w.parts.device.lockedFlow.value = false
        assertEquals(PressResult.Sent, app.home.alerts.press(n.opens, Press.Allow))
        eventually("answer went") { requests(a, "ask.answer").size == 1 }
        a.change(Fixtures.obj("ask_settled").also { it["askId"] = jstr("asked-7b"); it["settled"] = jobj("outcome" to jstr("allowed_once"), "by" to jstr("this_device"), "at" to jnum(w.clock.now())) })
        eventually("notification gone") { byId(askId) == null }

        // ---- Written to with a file: the session's box, a photo attached, sent once with it.
        w.parts.localFiles.put("ph-1", ByteArray(3_000) { it.toByte() })
        val screen = app.session(ka, SessionId("6b1f0e2a-choirbook"))
        screen.box.attach(LocalFileRef("ph-1", "photo1.jpg", "image/jpeg", LocalFileRef.Kind.Photo))
        eventually("attached") { screen.picture.value.box.attachments.size == 1 }
        screen.box.type("this is the error")
        screen.box.send()
        eventually("sent with the file") { requests(a, "message.send").size == 1 }
        val sent = requests(a, "message.send").single()
        assertEquals("this is the error", sent.s("text"))
        assertEquals(1, sent.a("attachments").items.size)
        assertEquals(1, a.uploads.size)

        // ---- The limit is reached: Home's card and the phone's notification say the same thing, from one place.
        limitReached = true
        a.change(Fixtures.obj("agent_changed"))
        val limitId = "acct|${ka.value}|claude_code"
        eventually("limit told") { byId(limitId) != null }
        val limit = byId(limitId)!!
        assertEquals(PhoneNotification.Kind.Limit, limit.kind)
        assertTrue("a limit is told quietly", limit.quiet)
        // Home shows one server at a time; the last paired is on screen, so attic-box is chosen.
        app.home.servers.choose(ka)
        eventually("on Home") { app.home.home.picture.value.notices.any { it.server == ka && it.kind == NoticeCard.Kind.Account } }
        val card = app.home.home.picture.value.notices.first { it.server == ka && it.kind == NoticeCard.Kind.Account }
        assertEquals(card.title, limit.title)

        // ---- vestry-mac goes away (its port refuses) and comes back.
        gb.refuse(); b.openLives().forEach { it.drop() }
        eventually("vestry-mac not live") { app.connections.view(kb)?.value?.live == false }
        assertTrue("attic-box is still live", live(ka))
        // The connection is back before Home (which draws the share sheet) has taken it in: Home is held until the share has
        // come, and the test chooses vestry-mac once the sheet offers it, as a person would.
        eventually("Home has vestry-mac away") { app.home.inputs.value.view(kb)?.live == false }
        home.hold()
        gb.reopen()
        w.until("vestry-mac back", 300_000, 1_000) { live(kb) }

        // ---- A picture shared from the gallery, put into a session on vestry-mac: it waits in the box, nothing is sent.
        w.parts.localFiles.put("content://media/external/images/9", ByteArray(2_000) { 7 })
        app.share(null, listOf(SharedFile("content://media/external/images/9", "IMG_9.jpg", "image/jpeg", "com.gallery", "com.gallery")))
        eventually("share sheet") { app.home.arrivals.sharing.value != null }
        assertFalse("the sheet doesn't offer vestry-mac yet", app.home.arrivals.sharing.value!!.servers.single { it.server == kb }.can)
        home.release()
        eventually("vestry-mac offered") { app.home.arrivals.sharing.value?.servers?.single { it.server == kb }?.can == true }
        app.home.arrivals.shareServer(kb)
        eventually("its sessions") { app.home.arrivals.sharing.value?.sessions?.isNotEmpty() == true }
        val spokes = SessionId("77aa01c4-spokes")
        app.home.arrivals.shareToSession(spokes)
        assertEquals(LastScreen.Screen.Session(kb, spokes), app.screen.value)
        val there = app.session(kb, spokes)
        eventually("in the box") { there.picture.value.box.attachments.size == 1 }
        assertTrue(there.picture.value.box.attachments.single().waitsForSend)
        never("nothing sent to vestry-mac") { requests(b, "message.send").isNotEmpty() || b.uploads.isNotEmpty() }

        // ---- attic-box goes away; a message written to it waits; the app is killed half-way and started again.
        ga.refuse(); a.openLives().forEach { it.drop() }
        eventually("attic-box not live") { app.connections.view(ka)?.value?.live == false }
        screen.box.type("after lunch")
        screen.box.send()
        eventually("kept in the outbox") { w.files.list().any { it.startsWith("outbox-") } }
        app.home.nav.open(LastScreen.Screen.Session(kb, spokes))
        // The person had the app in front and put it away; Android then kills it.
        w.parts.device.onScreenFlow.value = true
        eventually("in front") { app.inFront.value }
        w.parts.device.onScreenFlow.value = false
        eventually("left, the screen kept") { app.home.store.value.lastScreen?.screen == LastScreen.Screen.Session(kb, spokes) }
        val beforeKill = app
        app = newApp(8)
        // Killed: nothing of the old one is closed in order; it is simply gone (its scope stops).
        runCatching { kotlinx.coroutines.runBlocking { beforeKill.closeAndWait() } }   // Waited for, so that the new one finds the files at rest
        homeScope.cancel()   // the old app's Home stops with it
        app.start()

        // Restored: the same screen (under an hour), both servers kept, vestry-mac connects again.
        eventually("back on the same screen") { app.screen.value == LastScreen.Screen.Session(kb, spokes) }
        assertEquals(setOf(ka, kb), app.connections.views.value.map { it.record.key }.toSet())
        eventually("vestry-mac live again") { live(kb) }

        // attic-box back: the message written before the kill goes, once.
        ga.reopen()
        w.until("attic-box back", 300_000, 1_000) { live(ka) }
        eventually("the waiting message went") { requests(a, "message.send").size == 2 }
        never("only once") { requests(a, "message.send").size > 2 }
        assertTrue(requests(a, "message.send").last().toString().contains("after lunch"))
        // What was announced is kept: the limit shows again (once attic-box is live) without a sound, the settled ask
        // doesn't come back.
        eventually("limit shows again") { byId(limitId) != null }
        never("nothing told before sounds again") { app.home.alerts.notifications.value.any { it.announcement > 0 } }
        assertEquals(null, byId(askId))

        // ---- CS-36: everything the app wrote today is named in what the platform keeps out of backups.
        val files = w.files.list()
        val blobs = w.parts.blobs.list()
        assertTrue(files.isNotEmpty())
        assertEquals("files not named in KeptOutOfBackups", emptyList<String>(), files.filterNot(KeptOutOfBackups::file))
        assertEquals("blobs not named in KeptOutOfBackups", emptyList<String>(), blobs.filterNot(KeptOutOfBackups::blob))
        assertNotNull(files.firstOrNull { it == "home.json" })
    }
}
