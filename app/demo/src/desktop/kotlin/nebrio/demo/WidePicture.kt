package nebrio.demo

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import atlas.Atlas
import atlas.Pointing
import atlas.Text
import atlas.desktop.AppIcon
import atlas.desktop.DesktopMotion
import atlas.desktop.desktopPlatform
import nebrio.desktop.AppFolders
import nebrio.desktop.DesktopClipboard
import nebrio.desktop.DesktopHost
import nebrio.desktop.DesktopHostTest
import nebrio.desktop.DesktopParts
import nebrio.desktop.DesktopSurroundings
import nebrio.desktop.SecretToolKeychain
import nebrio.desktop.Substitutes
import nebrio.desktop.SystemKind
import nebrio.desktop.TerminalSurfaceTest
import nebrio.desktop.uitest.runSkikoComposeUiTest
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.device.LastScreen
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.platform.VirtualClock
import nebrio.screens.WholeApp
import nebrio.screens.parts.ScreensTheme
import nebrio.testing.LoopbackResolver
import java.io.File

/** The wide picture for the project's page: the program's name, and beside it the real desktop app, paired with both made-up computers. */
@OptIn(ExperimentalTestApi::class)
class WidePicture(now: Long, made: (() -> Long) -> List<DemoServer> = DemoServer::both) : AutoCloseable {
    private val clock = VirtualClock(now)
    val servers = made(clock::now)
    private val s = Substitutes().apply { secretTool() }
    private val host: DesktopHost

