package nebrio.desktop

import nebrio.model.connection.NetworkSeen
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.LoopbackResolver
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import nebrio.testing.set

/** The word before an isolated session's end on the desktop, over the real App and a made-up server (T-8.1, T-12.3, TS-68). */
class EndTrayTest {
    private val s = Substitutes().apply { secretTool() }
    private val server = FakeServer(name = "attic-box")
    private val gate = server.gate().also { server.reportedAddresses = listOf(it.address) }
    private val door = DesktopHostTest.Door()
    private class Posted(val id: String, val text: String, val click: () -> Unit, val button: String?, val press: () -> Unit)
    private class Notes : Notifier {
        /** Those about an end only: the made-up server's sessions ask for their person besides. */
        val posted = CopyOnWriteArrayList<Posted>()
        val withdrawn = CopyOnWriteArrayList<String>()
        override fun post(id: String, title: String, text: String, click: () -> Unit) { if (id.startsWith("d|end|")) posted += Posted(id, text, click, null) { } }
        override fun post(id: String, title: String, text: String, click: () -> Unit, button: String, press: () -> Unit) { posted += Posted(id, text, click, button, press) }
        override fun withdraw(id: String) { if (id.startsWith("d|end|")) withdrawn += id }
    }
    private val notes = Notes()
    private val host: DesktopHost = run {
        val programs = s.programs(SystemKind.Linux, 5_000)
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, programs)
        DesktopHost(DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, 5_000), true, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "test-desk")), door, notes, quitAll = { })
    }

    @After fun close() { runCatching { host.quit() }; runCatching { server.close() }; s.close() }

    private fun told() {
        host.start(hidden = true)
        host.app.home.welcome.type(server.link(listOf(gate.address))); host.app.home.welcome.submit()
        eventually("paired") { host.app.connections.views.value.any { it.live } }
        host.app.home.welcome.close()
        // An ask's banner that still stands is never put aside for less: the made-up server's are put away first.
        val alerts = host.app.home.alerts
        if (host.app.platform.device.onScreen.value) { eventually("an ask's banner") { alerts.banner.value != null }; eventually("put away") { alerts.dismissBanner(); alerts.banner.value == null } }
        val now = System.currentTimeMillis()
        server.snapshotEdit = { x ->
            for (f in listOf("sealed", "isolated_choices")) x.o("server").a("features").items.add(jstr(f))
            x.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("spokes") }["sealed"] =
                jobj("network" to jstr("internet_only"), "setAside" to jarr(), "endsAt" to jnum(now + 9 * 60_000), "endToldAt" to jnum(now), "moreMinutes" to jnum(210))
        }
        val l = server.awaitLive(); l.event(server.snapshot(l.device.deviceId))
    }
    private fun requests() = server.requests.filter { it.s("type") == "sealed.more_time" }

    @Test(timeout = 120_000) fun moreTimeIsGivenOnTheAlertOnceAndTheAlertGoes() {
        told()
        eventually("raised") { notes.posted.size == 1 }
        val a = notes.posted.single()
        assertEquals("15 more minutes", a.button); assertTrue(a.text, a.text.startsWith("Night rides: Ends in "))
        a.press(); a.press()
        eventually("gone") { a.id in notes.withdrawn }
        assertEquals(listOf("desktop"), requests().map { it.s("via") })
        never("again") { notes.posted.size > 1 }
    }

    @Test(timeout = 120_000) fun theAlertStaysWhileThePressIsOnItsWay() {
        told()
        eventually("raised") { notes.posted.size == 1 }
        val held = server.holdBack { it.s("type") == "sealed.more_time" }
        notes.posted.single().press()
        eventually("sent") { held.count == 1 }
        never("gone before it was given") { notes.withdrawn.isNotEmpty() }
        held.let()
        eventually("gone") { notes.posted.single().id in notes.withdrawn }
        assertEquals(1, requests().size)
    }

    @Test(timeout = 120_000) fun whatWasSaidInTheWindowIsNotRaisedWhenItIsLeft() {
        host.onScreen(true)
        told()
        eventually("in the window") { host.app.home.alerts.banner.value?.notification?.moreTime != null }
        host.onScreen(false)
        never("raised after all") { notes.posted.isNotEmpty() }
    }

    @Test(timeout = 120_000) fun aLostConnectionLeavesTheAlertAndAPressSaysSoAndCanBePressedAgain() {
        told()
        eventually("raised") { notes.posted.size == 1 }
        val live = server.awaitLive()
        gate.refuse(); live.drop()
        eventually("lost") { host.app.connections.views.value.none { it.live } }
        never("taken away") { notes.withdrawn.isNotEmpty() }
        notes.posted.single().press()
        eventually("said") { notes.posted.size == 2 }
        assertEquals("15 more minutes", notes.posted[1].button); assertTrue(notes.posted[1].text, notes.posted[1].text.contains("attic-box"))
        assertTrue(requests().isEmpty())
        gate.reopen(); host.app.connections.retryNow()
        eventually("back") { host.app.connections.views.value.any { it.live } }
        notes.posted[1].press()
        eventually("gone") { notes.posted[1].id in notes.withdrawn }
        assertEquals(1, requests().size); assertEquals(2, notes.posted.size)
    }

    @Test(timeout = 120_000) fun whatTheServerRefusesIsSaidOnceMoreWithoutTheButtonAndAPressOpensTheWindow() {
        val no = Fixtures.obj("sealed.more_time.answer~no-more").members["refused"] as JsonObject
        server.policy = { if (it.s("type") == "sealed.more_time") FakeServer.Policy.Refuse(no) else FakeServer.Policy.Answer }
        told()
        eventually("raised") { notes.posted.size == 1 }
        notes.posted[0].press()
        eventually("said") { notes.posted.size == 2 }
        assertNull(notes.posted[1].button); assertTrue(notes.posted[1].text.contains("It has had 240 minutes"))
        val shows = door.did.count { it == "show" }
        notes.posted[1].click()
        assertEquals(shows + 1, door.did.count { it == "show" })
        host.onScreen(true)   // as the window tells it, once shown
        eventually("put away") { notes.posted[1].id in notes.withdrawn }
    }

    @Test(timeout = 120_000) fun whileTheWindowIsInUseThereIsNoneAndNotifySendHasTheButton() {
        host.onScreen(true)
        told()
        eventually("in the window") { host.app.home.alerts.banner.value?.notification?.moreTime != null }
        never("raised too") { notes.posted.isNotEmpty() }
        s.script("notify-send", "echo button")
        val n = NotifySend(s.programs(SystemKind.Linux), null)
        val pressed = CopyOnWriteArrayList<String>()
        n.post("e", "Nebrio", "text", { pressed += "open" }, "15 more minutes") { pressed += "more" }
        eventually("pressed") { pressed == listOf("more") }
        assertTrue(s.calls("notify-send").single().contains("--action=button=15 more minutes --wait"))
    }
}
