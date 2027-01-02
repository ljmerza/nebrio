package nebrio.screens

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import kotlin.test.assertTrue
import nebrio.home.WelcomePicture
import nebrio.model.device.HomeArrangement
import nebrio.screens.home.HomeUi
import nebrio.screens.uitest.runSkikoComposeUiTest
import org.junit.Test

/**
 * What a screen reader and a keyboard meet: every pressable named, headings where a screen has parts, the chosen tab
 * said as chosen, focus into a sheet and back out to the app, the banner and the passing note said politely without
 * taking focus.
 */
@OptIn(ExperimentalTestApi::class)
class ReaderTest {
    private fun SkikoComposeUiTest.merged(): List<SemanticsNode> = onRoot(useUnmergedTree = false).fetchSemanticsNode().all()
    private fun SkikoComposeUiTest.onRoot(useUnmergedTree: Boolean) = onNode(isRoot(), useUnmergedTree)

    /** Every pressable, as a screen reader meets it (merged), says something. */
    private fun SkikoComposeUiTest.unnamed(): List<String> = merged().filter { it.clickable() }.filter { n ->
        val words = (n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty() + n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text })
        words.all { it.isBlank() }
    }.filter { n ->
        // The scrim behind a sheet is pressed to close but is not offered to a screen reader (cleared in the look).
        val r = n.boundsInRoot; val root = merged().first().boundsInRoot
        !(r.width >= root.width - 1 && r.height >= root.height - 1)
    }.map { "#${it.id} at ${it.boundsInRoot}" }

    private fun SkikoComposeUiTest.headings(): List<String> = merged().filter { it.config.getOrNull(SemanticsProperties.Heading) != null }.map { it.words() }

    private fun SkikoComposeUiTest.focusedInside(tag: String): Boolean =
        onAllNodes(isFocused() and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    @Test fun `Home, its sides and sheets, a server's page and the log name every pressable and have headings`() = Kit().use { k ->
        val a = k.pair()
        runSkikoComposeUiTest(Size(360f, 1000f), Density(1f)) {
            setContent { Drawn(k) }
            waitFor("home") { has(nebrio.home.WordsHomeFrame.iconOrder) }
            val problems = mutableListOf<String>()
            fun look(where: String, wantHeadings: Boolean = true) {
                waitForIdle()
                problems += unnamed().map { "$where: unnamed $it" }
                if (wantHeadings && headings().isEmpty()) problems += "$where: no heading"
            }
            // The notices come first; the groups' headings below them.
            seek(k.app.home.home.picture.value.groups.first().title)
            look("home live")
            k.app.home.home.side(HomeArrangement.Side.Ended); look("home ended", wantHeadings = false)
            k.app.home.home.side(HomeArrangement.Side.Settings); look("home settings")
            k.app.home.home.side(HomeArrangement.Side.Live)
            for (s in HomeUi.Sheet.entries) { HomeUi.of(k.app).sheet.value = s; look("sheet $s") }
            HomeUi.of(k.app).sheet.value = null
            k.app.home.home.longPress(a.key, Kit.sid("reports")); look("card menu"); k.app.home.home.closeMenu()
            k.app.home.servers.openPage(a.key); look("server page")
            // The log is a screen of the navigator's: it comes once the core has moved there.
            k.app.home.servers.openLog(a.key)
            waitFor("the log") { onAllNodes(hasTestTag("connection-log"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            look("connection log")
            k.app.home.servers.closeLog(); k.app.home.nav.back()
            assertTrue(problems.isEmpty(), problems.joinToString("\n"))
        }
    }

    @Test fun `the welcome names every pressable and has its heading`() = Kit().use { k ->
        runSkikoComposeUiTest(Size(360f, 1000f), Density(1f)) {
            setContent { Drawn(k) }
            waitFor("first meeting") { k.app.home.welcome.picture.value.showing is WelcomePicture.Showing.FirstMeeting && has(nebrio.home.WordsPairing.scan) }
            waitForIdle()
            assertTrue(unnamed().isEmpty(), unnamed().toString())
            assertTrue(headings().isNotEmpty())
        }
    }

    @Test fun `focus goes into a sheet and comes back to the app when it closes`() = Kit().use { k ->
        k.pair(edit = Kit::calm)
        runSkikoComposeUiTest(Size(360f, 1000f), Density(1f)) {
            setContent { Drawn(k) }
            k.app.home.alerts.dismissBanner()
            waitFor("home") { has(nebrio.home.WordsHomeFrame.iconOrder) }
            onAllNodes(hasContentDescription(nebrio.home.WordsHomeFrame.iconOrder))[0].performClick()
            waitFor("sheet open") { HomeUi.of(k.app).sheet.value == HomeUi.Sheet.Sort }
            waitFor("focus in the sheet") {
                // The sheet is the only thing in front: the focused node says something of the sheet's.
                val f = onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes()
                f.isNotEmpty() && !focusedInside("home-list")
            }
            k.app.home.nav.back()
            waitFor("sheet closed") { HomeUi.of(k.app).sheet.value == null }
            waitFor("focus back in the app") {
                onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
            }
        }
    }

    @Test fun `the banner and the passing note are said politely and never take focus`() = Kit().use { k ->
        k.pair(edit = Kit::calm)
        runSkikoComposeUiTest(Size(360f, 1000f), Density(1f)) {
            setContent { Drawn(k) }
            waitFor("banner") { onAllNodes(hasTestTag("banner"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            val polite = onAllNodes(hasTestTag("banner"), useUnmergedTree = true).fetchSemanticsNodes().first().all()
                .any { it.config.getOrNull(SemanticsProperties.LiveRegion) != null }
            assertTrue(polite, "a screen reader tells of the banner once it has finished its sentence")
            assertTrue(!focusedInside("banner"), "the banner doesn't take focus")
            k.app.home.notes.say("Renamed.")
            waitFor("note") { has("Renamed.") }
            assertTrue(!focusedInside("passing-note"), "the note doesn't take focus")
            // The same note isn't drawn twice (it is keyed by its id).
            assertTrue(onAllNodes(hasText("Renamed."), useUnmergedTree = true).fetchSemanticsNodes().size == 1)
        }
    }
}
