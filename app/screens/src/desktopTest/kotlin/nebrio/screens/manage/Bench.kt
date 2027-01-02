package nebrio.screens.manage


import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import atlas.AtlasPlatform
import atlas.AtlasRoot
import atlas.AtlasTheme
import atlas.FontChoice
import atlas.MotionPolicy
import atlas.desktop.DesktopFonts
import java.io.Closeable
import java.io.File
import kotlin.random.Random
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.model.common.AppMark
import nebrio.model.common.ServerKey
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonValue
import nebrio.platform.AppIdentity
import nebrio.screens.PageEnd
import nebrio.screens.Room
import nebrio.screens.galleryOf
import nebrio.screens.parts.PlainSurroundings
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.Gate
import nebrio.testing.World
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import org.jetbrains.skia.Image

/** The fixtures' own "now" (snapshot.serverTime). */
const val FixtureNow = 1_797_238_800_000L

/** Moves every time in [v] by [delta] (as the core's bench does), so the fixtures stand on the test's clock. */
fun shift(v: JsonValue?, delta: Long, keep: Set<String> = setOf("serverTime")) {
    when (v) {
        is JsonObject -> for ((k, x) in v.members.entries.toList()) {
            if (k in keep) continue
            if (x is JsonNumber) { val n = x.toLongExactOrNull(); if (n != null && n in 1_690_000_000_000L..2_200_000_000_000L) v.members[k] = jnum(n + delta) }
            else shift(x, delta, keep)
        }
        is JsonArray -> v.items.forEachIndexed { i, x ->
            if (x is JsonNumber) { val n = x.toLongExactOrNull(); if (n != null && n in 1_690_000_000_000L..2_200_000_000_000L) v.items[i] = jnum(n + delta) }
            else shift(x, delta, keep)
        }
        else -> Unit
    }
}

/**
 * The real core over its in-memory platform, paired with the made-up server: what the screens draw and press is the
 * whole app's. [where] is plain surroundings that remember what was copied and opened outside.
 */
class Bench(name: String = "heron", room: Room = Room.One, desktop: Boolean = false, edit: (JsonObject) -> Unit = {}) : Closeable {
    val w = World(app = AppIdentity(AppMark("app-5d2e9a41c70b33e8"), "attic-ladder.7", "Test phone", "Larkspur L2", nebrio.model.connection.Platform.Android, "0.9.0", 9_000),
        device = nebrio.platform.InMemoryDevice(desktop = desktop))
    val delta: Long = w.clock.now() - FixtureNow
    val s = FakeServer(name = name, now = w.clock::now)
    val g: Gate = s.gate()
    val app = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(7)))
    val where = object : PlainSurroundings(room, decode = { bytes, _ -> runCatching { Image.makeFromEncoded(bytes).toComposeImageBitmap() }.getOrNull() }) {
        /** A phone's viewer: here the address of what it would show. A computer has none. */
        override val page: (@Composable (String, Modifier, (PageEnd) -> Unit) -> Unit)? = if (desktop) null else { url, m, _ -> Box(m.testTag("viewer")) { atlas.Text(url.substringAfter("//").substringAfter("/")) } }
    }
    val key: ServerKey

    init {
        app.start()
        s.reportedAddresses = listOf(g.address)
        s.snapshotEdit = { snap -> edit(snap); shift(snap, delta) }
        val c = app.connections
        c.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually("paired") { c.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }
        val st = c.pairing.attempt.value!!.stage as? PairingAttempt.Stage.Paired ?: throw AssertionError("pairing failed")
        c.pairing.dismiss()
        key = st.server
        eventually("connected") { c.view(key)?.value?.live == true }
        eventually("takes requests") { c.server(key)?.connection?.live?.value != null }
    }

    val live: FakeLive get() = s.awaitLive()
    fun fx(name: String, edit: (JsonObject) -> Unit = {}): JsonObject = Fixtures.obj(name).also { shift(it, delta); edit(it) }
    fun ok(name: String): JsonObject = fx(name).members["ok"] as JsonObject
    fun refused(name: String): JsonObject = fx(name).members["refused"] as JsonObject

    fun answer(type: String, ok: (JsonObject) -> JsonObject?) {
        val before = s.answerOk
        s.answerOk = { req -> if ((req.members["type"] as? JsonString)?.value == type) ok(req) else before(req) }
    }

    fun refuse(type: String, refusal: (JsonObject) -> JsonObject?) {
        val before = s.policy
        s.policy = { req ->
            val r = if ((req.members["type"] as? JsonString)?.value == type) refusal(req) else null
            if (r != null) FakeServer.Policy.Refuse(r) else before(req)
        }
    }

    fun requestsOf(type: String): List<JsonObject> = s.requests.filter { (it.members["type"] as? JsonString)?.value == type }

    /** Sends `agent_changed` for [which], from the snapshot's entry, edited. */
    fun agent(which: String = "claude_code", edit: (JsonObject) -> Unit) {
        val snap = s.snapshot(live.device.deviceId)
        val a = (snap.members["agents"] as JsonArray).items.map { it as JsonObject }.first { it.s("agent") == which }.copyDeep()
        edit(a)
        live.event(jobj("type" to jstr("agent_changed"), "agent" to a))
    }

    /** Goes away: the port refuses and live connections drop. */
    fun goAway() { g.refuse(); g.dropAll() }

    override fun close() {
        runCatching { app.close() }
        runCatching { g.close() }
        runCatching { s.close() }
        runCatching { w.close() }
    }
}

