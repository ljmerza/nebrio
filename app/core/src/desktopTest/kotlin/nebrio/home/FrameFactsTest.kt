package nebrio.home

import nebrio.model.connection.Address
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.Route
import nebrio.platform.SystemHold
import nebrio.testing.Base
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What Home's frame and the pairing pages are told by the core, so that a screen has nothing to decide. */
class FrameFactsTest : Base() {
    private fun Kit.home() = app.home.picture.value
    private fun Kit.card(suffix: String) = home().groups.flatMap { it.cards }.firstOrNull { it.sessionId.value.endsWith(suffix) }

    @Test fun `the camera on a code and a link with its code being pasted are kept out of screenshots, nothing else`() {
        val k = Kit().closing()
        assertFalse(k.app.welcome.picture.value.secure)
        k.parts.camera.answer = nebrio.platform.CameraState.Granted
        k.app.welcome.scan()
        k.eventually("scanning") { k.app.welcome.picture.value.showing is WelcomePicture.Showing.Scanning }
        assertTrue(k.app.welcome.picture.value.secure)
        k.app.welcome.cameraFailed()
        k.eventually("the paste box") { k.app.welcome.picture.value.showing is WelcomePicture.Showing.PasteBox }
        assertFalse("an empty box shows no code", k.app.welcome.picture.value.secure)
        k.app.welcome.type("nebrio://join#speaks=1&code=OEYDX-JYLQR-6BH6D-5ARWE-4TX2D&name=attic-box")
        k.eventually("a code in the box") { k.app.welcome.picture.value.secure }
        k.app.welcome.leave()
        k.eventually("left") { !k.app.welcome.picture.value.secure }
    }

    @Test fun `a card cut off when its computer restarted says so once, to the eye and the ear`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("garden", "docs"))
        k.eventually("card") { k.card("garden") != null }
        val c = k.card("garden")!!
        assertEquals(WordsHome.withCutText, c.now?.text)
        // The marks stay as they were (A-53; the screens draw it once already); a screen reader hears it once too.
        assertTrue(WordsHome.withCutText in c.marks)
        assertEquals(c.spoken, 1, Regex(Regex.escape(WordsHome.withCutText)).findAll(c.spoken).count())
    }

    @Test fun `the notices say which may fold, and their count in words`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("docs"))
        k.parts.notifications.holdsFlow.value = setOf(SystemHold.NotificationsHeld)
        k.eventually("held") { k.home().notices.any { it.kind == NoticeCard.Kind.SystemHold } }
        val held = k.home().notices.first { it.kind == NoticeCard.Kind.SystemHold }
        assertTrue(held.urgent)
        assertFalse("an urgent card never folds", held.folds)
        k.app.choices.set(k.app.choices.prefs.value.copy(holdsLine = true))
        k.parts.notifications.holdsFlow.value = setOf(SystemHold.BatterySaving)
        k.eventually("battery") { k.home().notices.any { it.kind == NoticeCard.Kind.SystemHold && !it.urgent } }
        assertTrue(k.home().notices.first { it.kind == NoticeCard.Kind.SystemHold }.folds)
        assertEquals("1 notice", WordsHomeFrame.notices(1))
        assertEquals("3 notices", WordsHomeFrame.notices(3))
    }

    @Test fun `each server in the frame says how it is reached, beyond live or not`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("docs"))
        k.eventually("framed") { k.home().frame.servers.singleOrNull()?.state == ServerMark.Linked }
        val f = k.home().frame.servers.single()
        assertEquals(WordsServers.mark(ServerMark.Linked), f.stateWords)
        assertFalse(f.versionsApart)
        p.g.refuse(); p.s.openLives().forEach { it.drop() }
        k.eventually("not linked") { k.home().frame.servers.single().state.let { it == ServerMark.Looking || it == ServerMark.Off } }
        assertEquals(WordsServers.mark(k.home().frame.servers.single().state), k.home().frame.servers.single().stateWords)
        // Every way a server can stand has its mark.
        val a = Address("172.26.3.20", 6327)
        assertEquals(ServerMark.Linked, ServerMark.of(Reachability.Connected(Route.Direct, a, 0)))
        assertEquals(ServerMark.Looking, ServerMark.of(Reachability.Connecting))
        assertEquals(ServerMark.Looking, ServerMark.of(Reachability.Reconnecting(1, 0)))
        assertEquals(ServerMark.Off, ServerMark.of(Reachability.Offline(OfflineReason.NO_ANSWER, emptyMap(), null, 0)))
        assertEquals(ServerMark.VersionsApart, ServerMark.of(Reachability.VersionsApart(PairingFailure.VersionsApart.Side.App, null)))
        assertEquals(ServerMark.Keychain, ServerMark.of(Reachability.WaitingForKeychain))
        assertEquals(ServerMark.Unpaired, ServerMark.of(Reachability.Unpaired))
        assertEquals(ServerMark.Disconnected, ServerMark.of(Reachability.DisconnectedByPerson))
    }
}
