package nebrio.screens.talk

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.FontChoice
import java.io.File
import kotlin.test.assertTrue
import nebrio.manage.act
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.screens.Room
import nebrio.screens.galleryOf
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.problems
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image

// The made-up server with everything the contract has, and the pictures of its states.

/** Every feature there is. */
val AllFeatures = nebrio.model.connection.Feature.entries.map { it.wire }.filter { it.isNotEmpty() }

/** The session a sample is about. */
fun sessionIn(sample: String): String = Fixtures.obj(sample).o("session").s("id")!!

/** The household on a server that can do everything; [without] some features. */
fun partThree(snap: JsonObject, without: Set<String> = emptySet()) = nebrio.testing.everything(*without.toTypedArray())(snap)

/** A bed whose server knows everything; [change] are fixtures of changes to its sessions, sent before anything is drawn. */
fun isolatedBed(vararg change: String, without: Set<String> = emptySet(), edit: (JsonObject) -> Unit = {}): Bed =
    Bed({ partThree(it, without); edit(it) }).also { b -> change.forEach { b.s.change(it) }; b.known(change.toList()) }

private fun Bed.known(change: List<String>) {
    for (f in change) Fixtures.obj(f).members["session"]?.let { s -> val id = (s as JsonObject).s("id")!!
        nebrio.testing.eventually("session $id is on the list") { app.connections.view(key)?.value?.picture?.sessions?.get(SessionId(id)) != null } }
}

/** Nothing the agents ask before their first isolated session is answered. */
fun nothingAnswered(snap: JsonObject) { snap["isolatedAnswers"] = Fixtures.obj("isolated_answers_changed~nothing-answered").members["answers"] }

fun refusalOf(fixture: String): JsonObject = Fixtures.obj(fixture).o("refused")
/** Answers requests of [type] with this fixture's whole answer: its `ok`, or its refusal. */
fun Bed.answer(type: String, fixture: String, edit: (JsonObject) -> Unit = {}) {
    val f = Fixtures.obj(fixture)
    val before = s.policy
    if (f.members["ok"] != null) {
        val ok = s.answerOk; val o = f.o("ok").also(edit)
        s.answerOk = { r -> if (r.s("type") == type) o.copyDeep() else ok(r) }
        s.policy = { r -> if (r.s("type") == type) FakeServer.Policy.Answer else before(r) }
    } else s.policy = { r -> if (r.s("type") == type) FakeServer.Policy.Refuse(f.o("refused").also(edit)) else before(r) }
}

/** A one-use ticket the made-up server honours, for the pictures and patches whose answers it doesn't fill itself. */
fun Bed.ticket(name: String, bytes: ByteArray): String {
    s.pictures[name] = bytes
    val r = kotlinx.coroutines.runBlocking { nebrio.manage.ConnectionsLink(app.connections).act(key) { id, c ->
        nebrio.model.wire.ViewPrivate(id, "scratch_picture", nebrio.model.common.AgentKind.ClaudeCode, name, SessionId(Spokes), c) } }
    return (r as nebrio.manage.Acted.Ok).value.ticket!!
}

val isolatedGallery: File by lazy { galleryOf("isolated") }

/** A picture's bytes with something in it, so a drawn one differs from an empty box. */
fun pngOf(w: Int, h: Int, color: Int): ByteArray {
    val s = org.jetbrains.skia.Surface.makeRasterN32Premul(w, h)
    s.canvas.clear(color)
    s.canvas.drawCircle(w / 2f, h / 2f, h / 3f, org.jetbrains.skia.Paint().apply { this.color = 0xFFFFFFFF.toInt() })
    return s.makeImageSnapshot().encodeToData(EncodedImageFormat.PNG)!!.bytes
}
private val decoder: (ByteArray, Int) -> ImageBitmap? = { bytes, _ -> runCatching { Image.makeFromEncoded(bytes).toComposeImageBitmap() }.getOrNull() }
/** A phone without a fingerprint or a screen lock: nobody can be made sure of. */
val unlocked3 = PlainSurroundings(ownerAsks = false, decode = { b, n -> decoder(b, n) })
/** The phone with drawing of pictures, as the real one has. */
val phone3 = PlainSurroundings(choosePictures = phone.choosePictures, chooseFiles = phone.chooseFiles, takePhoto = phone.takePhoto,
    decode = decoder)

/** Pictures of new states, each checked; what is wrong is gathered and fails the test at its end. */
@OptIn(ExperimentalTestApi::class)
abstract class Shots {
    private val wrong = mutableListOf<String>()
    @org.junit.After fun nothingWrong() { assertTrue(wrong.isEmpty(), wrong.joinToString("\n\n")) }

