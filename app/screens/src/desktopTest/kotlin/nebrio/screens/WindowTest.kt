package nebrio.screens

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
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
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.unit.Density
import atlas.Pointing
import java.io.File
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import nebrio.home.MenuItem
import nebrio.model.device.LastScreen
import nebrio.model.device.PaneContent
import nebrio.model.device.SwipeAction
import nebrio.screens.talk.BoxTags
import nebrio.screens.talk.ChangedTags
import nebrio.screens.talk.ChatTags
import nebrio.screens.talk.FactTags
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.talk.ChatRow
import nebrio.talk.LocalFileRef
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsToolCalls
import nebrio.testing.s
import nebrio.testing.set
import nebrio.window.WordsWindow

/** The desktop's window whole: its three panes and their lines, narrow windows, one step back at a time, the tray's one word, drops, and a link from another start. */
@OptIn(ExperimentalTestApi::class)
class WindowTest {
    private val drops = Drops()
    private fun kit(tray: Boolean = true) = Kit(desktop = true, tray = tray, pointing = Pointing.Pointer)
    private fun window(k: Kit, w: Int, h: Int = 800, body: SkikoComposeUiTest.() -> Unit) = runSkikoComposeUiTest(Size(w.toFloat(), h.toFloat()), Density(1f)) {
        val where = object : Surroundings by k.where { override val drops = this@WindowTest.drops }
        setContent { Drawn(k) { WholeApp(k.app, where) } }
        k.app.home.alerts.dismissBanner(); waitForIdle(); body()
    }
    private fun SkikoComposeUiTest.rect(tag: String): Rect = onNode(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
    private fun SkikoComposeUiTest.press(words: String) { onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick(); waitForIdle() }
    private fun SkikoComposeUiTest.key(k: Key, alt: Boolean = false) { onNode(hasTestTag("whole-app")).performKeyInput { if (alt) withKeyDown(Key.AltLeft) { pressKey(k) } else pressKey(k) }; waitForIdle() }
    private fun SkikoComposeUiTest.drag(line: String, by: Int) {
        onAllNodes(hasContentDescription(line), useUnmergedTree = true)[0].performMouseInput { moveTo(center); press(); repeat(abs(by) / 10) { moveBy(Offset(if (by < 0) -10f else 10f, 0f)) }; release() }
        waitForIdle()
    }
    private fun whole(snap: nebrio.model.wire.JsonObject) { Kit.calm(snap); nebrio.screens.talk.partThree(snap) }
    private val choirbook = Kit.sid("choirbook")
    private fun session(k: Kit, a: Paired) { k.app.home.nav.open(LastScreen.Screen.Session(a.key, choirbook)) }
    private val at = "session:" + choirbook.value

    @Test fun `three panes in a wide window, chosen in the row over the pane, closed by its key`() = kit().use { k ->
        val a = k.pair(edit = ::whole); session(k, a)
        window(k, 1500) {
            waitFor("list, session, details") { tagged("home-list") && tagged(at) && tagged("session-details") }
            onNode(hasTestTag(FactTags.changed)).performClick()
            waitFor("what changed in the pane") { tagged("session-pane") && tagged(ChangedTags.page) }
            assertTrue(tagged(BoxTags.field), "the chat stays beside it"); assertTrue(!tagged("session-details"), "the details give their place")
            val list = rect("home-list"); val s = rect(at); val p = rect("session-pane")
            assertTrue(list.right <= s.left + 1 && abs(p.width - 440f) < 2f && p.right > 1498f, "$list $s $p")
            shot("window-three-panes")
            onAllNodes(hasText(WordsWindow.pane(PaneContent.Terminal)) and hasAnyAncestor(hasTestTag("pane-tabs")), useUnmergedTree = true)[0].performClick()
            waitFor("the terminal in the pane") { tagged("terminal") && k.app.window.picture.value.pane == PaneContent.Terminal }
            onAllNodes(hasText(WordsWindow.pane(PaneContent.Files(null))) and hasAnyAncestor(hasTestTag("pane-tabs")), useUnmergedTree = true)[0].performClick()
            waitFor("the files in the pane") { tagged("manage:Folder") && !tagged("terminal") }
            press(WordsWindow.closePane)
            waitFor("the details again") { !tagged("session-pane") && tagged("session-details") }
        }
    }

    @Test fun `a narrow window shows one at a time, and Back and Escape take one step`() = kit().use { k ->
        val a = k.pair(edit = ::whole)
        window(k, 700) {
            waitFor("the list alone") { tagged("home-list") }
            session(k, a); waitFor("the session alone") { tagged(at) && !tagged("home-list") }
            press(WordsTalkFrame.iconTerminal)
            waitFor("the terminal alone") { tagged("terminal") && !tagged(BoxTags.field) }
            shot("window-narrow-terminal")
            // The keys are the terminal's until they are given back; then Escape is the window's.
            k.app.session(a.key, choirbook).terminal.keysTo(nebrio.model.device.KeysTo.Window)
            key(Key.Escape); waitFor("the session") { tagged(BoxTags.field) && !tagged("terminal") }
            press(WordsTalkFrame.aboutSession); waitFor("its details over it") { tagged(FactTags.changed) }
            onNode(hasTestTag(FactTags.changed)).performClick(); waitFor("what changed alone") { tagged(ChangedTags.page) && !tagged(BoxTags.field) }
            key(Key.DirectionLeft, alt = true); waitFor("the session again") { tagged(BoxTags.field) }
            key(Key.Escape); waitFor("the list") { tagged("home-list") && !tagged(at) }
            key(Key.Escape); assertEquals(LastScreen.Screen.Home, k.app.screen.value)
        }
    }

    @Test fun `Escape in a wide window puts away what lies over it, then the pane, then the session`() = kit().use { k ->
        val a = k.pair(edit = ::whole); session(k, a)
        window(k, 1300) {
            waitFor("the session") { tagged(at) }
            k.app.window.openPane(PaneContent.Changes); waitFor("the pane") { tagged("session-pane") }
            onAllNodes(hasTestTag(nebrio.screens.talk.SessionTags.name), useUnmergedTree = true)[0].performClick()
            waitFor("its choices") { has(WordsTalkFrame.sheetRename, substring = true) || k.app.home.home.picture.value.menu != null || has(nebrio.home.WordsHomeFrame.rules) }
            key(Key.Escape); assertTrue(tagged("session-pane"), "only the box went")
            key(Key.Escape); waitFor("the pane closed") { !tagged("session-pane") }; assertTrue(tagged(at))
            key(Key.Escape); waitFor("nothing chosen") { !tagged(at) && tagged("home-list") }
        }
    }

    @Test fun `dragged widths are kept for the next start, and where the window is too small the list goes first`() = kit().use { k ->
        val a = k.pair(edit = ::whole); session(k, a); k.app.window.openPane(PaneContent.Changes)
        window(k, 1600) {
            waitFor("three") { tagged("session-pane") && tagged("home-list") }
            val l = rect("home-list").width; val p = rect("session-pane").width
            drag(nebrio.home.WordsHomeFrame.listWidth, 60); drag(nebrio.talk.WordsTalkFrame.paneWidth, -100)
            waitFor("wider") { rect("home-list").width > l + 40 && rect("session-pane").width > p + 80 }
            assertEquals(k.app.window.picture.value.layout, k.app.home.store.value.window, "kept once the line rests")
        }
        val kept = k.app.home.store.value.window!!
        window(k, 920) { waitFor("the session and the pane") { tagged(at) && tagged("session-pane") && !tagged("home-list") }; shot("window-pane-without-list"); assertEquals(kept.listWidth, k.app.window.picture.value.layout.listWidth) }
        window(k, 1600) { waitFor("as they were") { tagged("home-list") && tagged("session-pane") && abs(rect("home-list").width - kept.listWidth) < 2f && abs(rect("session-pane").width - kept.paneWidth) < 2f } }
    }

    @Test fun `without a tray it is said once, and never again once read`() = kit(tray = false).use { k ->
        k.pair(edit = ::whole); k.app.window.tray(false)
        window(k, 1100) {
            waitFor("said") { has(WordsWindow.noTray) }; shot("window-no-tray")
            press(nebrio.screens.parts.ScreenStrings.close); waitFor("read") { !has(WordsWindow.noTray) }
        }
        k.app.window.tray(false); assertNull(k.app.window.picture.value.noTray)
    }

    @Test fun `in a narrow window the banner keeps below what is said of the tray and below the page's bar`() = kit(tray = false).use { k ->
        k.pair(); k.app.window.tray(false)
        runSkikoComposeUiTest(Size(480f, 800f), Density(1f)) {
            setContent { Drawn(k) }
            waitFor("both") { has(WordsWindow.noTray) && tagged("banner") }; waitForIdle()
            val note = onAllNodes(hasText(WordsWindow.noTray), useUnmergedTree = true)[0].fetchSemanticsNode().boundsInRoot
            assertTrue(rect("banner").top >= note.bottom + 48f, "${rect("banner")} over $note"); shot("window-narrow-banner")
            // A plan's answers in the banner stand as every no and yes: side by side, the no at the start.
            val (yes, no) = k.app.home.alerts.banner.value!!.notification.buttons.map { b -> onAllNodes(hasText(b.label) and hasAnyAncestor(hasTestTag("banner")), useUnmergedTree = true)[0].fetchSemanticsNode().boundsInRoot }
            assertTrue(no.right < yes.left && abs(no.center.y - yes.center.y) < 2f, "$no beside $yes")
            press(nebrio.screens.parts.ScreenStrings.close); waitFor("the note read") { !has(WordsWindow.noTray) }
        }
    }

    private val notes = listOf(LocalFileRef("notes-1", "notes.txt", "text/plain", LocalFileRef.Kind.File))

    @Test fun `files let go over a session are attached to it, elsewhere it is said where they can go`() = kit().use { k ->
        val a = k.pair(edit = ::whole); k.w.localFiles.put("notes-1", "skip blank lines".encodeToByteArray()); session(k, a)
        window(k, 1300) {
            waitFor("the session") { tagged(at) && tagged("home-list") }
            val s = rect(at).center; val l = rect("home-list").center
            runOnIdle { drops.over(s.x, s.y) }; waitFor("said over the session") { tagged("drop-here") && has(WordsWindow.dropHere) }; shot("window-drop-on-session")
            runOnIdle { drops.over(l.x, l.y) }; waitFor("said over the list") { tagged("drop-cannot") && !tagged("drop-here") }; shot("window-drop-elsewhere")
            runOnIdle { drops.dropped(k.app, l.x, l.y, notes) }; waitFor("nothing attached") { has(WordsWindow.dropCannot) && !tagged("drop-cannot") }
            assertTrue(k.app.session(a.key, choirbook).picture.value.box.attachments.isEmpty())
            runOnIdle { drops.over(s.x, s.y); drops.dropped(k.app, s.x, s.y, notes) }
            waitFor("attached") { !tagged("drop-here") && k.app.session(a.key, choirbook).picture.value.box.attachments.size == 1 && has("notes.txt", substring = true) }
            assertTrue(a.s.requests.none { it.members["type"].toString().contains("message.send") }, "never sent by itself")
            k.app.home.home.newSession(); waitFor("the form") { k.app.talk.sheet.picture.value != null }
            runOnIdle { drops.over(l.x, l.y) }; waitFor("said over the form") { tagged("drop-here") }
            runOnIdle { drops.dropped(k.app, l.x, l.y, notes) }; waitFor("in the form") { k.app.talk.sheet.picture.value!!.files.size == 1 }; shot("window-drop-in-form")
        }
    }

    @Test fun `a link another start handed over is asked about, anything else is dropped`() = kit().use { k ->
        k.pair(edit = ::whole); val (s, g) = k.server("vestry")
        window(k, 1300) {
            for (bad in listOf("https://example.com", "show", "", "x".repeat(5_000))) assertTrue(!k.app.window.openedLink(bad.toByteArray()))
            assertNull(k.app.connections.pairing.question.value)
            assertTrue(k.app.window.openedLink(s.link(listOf(g.address)).toByteArray()))
            waitFor("asked") { k.app.connections.pairing.question.value != null }; waitForIdle(); shot("window-link-asked")
            assertNotNull(k.app.connections.pairing.question.value); assertEquals(1, k.app.connections.views.value.size, "nothing paired")
        }
    }

    @Test fun `the list is narrowed from its one field and ordered from a small box under its key, and an unread session is marked until it is opened`() = kit().use { k ->
        val a = k.pair(edit = ::whole); val p = { k.app.home.home.picture.value }
        window(k, 1300) {
            waitFor("the list") { tagged("home-list") && p().groups.isNotEmpty() }
            val all = p().groups.sumOf { it.cards.size }
            typeInto(nebrio.screens.home.HomeTags.find, "choir"); waitFor("offered") { p().finding.offers.any { it.label == "choirbook" } }; shot("window-find-offers")
            val box = onNode(hasTestTag(nebrio.screens.home.HomeTags.offers), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue(box.right < 480f, "under the field, over the list: $box")
            press("Project choirbook"); waitFor("narrowed") { p().finding.words.size == 1 && p().groups.sumOf { it.cards.size } < all }; shot("window-find-word")
            press(p().finding.words.single().spoken); waitFor("all again") { p().finding.empty && p().groups.sumOf { it.cards.size } == all }
            press(nebrio.home.WordsHomeFrame.closeSearch); press(nebrio.home.WordsHomeFrame.iconOrder); waitFor("the orders") { has(nebrio.home.WordsHomeFrame.orderTitle) }; assertTrue(!has(nebrio.home.WordsHomeFrame.swipeLeft), "a mouse swipes no card"); shot("window-order-box")
            val other = p().arranging.orders.first { it.first != p().arranging.order }
            press(other.second); waitFor("ordered, and the box closed") { p().arranging.order == other.first && nebrio.screens.home.HomeUi.of(k.app).sheet.value == null }
            onNode(hasTestTag("whole-app")).performKeyInput { withKeyDown(Key.CtrlLeft) { pressKey(Key.F) } }
            waitFor("the field has the keys") { onAllNodes(isFocused() and hasAnyAncestor(hasTestTag(nebrio.screens.home.HomeTags.find)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }; k.app.home.home.find("ferry"); waitFor("found") { p().finding.typed == "ferry" }; shot("window-find")
            key(Key.Escape)
            waitFor("the list again") { p().finding.empty && p().groups.isNotEmpty() }
            a.changed(Kit.session("reports").also { it["lastReadableAt"] = nebrio.testing.jnum(T0 + 60_000) })
            waitFor("a new reply marked") { p().groups.flatMap { it.cards }.any { it.unread && it.spoken.contains(nebrio.home.WordsHome.unread) } }
            val card = p().groups.flatMap { it.cards }.first { it.unread }
            k.app.home.nav.open(LastScreen.Screen.Session(card.server, card.sessionId)); waitFor("read") { p().groups.flatMap { it.cards }.first { it.sessionId == card.sessionId }.unread == false }
        }
    }

    @Test fun `no card is swiped on the desktop, and its menu has by mouse and by key what a swipe does on a phone`() = kit().use { k ->
        val a = k.pair(edit = ::whole); val p = { k.app.home.home.picture.value }
        window(k, 1300) {
            waitFor("the list") { tagged("home-list") && p().groups.isNotEmpty() }
            k.app.home.home.swipes(SwipeAction.TakeOff, SwipeAction.Stop)
            val card = p().groups.flatMap { it.cards }.first { it.group == nebrio.model.sessions.Group.Working && !it.faded }
            fun node() = onAllNodes(hasContentDescription(card.title.text, substring = true))[0]
            onNode(hasTestTag("home-list")).performScrollToNode(hasContentDescription(card.title.text, substring = true)); waitForIdle()
            val at = node().fetchSemanticsNode().boundsInRoot; val before = k.app.screen.value; val asked = a.s.requests.size
            fun nothing(how: String) {
                waitForIdle()
                assertEquals(at, node().fetchSemanticsNode().boundsInRoot, how); assertEquals(before, k.app.screen.value, how)
                assertTrue(a.s.requests.drop(asked).none { it.s("type") == "session.stop" || it.s("type") == "session.take_off" } && p().menu == null, how)
            }
            node().performTouchInput { swipeLeft() }; nothing("a finger to the left"); node().performTouchInput { swipeRight() }; nothing("a finger to the right")
            for (by in listOf(-30f, 30f)) { node().performMouseInput { moveTo(center); press(); repeat(6) { moveBy(Offset(by, 0f)) }; release() }; nothing("the mouse by $by") }
            val whatSwipesDo = setOf(MenuItem.Does.MarkRead, MenuItem.Does.TakeOff, MenuItem.Does.StopTurn, MenuItem.Does.Rename, MenuItem.Does.Restart)
            node().performMouseInput { rightClick(Offset(30f, 10f)) }; waitFor("its menu") { p().menu != null }
            assertTrue(p().menu!!.items.map { it.does }.containsAll(whatSwipesDo), "${p().menu!!.items.map { it.does }}")
            key(Key.Escape); waitFor("closed") { p().menu == null }
            node().performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus); node().performKeyInput { pressKey(Key.Menu) }
            waitFor("its menu by key") { p().menu != null && has(WordsToolCalls.stopTurn) }
            onAllNodes(hasText(WordsToolCalls.stopTurn), useUnmergedTree = true)[0].performClick()
            waitFor("stopped") { a.s.requests.drop(asked).count { it.s("type") == "session.stop" } == 1 }
        }
    }

    @Test fun `a message's own menu opens by the other button and by key`() = kit().use { k ->
        val a = k.pair(edit = ::whole); session(k, a)
        window(k, 1300) {
            waitFor("the chat") { tagged(at) && k.app.session(a.key, choirbook).picture.value.chat.rows.any { it is ChatRow.Person } && k.app.session(a.key, choirbook).picture.value.chat.rows.any { it is ChatRow.Reply } }
            val mine = k.app.session(a.key, choirbook).picture.value.chat.rows.filterIsInstance<ChatRow.Person>().first()
            // With the wheel, as a person does: the chat goes back to its newest when it is scrolled by anything else.
            waitFor("scrolled up to it") {
                onNode(hasTestTag(ChatTags.list)).performMouseInput { moveTo(center); scroll(-8f) }; waitForIdle()
                onAllNodes(hasText(mine.text, substring = true)).fetchSemanticsNodes().isNotEmpty()
            }
            val node = onAllNodes(hasText(mine.text, substring = true))[0]
            node.performMouseInput { rightClick(Offset(20f, 10f)) }; waitFor("the menu") { has(WordsTalkFrame.menuCopy) }
            key(Key.Escape); waitFor("closed") { !has(WordsTalkFrame.menuCopy) }
            node.performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.RequestFocus); node.performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.F10) } }
            waitFor("the menu by key") { has(WordsTalkFrame.menuCopy) }
        }
    }

    private val dir = galleryOf("window")
    private fun SkikoComposeUiTest.shot(name: String) {
        waitForIdle(); Thread.sleep(250); waitForIdle()
        dir.mkdirs(); javax.imageio.ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(dir, "$name.png"))
    }
}
