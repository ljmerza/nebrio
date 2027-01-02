package nebrio.desktop

import nebrio.window.WordsDesktop
import androidx.compose.foundation.layout.fillMaxSize
import nebrio.desktop.uitest.OneThreadScene
import nebrio.home.WordsAlerts
import nebrio.home.WordsArrivals
import nebrio.model.common.ServerKey
import nebrio.home.NoticeCard
import nebrio.model.connection.KeychainTrouble
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.Reachability
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.testing.FakeServer
import nebrio.testing.LoopbackResolver
import nebrio.testing.eventually
import nebrio.testing.never
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.UncheckedIOException
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermission
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The desktop app over the real [nebrio.app.App] and the made-up server, the keychain a stand-in `secret-tool` that
 * also refuses, has no daemon and hangs.
 */
class DesktopHostTest {
    private val s = Substitutes().apply { secretTool() }
    private val server = FakeServer(name = "attic-box")
    private val gate = server.gate().also { server.reportedAddresses = listOf(it.address) }
    private val folder = File(s.root, "data").toPath()
    private val hosts = CopyOnWriteArrayList<DesktopHost>()

    class Door : WindowDoor {
        val did = CopyOnWriteArrayList<String>()
        @Volatile var title = ""
        override fun show() { did += "show" }
        override fun hide() { did += "hide" }
        override fun title(text: String) { title = text }
    }

    class Notes : Notifier {
        val posted = CopyOnWriteArrayList<Triple<String, String, () -> Unit>>()
        val withdrawn = CopyOnWriteArrayList<String>()
        override fun post(id: String, title: String, text: String, click: () -> Unit) { posted += Triple(id, text, click) }
        override fun withdraw(id: String) { withdrawn += id }
    }

