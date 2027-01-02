package nebrio.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import nebrio.home.HomeDispatcher
import nebrio.home.WordsAlerts
import nebrio.manage.Downloads
import nebrio.manage.SettingWords
import nebrio.manage.WordsFiles
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsUpkeep
import nebrio.manage.testing.Bed
import nebrio.model.connection.KeychainTrouble
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.files.Download
import nebrio.platform.InMemoryDevice
import nebrio.platform.InMemoryNotifications
import nebrio.platform.KeychainLockedException
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.eventually
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/**
 * What takes the whole [App] to see. A pairing finishes itself when the phone is unlocked. The desktop keeps to its
 * settings for the window's cross, the connection and the computer's start. Saving that needs the person holds no
 * thread meanwhile, and closing doesn't wait for it long.
 */
class LockedStoreTest : Base() {

    private fun app(w: World, scope: CoroutineScope = w.scope) =
        App(w.parts.platform, scope, AppConfig(timings = w.timings, random = Random(8))).also { a -> AutoCloseable { a.close() }.closing() }

    @Test fun `a phone's pairing kept back by its locked store goes on by itself when the phone is unlocked`() {
        val w = World().closing()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = s.gate().closing(); s.reportedAddresses = listOf(g.address)
        val app = app(w).start()
        w.device.lockedFlow.value = true
        w.keys.failing = KeychainLockedException()
        app.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually("failed") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Failed }
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Locked), (app.connections.pairing.attempt.value!!.stage as PairingAttempt.Stage.Failed).failure)
        w.keys.failing = null
        w.device.lockedFlow.value = false
        eventually("paired by itself") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        eventually("connected") { app.connections.views.value.singleOrNull()?.live == true }
    }

    // ---- the desktop's settings

    private fun desktop(tray: Boolean = true, launcher: Boolean = false): Pair<World, App> {
        val w = World(device = InMemoryDevice(desktop = true).also { it.launcher = launcher }, notifications = InMemoryNotifications(trayAvailable = tray)).closing()
        return w to app(w).start()
    }

    @Test fun `settings draw what closing the window does, and staying connected is worded for a computer`() {
        val (_, app) = desktop()
        val st = app.settings()
        eventually("drawn") { st.picture.value.closing != null }
        assertEquals(WordsAlerts.closingKeepsRunning, st.picture.value.closing)
        assertEquals(SettingWords(WordsManageFrame.prefStayDesktop, WordsManageFrame.prefStayDesktopSub), st.picture.value.stay)
        st.setPrefs(st.picture.value.prefs.copy(holdsLine = false))
        eventually("closing quits") { st.picture.value.closing == WordsAlerts.closingEndsAlerts }
        assertEquals(WordsAlerts.closingEndsAlerts, app.home.alerts.desktopNote)

        val (_, noTray) = desktop(tray = false)
        val nt = noTray.settings()
        eventually("drawn") { nt.picture.value.closing != null }
        assertEquals(nebrio.window.WordsWindow.noTray, nt.picture.value.closing)
        assertNull("no tray: nothing to stay in", nt.picture.value.stay)
    }

    @Test fun `a phone keeps its own words and has no note about a window`() {
        val w = World().closing()
        val st = app(w).start().settings()
        assertNull(st.picture.value.closing)
        assertEquals(SettingWords(WordsManageFrame.prefStay, WordsManageFrame.prefStaySub), st.picture.value.stay)
        assertNull(st.picture.value.startWithComputer)
        assertFalse(st.startWithComputer(true))
    }

    @Test fun `starting with the computer is a choice in settings where the platform can do it`() {
        val (_, without) = desktop(launcher = false)
        assertNull(without.settings().picture.value.startWithComputer)

        val (w, app) = desktop(launcher = true)
        val st = app.settings()
        eventually("offered") { st.picture.value.startWithComputer != null }
        val c = st.picture.value.startWithComputer!!
        assertFalse(c.on)
        assertEquals(WordsAlerts.startWithComputer, c.label)
        assertEquals(WordsUpkeep.startWithComputerSub, c.sub)
        assertTrue(st.startWithComputer(true))
        assertTrue(w.device.starts)
        eventually("on") { st.picture.value.startWithComputer?.on == true }
        assertNull(st.picture.value.startWithComputer!!.note)
        w.device.launcherTakes = false
        assertFalse(st.startWithComputer(false))
        eventually("said") { st.picture.value.startWithComputer?.note == WordsUpkeep.startWithComputerDidntTake }
        assertTrue("as the system has it", st.picture.value.startWithComputer!!.on)
    }

    // ---- saving waits for the person without holding a thread

    @Test fun `a finished download waits for the person to save it, and says so when nothing took it`() {
        val b = Bed().closing()
        val bytes = ByteArray(40_000) { (it % 97).toByte() }
        b.s.files["/home/priya/code/report.pdf"] = bytes
        val person = kotlinx.coroutines.CompletableDeferred<Boolean>()
        b.p.outside.person = person
        val st = b.m.downloads.start(b.key, "/home/priya/code/report.pdf", Download.Purpose.Save, bytes.size.toLong(), "application/pdf") as Downloads.Started.Going
        eventually("asking the person where") { b.p.outside.waiting.get() == 1 }
        assertTrue("nothing handed yet", b.p.outside.handed.isEmpty())
        // Handing it again meanwhile doesn't ask twice.
        b.m.downloads.handAgain(st.id)
        assertEquals(1, b.p.outside.waiting.get())
        person.complete(false)
        eventually("said nothing took it") { b.m.downloads.all.value.single().note == WordsFiles.nothingTookIt() }
        assertEquals(Download.State.Done, b.m.downloads.all.value.single().download.state)
        assertEquals(0, b.p.outside.waiting.get())
    }

    // ---- closing returns soon

    @Test fun `closing the app returns at once, even while the connections can't run, and keeps what must last`() {
        val w = World().closing()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = s.gate().closing(); s.reportedAddresses = listOf(g.address)
        val d = HomeDispatcher()
        val scope = CoroutineScope(SupervisorJob() + d)
        try {
            val app = App(w.parts.platform, scope, AppConfig(timings = w.timings, random = Random(8))).start()
            app.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
            eventually("paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
            eventually("connected") { app.connections.views.value.singleOrNull()?.live == true }
            val live = s.awaitLive()
            // Nothing of the app's own can run now: the window's thread asks it to close.
            d.hold()
            val began = System.nanoTime()
            app.close()
            val took = (System.nanoTime() - began) / 1_000_000
            assertTrue("close took $took ms", took < 3_000)
            // What must be finished is: the server was told, and the pairing is on disk.
            eventually("the server's connection closed") { !live.open }
            assertNotNull(w.files.read("servers.json"))
        } finally { d.release(); scope.cancel() }
    }

    @Test fun `closing and waiting suspends until the connections are closed`() {
        val w = World().closing()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = s.gate().closing(); s.reportedAddresses = listOf(g.address)
        val app = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(8))).start()
        app.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually("connected") { app.connections.views.value.singleOrNull()?.live == true }
        runBlocking { app.closeAndWait() }
        assertTrue(app.connections.views.value.none { it.live })
        eventually("the server's connection closed") { s.openLives().isEmpty() }
    }
}
