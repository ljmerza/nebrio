package nebrio.desktop

import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import nebrio.desktop.uitest.runSkikoComposeUiTest
import androidx.compose.ui.unit.Density
import atlas.Pointing
import atlas.desktop.DesktopMotion
import atlas.desktop.desktopPlatform
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.screens.WholeApp
import nebrio.screens.parts.ScreensTheme
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import nebrio.screens.talk.DetailsTags
import nebrio.screens.talk.SideTags
import nebrio.talk.SessionPart
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.LoopbackResolver
import nebrio.testing.s
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import javax.imageio.ImageIO

/**
 * The pictures again, from the joined desktop app: [WholeApp] drawn as the window draws it (the desktop's own
 * platform, fonts and pointer), over a made-up server paired as a person pairs it, at the window's least size, its first
 * size and a wide one. Written to `work/gallery/desktop/<place>_<width>.png`, to be looked at beside each other.
 */
@OptIn(ExperimentalTestApi::class)
class GalleryTest {
    private val s = Substitutes().apply { secretTool() }
    private val attic = FakeServer(name = "attic-box")
    private val gate = attic.gate().also { attic.reportedAddresses = listOf(it.address) }
    private var host: DesktopHost? = null
    private val clip = TerminalSurfaceTest.Clip()
    private val dir = (listOf(File("../gallery"), File("gallery")).firstOrNull { it.isDirectory } ?: File("../gallery")).resolve("desktop").also { it.mkdirs() }

    @After fun end() {
        host?.quit()
        runCatching { gate.close() }; runCatching { attic.close() }
        s.close()
    }

