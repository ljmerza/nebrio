package nebrio.screens.talk

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.Density
import atlas.AtlasPlatform
import atlas.AtlasRoot
import atlas.AtlasTheme
import atlas.FontChoice
import atlas.MotionPolicy
import atlas.desktop.DesktopFonts
import java.io.File
import kotlin.random.Random
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.PairingAttempt
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.VirtualClock
import nebrio.screens.galleryOf
import nebrio.screens.parts.ScreenStrings
import nebrio.screens.uitest.runDesktopComposeUiTest
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image

/** The fixtures' own "now" (the snapshot's serverTime), so every time in them reads as recent. */
const val FixtureNow = 1_797_238_800_000L

const val Choirbook = "6b1f0e2a-choirbook"
const val Ferry = "c91d4b77-ferry"
const val Tariffs = "e0a3f5c2-tariffs"
const val Spokes = "77aa01c4-spokes"
const val Reports = "0d9e8f7a-reports"
const val Docs = "5a5a5a5a-docs"
const val Garden = "99c0ffee-garden"

/**
 * The real core over the made-up server: one [App] from the platform's in-memory parts, paired with one [FakeServer]
 * over loopback, on the fixtures' clock. [edit] changes every snapshot the server sends.
 */
class Bed(edit: ((JsonObject) -> Unit)? = null, name: String = "attic-box", serverAhead: Long = 0) : AutoCloseable {
    // A device with a microphone that was allowed, as nearly every one is; what has none sets it back (SpeakTest).
    val w = World(clock = VirtualClock(FixtureNow)).start().also { it.parts.microphone.state.value = nebrio.platform.Microphone.State.Granted }
    /** [serverAhead]: the computer's clock is this far ahead of the phone's. */
    val s = FakeServer(name = name, now = if (serverAhead == 0L) w.clock::now else { { w.clock.now() + serverAhead } })
    val g = s.gate()
    val app = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(7)))
    val key: ServerKey

    init {
        s.reportedAddresses = listOf(g.address)
        if (edit != null) s.snapshotEdit = edit
        app.start()
        app.home.welcome.type(s.link(listOf(g.address)))
        app.home.welcome.submit()
        eventually("paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        app.home.welcome.close()
        key = app.connections.views.value.first { it.name == name }.record.key
        eventually("live") { app.connections.view(key)?.value?.live == true }
    }

    fun screen(id: String) = app.session(key, SessionId(id))
    fun got(type: String): List<JsonObject> = s.requests.filter { it.s("type") == type }

    /** Waits until session [id] shows its chat (or what the core says instead). */
    fun ready(id: String) {
        // The window's panes are for the session that is open (the core's WindowMind), so it is open, as a person's press leaves it.
        app.home.nav.open(nebrio.model.device.LastScreen.Screen.Session(key, SessionId(id)))
        val sc = screen(id)
        eventually("chat of $id") { sc.picture.value.chat.state != nebrio.talk.ChatState.Loading && sc.picture.value.header.name.text.isNotEmpty() }
    }

    override fun close() {
        runCatching { app.close() }
        runCatching { g.close() }
        runCatching { s.close() }
        runCatching { w.close() }
    }
}

/** Snapshot edit: no asks anywhere. */
fun noAsks(snap: JsonObject) { snap.a("sessions").items.forEach { (it as JsonObject)["asks"] = JsonArray(arrayListOf()) } }

/** Codex as somebody has it who never signed in: nothing starts with it. */
fun codexWithoutSignIn(snap: JsonObject) {
    val agents = snap.a("agents").items; val i = agents.indexOfFirst { (it as JsonObject).s("agent") == "codex" }
    agents[i] = nebrio.testing.Fixtures.obj("agent_changed~never-signed-in").o("agent")
}

/** The theme as an app gives it, with these words, this font and this text size. */
@Composable
fun Themed(font: FontChoice = FontChoice.Jakarta, fontScale: Float = 1f, content: @Composable () -> Unit) {
    val d = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) {
        AtlasTheme(ScreenStrings, font = font, platform = AtlasPlatform(fonts = DesktopFonts, motion = MotionPolicy.Still)) {
            AtlasRoot { content() }
        }
    }
}

val galleryDir: File by lazy { galleryOf("talk") }

/** Writes what [test] shows now to `gallery/talk/[name].png`. */
@OptIn(ExperimentalTestApi::class)
fun shoot(test: ComposeUiTest, name: String): File {
    test.waitForIdle()
    val img = test.onRoot().captureToImage()
    val f = File(galleryDir, "$name.png")
    f.writeBytes(Image.makeFromBitmap(img.asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)!!.bytes)
    return f
}

/** Waits (really, the core works on its own threads) until [cond], letting the screen recompose meanwhile. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.until(what: String, seconds: Long = 15, cond: () -> Boolean) {
    val end = System.currentTimeMillis() + seconds * 1000
    while (true) {
        waitForIdle()
        if (cond()) return
        if (System.currentTimeMillis() > end) throw AssertionError("never: $what")
        Thread.sleep(20)
    }
}

/**
 * Waits until what [m] finds takes a press (the last one, where several do). What was typed goes through the core, on its own
 * threads, before a key beside it wakes up: a press sooner than that is a press on a key that is off, and does nothing.
 */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.awake(m: SemanticsMatcher, what: String) = until("$what takes a press") {
    onAllNodes(m).fetchSemanticsNodes().lastOrNull().let { it != null && SemanticsProperties.Disabled !in it.config }
}

/**
 * A screen [widthDp]×[heightDp] (at density 1) in the theme, holding [content]. The block runs once it is drawn.
 */
@OptIn(ExperimentalTestApi::class)
fun onScreen(widthDp: Int = 360, heightDp: Int = 800, font: FontChoice = FontChoice.Jakarta, fontScale: Float = 1f,
             content: @Composable () -> Unit, block: DesktopComposeUiTest.() -> Unit) =
    runDesktopComposeUiTest(widthDp, heightDp) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1f)) {
                Themed(font, fontScale) { Box(Modifier.fillMaxSize()) { content() } }
            }
        }
        waitForIdle()
        block()
    }
