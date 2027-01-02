package nebrio.home

import nebrio.model.connection.KeychainTrouble
import nebrio.model.connection.Reachability
import nebrio.platform.KeychainException
import nebrio.platform.KeychainLockedException
import nebrio.talk.LocalFileRef
import nebrio.testing.Base
import nebrio.testing.FakeServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Home's and pairing's side of a device that says no (a keychain, a full disk), the note about closing
 * the window, the desktop's own words in the core, and a pasted or dropped picture that is a picture.
 */
class DeviceSideTest : Base() {
    private fun Kit.showing() = app.welcome.picture.value.showing

    @Test fun `a phone's pairing that couldn't be kept says what happened and what to do, with Try again`() {
        val k = Kit().closing()
        val s = FakeServer(name = "attic-box", now = k.w.clock::now).also { k.servers += it }
        val g = s.gate(); s.reportedAddresses = listOf(g.address)
        k.w.keys.failing = KeychainLockedException()
        k.app.welcome.type(s.link(listOf(g.address))); k.app.welcome.submit()
        k.eventually("failed") { k.showing() is WelcomePicture.Showing.Failed }
        val f = k.showing() as WelcomePicture.Showing.Failed
        assertEquals(WordsPairing.keychainHeadline("attic-box", false), f.headline)
        assertEquals(WordsHome.keychain(KeychainTrouble.Locked, true, false), f.next)
        assertTrue(f.next.contains("phone"))
        assertEquals(WordsPairing.tryAgain, f.retry)
        k.w.keys.failing = null
        assertTrue(k.app.welcome.retry())
        k.eventually("paired") { k.showing() is WelcomePicture.Showing.Paired }
    }

    @Test fun `a desktop's server whose keychain refuses says so on its card, with try again`() {
        val first = Kit(desktop = true).closing()
        val p = first.pair(sessions = listOf("docs"))
        first.w.keys.failing = KeychainException(KeychainTrouble.Refused)
        val w2 = first.w.restart().closing()
        val k = Kit(desktop = true, world = w2).closing()
        k.eventually("waiting") { k.app.home.picture.value.notices.any { it.title == WordsHome.keychainTitle("attic-box") } }
        val n = k.app.home.picture.value.notices.first { it.title == WordsHome.keychainTitle("attic-box") }
        assertEquals(listOf(WordsHome.keychain(KeychainTrouble.Refused, false, true)), n.lines)
        assertTrue(n.actions.any { it.does == NoticeAction.Does.TryKeychain })
        w2.keys.failing = null
        k.app.home.act(n, n.actions.first { it.does == NoticeAction.Does.TryKeychain })
        k.eventually("connected") { w2.view(p.key).live }
    }

    @Test fun `a phone's server waiting for its secure storage is worded for a phone`() {
        val first = Kit().closing()
        first.pair(sessions = listOf("docs"))
        first.w.keys.locked = true
        val w2 = first.w.restart().closing()
        val k = Kit(world = w2).closing()
        k.eventually("waiting") { k.app.home.picture.value.notices.any { it.title == WordsHome.keychainTitle("attic-box", false) } }
        val n = k.app.home.picture.value.notices.first { it.title == WordsHome.keychainTitle("attic-box", false) }
        assertEquals(listOf(WordsHome.keychain(KeychainTrouble.Locked, false, false)), n.lines)
        assertEquals(Reachability.WaitingForKeychain, w2.reach(w2.connections.views.value.single().record.key))
    }

    @Test fun `on a full disk a choice holds while the app runs, and is written once there is room`() {
        val files = nebrio.platform.InMemoryFileStore().apply { full = true }
        val clock = nebrio.platform.VirtualClock()
        val store = HomeStore(files, clock)
        store.update { it.copy(notificationsAsked = true) }
        assertTrue(store.value.notificationsAsked)
        store.update { it.copy(prefs = it.prefs.copy(updates = false)) }
        files.full = false
        store.update { it }
        val again = HomeStore(files, clock).value
        assertTrue(again.notificationsAsked)
        assertEquals(false, again.prefs.updates)
    }

    @Test fun `the note about closing the window follows what closing does`() {
        val k = Kit(desktop = true).closing()
        assertEquals(WordsAlerts.closingKeepsRunning, k.app.alerts.desktopNote)
        k.app.choices.set(k.app.choices.prefs.value.copy(holdsLine = false))
        k.eventually("closing quits") { k.app.alerts.desktopNote == WordsAlerts.closingEndsAlerts }
        val noTray = Kit(desktop = true, tray = false).closing()
        assertEquals(nebrio.window.WordsWindow.noTray, noTray.app.alerts.desktopNote)
        assertEquals(null, Kit().closing().app.alerts.desktopNote)
    }

    @Test fun `the desktop's own words are the core's, once`() {
        assertEquals("Open Nebrio", WordsAlerts.trayPressed)
        assertEquals("Quit Nebrio", WordsAlerts.trayQuit)
        assertEquals("Close window", WordsAlerts.trayCloseWindow)
        assertEquals("Start Nebrio when this computer starts", WordsAlerts.startWithComputer)
        assertEquals("Nebrio", WordsPairing.title)
        assertEquals("Nebrio is in the tray now and still notifies you. To quit, use the menu there.", WordsAlerts.stillRunning)
        // The five keychain troubles, for keeping and for reading, on a computer and on a phone: each says something of its own.
        for (desktop in listOf(true, false)) for (keeping in listOf(true, false)) {
            val all = KeychainTrouble.entries.map { WordsHome.keychain(it, keeping, desktop) }
            assertEquals(all.toString(), KeychainTrouble.entries.size, all.distinct().size)
        }
        assertEquals(WordsHome.keychainNext, WordsHome.keychain(KeychainTrouble.Locked, false, true))
    }

    @Test fun `a picture pasted or dropped is a picture, a shared one and other files stay files`() {
        val k = Kit(desktop = true).closing()
        val p = k.pair(sessions = listOf("docs"))
        fun f(name: String, type: String, how: SharedFile.How) = SharedFile("content://clip/$name", name, type, "com.clip", "com.clip", how)
        k.app.arrivals.share(null, listOf(
            f("Screenshot.png", "image/png", SharedFile.How.Pasted),
            f("holiday.jpg", "image/jpeg", SharedFile.How.Dropped),
            f("diagram.png", "image/png", SharedFile.How.Dropped),
            f("notes.txt", "text/plain", SharedFile.How.Dropped),
            f("cat.jpg", "image/jpeg", SharedFile.How.Shared),
        ))
        k.eventually("sheet") { k.app.arrivals.sharing.value != null }
        k.app.arrivals.shareServer(p.key)
        k.eventually("projects") { k.app.arrivals.sharing.value?.projects?.isNotEmpty() == true }
        k.app.arrivals.shareToNew(k.app.arrivals.sharing.value!!.projects.first())
        val kinds = k.newSessions.begun.single().files.map { it.name to it.kind }
        assertEquals(listOf(
            "Screenshot.png" to LocalFileRef.Kind.Pasted,
            "holiday.jpg" to LocalFileRef.Kind.Photo,
            "diagram.png" to LocalFileRef.Kind.Screenshot,
            "notes.txt" to LocalFileRef.Kind.File,
            "cat.jpg" to LocalFileRef.Kind.File,
        ), kinds)
    }
}
