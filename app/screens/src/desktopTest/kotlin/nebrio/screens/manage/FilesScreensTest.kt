package nebrio.screens.manage


import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.manage.WordsFiles
import nebrio.manage.WordsManageFrame
import nebrio.model.device.LastScreen
import nebrio.screens.Room
import nebrio.screens.uitest.runComposeUiTest
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import org.junit.After

/** Whether a node is laid out with some size (a lazy list composes a few items beyond its edge, unplaced). */
fun SemanticsNode.placed(): Boolean = boundsInWindow.width > 0f && boundsInWindow.height > 0f

/** Shown somewhere on screen within a few seconds (the core answers on its own threads), scrolling lazy lists to it. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.sees(text: String, substring: Boolean = true, seconds: Long = 10) {
    val m = hasText(text, substring = substring)
    try { seesUntil(text, m, seconds) } catch (e: ComposeTimeoutException) {
        throw AssertionError("'$text' not shown in ${seconds}s; on screen:\n" + runCatching { allText() }.getOrDefault("?").take(3000), e)
    }
}

@OptIn(ExperimentalTestApi::class)
private fun ComposeUiTest.seesUntil(text: String, m: SemanticsMatcher, seconds: Long) {
    waitUntil("'$text' shown", seconds * 1000) {
        if (onAllNodes(m).fetchSemanticsNodes().any { it.placed() }) return@waitUntil true
        for (i in 0 until onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().size) runCatching { onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }
        onAllNodes(m).fetchSemanticsNodes().any { it.placed() }
    }
}

@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.seesNot(text: String) {
    waitForIdle()
    assertTrue(onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isEmpty(), "'$text' should not be shown")
}

/** Scrolls the page's list to [text] and presses it. */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.press(text: String) {
    sees(text)
    // An exact match first; then something to press whose words contain it, scrolled to when only a note that has
    // the same words is in view; then whatever has them. Of those, the first that is laid out on screen.
    fun placed(m: SemanticsMatcher) = onAllNodes(m).fetchSemanticsNodes().any { it.placed() }
    val exact = hasText(text); val part = hasText(text, substring = true); val toPress = part and hasClickAction()
    if (!placed(exact) && !placed(toPress)) runCatching { seesUntil(text, toPress, 1) }
    val all = onAllNodes(if (placed(exact)) exact else if (placed(toPress)) toPress else part)
    val i = all.fetchSemanticsNodes().indexOfFirst { it.placed() }
    // One that only shows its edge is brought in whole: the press goes to its middle.
    runCatching { all[i].performScrollTo() }
    all[i].performClick()
    waitForIdle()
}

@OptIn(ExperimentalTestApi::class)
class FilesScreensTest {
    private val benches = ArrayList<Bench>()
    private fun bench(room: Room = Room.One, desktop: Boolean = false) = Bench(room = room, desktop = desktop).also { benches += it }
    @After fun close() { benches.forEach { it.close() } }

    private fun Bench.listed() = answer("files.list") { ok("files.list.answer") }
    private val folder get() = LastScreen.Screen.Folder(benches.last().key, "/home/priya/code/choirbook")

    @Test fun `a folder shows folders first, locked ones with why, and a tap on one says why it stays`() = runComposeUiTest {
        val b = bench(); b.listed()
        setContent { PaneAt(b, folder, 360, 800) }
        sees("data/")
        sees(".env")
        // Locked rows say why on the row itself, before any tap.
        sees("Can't be opened from here.")
        press(".env")
        waitUntil(timeoutMillis = 5000) { onAllNodesWithText("Can't be opened from here.", substring = true).fetchSemanticsNodes().size >= 2 }
        snap("folder-locked-why")
        // The crumbs lead back up.
        onNodeWithText("code /").assertIsDisplayed()
    }