    private fun host(): DesktopHost {
        val programs = s.programs(SystemKind.Linux)
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, programs)
        val parts = DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, 5_000), true, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "test-desk"))
        return DesktopHost(parts, DesktopHostTest.Door(), DesktopHostTest.Notes(), quitAll = {}).also { host = it }
    }

    private fun ComposeUiTest.waitFor(what: String, millis: Long = 30_000, cond: () -> Boolean) {
        try { waitUntil(timeoutMillis = millis) { runCatching(cond).getOrDefault(false) } } catch (e: Throwable) { runCatching { shoot("failed", onRoot().fetchSemanticsNode().size.width) }; throw AssertionError("not $what within $millis ms: ${host?.app?.let { "${it.screen.value} ${it.window.picture.value}" }}", e) }
    }
    private fun ComposeUiTest.tagged(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.shoot(name: String, width: Int) {
        waitForIdle()
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", dir.resolve("${name}_$width.png"))
    }

    // One test for each size: a link pairs once, so each starts with its own computer and its own empty folder.
    @Test(timeout = 600_000) fun `every place of the desktop app in its least window`() = shootAll(WindowPlace.LeastW, 720)
    @Test(timeout = 600_000) fun `every place of the desktop app in its first window`() = shootAll(WindowPlace.FirstW, WindowPlace.FirstH)
    @Test(timeout = 600_000) fun `every place of the desktop app in a wide window`() = shootAll(1600, 1000)

    /**
     * A session's terminal as a person uses it in the window: opened by its key, pressed and typed into, found in, an
     * address asked about, several lines asked about before they are pasted, and the keys given back.
     */
    private fun ComposeUiTest.theTerminal(h: DesktopHost, k: ServerKey, session: SessionId, w: Int) {
        val t = h.app.session(k, session).terminal
        fun seen(words: String) = onAllNodes(hasText(words, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
        h.app.home.nav.open(LastScreen.Screen.Session(k, session))
        waitFor("the terminal's key") { onAllNodes(hasContentDescription(WordsTalkFrame.iconTerminal), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        onAllNodes(hasContentDescription(WordsTalkFrame.iconTerminal), useUnmergedTree = true)[0].performClick()
        waitFor("the terminal") { tagged("terminal-surface") && t.picture.value is nebrio.talk.TerminalPicture.Open }
        val ft = attic.awaitTerminal()
        ft.output("\u001b[2J\u001b[H\u001b[1mpriya@attic\u001b[0m:\u001b[94m~/code/choirbook\u001b[0m$ ./check\r\n\u001b[32m✓\u001b[0m reads the importer\r\n\u001b[31m✗\u001b[0m skips empty lines\r\nsee https://example.org/choirbook\r\n$ ")
        val cells = onNode(hasTestTag("terminal-surface"), useUnmergedTree = true)
        waitFor("drawn") { cells.fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.ContentDescription].first().contains("skips empty lines") }
        assertTrue(seen(nebrio.window.WordsWindow.keysTo(nebrio.model.device.KeysTo.Window, nebrio.window.WordsWindow.leaveKey)))
        assertTrue("no phone's keys at a keyboard", !tagged("terminal-phone-keys"))
        cells.performClick()
        waitFor("the keys are its own") { t.keysTo.value == nebrio.model.device.KeysTo.Terminal && seen("You type into the terminal") }
        shoot("terminal", w)
        cells.performKeyInput { keyDown(Key.CtrlLeft); pressKey(Key.W); keyUp(Key.CtrlLeft); pressKey(Key.Enter) }
        waitFor("the program's own Ctrl+W, and Enter") { ft.typed.joinToString("").contains("\u0017\r") }
        clip.has = "cd choirbook\n./check\n"
        cells.performKeyInput { keyDown(Key.CtrlLeft); keyDown(Key.ShiftLeft); pressKey(Key.V); keyUp(Key.ShiftLeft); keyUp(Key.CtrlLeft) }
        waitFor("asked before two lines are pasted") { t.pasteQuestion.value != null && tagged("terminal-yes") }
        shoot("terminal_paste", w)
        assertTrue(ft.typed.none { it.contains("check") })
        onNode(hasTestTag("terminal-yes"), useUnmergedTree = true).performClick()
        waitFor("pasted") { ft.typed.joinToString("").contains("cd choirbook\r./check") }
        waitFor("the keys are the terminal's again") { t.keysTo.value == nebrio.model.device.KeysTo.Terminal }
        cells.performKeyInput { keyDown(Key.CtrlLeft); keyDown(Key.ShiftLeft); pressKey(Key.F); keyUp(Key.ShiftLeft); keyUp(Key.CtrlLeft) }
        ft.output("\u001b[H\u001b[2Jreads the importer\r\n$ ")
        waitFor("the box to find in") { tagged("terminal-find") }
        onNode(androidx.compose.ui.test.hasSetTextAction() and androidx.compose.ui.test.hasAnyAncestor(hasTestTag("terminal-find")), useUnmergedTree = true).performTextInput("importer")
        waitFor("found") { seen(nebrio.window.WordsWindow.found(1, 1)) }
        shoot("terminal_find", w)
        onNode(hasTestTag("whole-app")).performKeyInput { pressKey(Key.Escape) }
        waitFor("only the box went") { !tagged("terminal-find") && tagged("terminal-surface") }
        // The second button's menu, over the cells: everything selected from it.
        cells.performMouseInput { rightClick(androidx.compose.ui.geometry.Offset(60f, 40f)) }
        waitFor("its menu") { seen(nebrio.talk.WordsTalkPages.selectAll) }
        shoot("terminal_menu", w)
        onNode(hasText(nebrio.talk.WordsTalkPages.selectAll), useUnmergedTree = true).performClick()
        waitFor("the menu away and the keys its own") { !seen(nebrio.talk.WordsTalkPages.selectAll) && t.keysTo.value == nebrio.model.device.KeysTo.Terminal }
        t.link("https://example.org/choirbook")
        waitFor("asked before an address is opened") { seen("https://example.org/choirbook") && t.linkQuestion.value != null }
        shoot("terminal_link", w)
        onNode(hasText(nebrio.window.WordsWindow.ownerNo), useUnmergedTree = true).performClick()
        waitFor("the keys after the question") { t.linkQuestion.value == null && t.keysTo.value == nebrio.model.device.KeysTo.Terminal }
        cells.performKeyInput { keyDown(Key.CtrlLeft); keyDown(Key.ShiftLeft); pressKey(Key.K); keyUp(Key.ShiftLeft); keyUp(Key.CtrlLeft) }
        waitFor("given back") { t.keysTo.value == nebrio.model.device.KeysTo.Window }
        onNode(hasTestTag("whole-app")).performKeyInput { pressKey(Key.Escape) }
        waitFor("the session again") { !tagged("terminal") && tagged("session:" + session.value) }
    }

    private fun shootAll(w: Int, hgt: Int) {
        val h = host()
        runSkikoComposeUiTest(Size(w.toFloat(), hgt.toFloat()), Density(1f)) {
            setContent {
                val surroundings = remember { DesktopSurroundings(clip, h.parts.opener, SystemKind.Linux, h::takePage) { emptyList() } }
                ScreensTheme(platform = remember { desktopPlatform(DesktopMotion(lessMotion = true)) }, pointing = Pointing.Pointer) { WholeApp(h.app, surroundings) }
            }
            h.start(); h.onScreen(true)
            waitFor("the welcome") { h.app.home.welcome.picture.value.showing !is nebrio.home.WelcomePicture.Showing.Nothing }
            shoot("welcome", w)
            h.app.home.welcome.type(attic.link(listOf(gate.address)))
            h.app.home.welcome.submit()
            waitFor("paired") { h.app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
            h.app.home.welcome.close()
            val k: ServerKey = h.app.connections.views.value.single().record.key
            waitFor("live") { h.app.connections.view(k)?.value?.live == true && h.app.home.home.picture.value.groups.isNotEmpty() }
            // What just came passes over everything once; then it is put away, so that it covers no other picture.
            waitFor("the banner") { h.app.home.alerts.banner.value != null && tagged("banner") }
            shoot("banner", w)
            h.app.home.alerts.dismissBanner()
            waitFor("no banner") { !tagged("banner") }
            shoot("home", w)
            val choirbook = SessionId("6b1f0e2a-choirbook")
            h.app.home.nav.open(LastScreen.Screen.Session(k, choirbook))
            waitFor("the session") { tagged("session:" + choirbook.value) }
            shoot("session", w)
            // In a narrow window the details are a sheet, opened by their key; in a wide one they stand beside it.
            val beside = tagged(DetailsTags.parts)
            if (!beside) {
                onAllNodes(hasContentDescription(WordsTalkFrame.aboutSession) and hasClickAction(), useUnmergedTree = true)[0].performClick()
                waitFor("the details") { tagged(DetailsTags.parts) }
                shoot("session_details", w)
            }
            onNode(hasText(WordsTalkFrame.partShort(SessionPart.Side)) and hasAnyAncestor(hasTestTag(DetailsTags.parts)), useUnmergedTree = true).performScrollTo().performClick()
            waitFor("By the way") { tagged(SideTags.field) }
            shoot("session_ask_aside", w)
            if (!beside) {
                onNode(hasTestTag("whole-app")).performKeyInput { pressKey(Key.Escape) }
                waitFor("only the details went") { !tagged(DetailsTags.parts) && tagged("session:" + choirbook.value) }
            }
            // Its terminal, opened by its key, drawn whole and written into by the program there.
            theTerminal(h, k, choirbook, w)
            h.app.home.nav.open(LastScreen.Screen.ServerPage(k))
            waitFor("the server's page") { h.app.screen.value is LastScreen.Screen.ServerPage }
            shoot("server", w)
            h.app.home.nav.open(LastScreen.Screen.Accounts(k, AgentKind.ClaudeCode))
            waitFor("accounts") { h.app.screen.value is LastScreen.Screen.Accounts }
            shoot("accounts", w)
            h.app.home.nav.open(LastScreen.Screen.Folder(k, "/home/priya/code/choirbook"))
            waitFor("the folder") { h.app.screen.value is LastScreen.Screen.Folder && attic.requests.any { it.s("type") == "files.list" } }
            shoot("folder", w)
            h.app.home.nav.open(LastScreen.Screen.Settings)
            waitFor("settings") { h.app.screen.value == LastScreen.Screen.Settings }
            shoot("settings", w)
        }
    }
}