/** The theme, words, fonts and text size around a screen, as an app gives them. */
@Composable
fun Themed(font: FontChoice = FontChoice.Jakarta, fontScale: Float = 1f, content: @Composable () -> Unit) {
    val d = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) {
        AtlasTheme(nebrio.screens.parts.ScreenStrings, font = font, platform = AtlasPlatform(fonts = DesktopFonts, motion = MotionPolicy.Still)) {
            AtlasRoot { content() }
        }
    }
}

/** The pane on a screen of [widthDp] × [heightDp]. */
@Composable
fun PaneAt(b: Bench, screen: LastScreen.Screen, widthDp: Int, heightDp: Int, font: FontChoice = FontChoice.Jakarta, fontScale: Float = 1f) {
    Themed(font, fontScale) {
        Box(Modifier.width(widthDp.dp).height(heightDp.dp).testTag(PaneTag)) {
            nebrio.screens.ManagePane(b.app, b.where, screen, Modifier.fillMaxSize())
            // What the whole app draws once over every screen, and this pane's pages open: going on elsewhere.
            nebrio.screens.MovingLayer(b.app) { pl -> b.app.manage.closeMoving(); nebrio.screens.Hosts.last?.go(pl) }
        }
    }
}

val galleryDir: File by lazy { galleryOf("manage") }

/**
 * Draws [content] to `gallery/manage/<name>.png` at [widthDp]×[heightDp] (two pixels to the dp, as home's), rendering
 * frames until [ready] holds (the core's pictures arrive on their own threads) and a few more so it is settled.
 */
fun gallery(name: String, widthDp: Int = 360, heightDp: Int = 800, density: Float = 2f, ready: () -> Boolean = { true }, content: @Composable () -> Unit): File =
    nebrio.screens.shoot(File(galleryDir, "$name.png"), (widthDp * density).toInt(), (heightDp * density).toInt(), density, ready, content)

const val PaneTag = "manage-pane"

/**
 * Writes the pane as it is now to `gallery/manage/<name>.png`: the states a behaviour test reaches by pressing (asked
 * first, refused, stale, under way, done) are pictured at the moment the test has checked them.
 */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.snap(name: String) {
    waitForIdle()
    // A question or a sheet is its own window over the pane: then that is what is pictured.
    val over = listOf(isDialog(), isPopup())
        .map { onAllNodes(it) }.firstOrNull { it.fetchSemanticsNodes().isNotEmpty() }
    val img = runCatching { (over?.onFirst() ?: onNodeWithTag(PaneTag)).captureToImage() }
        .getOrElse { onNodeWithTag(PaneTag).captureToImage() }.toAwtImage()
    val f = File(galleryDir, "$name.png")
    javax.imageio.ImageIO.write(img, "png", f)
    if (f.length() < 1000) throw AssertionError("$name drawn")
}