    @Test fun `a text file opens with line numbers, wrapping is kept for the next file, back returns to the folder`() = runComposeUiTest {
        val b = bench(); b.listed()
        b.answer("files.open") { b.ok("files.open.answer") }
        setContent { PaneAt(b, folder, 360, 800) }
        press(".env.example")
        // A note opens as a page (as the person last left it) and can be read as its source too.
        sees("One booklet for each voice.")
        // The ways out, in the order of how much leaves: opened beside, given to another app, kept as a copy.
        val ways = listOf(WordsManageFrame.openIn, WordsManageFrame.sendTo, WordsManageFrame.saveCopy).map { onAllNodesWithText(it).fetchSemanticsNodes().first().positionInRoot }
        assertEquals(ways.sortedWith(compareBy({ it.y }, { it.x })), ways)
        sees(WordsManageFrame.reading); press(WordsManageFrame.source)
        sees("# Choirbook")
        snap("file-markdown-source")
        sees(WordsManageFrame.wrap(true))
        onNodeWithText(WordsManageFrame.wrap(true)).performClick()
        sees(WordsManageFrame.wrap(false))
        assertEquals(false, b.app.manage.viewerPrefs.prefs.value.wrap)
        snap("file-unwrapped")
        onNodeWithContentDescription("Back").performClick()
        sees("data/")
        press(".env.example")
        sees(WordsManageFrame.wrap(false))
    }