    init {
        val programs = s.programs(SystemKind.Linux)
        val folders = AppFolders(File(s.root, "data").toPath()).prepare(SystemKind.Linux, programs)
        host = DesktopHost(DesktopParts(SystemKind.Linux, folders, programs, SecretToolKeychain(programs, 5_000), true, DesktopClipboard { null },
            network = { InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8"))) },
            clock = clock, resolver = LoopbackResolver, downloads = File(s.root, "Downloads").toPath(), env = mapOf("HOSTNAME" to "desk")),
            DesktopHostTest.Door(), DesktopHostTest.Notes(), quitAll = {})
    }

    /** Offers [link] to the app, and gives back what became of it. */
    fun pair(link: String): PairingAttempt.Stage {
        host.start()
        host.app.connections.pairing.offer(link, nebrio.model.connection.PairingLink.From.Pasted)
        fun stage() = host.app.connections.pairing.attempt.value?.stage
        nebrio.testing.eventually("an end of pairing", 40) { stage() is PairingAttempt.Stage.Paired || stage() is PairingAttempt.Stage.Failed }
        return stage()!!
    }

    /** Takes the picture; then [press]es the session's button of that name, if one is given, and waits for what it brings about. */
    fun take(press: String? = null): Taken {
        lateinit var taken: Taken
        runSkikoComposeUiTest(Size(Pictures.WideWidth.toFloat(), Pictures.WideHeight.toFloat()), Density(1f)) {
            val app = host.app
            fun until(what: String, cond: () -> Boolean) = try { waitUntil(timeoutMillis = 40_000) { runCatching(cond).getOrDefault(false) } }
                catch (e: Throwable) { saveFrames("failed", servers); throw AssertionError("not $what: ${app.screen.value}, ${app.connections.pairing.attempt.value}", e) }
            fun seen(m: androidx.compose.ui.test.SemanticsMatcher) = onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            setContent {
                val surroundings = remember { DesktopSurroundings(TerminalSurfaceTest.Clip(), host.parts.opener, SystemKind.Linux, host::takePage) { emptyList() } }
                ScreensTheme(platform = remember { desktopPlatform(DesktopMotion(lessMotion = true)) }, pointing = Pointing.Pointer) {
                    // Links show it a few hundred points wide: so the name and one sentence share one line as large as it goes, and the app has the whole width under it.
                    Column(Modifier.fillMaxSize().background(Atlas.colors.page).padding(start = 20.dp, end = 20.dp, bottom = 20.dp)) {
                        Row(Modifier.fillMaxWidth().height(100.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
                            Image(BitmapPainter(remember { AppIcon.image(64) }), null, Modifier.size(64.dp))
                            Text("Nebrio", Modifier.weight(1f), style = Atlas.type.heading.copy(fontSize = 44.sp, lineHeight = 52.sp))
                            Text("One list for all your computers, with what waits for you on top.", style = Atlas.type.body.copy(fontSize = 25.sp, lineHeight = 33.sp))
                        }
                        Box(Modifier.weight(1f).fillMaxWidth().border(1.dp, Atlas.colors.quiet).padding(1.dp)) { WholeApp(app, surroundings) }
                    }
                }
            }
            host.start(); host.onScreen(true)
            until("the welcome") { app.home.welcome.picture.value.showing !is nebrio.home.WelcomePicture.Showing.Nothing }
            servers.forEachIndexed { n, server ->
                app.connections.pairing.offer(server.link, nebrio.model.connection.PairingLink.From.Pasted)
                until("paired with ${server.computer.name}") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired && app.connections.views.value.size == n + 1 }
                app.connections.pairing.dismiss()
                app.home.welcome.close()
                until("${server.computer.name} is live") { app.connections.views.value.first { it.name == server.computer.name }.live }
            }
            app.home.servers.chooseAll()
            until("both computers' sessions") { servers.all { s -> s.computer.sessions.all { x -> app.home.home.picture.value.lists((x.members["id"] as nebrio.model.wire.JsonString).value) } } }
            app.home.nav.open(LastScreen.Screen.Session(app.connections.views.value.first { it.name == "workshop" }.record.key, SessionId(Workshop.Tides)))
            until("the session") { seen(hasTestTag("session:" + Workshop.Tides)) && seen(hasText("systemctl restart tide-clock", substring = true)) }
            until("no banner") { app.home.alerts.dismissBanner(); app.home.alerts.banner.value == null && !seen(hasTestTag("banner")) }
            waitForIdle()
            mainClock.advanceTimeBy(2_000)
            waitForIdle()
            val image = onRoot().captureToImage()
            val map = image.toPixelMap()
            taken = Taken(Pictures.Wide, image.width, image.height, IntArray(image.width * image.height) { map.buffer[map.bufferOffset + (it / image.width) * map.stride + it % image.width] },
                onAllNodes(isRoot(), useUnmergedTree = true).fetchSemanticsNodes().flatMap(::wordsUnder))
            if (press != null) {
                // The last one: the session's own, not its card's in the list.
                onAllNodes(hasText(press), useUnmergedTree = true).run { get(fetchSemanticsNodes().size - 1) }.performClick()
                until("the question is settled") { servers[0].frames.any { it.first == "ask_settled" } && !seen(hasText("Run this command?", substring = true)) }
            }
        }
        return taken
    }

    /** The app alone in a window of 1280 by 800, with [session] of the first computer open. */
    fun look(name: String, session: String, details: Boolean): Taken {
        lateinit var taken: Taken
        runSkikoComposeUiTest(Size(1920f, 1200f), Density(1.5f)) {
            val app = host.app
            fun until(what: String, cond: () -> Boolean) = try { waitUntil(timeoutMillis = 40_000) { runCatching(cond).getOrDefault(false) } }
                catch (e: Throwable) { throw AssertionError("not $what: ${app.screen.value}, ${app.connections.pairing.attempt.value}", e) }
            fun seen(m: androidx.compose.ui.test.SemanticsMatcher) = onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            setContent {
                val surroundings = remember { DesktopSurroundings(TerminalSurfaceTest.Clip(), host.parts.opener, SystemKind.Linux, host::takePage) { emptyList() } }
                ScreensTheme(platform = remember { desktopPlatform(DesktopMotion(lessMotion = true)) }, pointing = Pointing.Pointer) { WholeApp(app, surroundings) }
            }
            host.start(); host.onScreen(true)
            until("the welcome") { app.home.welcome.picture.value.showing !is nebrio.home.WelcomePicture.Showing.Nothing }
            servers.forEachIndexed { n, server ->
                app.connections.pairing.offer(server.link, nebrio.model.connection.PairingLink.From.Pasted)
                until("paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired && app.connections.views.value.size == n + 1 }
                app.connections.pairing.dismiss(); app.home.welcome.close()
                until("live") { app.connections.views.value.first { it.name == server.computer.name }.live }
            }
            app.home.servers.chooseAll()
            app.home.nav.open(LastScreen.Screen.Session(app.connections.views.value.first().record.key, SessionId(session)))
            until("the session") { seen(hasTestTag("session:$session")) && app.session(app.connections.views.value.first().record.key, SessionId(session)).picture.value.chat.rows.isNotEmpty() }
            until("no banner") { app.home.alerts.dismissBanner(); app.home.alerts.banner.value == null && !seen(hasTestTag("banner")) }
            fun docked() = seen(hasTestTag("session-details"))
            if (docked() != details) { onAllNodes(androidx.compose.ui.test.hasContentDescription(nebrio.talk.WordsTalkFrame.aboutSession), useUnmergedTree = true)[0].performClick(); until("the details") { docked() == details } }
            waitForIdle(); mainClock.advanceTimeBy(2_000); waitForIdle()
            val image = onRoot().captureToImage()
            val map = image.toPixelMap()
            taken = Taken(name, image.width, image.height, IntArray(image.width * image.height) { map.buffer[map.bufferOffset + (it / image.width) * map.stride + it % image.width] },
                onAllNodes(isRoot(), useUnmergedTree = true).fetchSemanticsNodes().flatMap(::wordsUnder))
        }
        return taken
    }

    override fun close() {
        runCatching { host.quit() }
        servers.forEach { it.close() }
        s.close()
    }
}