    private fun host(tray: Boolean = true, door: Door = Door(), notes: Notifier? = Notes(), quits: MutableList<String> = mutableListOf(), timeout: Long = 5_000, older: String? = null): DesktopHost {
        val programs = s.programs(SystemKind.Linux, timeout)
        val folders = AppFolders(folder).prepare(SystemKind.Linux, programs)
        val parts = DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, timeout), tray, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "test-desk"), older = { older })
        return DesktopHost(parts, door, if (tray) notes else null, quitAll = { quits += "quit" }).also { hosts += it }
    }

    private fun DesktopHost.pair(): ServerKey {
        app.home.welcome.type(server.link(listOf(gate.address)))
        app.home.welcome.submit()
        eventually("paired") { app.connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        val st = app.connections.pairing.attempt.value!!.stage
        assertTrue("pairing: $st", st is PairingAttempt.Stage.Paired)
        app.home.welcome.close()
        return (st as PairingAttempt.Stage.Paired).server
    }

    private fun DesktopHost.reach(k: ServerKey) = app.connections.view(k)?.value?.reachability
    private fun DesktopHost.note() = app.home.notes.now.value?.words

    private val seen = mutableSetOf<Path>()

    /**
     * Every file under [dir] with what is in it. The app goes on writing meanwhile, each file written beside and moved over
     * the old one: when one goes away under the reading, all is read again, so nothing that moved is missed.
     */
    private fun onDisk(dir: Path): Map<Path, String> {
        repeat(200) {
            try {
                // A folder read while a file in it is put in another's place may not list it at all: looked at three times, and what
                // was seen before is asked for by its path, which always finds it.
                val names = (1..3).flatMap { Files.walk(dir).use { w -> w.filter { Files.isRegularFile(it) }.toList() } }.toSet() + seen.filter { it.startsWith(dir) && Files.exists(it) }
                seen += names
                return names.associateWith { String(Files.readAllBytes(it), Charsets.ISO_8859_1) }
            } catch (_: NoSuchFileException) { } catch (e: UncheckedIOException) { if (e.cause !is NoSuchFileException) throw e }
            Thread.sleep(5)
        }
        throw AssertionError("$dir never held still")
    }

    @Test(timeout = 120_000) fun theFolderIsReadWholeWhileTheAppWritesInIt() {
        val dir = File(s.root, "busy").toPath()
        val store = nebrio.platform.DirectoryFileStore(dir)
        store.write("home.json", "first".toByteArray())
        val going = AtomicBoolean(true)
        val app = kotlin.concurrent.thread { while (going.get()) { store.write("home.json", "nb1.x".toByteArray()); Thread.sleep(2) } }
        try {
            // In its own place, not only in the file written beside it that is about to be moved there.
            eventually("written over") { onDisk(dir).any { (p, t) -> p.fileName.toString() == "home.json" && t == "nb1.x" } }
            repeat(30) { assertTrue(onDisk(dir).entries.any { (p, t) -> p.fileName.toString() == "home.json" && t == "nb1.x" }) }
        } finally { going.set(false); app.join() }
    }

    @After fun end() {
        hosts.forEach { it.quit() }
        server.close(); gate.close()
        // A keychain call just begun is stopped with the app, but takes a moment to be gone on a busy computer.
        eventually("no program left running", 5) { hosts.sumOf { it.parts.programs.runningCount() } == 0 }
        s.close()
    }

    @Test(timeout = 120_000) fun aFullDiskIsSaidInWordsAndOnceForManyWrites() {
        val h = host().start()
        eventually("nothing said yet") { h.note() == null }
        h.parts.onFull()
        eventually("said") { h.note() == nebrio.home.WordsHome.diskFull(desktop = true) }
        h.app.home.notes.dismiss()
        eventually("gone") { h.note() == null }
        h.parts.onFull()
        never("said again for the next write") { h.note() != null }
    }

    @Test(timeout = 120_000) fun pairsKeepsTheKeyInTheKeychainAndConnectsAgainAfterARestart() {
        val door = Door()
        val h = host(door = door).start()
        eventually("title") { door.title == WordsAlerts.windowTitle(0, null) }
        assertEquals(listOf("show"), door.did)
        val k = h.pair()
        eventually("live") { h.app.connections.view(k)?.value?.live == true }

        // The key went to the keychain on stdin, never as an argument; nothing of them is on disk.
        val stored = s.calls("secret-tool").filter { it.startsWith("store") }
        assertEquals("one key, and nothing else", 1, stored.size); assertTrue("key:" in stored.single())
        assertFalse(s.allArguments().contains("nb1."))
        assertTrue(onDisk(folder).values.none { it.contains("nb1.") })
        assertTrue(Files.exists(folder.resolve("files/servers.json")))
        assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE), Files.getPosixFilePermissions(folder.resolve("files")))
        assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE), Files.getPosixFilePermissions(folder.resolve("files/servers.json")))

        h.quit()
        // Opened again: the pairing comes back from the keychain and connects.
        val again = host().start()
        eventually("live again") { again.app.connections.view(k)?.value?.live == true }
    }

    @Test(timeout = 120_000) fun aLockedKeychainWaitsAndIsTriedAgainWhenTheWindowComesBack() {
        val h = host().start()
        val k = h.pair()
        eventually("live") { h.app.connections.view(k)?.value?.live == true }
        h.quit()

        s.mode("secret-tool", "locked")
        val again = host().start()
        eventually("waiting for the keychain") { again.reach(k) == Reachability.WaitingForKeychain }
        // The core says why (its keychain card on Home), not the desktop.
        eventually("why") { again.app.connections.view(k)?.value?.keychain == KeychainTrouble.Locked }
        eventually("Home's card") { again.app.home.home.picture.value.notices.any { it.kind == NoticeCard.Kind.Keychain } }
        assertEquals("the desktop says nothing of its own", null, again.note())
        assertTrue("no plain file instead", onDisk(folder).keys.none { it.fileName.toString() == "keys.json" && "nb1." in onDisk(folder).getValue(it) })

        s.mode("secret-tool", "ok")
        again.onScreen(true)
        eventually("live once unlocked") { again.app.connections.view(k)?.value?.live == true }
    }

    @Test(timeout = 120_000) fun aLockedKeychainWhilePairingGoesOnByItselfOnceItOpens() {
        s.mode("secret-tool", "locked")
        val h = host().start()
        h.app.home.welcome.type(server.link(listOf(gate.address)))
        h.app.home.welcome.submit()
        eventually("held, not ended") { failure(h) == PairingFailure.Keychain(KeychainTrouble.Locked) }
        eventually("the core words it, with Try again") { h.app.home.welcome.picture.value.showing.toString().let { it.contains("Unlock the keychain") && it.contains(nebrio.home.WordsPairing.tryAgain) } }

        s.mode("secret-tool", "ok")
        h.onScreen(true)   // the window comes back: the core's "app opened" tries the held pairing again
        eventually("paired with the same link") { h.app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
    }

    private fun failure(h: DesktopHost) = (h.app.connections.pairing.attempt.value?.stage as? PairingAttempt.Stage.Failed)?.failure

    @Test(timeout = 120_000) fun withoutAKeychainThePairingIsKeptInAFileOfTheOwnersAloneAndItIsSaidUntilRead() {
        s.mode("secret-tool", "nodaemon")
        val h = host().start()
        h.onScreen(true)
        val k = h.pair()
        eventually("live") { h.app.connections.view(k)?.value?.live == true }
        val held = onDisk(folder).filterValues { "nb1." in it }.keys
        assertEquals(setOf(folder.resolve("keys/keys.json")), held)
        assertEquals(setOf(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE), Files.getPosixFilePermissions(held.single()))
        h.app.home.notes.dismiss(); h.onScreen(true)
        eventually("said") { h.note() == WordsDesktop.keysInFile }
        h.quit()

        val again = host().start()
        eventually("live again") { again.app.connections.view(k)?.value?.live == true }
        again.app.home.notes.dismiss(); again.onScreen(true)
        eventually("said again, since nobody pressed OK") { again.note() == WordsDesktop.keysInFile }
        again.app.home.notes.act()
        again.onScreen(true)
        never("said after it was read") { again.note() == WordsDesktop.keysInFile }
    }

    @Test(timeout = 120_000) fun aHungKeychainIsStoppedAndSaid() {
        s.mode("secret-tool", "hang")
        val h = host(timeout = 1_500).start()
        h.app.home.welcome.type(server.link(listOf(gate.address)))
        h.app.home.welcome.submit()
        eventually("failed as hung", 30) { failure(h) == PairingFailure.Keychain(KeychainTrouble.Silent) }
        eventually("nothing left running") { h.parts.programs.runningCount() == 0 }
    }

    @Test(timeout = 120_000) fun closingTheWindowStaysInTheTrayOnlyWhenThereIsOneAndThePersonStaysConnected() {
        val door = Door(); val notes = Notes(); val quits = mutableListOf<String>()
        val h = host(door = door, notes = notes, quits = quits).start()
        h.onScreen(true)
        assertTrue(h.closeWindow())
        assertTrue("hide" in door.did)
        assertFalse(h.parts.device.onScreen.value)
        assertEquals(listOf(WordsAlerts.stillRunning), notes.posted.map { it.second })
        h.showWindow(); assertTrue(h.closeWindow())
        assertEquals("told a single time", 1, notes.posted.size)
        assertTrue(quits.isEmpty())

        // Not staying connected: closing quits.
        h.app.home.choices.set(h.app.home.choices.prefs.value.copy(holdsLine = false))
        eventually("taken") { !h.app.home.choices.prefs.value.holdsLine }
        assertFalse(h.closeWindow())
        assertEquals(listOf("quit"), quits)
    }

    @Test(timeout = 120_000) fun withoutATrayClosingQuitsAndSettingsSaySo() {
        val quits = mutableListOf<String>()
        val door = Door()
        val h = host(tray = false, door = door, quits = quits).start(hidden = true)
        assertEquals("shown even when started hidden: there is nowhere else", listOf("show"), door.did)
        // Said where the person looks for it, by the core: Settings' note on closing; no "stay" switch.
        val settings = h.app.settings()
        eventually("said") { settings.picture.value.closing == nebrio.window.WordsWindow.noTray }
        assertEquals(null, settings.picture.value.stay)
        assertFalse(h.closeWindow())
        assertEquals(listOf("quit"), quits)
        assertEquals(0, h.parts.programs.runningCount())
    }

    @Test(timeout = 120_000) fun startedHiddenWithATrayStaysHidden() {
        val door = Door()
        host(door = door).start(hidden = true)
        never("shown") { "show" in door.did }
    }

    @Test(timeout = 60_000) fun anotherStartsLinkAsksBeforePairing() {
        val door = Door()
        val h = host(door = door).start()
        door.did.clear()
        h.heard(SingleInstance.Ask.Link(server.link(listOf(gate.address)).toByteArray()))
        assertEquals(listOf("show"), door.did)
        eventually("asked first") { h.app.connections.pairing.question.value != null }
        assertTrue(h.app.connections.views.value.isEmpty())
        h.heard(SingleInstance.Ask.Show)
        assertEquals(listOf("show", "show"), door.did)
    }

    @Test(timeout = 120_000) fun filesDroppedOnTheFormAreAttachedElsewhereItIsSaidAndTheAppsOwnNeverAre() {
        val h = host().start()
        val drops = nebrio.screens.Drops()
        val a = File(s.root, "plan.txt").toPath().also { Files.writeString(it, "a plan") }
        h.dropped(drops, 10f, 10f, listOf(a))
        eventually("said where they can go") { h.note() == nebrio.window.WordsWindow.dropCannot }
        val own = h.parts.folders.root.resolve("servers.json").also { Files.createDirectories(it.parent); if (!Files.exists(it)) Files.writeString(it, "{}") }
        h.dropped(drops, 10f, 10f, listOf(own))
        eventually("refused") { h.note() == WordsArrivals.refused(1) }
    }

    @Test(timeout = 120_000) fun withoutATrayTheWindowSaysItOnce() {
        val h = host(tray = false).start()
        eventually("said") { h.app.window.picture.value.noTray == nebrio.window.WordsWindow.noTray }
        h.app.window.noTrayRead()
        h.app.window.tray(false)
        assertEquals(null, h.app.window.picture.value.noTray)
    }

    @Test(timeout = 120_000) fun filesFromOutsideGoToTheShareSheetButTheAppsOwnAreRefused() {
        val h = host().start()
        val mine = folder.resolve("files/servers-copy.json").also { Files.writeString(it, "{}") }
        h.incoming(Incoming.Share(null, listOf(nebrio.home.SharedFile(mine.toUri().toString(), "x.json", "application/json", Arrivals.OfferedBy, null))))
        eventually("refused") { h.note() == WordsArrivals.refused(1) }

        val k = h.pair()
        eventually("live") { h.app.connections.view(k)?.value?.live == true }
        val theirs = File(s.root, "notes.txt").apply { writeText("hello") }
        h.incoming(Incoming.Share(null, listOf(nebrio.home.SharedFile(theirs.toPath().toUri().toString(), "notes.txt", "text/plain", Arrivals.OfferedBy, null))))
        eventually("share sheet") { h.app.home.arrivals.sharing.value != null }
    }

    @Test(timeout = 60_000) fun anOlderDesktopAppIsToldOfUntilReadAndThenNoMore() {
        val words = "The older one is there."
        val h = host(older = words).start()
        never("said to nobody") { h.note() == words }
        h.onScreen(true)
        eventually("said") { h.note() == words }
        h.app.home.notes.act()
        h.quit()
        val again = host(older = words).start()
        again.onScreen(true)
        never("said twice") { again.note() == words }
    }

    @Test(timeout = 120_000) fun `CS-35 NS-14 the alert says who waits, never what would run, and has no button that answers`() {
        val buttons = CopyOnWriteArrayList<String>(); val posted = CopyOnWriteArrayList<String>()
        val notes = object : Notifier {
            override fun post(id: String, title: String, text: String, click: () -> Unit) { posted += text }
            override fun post(id: String, title: String, text: String, click: () -> Unit, button: String, press: () -> Unit) { posted += text; buttons += button }
        }
        val h = host(notes = notes).start(hidden = true)
        val k = h.pair()
        eventually("raised") { posted.isNotEmpty() }
        val asks = h.app.connections.view(k)!!.value.picture!!.sessions
        assertTrue("there are sessions", asks.isNotEmpty())
        val commands = Regex("\"(?:command|short)\"\\s*:\\s*\"([^\"]{4,})\"").findAll(nebrio.model.wire.Json.write(server.snapshot("d"))).map { it.groupValues[1] }.toSet()
        assertTrue("there is something that would run", commands.isNotEmpty())
        for (text in posted) for (c in commands) assertFalse("$text shows $c", c in text)
        assertEquals("no button on an ask", emptyList<String>(), buttons.toList())
    }

    @Test(timeout = 60_000) fun `TS-31 this computer asks its owner in words, and Enter alone says nothing`() {
        val h = host().start()
        assertEquals(nebrio.model.device.OwnerAskedBy.Words, h.app.owner.how)
        val said = java.util.concurrent.LinkedBlockingQueue<Boolean>()
        kotlin.concurrent.thread { said += kotlinx.coroutines.runBlocking { h.app.owner.sure("Title", "What happens", "Continue") } }
        eventually("asked in words") { h.app.owner.question.value?.says == "What happens" }
        h.app.owner.yes(byEnter = true)
        never("taken from Enter") { said.isNotEmpty() }
        h.app.owner.no()
        assertEquals(false, said.poll(10, java.util.concurrent.TimeUnit.SECONDS))
    }

    @Test(timeout = 60_000) fun `TS-96 the first page says whose program this is not, and nothing here is named after the makers`() {
        val h = host().start()
        eventually("said") { (h.app.home.welcome.picture.value.showing as? nebrio.home.WelcomePicture.Showing.PasteBox)?.notTheirs == nebrio.manage.WordsAgentAccounts.notTheirs }
        val names = listOf(DesktopName, SystemFolders.AgentLabel, Keychain.Service) + SystemPlaces.desktopEntry("/x", "", true)
        assertTrue(names.none { n -> listOf("claude", "codex", "anthropic", "openai").any { it in n.lowercase() } })
    }

    @Test(timeout = 120_000) fun trayAlertsFollowTheCoreAndAPressOpensWhatItIsAbout() {
        val notes = Notes()
        val door = Door()
        val h = host(notes = notes, door = door)
        val alerts = h.alerts!!
        val a = nebrio.home.DesktopAlert("d|s1|k", ServerKey("k"), null, "attic-box: a session asks you", "arr-1")
        alerts.show(listOf(a))
        alerts.show(listOf(a))
        assertEquals("raised once", 1, notes.posted.size)
        notes.posted.single().third()
        assertEquals(listOf("show"), door.did)
        alerts.show(emptyList())
        assertEquals(listOf("d|s1|k"), notes.withdrawn)
        alerts.show(listOf(a))
        assertEquals("raised again when it comes back", 2, notes.posted.size)
    }

    /** The terminal drawn by the desktop over the real app's own channel to the made-up server's terminal. */
    @OptIn(androidx.compose.ui.InternalComposeUiApi::class)
    @Test(timeout = 120_000) fun theTerminalIsDrawnAndTypedIntoOverTheConnection() {
        val h = host().start()
        val k = h.pair()
        eventually("live") { h.app.connections.view(k)?.value?.live == true }
        val sc = h.app.session(k, nebrio.model.common.SessionId("6b1f0e2a-choirbook"))
        eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.terminal.open()
        val ft = server.awaitTerminal()
        eventually("screen") { sc.terminal.picture.value is nebrio.talk.TerminalPicture.Open }
        val clip = TerminalSurfaceTest.Clip()
        val sight = nebrio.screens.TermSight(nebrio.screens.apps.TerminalWire.of(sc.terminal))
        val window = OneThreadScene(480, 200) {
            nebrio.screens.parts.ScreensTheme(platform = atlas.desktop.desktopPlatform(), pointing = atlas.Pointing.Pointer) {
                atlas.AtlasRoot { TerminalSurface(sight, androidx.compose.ui.Modifier.fillMaxSize(), clip, SystemKind.Linux) }
            }
        }
        val scene = window.scene
        try {
            window.frame()
            scene.sendPointerEvent(androidx.compose.ui.input.pointer.PointerEventType.Press, androidx.compose.ui.geometry.Offset(10f, 10f), button = androidx.compose.ui.input.pointer.PointerButton.Primary)
            scene.sendPointerEvent(androidx.compose.ui.input.pointer.PointerEventType.Release, androidx.compose.ui.geometry.Offset(10f, 10f), button = androidx.compose.ui.input.pointer.PointerButton.Primary)
            window.frame()
            never("watching sends no size") { ft.frames.isNotEmpty() }
            val awt = java.awt.event.KeyEvent(object : java.awt.Component() {}, java.awt.event.KeyEvent.KEY_TYPED, 0L, 0, java.awt.event.KeyEvent.VK_UNDEFINED, 'x')
            scene.sendKeyEvent(androidx.compose.ui.input.key.KeyEvent(androidx.compose.ui.input.key.Key.Unknown, androidx.compose.ui.input.key.KeyEventType.Unknown, 'x'.code, nativeEvent = awt))
            eventually("typed, the window's size first") { ft.typed.toList() == listOf("x") }
            val resize = ft.frames.first()
            assertEquals("terminal.resize", resize["type"].let { (it as nebrio.model.wire.JsonString).value })
            assertTrue("the size the surface has: ${ft.cols}x${ft.rows}", ft.cols in 20..100 && ft.rows in 5..20)
            // The computer's screen is drawn in the look's words.
            eventually("drawn") {
                val img = window.frame()
                (0 until 20).sumOf { y -> (0 until img.width).count { x -> val p = img.getRGB(x, y); Math.abs(((p shr 16) and 0xff) - 0xF1) + Math.abs(((p shr 8) and 0xff) - 0xE9) + Math.abs((p and 0xff) - 0xD6) < 40 } } > 20
            }
        } finally { window.close(); sc.terminal.close() }
    }
}

