package nebrio.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.SemanticsNodeInteractionCollection
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import atlas.AtlasPlatform
import atlas.FontChoice
import atlas.MotionPolicy
import atlas.desktop.DesktopFonts
import java.io.File
import kotlin.random.Random
import kotlinx.coroutines.asCoroutineDispatcher
import nebrio.app.App
import nebrio.app.AppConfig
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryDevice
import nebrio.platform.InMemoryNotifications
import nebrio.platform.VirtualClock
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.parts.ScreensTheme
import nebrio.testing.FakeLive
import nebrio.testing.FakeServer
import nebrio.testing.Gate
import nebrio.testing.Household
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.set

/** A phone as most Android phones are: 1080 by 2400 px, three to the dp. */
val Phone = Size(360f, 800f)

/** Where the pictures of [part] go: beside the modules, for a person to look through. */
fun galleryOf(part: String): File = File("../gallery").resolve(part).absoluteFile.also { it.mkdirs() }

/** The fixtures' moment: every time in them is "now". */
const val T0 = 1797238800000L

/** One paired server: the made-up server, its port, its key on the phone. */
class Paired(val s: FakeServer, val g: Gate, val key: ServerKey) {
    val live: FakeLive get() = s.awaitLive()
    /** A fresh snapshot: the whole picture replaced without a reconnection. */
    fun resnap(edit: (JsonObject) -> Unit = {}) { val l = live; l.event(s.snapshot(l.device.deviceId).also(edit)) }
    /** The server tells a session changed. */
    fun changed(session: JsonObject) = live.event(jobj("type" to jstr("session_changed"), "session" to session))
}

/**
 * The real core ([App]) on its in-memory platform, a virtual clock at [T0], and made-up servers over loopback with the
 * real pinned TLS. The screens are drawn over it by [draw].
 */