    fun ComposeUiTest.shot(name: String, w: Int = 360, h: Int = 800, check: Boolean = true) {
        Thread.sleep(150); waitForIdle()
        // The topmost window (a sheet or a question is one of its own), over what is under it. A list that still settles is
        // looked at once more: what is wrong stays wrong.
        val f = File(isolatedGallery, "$name.png")
        var found = emptyList<String>()
        for (again in 1..8) {
            f.writeBytes(Image.makeFromBitmap(onRoot().captureToImage().asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            found = if (check) problems(w.toFloat(), 1f, crowded = true) else emptyList()
            if (found.isEmpty()) return
            Thread.sleep(250); waitForIdle()
        }
        wrong += "$name:\n" + found.joinToString("\n")
    }

    private val backs = java.util.concurrent.CopyOnWriteArrayList<() -> Boolean>()
    /** Back, as the app hands it to what holds it last. */
    fun ComposeUiTest.pressBack() { val back = backs.lastOrNull() ?: throw AssertionError("nothing holds Back"); runOnIdle<Boolean> { back() }; waitForIdle() }

    /** A session's screen over [b], as big as said. */
    fun screen(b: Bed, id: String, w: Int = 360, h: Int = 800, scale: Float = 1f, wide: Boolean = false, ui: PaneState = PaneState(), where: PlainSurroundings = phone3, block: ComposeUiTest.() -> Unit) {
        // Read before it is drawn, as the older pictures have it: a list that is filled while it is drawn keeps rows it no longer shows.
        runCatching { b.ready(id) }
        val content: @Composable () -> Unit = { CompositionLocalProvider(nebrio.screens.parts.LocalHoldBack provides { f -> backs.add(f); AutoCloseable { backs.remove(f) } }, nebrio.screens.parts.LocalKeptHidden provides where::hidden) {
            if (wide) Row(Modifier.fillMaxSize()) {
                Box(Modifier.width((w * 0.3f).dp).fillMaxHeight().background(Atlas.colors.box))
                nebrio.screens.SessionPane(b.app, PlainSurroundings(room = Room.SideBySide, decode = decoder, chooseFiles = where.chooseFiles), b.key, SessionId(id), Modifier.weight(1f), ui)
            } else nebrio.screens.SessionPane(b.app, where, b.key, SessionId(id), Modifier, ui)
            nebrio.screens.StartingSheet(b.app, where)
            val asked by b.app.owner.question.collectAsState()
            nebrio.screens.parts.OwnerAsked(asked, { b.app.owner.yes() }, { b.app.owner.no() })
        } }
        onScreen(w, h, FontChoice.Jakarta, scale, content) {
            until("the session is drawn") { b.screen(id).picture.value.header.name.text.isNotEmpty() }
            block()
        }
    }
}

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.has(tag: String) = onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.says(text: String) = onAllNodes(hasText(text, substring = true) or hasContentDescription(text, substring = true) or
    SemanticsMatcher("error") { text in (it.config.getOrNull(SemanticsProperties.Error) ?: "") }, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
/** Presses what is tagged [tag], scrolled to first where it can be. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.press(tag: String) {
    until("there is $tag") { has(tag) }
    // The first, where the same thing stands twice (a file changed by the session and not committed).
    val n = onAllNodesWithTag(tag)[0]; runCatching { n.performScrollTo() }
    until("$tag takes a press") { enabled(n) }; n.performClick(); waitForIdle()
}
/** Presses what says [text]: the last one when several do (a question's button lies over the form's). */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.pressText(text: String) {
    val m = hasText(text) and hasClickAction()
    until("there is '$text'") { onAllNodes(m).fetchSemanticsNodes().isNotEmpty() }
    awake(m, "'$text'")
    val all = onAllNodes(m); val n = all[all.fetchSemanticsNodes().size - 1]
    runCatching { n.performScrollTo() }; n.performClick(); waitForIdle()
}
/** Types into the field inside what is tagged [tag]. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.typeInto(tag: String, text: String) {
    val n = onNode(hasSetTextAction() and (hasTestTag(tag) or hasAnyAncestor(hasTestTag(tag))), useUnmergedTree = true)
    n.performTextReplacement(text); waitForIdle()
}
/** Everything that can be pressed now, by what it says. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.enabled(tag: String): Boolean = enabled(onNodeWithTag(tag))
private fun enabled(n: SemanticsNodeInteraction): Boolean = n.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) == null
