package nebrio.screens

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import atlas.Pointing
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.home.WordsHomeFrame
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.parts.ScreensTheme
import nebrio.screens.talk.rowDraws
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.talk.Block
import nebrio.talk.ChatPicture
import nebrio.talk.ChatRow
import nebrio.talk.ChatState
import nebrio.talk.ViewedPicture
import nebrio.talk.Span
import nebrio.talk.WordsTalkFrame
import nebrio.testing.s
import org.junit.Test

/**
 * The whole app: the layout of every screen of the whole app at every width under a finger and a pointer,
 * a day through the app by presses at a phone's width and a desktop's, the desktop's gallery, and how much is drawn
 * again (Home with 300 sessions is ListTest's; a chat of thousands while one is written is here).
 */
@OptIn(ExperimentalTestApi::class)
class JoinedTest {

    /** Presses the last thing saying [words]: what is in front (a menu or sheet is drawn after the screen under it). */
    private fun SkikoComposeUiTest.pressInFront(words: String) {
        val all = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)
        all[all.fetchSemanticsNodes().size - 1].performClick()
    }

    /** Presses the first thing saying [words], scrolled into sight first where it sits in a scrolling list. */
    private fun SkikoComposeUiTest.press(words: String) {
        val n = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0]
        runCatching { n.performScrollTo() }
        n.performClick()
    }
    /** A card's own words: its name and where it is ("Print the alto parts, in choirbook"); two cards may share a name. */
    private fun named(c: nebrio.home.HomeCard) = c.spoken.split(", ").take(2).joinToString(", ")
    private fun SkikoComposeUiTest.key(k: Key, ctrl: Boolean = false) = onNode(hasTestTag("whole-app")).performKeyInput {
        if (ctrl) keyDown(Key.CtrlLeft)
        pressKey(k)
        if (ctrl) keyUp(Key.CtrlLeft)
    }

    // ---- layout at every width, under a finger and a pointer ----

    private val phoneWidths = listOf(320, 360, 600)
    private val deskWidths = listOf(1100, 1600)

    /** Each place of the whole app a layout is checked on: how to get there, and the list to scroll through. */
    private fun places(k: Kit): List<Triple<String, () -> Unit, String?>> {
        val key = k.app.home.inputs.value.keys.first()
        val sid = Kit.sid("choirbook")
        return listOf(
            Triple("home", { k.app.home.nav.open(LastScreen.Screen.Home) }, "home-list"),
            Triple("session", { k.app.home.nav.open(LastScreen.Screen.Session(key, sid)) }, null),
            Triple("server page", { k.app.home.servers.openPage(key) }, "server-page"),
            Triple("settings", { k.app.home.nav.open(LastScreen.Screen.Settings) }, null),
            Triple("accounts", { k.app.home.nav.open(LastScreen.Screen.Accounts(key, nebrio.model.common.AgentKind.ClaudeCode)) }, null),
            Triple("files", { k.app.home.nav.open(LastScreen.Screen.Folder(key, "")) }, null),
        )
    }

    private fun layouts(k: Kit, widths: List<Int>, height: Int, scale: Float = 1f) {
        val failures = mutableListOf<String>()
        for ((name, go, list) in places(k)) {
            go(); Thread.sleep(150)
            for (w in widths) {
                runSkikoComposeUiTest(Size(w.toFloat(), height.toFloat()), Density(1f)) {
                    setContent { Drawn(k, fontScale = scale) }
                    k.app.home.alerts.dismissBanner()
                    waitForIdle()
                    // The notices folded into one line are cut there on purpose, their end told by "…" (as in home's LayoutTest).
                    // The server's name in Home's bar is cut before the bar would wrap.
                    val chip = k.app.home.home.picture.value.top?.name
                    val folded = k.app.home.home.picture.value.notices.filter { it.folds }.joinToString(" · ") { it.title }
                    repeat(if (list != null) 3 else 1) { step ->
                        val found = problems(w.toFloat(), 1f, mayCut = { (it.length > 18 && k.room == Room.SideBySide) || it.endsWith("…") || it == folded || it == chip }, pointer = k.pointing == Pointing.Pointer)
                        val pct = (scale * 100).toInt()
                        if (found.isNotEmpty()) shame("joined_${name.replace(' ', '_')}_${w}_${k.pointing}_${pct}_$step")
                        failures += found.map { "$name at ${w}dp, ${k.pointing}, $pct%, [$step]: $it" }
                        if (list != null) { runCatching { onNode(hasTestTag(list)).performTouchInput { swipeUp() } }; waitForIdle() }
                    }
                }
            }
        }
        k.app.home.nav.open(LastScreen.Screen.Home)
        assertTrue(failures.isEmpty(), failures.distinct().joinToString("\n"))
    }

    private fun SkikoComposeUiTest.shame(name: String) {
        val dir = File("build/layout-failures").apply { mkdirs() }
        javax.imageio.ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(dir, "$name.png"))
        // And what the checker read, beside it.
        File(dir, "$name.txt").writeText(onRoot(useUnmergedTree = true).printToString(maxDepth = 60))
    }

    @Test fun `every screen of the joined app at a phone's widths, under a finger`() =
        Kit(pointing = Pointing.Touch).use { k -> k.pair(edit = Kit::calm); layouts(k, phoneWidths, 900) }

    @Test fun `every screen of the joined app at a phone's widths, under a pointer`() =
        Kit(pointing = Pointing.Pointer).use { k -> k.pair(edit = Kit::calm); layouts(k, phoneWidths, 900) }

    @Test fun `every screen of the joined app side by side, under a pointer`() =
        Kit(desktop = true, pointing = Pointing.Pointer).use { k -> k.pair(edit = Kit::calm); layouts(k, deskWidths, 800) }

    @Test fun `every screen of the joined app side by side, under a finger`() =
        Kit(desktop = true, pointing = Pointing.Touch).use { k -> k.pair(edit = Kit::calm); layouts(k, deskWidths, 800) }

    // the same at 200% text, every width, under a finger and a pointer.
    @Test fun `every screen of the joined app at a phone's widths with text at 200 percent, under a finger`() =
        Kit(pointing = Pointing.Touch).use { k -> k.pair(edit = Kit::calm); layouts(k, phoneWidths, 900, 2f) }

    @Test fun `every screen of the joined app at a phone's widths with text at 200 percent, under a pointer`() =
        Kit(pointing = Pointing.Pointer).use { k -> k.pair(edit = Kit::calm); layouts(k, phoneWidths, 900, 2f) }

    @Test fun `every screen of the joined app side by side with text at 200 percent, under a pointer`() =
        Kit(desktop = true, pointing = Pointing.Pointer).use { k -> k.pair(edit = Kit::calm); layouts(k, deskWidths, 800, 2f) }

    @Test fun `every screen of the joined app side by side with text at 200 percent, under a finger`() =
        Kit(desktop = true, pointing = Pointing.Touch).use { k -> k.pair(edit = Kit::calm); layouts(k, deskWidths, 800, 2f) }

    // ---- a day through the app by presses ----

    /**
     * The day both widths share, by presses: pairing, a session begun, an ask answered, a message with a file, its
     * model changed from Home's menu, a file read, an account looked at, the server gone and back, Back through it all.
     */
    private fun SkikoComposeUiTest.day(k: Kit, wide: Boolean) {
        val p = { k.app.home.home.picture.value }
        fun card(suffix: String) = p().groups.flatMap { it.cards }.first { it.sessionId == Kit.sid(suffix) }
        fun openCard(c: nebrio.home.HomeCard) {
            seek(named(c))
            onAllNodes(hasContentDescription(named(c), substring = true))[0].performClick()
            waitFor("session ${named(c)}") { k.app.screen.value == LastScreen.Screen.Session(c.server, c.sessionId) && tagged("session:" + c.sessionId.value) }
        }
        // Pairing: the link on the clipboard, pasted.
        val (s, g) = k.server(edit = { Kit.calm(it) })
        waitFor("welcome") { k.app.home.welcome.picture.value.showing !is nebrio.home.WelcomePicture.Showing.Nothing }
        k.w.parts.clipboard.clipboard = s.link(listOf(g.address))
        val first = k.app.home.welcome.picture.value.showing
        if (first is nebrio.home.WelcomePicture.Showing.FirstMeeting) press((listOf(first.primary) + first.others).first { it.does == nebrio.home.WayIn.Does.Paste }.label)
        else k.app.home.welcome.paste()
        // Whose link it is stands there first; the person says that it is the one.
        waitFor("which one") { has(nebrio.home.WordsPairing.pair) }
        press(nebrio.home.WordsPairing.pair)
        waitFor("paired", 20_000) { k.app.connections.pairing.attempt.value?.stage is nebrio.model.connection.PairingAttempt.Stage.Paired }
        k.app.home.welcome.close()
        waitFor("home with its sessions", 20_000) { !p().nothingPaired && p().groups.isNotEmpty() && tagged("home-list") }
        k.app.home.alerts.dismissBanner()
        val key = k.app.home.inputs.value.keys.first()
        // A session begun: Ctrl+N, a task, Start.
        key(Key.N, ctrl = true)
        waitFor("the new session's sheet") { k.app.talk.sheet.picture.value != null && tagged(nebrio.screens.talk.StartTags.task) }
        typeInto(nebrio.screens.talk.StartTags.task, "Make the importer skip empty lines")
        // Its folder: picked from the recent ones.
        if (k.app.talk.sheet.picture.value?.folder == null) {
            onNode(hasTestTag(nebrio.screens.talk.StartTags.folder)).performClick()
            waitFor("folders") { k.app.talk.sheet.picture.value?.folders.orEmpty().isNotEmpty() && has(k.app.talk.sheet.picture.value!!.folders.first().name) }
            // The sheet's row: the last of its words drawn (the sheet is over the list, which may say the same name).
            val name = k.app.talk.sheet.picture.value!!.folders.first().name
            onAllNodes(hasText(name), useUnmergedTree = true).fetchSemanticsNodes().size.let { n -> onAllNodes(hasText(name), useUnmergedTree = true)[n - 1].performClick() }
        }
        waitFor("can start", 20_000) { k.app.talk.sheet.picture.value?.start?.can == true }
        onNode(hasTestTag(nebrio.screens.talk.StartTags.start)).performClick()
        waitFor("started") { s.requests.any { it.s("type") == "session.start" } }
        // The session it started opens by itself; going Home before that would be overtaken by it.
        waitFor("the started one opened", 20_000) { k.app.screen.value is LastScreen.Screen.Session }
        k.app.talk.sheet.close()
        waitFor("sheet closed") { k.app.talk.sheet.picture.value == null }
        k.app.home.nav.open(LastScreen.Screen.Home)
        // An ask answered on its card: allowed where the core offers it there, else refused (the core offers no Allow
        // for a command shown cut or with a secret hidden, on the card or in its session).
        waitFor("an ask") { p().groups.flatMap { it.cards }.any { it.ask?.allow != null || it.ask?.refuse != null } }
        val cards = p().groups.flatMap { it.cards }
        val asking = cards.firstOrNull { it.ask?.allow != null } ?: cards.first { it.ask?.refuse != null }
        // A banner over the list has the same words on it; it is put away first, so that the card's own button is pressed.
        waitFor("no banner") { k.app.home.alerts.dismissBanner(); k.app.home.alerts.banner.value == null }
        seek(named(asking))
        press(asking.ask!!.allow ?: asking.ask!!.refuse!!)
        waitFor("answered") { s.requests.any { it.s("type")?.contains("answer") == true || it.s("type")?.startsWith("ask") == true } }
        // A message with a file.
        openCard(card("choirbook"))
        k.w.localFiles.put("notes-1", "skip blank lines".encodeToByteArray())
        press(WordsTalkFrame.more)
        waitFor("attach sheet") { has(WordsTalkFrame.files) }
        press(WordsTalkFrame.files)
        waitFor("attached") { has("notes.txt", substring = true) }
        typeInto(nebrio.screens.talk.BoxTags.field, "Here are my notes")
        onNode(hasTestTag(nebrio.screens.talk.BoxTags.send)).performClick()
        waitFor("sent", 20_000) { s.requests.any { it.s("type") == "message.send" } }
        // Home's menu changes its model.
        if (!wide) { key(Key.Escape); waitFor("home") { k.app.screen.value == LastScreen.Screen.Home } }
        val choirbook = card("choirbook")
        seek(named(choirbook))
        if (k.pointing == Pointing.Pointer) onAllNodes(hasContentDescription(named(choirbook), substring = true))[0].performMouseInput { rightClick(Offset(30f, 10f)) }
        else onAllNodes(hasContentDescription(named(choirbook), substring = true))[0].performTouchInput { longClick() }
        waitFor("menu") { p().menu != null && has(nebrio.talk.WordsTalkFrame.bandModel) }
        pressInFront(nebrio.talk.WordsTalkFrame.bandModel)
        waitFor("models", 20_000) { k.app.screen.value is LastScreen.Screen.Session && has(WordsTalkFrame.modelEffort) &&
            k.app.session(key, choirbook.sessionId).picture.value.changes.models?.models?.isNotEmpty() == true }
        val other = k.app.session(key, choirbook.sessionId).picture.value.changes.models!!.models.first { !it.current }
        pressInFront(other.label)
        waitFor("model asked") { s.requests.any { it.s("type") == "session.set_model" } }
        key(Key.Escape)
        // A file read, from the session's details.
        if (!wide) press(WordsTalkFrame.aboutSession)
        val filesTab = WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session)
        waitFor("details") { tagged(nebrio.screens.talk.DetailsTags.parts) && has(filesTab) }
        onAllNodes(hasText(filesTab) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), useUnmergedTree = true)[0].also { runCatching { it.performScrollTo() } }.performClick()
        waitFor("files link") { tagged(nebrio.screens.talk.DetailsTags.projectFiles) }
        onNode(hasTestTag(nebrio.screens.talk.DetailsTags.projectFiles)).performScrollTo().performClick()
        // Beside the session where the window has room, a screen of their own where it hasn't.
        waitFor("files", 20_000) { if (wide) k.app.window.picture.value.pane is nebrio.model.device.PaneContent.Files && tagged("session-pane") else k.app.screen.value is LastScreen.Screen.Folder }
        waitFor("a file listed", 20_000) { onAllNodes(hasText(".env.example", substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() || has("src/") }
        if (has(".env.example")) { press(".env.example"); waitFor("read", 20_000) { s.requests.any { it.s("type") == "files.open" } } }
        // An account looked at.
        if (wide) { press(nebrio.window.WordsWindow.closePane); waitFor("the pane closed") { !tagged("session-pane") } }
        k.app.home.nav.open(LastScreen.Screen.Session(key, choirbook.sessionId))
        waitFor("session again") { tagged("session:" + choirbook.sessionId.value) }
        if (!wide) press(WordsTalkFrame.aboutSession)
        val chatTab = WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session)
        waitFor("details again") { tagged(nebrio.screens.talk.DetailsTags.parts) && has(chatTab) }
        onAllNodes(hasText(chatTab) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), useUnmergedTree = true)[0].also { runCatching { it.performScrollTo() } }.performClick()
        waitFor("account link") { has(WordsHomeFrame.openAccount) }
        onAllNodes(hasText(WordsHomeFrame.openAccount), useUnmergedTree = true)[0].performScrollTo().performClick()
        waitFor("account") { k.app.screen.value is LastScreen.Screen.Accounts }
        // The server gone, and back.
        g.refuse(); g.dropAll()
        waitFor("gone", 30_000) { k.app.home.inputs.value.view(key)?.live == false }
        g.reopen(); k.app.connections.retryNow(key)
        waitFor("back", 30_000) { k.app.home.inputs.value.view(key)?.live == true }
        // Back through everything, to Home, and Back once more warns.
        repeat(12) { if (k.app.screen.value != LastScreen.Screen.Home) { key(Key.Escape); waitForIdle() } }
        waitFor("home at the end") { k.app.screen.value == LastScreen.Screen.Home && tagged("home-list") }
        // Escape has nothing left to go back from; the device's own Back says so before it leaves.
        key(Key.Escape); waitForIdle(); assertTrue(!tagged("passing-note") && k.app.screen.value == LastScreen.Screen.Home)
        k.app.home.nav.back()
        waitFor("the note before leaving") { tagged("passing-note") }
    }

    private fun files() = listOf(nebrio.talk.LocalFileRef("notes-1", "notes.txt", "text/plain", nebrio.talk.LocalFileRef.Kind.File))

    @Test fun `a day at a phone's width, by presses, and Back through everything`() = Kit(chooseFiles = { files() }).use { k ->
        runSkikoComposeUiTest(Size(360f, 800f), Density(1f)) {
            setContent { Drawn(k) }
            day(k, wide = false)
        }
    }

    @Test fun `the same day at a desktop's width, with a pointer`() = Kit(desktop = true, pointing = Pointing.Pointer, chooseFiles = { files() }).use { k ->
        runSkikoComposeUiTest(Size(1100f, 800f), Density(1f)) {
            setContent { Drawn(k) }
            day(k, wide = true)
        }
    }

    @Test fun `a day at a desktop's width, with a pointer - three panes, a menu where pressed, and dragged widths kept`() =
        Kit(desktop = true, pointing = Pointing.Pointer).use { k ->
            val a = k.pair(edit = Kit::calm)
            val p = { k.app.home.home.picture.value }
            val panes = Panes()
            runSkikoComposeUiTest(Size(1100f, 760f), Density(1f)) {
                setContent { Drawn(k) { WholeApp(k.app, k.where, panes) } }
                k.app.home.alerts.dismissBanner()
                waitFor("list, nothing chosen") { tagged("home-list") && has(WordsHomeFrame.nothingChosen) }
                val card = p().groups.first { it.group == Group.Resting }.cards.first()
                seek(named(card))
                onAllNodes(hasContentDescription(named(card), substring = true))[0].performClick()
                // List, session and details side by side.
                waitFor("three panes") { tagged("home-list") && tagged("session:" + card.sessionId.value) && tagged("session-details") }
                val list = onNode(hasTestTag("home-list")).fetchSemanticsNode().boundsInRoot
                val session = onNode(hasTestTag("session:" + card.sessionId.value)).fetchSemanticsNode().boundsInRoot
                assertTrue(list.right <= session.left + 1f, "the list beside the session: $list / $session")
                // The details lead to the files beside the list.
                onAllNodes(hasText(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session)) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), useUnmergedTree = true)[0]
                    .also { runCatching { it.performScrollTo() } }.performClick()
                waitFor("files link") { tagged(nebrio.screens.talk.DetailsTags.projectFiles) }
                onNode(hasTestTag(nebrio.screens.talk.DetailsTags.projectFiles)).performScrollTo().performClick()
                waitFor("files beside the list") { k.app.window.picture.value.pane is nebrio.model.device.PaneContent.Files && tagged("manage:Folder") && tagged("home-list") }
                assertTrue(tagged("session:" + card.sessionId.value), "and beside the session")
                key(Key.Escape)
                waitFor("the details again") { k.app.window.picture.value.pane == null && tagged("session-details") }
                // The secondary button opens the card's menu where it was pressed.
                val cardNode = onAllNodes(hasContentDescription(named(card), substring = true))[0]
                val at = cardNode.fetchSemanticsNode().boundsInRoot
                cardNode.performMouseInput { rightClick(Offset(40f, 10f)) }
                waitFor("menu at the press") { p().menu != null && onAllNodes(hasText(WordsHomeFrame.rules), useUnmergedTree = true).fetchSemanticsNodes().size > 1 }
                val rules = onAllNodes(hasText(WordsHomeFrame.rules), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }.minBy { it.left } // The details' tab has the same word.
                // From the press point: beside it to the end side, and below it, or above it when there is no room below.
                val press = Offset(at.left + 40f, at.top + 10f)
                assertTrue(rules.left >= press.x && rules.left <= press.x + 60f && (rules.top >= press.y || rules.bottom <= press.y),
                    "the menu opens at the press point: $rules from $press")
                key(Key.Escape)
                waitFor("menu closed") { p().menu == null && onAllNodes(hasText(WordsHomeFrame.rules), useUnmergedTree = true).fetchSemanticsNodes().size < 2 }
                waitForIdle()
                // The list's width is dragged, and kept on another screen.
                val before = onNode(hasTestTag("home-list")).fetchSemanticsNode().boundsInRoot.width
                onAllNodes(hasContentDescription(WordsHomeFrame.listWidth), useUnmergedTree = true)[0].performMouseInput {
                    moveTo(center); press(); repeat(8) { moveBy(Offset(-10f, 0f)) }; release()
                }
                waitFor("narrower") { onNode(hasTestTag("home-list")).fetchSemanticsNode().boundsInRoot.width < before - 40f }
                val dragged = k.app.window.picture.value.layout.listWidth
                assertTrue(dragged < 320, "$dragged")
                k.app.home.servers.openPage(a.key)
                waitFor("server page beside") { tagged("server-page") && tagged("home-list") }
                assertEquals(dragged, k.app.window.picture.value.layout.listWidth)
                assertTrue(onNode(hasTestTag("home-list")).fetchSemanticsNode().boundsInRoot.width < before - 40f, "the width is kept")
                // Back through everything.
                key(Key.Escape)
                waitFor("back to the session") { k.app.screen.value is LastScreen.Screen.Session }
                key(Key.Escape)
                waitFor("home") { k.app.screen.value == LastScreen.Screen.Home }
            }
        }

    // ---- the desktop's gallery, once ----

    @Test fun `the joined desktop's gallery at 1100 and 1600dp with a pointer`() = Kit(desktop = true, pointing = Pointing.Pointer).use { k ->
        val a = k.pair(edit = Kit::calm)
        val dir = galleryOf("joined")
        fun shot(name: String, w: Int, h: Int) {
            k.app.home.alerts.dismissBanner()
            Thread.sleep(200)
            shoot(File(dir, "$name.png"), w, h) { Drawn(k) }
        }
        for ((w, h) in listOf(1100 to 760, 1600 to 900)) {
            k.app.home.nav.open(LastScreen.Screen.Home); shot("home_${w}", w, h)
            k.app.home.nav.open(LastScreen.Screen.Session(a.key, Kit.sid("choirbook"))); shot("session_three_panes_${w}", w, h)
            k.app.home.nav.open(LastScreen.Screen.Folder(a.key, "")); shot("files_beside_list_${w}", w, h)
            k.app.home.servers.openPage(a.key); shot("server_page_${w}", w, h)
            k.app.home.nav.open(LastScreen.Screen.Settings); shot("settings_${w}", w, h)
            k.app.home.nav.open(LastScreen.Screen.Home)
            // The card menu's shots are taken where a card is really pressed: the test below.
        }
        assertTrue(dir.listFiles()!!.count { it.extension == "png" } >= 10)
    }

    // ---- how much is drawn again ----

    @Test fun `the card menu pictured where the secondary button pressed, at 1100 and 1600dp`() = Kit(desktop = true, pointing = Pointing.Pointer).use { k ->
        k.pair(edit = Kit::calm)
        val dir = galleryOf("joined")
        val p = { k.app.home.home.picture.value }
        for ((w, h) in listOf(1100 to 760, 1600 to 900)) runSkikoComposeUiTest(Size(w.toFloat(), h.toFloat()), Density(1f)) {
            setContent { Drawn(k) }
            k.app.home.alerts.dismissBanner()
            waitFor("list") { tagged("home-list") }
            val card = p().groups.first { it.group == Group.Resting }.cards.first()
            seek(named(card))
            val node = onAllNodes(hasContentDescription(named(card), substring = true))[0]
            val at = node.fetchSemanticsNode().boundsInRoot
            node.performMouseInput { rightClick(Offset(60f, 20f)) }
            waitFor("menu") { p().menu != null && has(WordsHomeFrame.rules) }
            waitForIdle()
            val rules = onAllNodes(hasText(WordsHomeFrame.rules), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }.minBy { it.left } // The details' tab has the same word.
            assertTrue(rules.left >= at.left + 60f && rules.left <= at.left + 120f, "at the press point: $rules from $at")
            javax.imageio.ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(dir, "card_menu_$w.png"))
            key(Key.Escape)
            waitFor("closed") { p().menu == null }
        }
    }

    @Test fun `a chat of three thousand entries - writing the last redraws only it`() {
        fun reply(i: Int, words: String, writing: Boolean = false) =
            ChatRow.Reply("r$i", listOf(Block.Paragraph(listOf(Span.Text(words)))), writing, null, words)
        val rows = List(3000) { reply(it, "Entry $it of the long conversation.") }
        val pic = MutableStateFlow(ViewedPicture.empty("attic-box").let { it.copy(chat = ChatPicture.Empty.copy(rows = rows, state = ChatState.Shown, atEnd = true, reachedStart = true)) })
        val where = PlainSurroundings()
        // Held once, as the joint holds its SessionScreenDoes (a new one each time would redraw every row).
        val does = object : nebrio.screens.talk.SessionDoes {}
        runSkikoComposeUiTest(Size(360f, 800f), Density(1f)) {
            // The count is the whole run's: what other tests in this process drew before is taken off.
            val base = rowDraws.get()
            setContent {
                ScreensTheme {
                    val p by pic.collectAsState()
                    atlas.AtlasRoot(Modifier.fillMaxSize()) { nebrio.screens.talk.SessionPane(p, does, where) }
                }
            }
            waitForIdle()
            val first = rowDraws.get() - base
            assertTrue(first < 80, "lazily: $first rows drawn of 3000")
            // The last entry is written word by word, twenty times.
            val before = rowDraws.get()
            for (n in 1..20) {
                val words = "The answer, word " + (1..n).joinToString(" ")
                pic.value = pic.value.copy(chat = pic.value.chat.copy(rows = rows.dropLast(1) + reply(2999, words, writing = true)))
                waitForIdle()
            }
            val redrawn = rowDraws.get() - before
            assertTrue(redrawn <= 20, "only the entry being written is drawn again: $redrawn rows for 20 changes")
        }
    }
}