class Kit(desktop: Boolean = false, tray: Boolean = true, val room: Room = if (desktop) Room.SideBySide else Room.One,
    val pointing: atlas.Pointing = atlas.Pointing.Touch, chooseFiles: (suspend () -> List<nebrio.talk.LocalFileRef>)? = null,
    /** Home's minds run here instead of in the app's own scope (a test that holds them back); null: the app's own. */
    home: kotlinx.coroutines.CoroutineDispatcher? = null) : AutoCloseable {
    val w = World(clock = VirtualClock(T0), device = InMemoryDevice(desktop), notifications = InMemoryNotifications(needAsking = false, trayAvailable = tray))
    val servers = ArrayList<FakeServer>()
    private val homeScope = home?.let { kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + it) }
    val app: App = App(w.parts.platform, w.scope, AppConfig(timings = w.timings, random = Random(7)),
        homeScope).start()
    val where = PlainSurroundings(room, pointing = pointing, chooseFiles = chooseFiles)

    /** Whether [Drawn] chose a font for the person. */
    var fontChosen = false

    init { w.parts.device.onScreenFlow.value = true }

    /** Pairs a server called [name] by its link (as a paste would), keeping only the sessions whose id ends in [sessions]. */
    fun pair(name: String = "attic-box", sessions: List<String>? = null, edit: (JsonObject) -> Unit = {}): Paired {
        val (s, g) = server(name, sessions, edit)
        app.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually("$name paired") { app.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        val key = (app.connections.pairing.attempt.value!!.stage as PairingAttempt.Stage.Paired).server
        app.home.welcome.close()
        eventually("$name live") { app.home.inputs.value.view(key)?.live == true && app.connections.server(key)?.connection?.live?.value != null }
        eventually("home shows $name") { !app.home.home.picture.value.nothingPaired && app.home.home.picture.value.top != null }
        return Paired(s, g, key)
    }

    /** A made-up server called [name], not paired yet, behind its gate; its link is `s.link(listOf(g.address))`. */
    fun server(name: String = "attic-box", sessions: List<String>? = null, edit: (JsonObject) -> Unit = {}): Pair<FakeServer, Gate> {
        val s = FakeServer(name = name, serverId = "srv-" + name.hashCode().toUInt().toString(16), now = w.clock::now)
        servers += s
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        s.snapshotEdit = { snap -> keep(snap, sessions); edit(snap) }
        return s to g
    }

    /** The key of the one paired server, once it is live. */
    fun livePaired(): ServerKey? = app.home.inputs.value.keys.firstOrNull()?.takeIf { app.home.inputs.value.view(it)?.live == true }

    fun advance(millis: Long) { w.clock.advanceBy(millis); Thread.sleep(30) }

    override fun close() {
        runCatching { app.close() }
        homeScope?.coroutineContext?.get(kotlinx.coroutines.Job)?.cancel()
        servers.forEach { runCatching { it.close() } }
        runCatching { w.close() }
    }

    companion object {
        /** The words on an ask's allow button in the fixtures. */
        const val allowWords = "Approve"
        fun keep(snap: JsonObject, sessions: List<String>?) {
            if (sessions == null) return
            snap.a("sessions").items.removeIf { v -> sessions.none { (v as JsonObject).s("id")!!.endsWith(it) } }
        }
        /** A session of the snapshot fixture, to change and send. */
        fun session(suffix: String): JsonObject =
            Household.session(suffix)
        fun sid(suffix: String) = SessionId(session(suffix).s("id")!!)
        fun state(session: JsonObject, kind: String) {
            session["state"] = jobj("kind" to jstr(kind))
            if (kind != "asks_you") session["asks"] = JsonArray(arrayListOf())
        }
        /** A calm account for every agent (no limit card). */
        fun calm(snap: JsonObject) {
            snap.a("agents").items.map { it as JsonObject }.forEach { it["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr("Max")) }
        }
    }
}

/** The font the person chose on the choices page; what a test chose there itself is left when it asks for no other. */
private fun chooseFont(kit: Kit, font: FontChoice) {
    val f = nebrio.manage.WordsFont.valueOf(font.name)
    if (font != FontChoice.Jakarta || kit.fontChosen) { kit.app.personalChoices().font(f); kit.fontChosen = true }
}

/** The theme and the whole app, as both apps draw them, with the bundled fonts and no motion. */
@Composable
fun Drawn(kit: Kit, font: FontChoice = FontChoice.Jakarta, fontScale: Float = 1f, pointing: atlas.Pointing = kit.pointing,
    content: @Composable () -> Unit = { WholeApp(kit.app, kit.where) }) {
    val d = LocalDensity.current
    // The whole app draws its words in the font the person chose, whatever the theme around it says: so it is chosen.
    remember(kit, font) { chooseFont(kit, font) }
    CompositionLocalProvider(LocalDensity provides Density(d.density, fontScale)) {
        ScreensTheme(font, AtlasPlatform(fonts = DesktopFonts, motion = MotionPolicy.Still), pointing = pointing) {
            Box(Modifier.fillMaxSize()) { content() }
        }
    }
}

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.waitFor(what: String, millis: Long = 15_000, cond: () -> Boolean) {
    try { waitUntil(what, timeoutMillis = millis) { runCatching(cond).getOrDefault(false) } } catch (e: Throwable) {
        val seen = runCatching { nodes().map { it.words() }.filter { it.isNotBlank() }.joinToString(" | ") }.getOrElse { "?" + it }
        throw AssertionError("not $what within $millis ms; on screen: $seen", e)
    }
}

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.has(text: String, substring: Boolean = false): Boolean =
    onAllNodes(hasText(text, substring = substring) or hasContentDescription(text, substring = substring), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.node(text: String, substring: Boolean = false): SemanticsNodeInteraction =
    onAllNodes(hasText(text, substring = substring) or hasContentDescription(text, substring = substring)).onFirstOrNull()

@OptIn(ExperimentalTestApi::class)
private fun SemanticsNodeInteractionCollection.onFirstOrNull(): SemanticsNodeInteraction = this[0]

fun SemanticsNode.all(): List<SemanticsNode> = listOf(this) + children.flatMap { it.all() }
fun SemanticsNode.rect(): Rect { val p = positionInRoot; return Rect(p.x, p.y, p.x + size.width, p.y + size.height) }

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.nodes(): List<SemanticsNode> = onRoot(useUnmergedTree = true).fetchSemanticsNode().all()

fun SemanticsNode.clickable(): Boolean = config.getOrNull(SemanticsActions.OnClick) != null
fun SemanticsNode.words(): String = (config.getOrNull(SemanticsProperties.Text)?.joinToString { it.text } ?: "") +
    (config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString() ?: "")

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.tagged(tag: String): Boolean = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

/** Scrolls the list tagged [list] to the first node that says [text] (lazy lists draw only what is near). */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.seek(text: String, list: String = "home-list") {
    waitFor("$text in $list") {
        onNode(hasTestTag(list)).performScrollToNode(hasText(text, substring = true) or hasContentDescription(text, substring = true))
        has(text, substring = true)
    }
}

/** Types into the text field inside the piece tagged [tag]; Home's search is opened by its key first. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.typeInto(tag: String, text: String) {
    if (tag == nebrio.screens.home.HomeTags.find && !tagged(tag)) { onNode(hasTestTag(nebrio.screens.home.HomeTags.search)).performClick(); waitFor("the search field") { tagged(tag) } }
    onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
        .performTextInput(text)
}

/**
 * The one way the screens' tests draw a picture to a file (home's, the pages' and the joined gallery): rendering frames until
 * [ready] holds (the core's pictures arrive on their own threads) and a few more so it is settled. One thread holds the
 * scene, its effects and every render, as an app's UI thread does: the scene's own default (unconfined) let an effect go
 * on after a delay on another thread and change the tree while it was drawn.
 */
fun shoot(file: File, widthPx: Int, heightPx: Int, density: Float = 1f, ready: () -> Boolean = { true }, content: @Composable () -> Unit): File {
    val exec = java.util.concurrent.Executors.newSingleThreadExecutor()
    val ui = exec.asCoroutineDispatcher()
    try {
        fun <T> onUi(block: () -> T): T = kotlinx.coroutines.runBlocking(ui) { block() }
        val scene = onUi { ImageComposeScene(widthPx, heightPx, Density(density), coroutineContext = ui) { content() } }
        var t = 0L
        val until = System.currentTimeMillis() + 15_000
        while (System.currentTimeMillis() < until) {
            onUi { scene.render(t) }; t += 50_000_000
            if (onUi { runCatching(ready).getOrDefault(false) }) break
            Thread.sleep(20)
        }
        var img = onUi { scene.render(t) }
        repeat(8) { Thread.sleep(25); t += 100_000_000; img = onUi { scene.render(t) } }
        onUi { scene.close() }
        file.parentFile?.mkdirs()
        file.writeBytes(img.encodeToData(org.jetbrains.skia.EncodedImageFormat.PNG)!!.bytes)
        return file
    } finally { exec.shutdown() }
}
