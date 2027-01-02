package nebrio.home

import nebrio.platform.*
import nebrio.model.connection.Address
import nebrio.model.connection.Reachability
import nebrio.model.connection.Scope
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WelcomeTest : Base() {
    private fun Kit.showing() = app.welcome.picture.value.showing
    private fun Kit.server(name: String = "attic-box"): Pair<FakeServer, Address> {
        val s = FakeServer(name = name, serverId = "srv-" + name.hashCode().toUInt().toString(16), now = w.clock::now)
        servers += s
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        return s to g.address
    }

    @Test fun `first meeting - two steps, where to get the server, Scan first, settings reachable, camera not yet asked`() {
        val k = Kit().closing()
        k.eventually("first meeting") { k.showing() is WelcomePicture.Showing.FirstMeeting }
        val f = k.showing() as WelcomePicture.Showing.FirstMeeting
        assertEquals(2, f.steps.size)
        assertTrue(f.steps.any { it.contains("nebrio pair") })
        assertEquals(WayIn.Does.Scan, f.primary.does)
        assertEquals(listOf(WayIn.Does.Paste), f.others.map { it.does })
        assertEquals(WayIn.Does.Settings, f.settings.does)
        assertEquals(k.config.serverDownload, f.getServerAt)
        assertEquals(0, k.parts.camera.asked)
        assertTrue(k.app.home.picture.value.nothingPaired)
    }

    @Test fun `C-1 scan, paired with attic-box within seconds, and on the same page asked about notifications once`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        k.app.welcome.scan()
        k.eventually("scanning") { k.showing() is WelcomePicture.Showing.Scanning }
        assertEquals(1, k.parts.camera.asked)
        k.app.welcome.scanned(s.link(listOf(a)))
        k.eventually("paired shown") { (k.showing() as? WelcomePicture.Showing.Paired)?.words == WordsPairing.paired("attic-box") }
        assertEquals(WordsPairing.notificationsTitle, (k.showing() as WelcomePicture.Showing.Paired).asks!!.title)
        // A question isn't taken away while somebody reads it.
        k.advance(60 * 60_000L); k.never("gone unanswered", 300) { k.showing() !is WelcomePicture.Showing.Paired }
        assertEquals(0, k.parts.notifications.asked)
        k.app.welcome.notifications(true)
        k.eventually("asked the platform") { k.parts.notifications.asked == 1 }
        k.eventually("home") { k.showing() == WelcomePicture.Showing.Nothing }
        assertTrue(k.app.store.value.notificationsAsked)
        k.eventually("home shows it") { k.app.home.picture.value.top?.name == "attic-box" }
        // A second server: the question isn't asked again.
        val (s2, a2) = k.server("vestry-mac")
        k.app.welcome.addAnother(scan = true)
        k.app.welcome.scanned(s2.link(listOf(a2)))
        k.eventually("second paired") { k.showing() is WelcomePicture.Showing.Paired }
        assertNull((k.showing() as WelcomePicture.Showing.Paired).asks)
        // Nothing on it goes by a clock: whoever looks up from the computer still finds it.
        k.advance(60 * 60_000L); k.never("gone by itself", 300) { k.showing() !is WelcomePicture.Showing.Paired }
        assertEquals("Show sessions", (k.showing() as WelcomePicture.Showing.Paired).on)
        k.app.welcome.toSessions()
        k.eventually("back home") { k.showing() == WelcomePicture.Showing.Nothing }
        assertEquals(1, k.parts.notifications.asked)
    }

    @Test fun `a refused camera is acknowledged once and pasting offered, with no nagging`() {
        val k = Kit().closing()
        k.parts.camera.answer = CameraState.Refused
        k.app.welcome.scan()
        k.eventually("paste box") { (k.showing() as? WelcomePicture.Showing.PasteBox)?.remark == WordsPairing.cameraRefused }
        k.app.welcome.leave()
        k.eventually("first meeting") { k.showing() is WelcomePicture.Showing.FirstMeeting }
        assertEquals(WayIn.Does.Paste, (k.showing() as WelcomePicture.Showing.FirstMeeting).primary.does)
        k.app.welcome.scan()
        assertEquals(1, k.parts.camera.asked)
        k.app.welcome.cameraFailed()
        k.eventually("failed camera said") { (k.showing() as? WelcomePicture.Showing.PasteBox)?.remark == WordsPairing.cameraFailed }
    }

    @Test fun `C-2 C-3 a spent code says show a new one, with no retry, the phone's pairing is unaffected`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        val link = s.link(listOf(a))
        k.w.pair(s, listOf(a), link = link)
        s.codeShowing = true
        val tablet = Kit().closing()
        tablet.parts.clipboard.clipboard = link
        tablet.app.welcome.paste()
        tablet.eventually("in the box") { (tablet.showing() as? WelcomePicture.Showing.PasteBox)?.let { it.canSubmit && link in it.text } == true }
        tablet.app.welcome.submit()
        tablet.eventually("failed") { tablet.showing() is WelcomePicture.Showing.Failed }
        val f = tablet.showing() as WelcomePicture.Showing.Failed
        assertEquals("The computer has moved on from this code.", f.headline)
        assertTrue(f.next, f.next.contains("show a new one"))
        assertNull(f.retry)
        assertEquals(1, k.w.connections.views.value.size)
    }

    @Test fun `C-4 a chat message with the link in the middle is laid into the box, and pairs only on a press`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        k.parts.clipboard.clipboard = "hey, here it is: ${s.link(listOf(a))} — shout if it doesn't work"
        k.app.welcome.paste()
        k.eventually("in the box") { (k.showing() as? WelcomePicture.Showing.PasteBox)?.canSubmit == true }
        k.never("sent before the press") { s.seen.any { it.path == "/v1/join" } }
        k.app.welcome.submit()
        k.eventually("paired") { k.w.connections.views.value.size == 1 }
    }

    @Test fun `C-5 a shopping list is not a pairing link, and the app says how to get one`() {
        val k = Kit().closing()
        k.parts.clipboard.clipboard = "milk\neggs\nbread"
        k.app.welcome.paste()
        k.eventually("box with remark") { (k.showing() as? WelcomePicture.Showing.PasteBox)?.remark == WordsPairing.clipboardHadNoLink }
        k.app.welcome.type("milk, eggs, bread")
        k.app.welcome.submit()
        k.eventually("not a link") { (k.showing() as? WelcomePicture.Showing.Failed)?.headline == "There is no pairing link in that." }
        assertTrue((k.showing() as WelcomePicture.Showing.Failed).next.contains("square code"))
    }

    @Test fun `an absurdly long paste is turned away with a remark about its length`() {
        val k = Kit().closing()
        k.parts.clipboard.clipboard = "x".repeat(200_000)
        k.app.welcome.paste()
        k.eventually("remark") { (k.showing() as? WelcomePicture.Showing.PasteBox)?.remark == WordsPairing.tooLong(4096) }
    }

    @Test fun `C-6 an outside link asks first, shows the name, four addresses and how many more, all of them on a press, backing out sends nothing`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        val nine = listOf(a) + (2..9).map { Address("172.26.9.$it", 6327) }
        k.app.arrivals.link(s.link(nine))
        k.eventually("question") { k.showing() is WelcomePicture.Showing.Question }
        val q = k.showing() as WelcomePicture.Showing.Question
        assertTrue(q.claim.contains("attic-box"))
        assertEquals(4, q.addresses.size)
        assertEquals(WordsPairing.moreAddresses(5), q.more)
        k.app.welcome.showAllAddresses()
        k.eventually("all of them") { (k.showing() as WelcomePicture.Showing.Question).let { it.addresses.size == 9 && it.more == null && "172.26.9.9:6327" in it.addresses } }
        // Another link begins with the first few again.
        k.app.arrivals.link(s.link(nine.reversed()))
        k.eventually("the first of the other") { (k.showing() as? WelcomePicture.Showing.Question)?.let { it.addresses.size == 4 && it.more != null } == true }
        assertTrue(k.app.welcome.picture.value.overlay)
        k.app.welcome.decline()
        k.eventually("gone") { k.showing() is WelcomePicture.Showing.FirstMeeting }
        assertTrue(s.seen.isEmpty())
        assertTrue(k.w.connections.views.value.isEmpty())
    }

    @Test fun `C-7 CS-16 a tap as the question appears does nothing, agreeing after that pairs`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        k.app.arrivals.link(s.link(listOf(a)))
        k.eventually("question") { k.showing() is WelcomePicture.Showing.Question }
        assertFalse((k.showing() as WelcomePicture.Showing.Question).canAgree)
        assertFalse("too soon to have been read", k.app.welcome.agree())
        assertTrue(s.seen.none { it.path == "/v1/join" })
        k.w.until("armed", 2_000, 100) { (k.showing() as? WelcomePicture.Showing.Question)?.canAgree == true }
        // Through another app's drawing no yes is one, and the person learns why; the no needs no such care.
        k.app.welcome.pressedThrough = true
        assertFalse("a yes through a drawing", k.app.welcome.agree())
        k.eventually("why") { (k.showing() as? WelcomePicture.Showing.Question)?.covered == WordsPairing.covered }
        assertTrue(s.seen.none { it.path == "/v1/join" })
        k.app.welcome.pressedThrough = false
        assertTrue(k.app.welcome.agree())
        k.eventually("paired") { k.w.connections.views.value.size == 1 }
    }

    @Test fun `CS-10 a link's claimed name is cleaned before it is shown`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        k.app.arrivals.link(s.link(listOf(a), name = "attic\u202Ebox\u0007" + "-very-long-name".repeat(20)))
        k.eventually("question") { k.showing() is WelcomePicture.Showing.Question }
        val q = k.showing() as WelcomePicture.Showing.Question
        assertFalse(q.claim.contains('\u202E'))
        assertFalse(q.claim.contains('\u0007'))
        assertTrue(q.claim.length < 200)
    }

    @Test fun `C-9 CS-14 after too many wrong codes the next is told how long to wait`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        repeat(FakeServer.WrongCodes) { n ->
            k.app.welcome.type(s.link(listOf(a), code = "UZ4CM-66ZWW-MIDED-NKZKM-HOG5R")); k.app.welcome.submit()
            k.eventually("try ${n + 1} sent") { s.seen.count { it.path == "/v1/join" } == n + 1 }
            k.eventually("wrong code") { (k.showing() as? WelcomePicture.Showing.Failed)?.headline?.contains("shows another code") == true }
            k.app.welcome.close()
            k.eventually("closed") { k.showing() !is WelcomePicture.Showing.Failed }
        }
        k.app.welcome.type(s.link(listOf(a))); k.app.welcome.submit()
        k.eventually("too many") { (k.showing() as? WelcomePicture.Showing.Failed)?.headline?.contains("again in 12 minutes") == true }
    }

    @Test fun `C-10 a server too old for this app is said, and the code is not used`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        s.pairRefusals.add(426 to nebrio.testing.Fixtures.obj("http.refusal~version"))
        k.app.welcome.type(s.link(listOf(a))); k.app.welcome.submit()
        k.eventually("versions apart") { (k.showing() as? WelcomePicture.Showing.Failed)?.headline == "attic-box is too old for this app. Update Nebrio there." }
        assertTrue((k.showing() as WelcomePicture.Showing.Failed).next.contains("unused"))
        assertTrue("nothing was paired", s.devices.isEmpty())
    }

    @Test fun `C-46 pairing again from the same installation says paired again and leaves one entry`() {
        val k = Kit().closing()
        val p = k.pair()
        p.s.code = FakeServer.newCode(); p.s.codeShowing = true
        k.app.welcome.type(p.s.link(listOf(p.g.address))); k.app.welcome.submit()
        k.eventually("paired again") { (k.showing() as? WelcomePicture.Showing.Paired)?.words == WordsPairing.pairedAgain("attic-box") }
        assertEquals(1, k.w.connections.views.value.size)
    }

    @Test fun `C-11 cancelling while it tries goes back, and the phone never pairs later`() {
        val k = Kit().closing()
        val (s, a) = k.server()
        val g = s.gates.single()
        g.frozen = true
        k.app.welcome.type(s.link(listOf(a))); k.app.welcome.submit()
        k.eventually("pairing") { k.showing() is WelcomePicture.Showing.Pairing }
        k.app.welcome.cancel()
        g.frozen = false
        k.never("paired later", 700) { k.w.connections.views.value.isNotEmpty() }
        assertTrue(k.showing() is WelcomePicture.Showing.FirstMeeting || k.showing() is WelcomePicture.Showing.PasteBox)
    }

    @Test fun `the desktop opens on a field for the link and works without a camera`() {
        val k = Kit(desktop = true).closing()
        k.eventually("field") { k.showing() is WelcomePicture.Showing.PasteBox }
        val f = k.showing() as WelcomePicture.Showing.PasteBox
        assertEquals(WordsPairing.desktopField, f.title)
        assertNull("nowhere to cancel to", f.cancel)
        val (s, a) = k.server()
        k.app.welcome.type(s.link(listOf(a))); k.app.welcome.submit()
        k.eventually("paired") { k.w.connections.views.value.size == 1 }
        assertEquals(0, k.parts.camera.asked)
    }

    @Test fun `pairing a new server leaves the combined view and shows the new one`() {
        val k = Kit().closing()
        k.pair("attic-box", sessions = listOf("docs"))
        k.pair("vestry-mac", sessions = listOf("docs"))
        k.app.servers.chooseAll()
        k.eventually("combined") { k.app.inputs.value.combined }
        val (s, a) = k.server("garage-pi")
        k.app.welcome.type(s.link(listOf(a))); k.app.welcome.submit()
        k.eventually("new on screen") {
            val sc = k.app.store.value.arrangement?.scope
            sc is Scope.OneServer && k.app.inputs.value.view(sc.key)?.name == "garage-pi"
        }
    }

    @Test fun `C-45 the desktop starts with the keychain locked - waiting for the keychain, nothing about pairing`() {
        val first = Kit(desktop = true).closing()
        val p = first.pair(sessions = listOf("docs"))
        first.w.keys.locked = true
        val w2: World = first.w.restart().closing()
        val k = Kit(desktop = true, world = w2).closing()
        k.eventually("waiting") { k.app.home.picture.value.notices.any { it.title == WordsHome.keychainTitle("attic-box") } }
        val n = k.app.home.picture.value.notices.first { it.title == WordsHome.keychainTitle("attic-box") }
        assertTrue(n.lines.none { it.contains("pair", true) })
        assertEquals(WelcomePicture.Showing.Nothing, k.showing())
        w2.keys.locked = false
        // Home takes the connection's view in a moment after the connection has it (its inputs are collected). Here Home is held back so that order happens every time.
        k.home.hold()
        try {
            k.app.home.act(n, n.actions.first { it.does == NoticeAction.Does.TryKeychain })
            k.eventually("connected") { w2.view(p.key).live }
            assertFalse("Home hasn't taken it in yet", k.app.inputs.value.views.single().reachability is Reachability.Connected)
        } finally { k.home.release() }
        k.eventually("Home sees it connected") { k.app.inputs.value.views.single().reachability is Reachability.Connected }
    }
}