    @Test fun `what can't be shown - of a huge file its size and a way to fetch it, of a private one the reason`() = runComposeUiTest {
        val b = bench()
        b.answer("files.open") { req -> if (req.s("path")!!.endsWith("big.log")) b.ok("files.open.answer~too-big-to-view") else null }
        b.refuse("files.open") { req -> if (req.s("path")!!.endsWith("id_rsa")) b.refused("files.open.answer~private-place") else null }
        setContent { PaneAt(b, folder, 360, 800) }
        b.listed()
        val host = waitHost(b)
        runOnIdle { host.go(Place.File(b.key, "/home/priya/code/choirbook/big.log")) }
        sees("MB")
        sees(WordsManageFrame.saveCopy)
        snap("file-too-big-narrow")
        runOnIdle { host.go(Place.File(b.key, "/home/priya/code/choirbook/id_rsa")) }
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText("computer", substring = true).fetchSemanticsNodes().isNotEmpty() }
        seesNot(WordsManageFrame.saveCopy)
        snap("file-private")
    }

    @Test fun `saving a copy downloads it with progress and a way to stop, then hands it on`() = runComposeUiTest {
        val b = bench()
        val bytes = ByteArray(40_000) { (it % 251).toByte() }
        b.s.files["/home/priya/code/choirbook/notes.txt"] = bytes
        b.answer("files.open") { jobj("kind" to jstr("text"), "size" to jnum(bytes.size.toLong()), "text" to jstr("salt\nmoss"), "cut" to jbool(true), "markdown" to jbool(false), "etag" to jstr("\"n\"")) }
        setContent { PaneAt(b, folder, 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.File(b.key, "/home/priya/code/choirbook/notes.txt")) }
        sees("salt")
        press(WordsManageFrame.saveCopy)
        waitUntil(timeoutMillis = 10_000) { b.w.parts.outside.handed.isNotEmpty() }
        assertTrue(b.w.parts.outside.handed.last().bytes!!.contentEquals(bytes))
        snap("file-saved")
    }

    @Test fun `a plan is for viewing only and says so, with no download`() = runComposeUiTest {
        val b = bench()
        b.answer("files.view_private") { jobj("view" to jobj("kind" to jstr("text"), "size" to jnum(20), "text" to jstr("# Plan\n\n- First step"), "cut" to jbool(false), "markdown" to jbool(true), "etag" to jstr("\"p\""))) }
        setContent { PaneAt(b, folder, 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Private(b.key, true, nebrio.model.common.AgentKind.ClaudeCode, "PLAN.md", null)) }
        sees(WordsFiles.viewOnly())
        sees("First step")
        seesNot(WordsManageFrame.saveCopy)
        snap("plan-view-only")
    }

    @Test fun `a web page opens as a page of its folder, in capitals and in the topmost folder too`() = runComposeUiTest {
        val b = bench()
        b.answer("files.open") { jobj("kind" to jstr("text"), "size" to jnum(14), "text" to jstr("<p>Hello</p>"), "cut" to jbool(false), "markdown" to jbool(false), "etag" to jstr("\"h\"")) }
        setContent { PaneAt(b, folder, 360, 800) }
        val host = waitHost(b)
        for ((file, itsFolder) in listOf("/srv/site/start.htm" to "/srv/site", "/INDEX.HTML" to "/")) {
            runOnIdle { host.go(Place.File(b.key, file)) }
            sees("<p>Hello</p>")
            press(WordsManageFrame.asWebPage)
            assertEquals(Place.Web(b.key, nebrio.model.wire.OpenWeb.Target.Folder(itsFolder)), host.stack.last())
        }
    }

    @Test fun `a picture is drawn and can be zoomed`() = runComposeUiTest {
        val b = bench()
        val png = tinyPng()
        b.s.files["/p/shot.png"] = png
        b.answer("files.open") { jobj("kind" to jstr("picture"), "size" to jnum(png.size.toLong()), "mime" to jstr("image/png"), "etag" to jstr("\"e\"")) }
        setContent { PaneAt(b, folder, 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.File(b.key, "/p/shot.png")) }
        waitUntil(timeoutMillis = 10_000) { onAllNodes(hasContentDescription("shot.png")).fetchSemanticsNodes().isNotEmpty() }
        onNodeWithContentDescription(WordsManageFrame.zoomIn).performClick()
        waitForIdle()
        snap("file-picture-zoomed")
    }

    @Test fun `with room for two, opening a file leaves its folder where it was`() = runComposeUiTest {
        val b = bench(Room.SideBySide); b.listed()
        b.answer("files.open") { b.ok("files.open.answer") }
        setContent { PaneAt(b, folder, 1100, 800) }
        // The order forced: the folder's rows are drawn before one is pressed, and the file is drawn before the folder
        // is looked for beside it (the folder's page now moves beside the file whole, rather than being made again).
        sees("data/")
        press(".env.example")
        sees("One booklet for each voice.")
        waitForIdle()
        onNodeWithText("data/").assertIsDisplayed()
        // One folder page, not two.
        assertEquals(1, onAllNodesWithText("data/").fetchSemanticsNodes().size)
    }

    @Test fun `with room for two, a file pressed before its folder is there - once the wrong order, now both appear and the folder is made once`() = runComposeUiTest {
        // What failed in full runs: pressing a file put the folder beside it as a page made anew, which read the folder
        // again and showed no rows until that answer came (10 s under a loaded machine). Forced here: the file is pressed
        // the moment its row is there, and the folder must neither be read again nor ever lose its rows.
        val b = bench(Room.SideBySide); b.listed()
        b.answer("files.open") { b.ok("files.open.answer") }
        setContent { PaneAt(b, folder, 1100, 800) }
        sees(".env.example")
        val lists = b.requestsOf("files.list").size
        press(".env.example")
        mainClock.autoAdvance = false
        repeat(20) {
            mainClock.advanceTimeByFrame()
            assertEquals(1, onAllNodesWithText("data/").fetchSemanticsNodes().size, "the folder's rows are there in every frame")
        }
        mainClock.autoAdvance = true
        sees("One booklet for each voice.")
        assertEquals(lists, b.requestsOf("files.list").size, "the folder beside the file is the same page, not read again")
    }

    @Test fun `the server going away keeps the folder and says it is old`() = runComposeUiTest {
        val b = bench(); b.listed()
        setContent { PaneAt(b, folder, 360, 800) }
        sees("data/")
        b.goAway()
        sees("No connection to ", seconds = 20)
        onNodeWithText("data/").assertIsDisplayed()
        // The note came in above the first row, and the list, which was at its top, shows it whole.
        waitForIdle()
        val list = nebrio.screens.Hosts.last!!.run { list(stack.last()) }
        assertEquals("old" to 0, list.layoutInfo.visibleItemsInfo.first().key to list.firstVisibleItemScrollOffset, "the note is whole in sight")
        snap("folder-old")
    }
}

/** The pane's host, found once the pane is drawn (tests use it to open a place directly). */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.waitHost(b: Bench): ManageHost {
    // The host of this bench's own app (a host left by an earlier test is not it).
    waitUntil(timeoutMillis = 10_000) { nebrio.screens.Hosts.lastApp === b.app }
    return nebrio.screens.Hosts.last!!
}

fun tinyPng(): ByteArray {
    val bmp = org.jetbrains.skia.Bitmap(); bmp.allocN32Pixels(8, 6); bmp.erase(0xFF6FE0C2.toInt())
    return org.jetbrains.skia.Image.makeFromBitmap(bmp).encodeToData(org.jetbrains.skia.EncodedImageFormat.PNG)!!.bytes
}
