package nebrio.phone

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Looper
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import nebrio.phone.uitest.createEmptyComposeRule
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import nebrio.app.AppConfig
import nebrio.home.WelcomePicture
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.device.LastScreen
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.hasAnyAncestor
import nebrio.screens.talk.DetailsTags
import nebrio.screens.talk.SideTags
import nebrio.talk.SessionPart
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.eventually
import nebrio.testing.s
import nebrio.testing.o
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The pictures again, from the joined phone app: its real activity, with Android's own drawing (Robolectric's
 * native graphics), over a made-up server, upright, on its side and on a tablet. Written to
 * `work/gallery/phone/<place>_<width>.png`, to be looked at beside the desktop's (`gallery/desktop`).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GalleryTest {
    @get:Rule val limit = Limit(240)
    @get:Rule val ui = createEmptyComposeRule()
    private val time = VirtualClock(FixtureNow)
    private val attic = FakeServer(name = "attic-box", now = time::now)
    private val gate = attic.gate().also { attic.reportedAddresses = listOf(it.address)
        attic.snapshotEdit = { o -> (o.o("server").members["features"] as nebrio.model.wire.JsonArray).let { f -> if ("accounts" !in f.items.map { i -> (i as? nebrio.model.wire.JsonString)?.value }) f.items.add(nebrio.testing.jstr("accounts")) } } }
    private var screen: ActivityController<PhoneActivity>? = null
    private val dir = (listOf(File("../gallery"), File("gallery")).firstOrNull { it.isDirectory } ?: File("../gallery")).resolve("phone").also { it.mkdirs() }

    @After fun end() {
        screen?.let { runCatching { it.pause().stop().destroy() } }
        runCatching { gate.close() }; runCatching { attic.close() }
        Kit.end()
    }

    @Test @Config(sdk = [36], qualifiers = "w360dp-h800dp-port-xhdpi") fun `every place of the phone app upright`() = shootAll(360)
    @Test @Config(sdk = [36], qualifiers = "w800dp-h360dp-land-xhdpi") fun `every place of the phone app on its side`() = shootAll(800)
    @Test @Config(sdk = [36], qualifiers = "sw800dp-w1280dp-h800dp-land-mdpi") fun `every place of the phone app on a tablet`() = shootAll(1280)

    private fun until(what: String, cond: () -> Boolean) = eventually(what, 40) { shadowOf(Looper.getMainLooper()).idle(); ui.waitForIdle(); runCatching(cond).getOrDefault(false) }
    private fun tagged(tag: String) = ui.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shoot(name: String, width: Int) {
        // What opens (a sheet) has opened.
        ui.mainClock.advanceTimeBy(1_000)
        ui.waitForIdle()
        val v = screen!!.get().window.decorView
        val b = Bitmap.createBitmap(v.width, v.height, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(b))
        assertTrue("$name was drawn", (0 until b.width step 7).flatMap { x -> (1..9).map { b.getPixel(x, b.height * it / 10) } }.distinct().size > 1)
        dir.resolve("${name}_$width.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun text(words: String) = androidx.compose.ui.test.hasText(words, substring = true)
    private fun has(words: String) = ui.onAllNodes(text(words), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun find(v: android.view.View): TerminalCanvasView? = v as? TerminalCanvasView ?: (v as? android.view.ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { find(g.getChildAt(it)) } }

    /** A session's terminal as a person uses it on the phone: opened by its key, its extra keys pressed, found in, asked before several lines are pasted and before an address is opened. */
    private fun theTerminal(app: nebrio.app.App, k: ServerKey, session: SessionId, w: Int) {
        app.home.nav.open(LastScreen.Screen.Session(k, session))
        val key = hasContentDescription(WordsTalkFrame.iconTerminal)
        until("the terminal's key") { ui.onAllNodes(key, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        ui.onAllNodes(key, useUnmergedTree = true)[0].performClick()
        val t = app.session(k, session).terminal
        until("the terminal") { tagged("terminal") && t.picture.value is nebrio.talk.TerminalPicture.Open && find(screen!!.get().window.decorView) != null }
        val ft = attic.awaitTerminal(); val view = find(screen!!.get().window.decorView)!!
        ft.output("\u001b[2J\u001b[H\u001b[1mpriya@attic\u001b[0m:\u001b[94m~/code/choirbook\u001b[0m$ ./check\r\n\u001b[32m✓\u001b[0m reads the importer\r\n\u001b[31m✗\u001b[0m skips empty lines\r\nsee https://example.org/choirbook\r\n$ ")
        until("drawn") { view.look.vt.lines().any { it.contains("skips empty lines") } }
        assertTrue("no line about a keyboard's keys at a phone", !tagged("terminal-keys-line"))
        shoot("terminal", w)
        // A key goes only while the computer is connected, and a slow machine may have lost the line over the pictures.
        until("connected") { app.connections.view(k)?.value?.reachability is nebrio.model.connection.Reachability.Connected }
        ui.onNode(hasContentDescription(WordsTalkFrame.keySpoken(nebrio.talk.TerminalPage.Keys.Tab)), useUnmergedTree = true).performClick()
        until("Tab went to it") { ft.typed.contains("\t") }
        view.look.paste("cd choirbook\n./check\n", view.look.let { nebrio.screens.apps.TerminalWire.of(t) })
        until("asked before two lines are pasted") { tagged("terminal-yes") }
        shoot("terminal_paste", w)
        ui.onNode(hasTestTag("terminal-yes"), useUnmergedTree = true).performClick()
        until("pasted") { ft.typed.joinToString("").contains("cd choirbook\r./check") }
        t.link("https://example.org/choirbook")
        until("asked before an address is opened") { t.linkQuestion.value != null && has(nebrio.window.WordsWindow.openLink) }
        shoot("terminal_link", w)
        t.linkNo(); until("the terminal again") { ui.mainClock.advanceTimeBy(200); !has(nebrio.window.WordsWindow.openLink) }
        ui.onAllNodes(hasContentDescription(nebrio.window.WordsWindow.findHint), useUnmergedTree = true)[0].performClick()
        until("the box to find in") { tagged("terminal-find") }
        shoot("terminal_find", w)
        screen!!.get().onBackPressedDispatcher.onBackPressed()
        until("back at the session") { ui.mainClock.advanceTimeBy(200); !tagged("terminal") && tagged("session:" + session.value) }
    }

    private fun shootAll(w: Int) {
        val network = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        Phone.reset()
        Phone(Kit.parts(time, network), AppConfig()).let { p -> Phone.maker = { p } }
        val app = Phone.of(Kit.context).app
        val c = Robolectric.buildActivity(PhoneActivity::class.java, Intent(Intent.ACTION_MAIN).setClass(Kit.context, PhoneActivity::class.java))
        screen = c
        c.create(null).start().postCreate(null).resume().visible()
        until("the welcome") { app.home.welcome.picture.value.showing !is WelcomePicture.Showing.Nothing }
        shoot("welcome", w)
        c.newIntent(Intent(Intent.ACTION_VIEW, Uri.parse("nebrio://join#" + attic.link(listOf(gate.address)).substringAfter("#"))))
        until("the question") { app.connections.pairing.question.value != null }
        time.advanceBy(1_000)
        until("Pair armed") { (app.home.welcome.picture.value.showing as? WelcomePicture.Showing.Question)?.canAgree == true }
        shoot("pairing_question", w)
        ui.onAllNodes(androidx.compose.ui.test.hasText(nebrio.home.WordsPairing.agree), useUnmergedTree = true).let { it[it.fetchSemanticsNodes().size - 1].performClick() }
        until("paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        app.home.welcome.close()
        val k: ServerKey = app.connections.views.value.single().record.key
        until("live") { app.connections.view(k)?.value?.live == true && app.home.home.picture.value.groups.isNotEmpty() }
        until("the banner") { app.home.alerts.banner.value != null && tagged("banner") }
        shoot("banner", w)
        app.home.alerts.dismissBanner()
        until("no banner") { !tagged("banner") }
        shoot("home", w)
        val choirbook = SessionId("6b1f0e2a-choirbook")
        app.home.nav.open(LastScreen.Screen.Session(k, choirbook))
        until("the session") { tagged("session:" + choirbook.value) }
        shoot("session", w)
        val beside = tagged(DetailsTags.parts)
        if (!beside) {
            ui.onAllNodes(hasContentDescription(WordsTalkFrame.aboutSession) and androidx.compose.ui.test.hasClickAction(), useUnmergedTree = true)[0].performClick()
            until("the details") { tagged(DetailsTags.parts) }
            shoot("session_details", w)
        }
        ui.onNode(hasText(WordsTalkFrame.partShort(SessionPart.Side)) and hasAnyAncestor(hasTestTag(DetailsTags.parts)), useUnmergedTree = true).performScrollTo().performClick()
        until("By the way") { tagged(SideTags.field) }
        shoot("session_ask_aside", w)
        if (!beside) { c.get().onBackPressedDispatcher.onBackPressed(); until("only the details went") { !tagged(DetailsTags.parts) && tagged("session:" + choirbook.value) } }
        theTerminal(app, k, choirbook, w)
        app.home.nav.open(LastScreen.Screen.ServerPage(k))
        until("the server's page") { tagged("server-page") }
        shoot("server", w)
        app.home.nav.open(LastScreen.Screen.Accounts(k, AgentKind.ClaudeCode))
        until("accounts") { app.screen.value is LastScreen.Screen.Accounts && !tagged("server-page") }
        shoot("accounts", w)
        attic.lives.last { it.open }.event(nebrio.testing.Fixtures.obj("accounts_changed"))
        app.home.nav.open(LastScreen.Screen.AgentAccounts(k, AgentKind.ClaudeCode))
        until("the agent's sign-ins") { app.screen.value is LastScreen.Screen.AgentAccounts && has("Home") }
        shoot("agent_accounts", w)
        app.home.nav.open(LastScreen.Screen.Folder(k, "/home/priya/code/choirbook"))
        until("the folder") { app.screen.value is LastScreen.Screen.Folder && attic.requests.any { it.s("type") == "files.list" } }
        ui.waitForIdle()
        shoot("folder", w)
        app.home.nav.open(LastScreen.Screen.Settings)
        until("settings") { app.screen.value == LastScreen.Screen.Settings }
        shoot("settings", w)
    }
}
