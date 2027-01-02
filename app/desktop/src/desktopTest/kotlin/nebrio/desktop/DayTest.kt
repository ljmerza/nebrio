package nebrio.desktop

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import nebrio.desktop.uitest.runSkikoComposeUiTest
import androidx.compose.ui.unit.Density
import atlas.Pointing
import atlas.desktop.DesktopMotion
import atlas.desktop.desktopPlatform
import kotlinx.coroutines.cancel
import nebrio.model.device.LastScreen
import nebrio.home.WelcomePicture
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.home.WordsPairing
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.screens.WholeApp
import nebrio.screens.parts.ScreensTheme
import nebrio.screens.talk.BoxTags
import nebrio.screens.talk.StartTags
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.LoopbackResolver
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.a
import nebrio.testing.s
import nebrio.testing.jobj
import nebrio.testing.jstr
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import nebrio.testing.set

/**
 * The desktop app as a person meets it, drawn at a desktop's size with a pointer and pressed, over two made-up
 * servers and the stand-in keychain: started cold, paired by a link a browser hands over, a second computer paired by
 * pasting its link, a day's work (a session begun, a helper's ask answered on its card, a message with a file picked in the
 * system's dialog), the window put away in the tray while a question comes and is answered at the computer, a computer
 * gone and back, the app ended by the system without a word, and started again at the same place with both computers.
 *
 * This draws the same [WholeApp] with the same [DesktopSurroundings] the window holds, without a display, so it runs
 * anywhere; the window's own doings ([WindowDoor], the tray's [Notifier]) are seen through stand-ins. The app's own
 * `main` in its real window is [RealWindowTest]'s, where a display can be had.
 */
@OptIn(ExperimentalTestApi::class)
class DayTest {
    private val s = Substitutes().apply { secretTool() }
    private val attic = FakeServer(name = "attic-box")
    private val vestry = FakeServer(name = "vestry-mac", serverId = "srv-2b8c44")
    private val ga = attic.gate().also { attic.reportedAddresses = listOf(it.address) }
    private val gb = vestry.gate().also { vestry.reportedAddresses = listOf(it.address) }
    private val folder = File(s.root, "data").toPath()
    private val hosts = CopyOnWriteArrayList<DesktopHost>()
    private val notes = File(s.root, "notes.txt").apply { writeText("skip blank lines") }

    @After fun end() {
        hosts.forEach { it.quit() }
        listOf(ga, gb).forEach { runCatching { it.close() } }
        listOf(attic, vestry).forEach { runCatching { it.close() } }
        assertEquals("no program left running", 0, hosts.sumOf { it.parts.programs.runningCount() })
        s.close()
    }

    /**
     * As a real server does, a session started is on the list at once (the made-up server's answer alone names a session it
     * never lists).
     */
    private fun listsWhatItStarts(server: FakeServer) {
        val started = java.util.concurrent.ConcurrentHashMap<String, JsonObject>()
        server.answerOk = { req ->
            val asked = req.s("sessionId")
            if (req.s("type") == "session.lookup" && asked != null && started.containsKey(asked))
                jobj("kind" to jstr("listed"), "session" to started.getValue(asked))
            else server.defaultOk(req).also { ok ->
                val id = ok?.s("sessionId")
                if (req.s("type") == "session.start" && id != null) {
                    val s = session("6b1f0e2a-choirbook").also { it["id"] = jstr(id); it["asks"] = JsonArray(arrayListOf()) }
                    started[id] = s
                    Thread { server.change(jobj("type" to jstr("session_changed"), "session" to s)) }.start()
                }
            }
        }
    }

    /** Both computers begin the day with nothing asked; questions come when the test sends them. */
    private fun calm(snap: JsonObject) { snap.a("sessions").items.forEach { v ->
        val s = v as JsonObject
        s["asks"] = JsonArray(arrayListOf())
        s["queue"] = JsonArray(arrayListOf())
        // One that needs the person, or a message that waits for them, is told in the tray, asked or not.
        if ((s.members["state"] as? JsonObject)?.s("kind") == "asks_you") s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done"))
    } }

