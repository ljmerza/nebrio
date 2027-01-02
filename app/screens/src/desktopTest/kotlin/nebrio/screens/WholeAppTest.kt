package nebrio.screens


import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.screens.home.HomeUi
import nebrio.screens.parts.ScreenStrings
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.testing.s
import org.junit.After
import org.junit.Test

/** The whole app: moving between screens, Back, keys, sheets, notes, the news banner, the desktop frame, SessionChoices. */
@OptIn(ExperimentalTestApi::class)
class WholeAppTest {
    private var kit = Kit()
    @After fun close() = kit.close()

    private fun drawn(w: Float = 360f, h: Float = 1000f, banner: Boolean = false, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, h), Density(1f)) {
            setContent { Drawn(kit) }
            if (!banner) kit.app.home.alerts.dismissBanner()
            block()
        }

    /** What is on the screen, to `gallery/home/<name>.png`. */
    private fun SkikoComposeUiTest.snap(name: String) {
        waitForIdle(); val f = galleryOf("home").resolve("$name.png")
        assertTrue(javax.imageio.ImageIO.write(onNodeWithTag("whole-app").captureToImage().toAwtImage(), "png", f))
    }
    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick()
    private fun SkikoComposeUiTest.keys(k: Key, ctrl: Boolean = false, alt: Boolean = false) = onNode(hasTestTag("whole-app")).performKeyInput {
        if (ctrl) keyDown(Key.CtrlLeft); if (alt) keyDown(Key.AltLeft)
        pressKey(k)
        if (alt) keyUp(Key.AltLeft); if (ctrl) keyUp(Key.CtrlLeft)
    }
    private val p get() = kit.app.home.home.picture.value

    @Test fun `a card opens its session over Home, and Escape comes back to the list where it was`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            val card = p.groups.first { it.group == Group.Resting }.cards.first()
            seek(card.title.text)
            onAllNodes(hasContentDescription(card.title.text, substring = true))[0].performClick()
            waitFor("session") { kit.app.screen.value == LastScreen.Screen.Session(a.key, card.sessionId) && tagged("session:" + card.sessionId.value) }
            assertTrue(!tagged("home-list"), "one pane: the session is drawn instead of the list")
            keys(Key.Escape)
            waitFor("home") { kit.app.screen.value == LastScreen.Screen.Home && tagged("home-list") && has(card.title.text, substring = true) }
        }
    }

    @Test fun `Back on Home warns once with a passing note, and a second Back lets the app go`() {
        kit.pair(edit = Kit::calm)
        drawn {
            assertTrue(kit.app.home.nav.back())
            waitFor("note") { tagged("passing-note") && has(WordsHome.pressBackAgain) }
            val live = onAllNodes(hasTestTag("passing-note"), useUnmergedTree = true).fetchSemanticsNodes().first()
                .let { n -> generateSequence(listOf(n)) { l -> l.flatMap { it.children }.takeIf { it.isNotEmpty() } }.flatten() }
                .any { it.config.getOrNull(SemanticsProperties.LiveRegion) != null }
            assertTrue(live, "the note is said by a screen reader")
            assertTrue(!kit.app.home.nav.back(), "the second Back leaves")
            kit.advance(10_000)
            waitFor("note gone") { !tagged("passing-note") }
        }
    }

    @Test fun `a passing note stands at the foot of Home, and over a session's box, which it never covers`() {
        val p = kit.pair(edit = Kit::calm)
        drawn {
            fun note() = onNodeWithTag("passing-note", useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            kit.app.home.notes.offer("Took it off the list.", "Undo") { }
            waitFor("note") { tagged("passing-note") }
            val foot = onRoot().fetchSemanticsNode().boundsInRoot.bottom
            // What is measured is the words' row, 4 within the note's own edge.
            assertEquals(12f + 4f + 64f, foot - note().bottom, 1f, "over the keys at the foot")
            kit.app.home.home.open(p.key, Kit.sid("choirbook")); waitFor("the box") { tagged(nebrio.screens.talk.BoxTags.field) }
            kit.app.home.notes.offer("Took another off.", "Undo") { }
            waitFor("another") { has("Took another off.") }
            val box = onNodeWithTag(nebrio.screens.talk.BoxTags.field, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            assertTrue(note().bottom < box.top && note().top > 0f, "the note ${note()} over the box $box")
        }
    }

    @Test fun `a passing note's action is pressed from the note`() {
        kit.pair(edit = Kit::calm)
        val pressed = AtomicInteger()
        drawn {
            kit.app.home.notes.offer("Took it off the list.", "Undo") { pressed.incrementAndGet() }
            waitFor("note") { has("Took it off the list.") }
            press("Undo")
            waitFor("acted") { pressed.get() == 1 && !tagged("passing-note") }
        }
    }

    @Test fun `a sheet closes on Back before anything else, and keys reach the field and the sides from a session`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            press(nebrio.home.WordsHomeFrame.iconOrder)
            waitFor("sheet") { HomeUi.of(kit.app).sheet.value == HomeUi.Sheet.Sort && has(nebrio.home.WordsHomeFrame.orderTitle) }
            kit.app.home.nav.back()
            waitFor("sheet closed") { HomeUi.of(kit.app).sheet.value == null }
            assertEquals(LastScreen.Screen.Home, kit.app.screen.value)
            kit.app.home.home.open(a.key, Kit.sid("reports"))
            waitFor("session") { kit.app.screen.value is LastScreen.Screen.Session }
            keys(Key.F, ctrl = true)
            waitFor("Home, with its field") { kit.app.screen.value == LastScreen.Screen.Home && tagged(nebrio.screens.home.HomeTags.find) }
            waitFor("the field has focus") {
                onAllNodes(hasSetTextAction() and isFocused(), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            }
            typeInto(nebrio.screens.home.HomeTags.find, "garden")
            waitFor("found") { p.groups.sumOf { it.cards.size } == 1 }
            keys(Key.Escape)
            waitFor("the field emptied") { p.finding.empty }
            keys(Key.Escape)
            waitFor("the head again") { !tagged(nebrio.screens.home.HomeTags.find) }
            keys(Key.Slash)
            waitFor("the field by the other key") { tagged(nebrio.screens.home.HomeTags.find) }
            assertEquals("", p.finding.typed); keys(Key.Escape)
            keys(Key.Two, alt = true)
            waitFor("ended side") { p.side == HomeArrangement.Side.Ended }
            keys(Key.Three, alt = true)
            waitFor("settings side") { p.side == HomeArrangement.Side.Settings && tagged("settings-side") }
            keys(Key.K, ctrl = true)
            waitFor("server chooser") { HomeUi.of(kit.app).sheet.value == HomeUi.Sheet.Servers }
        }
    }

    @Test fun `the news banner shows, its button's outcome is said on it, and its close puts it away`() {
        val a = kit.pair(edit = Kit::calm)
        drawn(banner = true) {
            waitFor("banner") { kit.app.home.alerts.banner.value != null && tagged("banner") }
            val b = kit.app.home.alerts.banner.value!!
            assertTrue(has(b.notification.title, substring = true))
            assertTrue(b.notification.buttons.isNotEmpty() && b.notification.buttons.all { has(it.label) })
            b.notification.buttons.first().let { button ->
                // The answer is held on its way, so what is said meanwhile stands long enough to be looked at.
                val held = a.s.holdBack { (it.members["type"] as? nebrio.model.wire.JsonString)?.value == "ask.answer" }
                onAllNodes(hasText(button.label) and hasAnyAncestor(hasTestTag("banner")), useUnmergedTree = true)[0].performClick()
                waitFor("outcome said") { val st = kit.app.home.alerts.banner.value?.notification?.state; st != null && has(st, substring = true) }
                held.let()
            }
            // Whatever comes next, a closed banner is not drawn again for the same thing.
            kit.app.home.alerts.banner.value?.let { nb ->
                press(nb.close)
                waitFor("closed") { kit.app.home.alerts.banner.value?.id != nb.id }
            }
        }
    }

    @Test fun `NS-14 TS-126 a banner for work on the computer itself refuses or opens the app`() {
        val a = kit.pair(edit = Kit::calm); a.live.event("session_changed~outside-docker")
        drawn(banner = true) {
            waitFor("banner") { kit.app.home.alerts.banner.value?.notification?.openButton != null && tagged("banner") }
            snap("home_banner_outside")
            val n = kit.app.home.alerts.banner.value!!.notification
            assertEquals(listOf<nebrio.home.Press>(nebrio.home.Press.Refuse), n.buttons.map { it.press })
            fun key(words: String) = onAllNodes(hasText(words) and hasAnyAncestor(hasTestTag("banner")), useUnmergedTree = true)
            assertEquals(1, key(n.buttons.single().label).fetchSemanticsNodes().size); key(n.openButton!!)[0].performClick()
            waitFor("its session") { (kit.app.screen.value as? LastScreen.Screen.Session)?.sessionId == n.sessionId }
            assertTrue(a.s.requests.none { it.s("type") == "ask.answer" })
        }
    }

    @Test fun `where a computer has no keychain the settings say that its key lies in a file, and nowhere else`() {
        kit.w.parts.keys.inFile = true; kit.pair(edit = Kit::calm)
        drawn { kit.app.home.home.side(HomeArrangement.Side.Settings); waitFor("said") { tagged(nebrio.screens.home.HomeTags.keysNote) && has(nebrio.window.WordsDesktop.keysInFile) }; snap("home_settings_keys_note") }
        kit.close(); kit = Kit(); kit.pair(edit = Kit::calm)
        drawn { kit.app.home.home.side(HomeArrangement.Side.Settings); waitFor("drawn") { tagged("settings-side") }; assertTrue(!tagged(nebrio.screens.home.HomeTags.keysNote)) }
    }

    @Test fun `tapping the banner opens what it is about`() {
        kit.pair(edit = Kit::calm)
        drawn(banner = true) {
            waitFor("banner") { kit.app.home.alerts.banner.value != null && tagged("banner") }
            val b = kit.app.home.alerts.banner.value!!
            onNode(hasTestTag("banner-open"), useUnmergedTree = true).performClick()
            waitFor("opened") { kit.app.screen.value is LastScreen.Screen.Session && kit.app.home.alerts.banner.value?.id != b.id }
        }
    }

    @Test fun `on a desktop the list stays beside the chosen session`() {
        kit.close(); kit = Kit(desktop = true)
        val a = kit.pair(edit = Kit::calm)
        drawn(w = 1100f, h = 760f) {
            waitFor("list and nothing chosen") { tagged("home-list") && has(WordsHomeFrame.nothingChosen) }
            val card = p.groups.first { it.group == Group.Resting }.cards.first()
            seek(card.title.text)
            onAllNodes(hasContentDescription(card.title.text, substring = true))[0].performClick()
            waitFor("both") { tagged("session:" + card.sessionId.value) && tagged("home-list") }
            kit.app.home.servers.openPage(a.key)
            waitFor("page beside the list") { tagged("server-page") && tagged("home-list") }
        }
    }

    @Test fun `a desktop window made narrow shows one screen at a time with its Back, and both again when widened`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        kit.pair(edit = Kit::calm)
        var wide by mutableStateOf(false)
        runSkikoComposeUiTest(Size(1100f, 760f), Density(1f)) {
            setContent { Box(if (wide) Modifier.size(1100.dp, 760.dp) else Modifier.size(360.dp, 760.dp)) { Drawn(kit) } }
            kit.app.home.alerts.dismissBanner()
            waitFor("home") { tagged("home-list") }
            assertTrue(!has(WordsHomeFrame.nothingChosen), "no empty pane beside the list")
            val card = p.groups.first { it.group == Group.Resting }.cards.first()
            seek(card.title.text)
            onAllNodes(hasContentDescription(card.title.text, substring = true))[0].performClick()
            waitFor("the session alone") { tagged("session:" + card.sessionId.value) && !tagged("home-list") }
            wide = true
            waitFor("the list beside it") { tagged("session:" + card.sessionId.value) && tagged("home-list") }
            // What was begun there goes along: a half-typed side question is still there when the window is wide again, and
            // the details don't come up over the narrow one unasked.
            onAllNodes(hasText(nebrio.talk.WordsTalkFrame.partShort(nebrio.talk.SessionPart.Side)) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), useUnmergedTree = true)[0].performClick()
            waitFor("its field") { tagged(nebrio.screens.talk.SideTags.field) }
            onNode(hasTestTag(nebrio.screens.talk.SideTags.field), useUnmergedTree = true).also { it.performScrollTo() }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(nebrio.screens.talk.SideTags.field)) or
                (hasSetTextAction() and hasTestTag(nebrio.screens.talk.SideTags.field)), useUnmergedTree = true).performTextInput("which file was it")
            wide = false
            waitFor("alone again") { tagged("session:" + card.sessionId.value) && !tagged("home-list") }
            assertTrue(!tagged(nebrio.screens.talk.SideTags.field), "the details stay away")
            wide = true
            waitFor("wide again") { tagged("home-list") && has("which file was it") }
            wide = false
            waitFor("alone once more") { !tagged("home-list") }
            press(ScreenStrings.back)
            waitFor("back on the list") { kit.app.screen.value == LastScreen.Screen.Home && tagged("home-list") }
        }
    }

    @Test fun `SessionChoices opens the menu for a session and says when it is gone`() {
        val a = kit.pair(edit = Kit::calm)
        val gone = AtomicInteger()
        val unknown = AtomicInteger()
        runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
            setContent {
                Drawn(kit) {
                    // A session draws it inside its pane, under WholeApp's pop-up layer; here under one of its own.
                    atlas.AtlasRoot {
                        Box {
                            WholeApp(kit.app, kit.where)
                            SessionChoices(kit.app, kit.where, a.key, Kit.sid("reports")) { gone.incrementAndGet() }
                            SessionChoices(kit.app, kit.where, a.key, nebrio.model.common.SessionId("no-such")) { unknown.incrementAndGet() }
                        }
                    }
                }
            }
            kit.app.home.alerts.dismissBanner()
            waitFor("unknown gone at once") { unknown.get() == 1 }
            waitFor("menu") { p.menu != null && has(WordsHome.rename) }
            assertEquals(1, onAllNodes(hasText(WordsHome.rename), useUnmergedTree = true).fetchSemanticsNodes().size, "drawn once, not also by the app")
            kit.app.home.nav.back()
            waitFor("gone") { p.menu == null && gone.get() == 1 }
        }
    }
}
