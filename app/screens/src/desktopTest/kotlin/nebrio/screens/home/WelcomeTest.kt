package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WayIn
import nebrio.home.WelcomePicture.Showing
import nebrio.home.WordsPairing
import nebrio.model.device.LastScreen
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.typeInto
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import org.junit.Test

/** The first meeting and pairing, pressed as a person would, over the real core and a made-up server. */
@OptIn(ExperimentalTestApi::class)
class WelcomeTest {
    private fun drawn(k: Kit, w: Float = 360f, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, 900f), Density(1f)) { setContent { Drawn(k) }; block() }

    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words), useUnmergedTree = true)[0].performClick()

    private fun SkikoComposeUiTest.homeList() =
        onAllNodes(hasTestTag("home-list"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun Kit.showing() = app.home.welcome.picture.value.showing

    @Test fun `pasting the link from the first meeting pairs the server and leads to Home`() = Kit().use { k ->
        val (s, g) = k.server(edit = Kit::calm)
        drawn(k) {
            waitFor("first meeting") { k.showing() is Showing.FirstMeeting && has(WordsPairing.paste) }
            val fm = k.showing() as Showing.FirstMeeting
            assertTrue(fm.steps.all { has(it, substring = true) }, "the steps are shown")
            k.w.parts.clipboard.clipboard = s.link(listOf(g.address))
            press((listOf(fm.primary) + fm.others).first { it.does == WayIn.Does.Paste }.label)
            // What was copied is shown first, by the computer's name, and nothing goes to it before the person's word.
            waitFor("which one") { has(WordsPairing.pair) }
            press(WordsPairing.pair)
            waitFor("paired and live") { k.livePaired() != null }
            // "Paired" stays until it is pressed, however long somebody looks at the other screen.
            waitFor("paired is said") { k.showing() is Showing.Paired }
            k.advance(600_000); assertTrue(k.showing() is Showing.Paired)
            press((k.showing() as Showing.Paired).let { it.on ?: it.asks!!.notNow })
            waitFor("home") { k.showing() == Showing.Nothing && homeList() }
            assertEquals(LastScreen.Screen.Home, k.app.screen.value)
        }
    }

    @Test fun `a shopping list on the clipboard is not a link, the box says so, and a typed link pairs`() = Kit().use { k ->
        val (s, g) = k.server()
        drawn(k) {
            waitFor("first meeting") { has(WordsPairing.paste) }
            k.w.parts.clipboard.clipboard = "eggs, milk, bread"
            press(WordsPairing.paste)
            waitFor("remark") { val p = k.showing() as? Showing.PasteBox; p?.remark != null && has(p.remark!!) }
            typeInto("pairing-link", s.link(listOf(g.address)))
            waitFor("submit on") { (k.showing() as? Showing.PasteBox)?.canSubmit == true }
            waitFor("a link with its code isn't for a screenshot") { k.where.keptHidden }
            press((k.showing() as Showing.PasteBox).submit)
            waitFor("paired") { k.livePaired() != null }
            waitFor("shown as anything again") { !k.where.keptHidden }
        }
    }

    @Test fun `scanning without a camera falls back to the paste box, and Back returns to the first meeting`() = Kit().use { k ->
        drawn(k) {
            waitFor("first meeting") { has(WordsPairing.scan) }
            press(WordsPairing.scan)
            waitFor("camera failed, paste box") { (k.showing() as? Showing.PasteBox)?.remark == WordsPairing.cameraFailed && has(WordsPairing.cameraFailed) }
            k.app.home.nav.back()
            waitFor("first meeting again") { k.showing() is Showing.FirstMeeting && has(WordsPairing.scan) }
        }
    }

    @Test fun `a link from outside asks first, and agreeing is impossible for its first moment`() = Kit().use { k ->
        val (s, g) = k.server()
        drawn(k) {
            waitFor("first meeting") { has(WordsPairing.scan) }
            k.app.link(s.link(listOf(g.address)))
            waitFor("question") { k.showing() is Showing.Question && has((k.showing() as Showing.Question).title) }
            onNodeWithTag("agree", useUnmergedTree = true).assertIsNotEnabled()
            assertTrue(!k.app.home.welcome.agree(), "the core refuses too")
            k.advance(3_000)
            waitFor("agree armed") { (k.showing() as? Showing.Question)?.canAgree == true }
            onNodeWithTag("agree", useUnmergedTree = true).assertIsEnabled().performClick()
            waitFor("paired") { k.livePaired() != null }
        }
    }

    @Test fun `CS-16 a link from outside with many addresses shows the first, and the rest on a press`() = Kit().use { k ->
        val (s, g) = k.server()
        drawn(k) {
            k.app.link(s.link(List(9) { g.address.copy(port = 6328 + it) }))
            waitFor("question") { (k.showing() as? Showing.Question)?.addresses?.size == 4 && has("${g.address.host}:6331") && !has("${g.address.host}:6332") }
            onNodeWithTag("more-addresses", useUnmergedTree = true).performClick()
            waitFor("all of them") { has("${g.address.host}:6336") && (k.showing() as? Showing.Question)?.more == null }
            assertTrue(k.app.home.inputs.value.keys.isEmpty(), "nothing is paired by looking")
        }
    }

    @Test fun `declining a link from outside pairs nothing`() = Kit().use { k ->
        val (s, g) = k.server()
        drawn(k) {
            k.app.link(s.link(listOf(g.address)))
            waitFor("question") { k.showing() is Showing.Question }
            val no = (k.showing() as Showing.Question).decline
            waitFor("drawn") { has(no) }
            press(no)
            waitFor("first meeting") { k.showing() is Showing.FirstMeeting }
            k.advance(3_000)
            assertTrue(k.app.home.inputs.value.keys.isEmpty())
        }
    }

    @Test fun `a failed pairing says what went wrong and what to do, and closing it returns to Home`() = Kit().use { k ->
        val a = k.pair(edit = Kit::calm)
        drawn(k) {
            waitFor("home") { homeList() }
            a.s.codeShowing = false
            k.app.connections.pairing.offer(a.s.link(listOf(a.g.address)), nebrio.model.connection.PairingLink.From.Pasted)
            waitFor("failed") { val f = k.showing() as? Showing.Failed; f != null && has(f.headline) && has(f.next, substring = true) }
            press((k.showing() as Showing.Failed).close)
            waitFor("home again") { k.showing() == Showing.Nothing && homeList() }
        }
    }

    @Test fun `on a desktop with nothing paired the link is typed into a field, Enter pairs, and Settings is reachable`() = Kit(desktop = true).use { k ->
        val (s, g) = k.server()
        drawn(k, w = 1100f) {
            waitFor("field") { k.showing() is Showing.PasteBox && has(WordsPairing.settings) }
            typeInto("pairing-link", s.link(listOf(g.address)))
            waitFor("submit on") { (k.showing() as? Showing.PasteBox)?.canSubmit == true }
            onNode(hasSetTextAction(), useUnmergedTree = true).performKeyInput { pressKey(Key.Enter) }
            waitFor("paired") { k.livePaired() != null }
        }
    }

    @Test fun `settings stay reachable before anything is paired`() = Kit(desktop = true).use { k ->
        drawn(k, w = 1100f) {
            waitFor("field") { has(WordsPairing.settings) }
            press(WordsPairing.settings)
            waitFor("settings screen") { k.app.screen.value == LastScreen.Screen.Settings }
            waitFor("settings drawn, not the welcome") {
                onAllNodes(hasTestTag("manage:Settings"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() &&
                    onAllNodes(hasTestTag("welcome"), useUnmergedTree = true).fetchSemanticsNodes().isEmpty()
            }
            k.app.home.nav.back()
            waitFor("field again") { has(WordsPairing.settings) }
        }
    }
}