    private fun host(door: DesktopHostTest.Door, notes: DesktopHostTest.Notes): DesktopHost {
        val programs = s.programs(SystemKind.Linux)
        val folders = AppFolders(folder).prepare(SystemKind.Linux, programs)
        val parts = DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, 5_000), true, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "test-desk"))
        return DesktopHost(parts, door, notes, quitAll = {}).also { hosts += it }
    }

    private fun ComposeUiTest.waitFor(what: String, millis: Long = 20_000, cond: () -> Boolean) {
        try { waitUntil(timeoutMillis = millis) { runCatching(cond).getOrDefault(false) } } catch (e: Throwable) { throw AssertionError("not $what within $millis ms; ${seen()}", e) }
    }
    /** What there was when a wait failed: the screen's words and what each computer was asked. */
    @Volatile private var seen: () -> String = { "" }
    private fun ComposeUiTest.has(text: String) =
        onAllNodes(hasText(text, substring = true) or hasContentDescription(text, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.tagged(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    /** Presses the last thing saying [words]: what is in front (a sheet is drawn after the screen under it). */
    private fun ComposeUiTest.press(words: String) {
        val all = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)
        val n = all[all.fetchSemanticsNodes().size - 1]
        runCatching { n.performScrollTo() }
        n.performClick()
    }
    private fun ComposeUiTest.ctrl(k: Key) = onNode(hasTestTag("whole-app")).performKeyInput { keyDown(Key.CtrlLeft); pressKey(k); keyUp(Key.CtrlLeft) }

    private fun FakeServer.asked(type: String) = requests.count { it.s("type") == type }
    private fun DesktopHost.live(k: ServerKey) = app.connections.view(k)?.value?.live == true
    private fun DesktopHost.key(name: String) = app.connections.views.value.first { it.name == name }.record.key
    /** A session of the fixtures; with [only], asking that one question alone. */
    private fun session(id: String, only: String? = null) = nebrio.testing.Household.session(id)
        .also { s -> s["queue"] = JsonArray(arrayListOf()) }
        .also { s -> if (only != null) s.a("asks").items.removeIf { (it as JsonObject).s("id") != only } }

    @Test(timeout = 600_000) fun `a day with the desktop app, put away, ended by the system and started again where it was`() {
        listOf(attic, vestry).forEach { it.snapshotEdit = ::calm; listsWhatItStarts(it) }
        val door = DesktopHostTest.Door()
        val tray = DesktopHostTest.Notes()
        var h by mutableStateOf(host(door, tray))
        runSkikoComposeUiTest(Size(1100f, 800f), Density(1f)) {
            seen = {
                val cards = runCatching { h.app.home.home.picture.value.groups.flatMap { g -> g.cards.map { c -> "${c.spoken.take(60)} ask=${c.ask?.let { a -> "allow=${a.allow} refuse=${a.refuse}" }}" } } }.getOrDefault(emptyList())
                "screen ${h.app.screen.value}; sheet ${h.app.talk.sheet.picture.value}; attic ${attic.requests.map { it.s("type") }}; vestry ${vestry.requests.map { it.s("type") }}; tray ${tray.posted.map { it.first }} withdrawn ${tray.withdrawn}; alerts ${h.app.home.alerts.desktop.value}; cards: ${cards.joinToString(" | ").take(1200)}"
            }
            setContent {
                val motion = remember { DesktopMotion(lessMotion = true) }
                val surroundings = remember(h) { DesktopSurroundings(h.parts.clipboard, h.parts.opener, SystemKind.Linux) { listOf(notes.toPath()) } }
                ScreensTheme(platform = remember { desktopPlatform(motion) }, pointing = Pointing.Pointer) { WholeApp(h.app, surroundings) }
            }

            // ---- Started cold: the window shows the welcome, nothing paired.
            h.start()
            h.onScreen(true)
            assertEquals(listOf("show"), door.did)
            waitFor("the welcome") { h.app.home.welcome.picture.value.showing !is WelcomePicture.Showing.Nothing }

            // ---- Paired by a link a browser hands over (another start of the app): asked first, then Pair pressed.
            h.heard(SingleInstance.Ask.Link(attic.link(listOf(ga.address)).toByteArray()))
            waitFor("asked", 20_000) { (h.app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Question)?.canAgree == true && has(WordsPairing.questionTitle) }
            press(WordsPairing.agree)
            waitFor("paired", 30_000) { h.app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
            h.app.home.welcome.close()
            val ka = h.key("attic-box")
            // The second computer by its link pasted on the pairing screen.
            h.app.home.welcome.type(vestry.link(listOf(gb.address)))
            h.app.home.welcome.submit()
            waitFor("second paired", 30_000) { h.app.connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired && it.server != ka } }
            h.app.home.welcome.close()
            val kb = h.key("vestry-mac")
            waitFor("both live", 30_000) { h.live(ka) && h.live(kb) }
            h.app.home.servers.choose(ka)
            waitFor("Home with attic-box's sessions", 20_000) { tagged("home-list") && h.app.home.home.picture.value.groups.isNotEmpty() }

            // ---- A session begun: Ctrl+N, a task, a recent folder, Start.
            ctrl(Key.N)
            waitFor("the new session's sheet") { h.app.talk.sheet.picture.value != null && tagged(StartTags.task) }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(StartTags.task)), useUnmergedTree = true).performTextInput("Make the importer skip empty lines")
            if (h.app.talk.sheet.picture.value?.folder == null) {
                onNode(hasTestTag(StartTags.folder)).performClick()
                waitFor("folders") { h.app.talk.sheet.picture.value?.folders.orEmpty().isNotEmpty() }
                press(h.app.talk.sheet.picture.value!!.folders.first().name)
            }
            waitFor("can start", 20_000) { h.app.talk.sheet.picture.value?.start?.can == true }
            waitForIdle()
            onNode(hasTestTag(StartTags.start), useUnmergedTree = true).also { runCatching { it.performScrollTo() } }.performClick()
            // The sheet offers the computer last used (vestry-mac, paired last); either is the person's day.
            waitFor("started") { attic.asked("session.start") + vestry.asked("session.start") == 1 }
            // The new session opens by itself once its server says it began; then back to Home.
            waitFor("at the new session") { (h.app.screen.value as? LastScreen.Screen.Session)?.sessionId?.value == "f1e2d3c4-new" && tagged("session:f1e2d3c4-new") }

            // ---- A question comes on attic-box and is answered on its card on Home.
            h.app.home.nav.open(LastScreen.Screen.Home)
            attic.change(jobj("type" to jstr("session_changed"), "session" to session("6b1f0e2a-choirbook", only = "ask-2")))
            waitFor("the question on its card") { h.app.home.home.picture.value.groups.flatMap { it.cards }.any { it.ask?.refuse != null } }
            val asking = h.app.home.home.picture.value.groups.flatMap { it.cards }.first { it.ask?.refuse != null }
            waitFor("its card") { runCatching { onNode(hasTestTag("home-list")).performScrollToNode(hasContentDescription(asking.spoken.split(", ").take(2).joinToString(", "), substring = true)) }.isSuccess }
            val answer = asking.ask!!.allow ?: asking.ask!!.refuse!!
            onAllNodes(hasText(answer), useUnmergedTree = true)[0].performClick()
            waitFor("answered") { attic.asked("ask.answer") == 1 }

            // ---- A message with a file chosen in the system's dialog.
            val choirbook = SessionId("6b1f0e2a-choirbook")
            h.app.home.nav.open(LastScreen.Screen.Session(ka, choirbook))
            waitFor("the session") { tagged("session:" + choirbook.value) }
            press(WordsTalkFrame.more)
            waitFor("attach sheet") { has(WordsTalkFrame.files) }
            press(WordsTalkFrame.files)
            waitFor("attached") { has("notes.txt") }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(BoxTags.field)), useUnmergedTree = true).performTextInput("Here are my notes")
            onNode(hasTestTag(BoxTags.send)).performClick()
            waitFor("sent with its file", 30_000) { attic.requests.any { it.s("type") == "message.send" && it.a("attachments").items.size == 1 } }

            // ---- Put away: the window closed goes to the tray; the app stays connected and says so once.
            assertTrue(h.closeWindow())
            // (Shown at the start, and brought forward again when the browser handed the link over.)
            assertEquals("hide", door.did.last())
            assertEquals(1, door.did.count { it == "hide" })
            waitFor("still connected") { h.live(ka) && h.live(kb) }
            assertTrue(tray.posted.any { it.first == "still-running" })
            // A question comes while it is away: the tray says so (one word per session); it is answered at the computer and the tray's word goes.
            attic.change(jobj("type" to jstr("session_changed"), "session" to session("6b1f0e2a-choirbook", only = "asked-7b")))
            // (The other computer has a session of the same id that waits too: this one's word is meant.)
            fun ofAttic(id: String) = "6b1f0e2a-choirbook" in id && ka.value in id
            waitFor("told in the tray") { tray.posted.any { ofAttic(it.first) } }
            val told = tray.posted.first { ofAttic(it.first) }.first
            attic.change(Fixtures.obj("ask_settled").also { it["askId"] = jstr("asked-7b") })
            waitFor("withdrawn once answered elsewhere") { told in tray.withdrawn }
            // Another question; its word in the tray pressed opens the window at its session.
            attic.change(jobj("type" to jstr("session_changed"), "session" to session("e0a3f5c2-tariffs")))
            waitFor("told again") { tray.posted.any { it.first.contains("e0a3f5c2-tariffs") } }
            tray.posted.first { it.first.contains("e0a3f5c2-tariffs") }.third()
            h.onScreen(true)
            assertEquals("show", door.did.last())
            waitFor("at the question's session") { h.app.screen.value == LastScreen.Screen.Session(ka, SessionId("e0a3f5c2-tariffs")) && tagged("session:e0a3f5c2-tariffs") }

            // ---- vestry-mac goes away and comes back; attic-box stays.
            gb.refuse(); vestry.openLives().forEach { it.drop() }
            waitFor("vestry-mac away", 30_000) { h.app.home.inputs.value.view(kb)?.live == false }
            assertTrue(h.live(ka))
            gb.reopen(); h.app.connections.retryNow(kb)
            waitFor("vestry-mac back", 60_000) { h.live(kb) }

            // ---- Last thing before the system ends it: the spokes on vestry-mac, then the window left.
            val spokes = SessionId("77aa01c4-spokes")
            h.app.home.nav.open(LastScreen.Screen.Session(kb, spokes))
            waitFor("spokes") { tagged("session:" + spokes.value) }
            h.onScreen(false)
            waitFor("the place kept") { h.app.home.store.value.lastScreen?.screen == LastScreen.Screen.Session(kb, spokes) }
            // Ended by the system: nothing is closed in order; its work simply stops, and its programs with it.
            val old = h
            old.app.scope.cancel()
            old.parts.close()

            // ---- Started again: the same place, both computers, from the keychain.
            val again = host(DesktopHostTest.Door(), DesktopHostTest.Notes())
            h = again
            again.start()
            again.onScreen(true)
            waitFor("both live again", 30_000) { again.live(ka) && again.live(kb) }
            waitFor("at the spokes again") { again.app.screen.value == LastScreen.Screen.Session(kb, spokes) && tagged("session:" + spokes.value) }
            assertEquals("nothing sent twice", 1, attic.requests.count { it.s("type") == "message.send" })
        }
    }
}
