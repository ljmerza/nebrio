package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WelcomePicture
import nebrio.home.WordsServers
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.seek
import nebrio.screens.tagged
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import org.junit.After
import org.junit.Test

/** The servers: the settings side, a server's page, its connection log, forgetting, and this app's debug log. */
@OptIn(ExperimentalTestApi::class)
class ServersTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private fun phone(block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(360f, 1000f), Density(1f)) { setContent { Drawn(kit) }; kit.app.home.alerts.dismissBanner(); block() }

    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick()
    private val sp get() = kit.app.home.servers.picture.value

    @Test fun `a notice on the server's own page offers no way to that page, and Home's does`() {
        val a = kit.pair()
        val words = nebrio.manage.WordsAccounts.openServerPage
        kit.app.home.servers.openPage(a.key)
        phone {
            waitFor("the page") { tagged("server-page") && sp.page != null }
            val with = sp.page!!.problems.first { n -> n.actions.any { it.label == words } }
            seek(with.title, "server-page")
            assertTrue(!has(words), "offered on the page it leads to")
            kit.app.home.nav.back()
            kit.app.home.home.side(HomeArrangement.Side.Live)
            waitFor("the notices' line") { tagged("notices-folded") }
            onAllNodes(hasTestTag("notices-folded"), useUnmergedTree = true)[0].performClick()
            seek(with.title, "home-list")
            waitFor("offered") { has(words) }
            press(words)
            waitFor("the page again") { tagged("server-page") }
        }
    }

    @Test fun `from the settings side a server's page opens, its log copies to the clipboard, and Back returns step by step`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            kit.app.home.home.side(HomeArrangement.Side.Settings)
            waitFor("settings side") { tagged("settings-side") }
            val row = sp.chooser.rows.single()
            press(row.spoken)
            waitFor("page") { kit.app.screen.value == LastScreen.Screen.ServerPage(a.key) && tagged("server-page") && sp.page != null }
            val page = sp.page!!
            waitFor("facts") { has(page.machine, substring = true) && has(page.state, substring = true) }
            seek(page.forget, "server-page")
            seek(WordsServers.connectionLog, "server-page")
            press(WordsServers.connectionLog)
            waitFor("log") { sp.log?.server == a.key && tagged("connection-log") && has(sp.log!!.safe, substring = true) }
            press(sp.log!!.copy)
            waitFor("copied") { sp.log?.copied == true && has(WordsServers.copied) }
            val clip = kit.w.parts.clipboard.clipboard
            assertTrue(clip != null && clip.isNotBlank(), "the log is on the clipboard")
            kit.app.home.nav.back()
            waitFor("page again") { sp.log == null && tagged("server-page") }
            kit.app.home.nav.back()
            waitFor("home, settings side") { kit.app.screen.value == LastScreen.Screen.Home && tagged("settings-side") }
        }
    }

    @Test fun `the log's page - what it leaves out and copying at the top, each stretch of time under it, clearing at the foot`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            kit.app.home.servers.openLog(a.key); waitFor("log") { tagged("connection-log") && sp.log?.stretches?.isNotEmpty() == true }
            fun top(words: String) = onAllNodes(hasText(words, substring = true), useUnmergedTree = true).fetchSemanticsNodes().first().positionInRoot.y
            val log = sp.log!!
            assertTrue(top(log.safe) < top(log.copy)); assertTrue(top(log.copy) < top(log.stretches.first().why))
            onNode(hasTestTag("connection-log")).performScrollToNode(hasText(log.clear)); waitForIdle()
            assertTrue(top(log.clear) > top(log.stretches.last().why), "what can't be taken back is last")
        }
    }

    @Test fun `forgetting asks first, a no keeps the server, a yes forgets it and leads to the first meeting`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            kit.app.home.servers.openPage(a.key)
            waitFor("page") { tagged("server-page") && sp.page != null }
            seek(sp.page!!.forget, "server-page")
            press(sp.page!!.forget)
            waitFor("asked") { sp.asking != null && has(sp.asking!!.says, substring = true) }
            press(sp.asking!!.no)
            waitFor("kept") { sp.asking == null }
            assertEquals(1, kit.app.home.inputs.value.keys.size)
            press(sp.page!!.forget)
            waitFor("asked again") { sp.asking != null }
            press(sp.asking!!.yes)
            waitFor("forgotten") { kit.app.home.inputs.value.keys.isEmpty() }
            waitFor("first meeting") { kit.app.home.welcome.picture.value.showing is WelcomePicture.Showing.FirstMeeting && tagged("welcome") }
        }
    }

    @Test fun `the settings side's connection log holds every server, and clearing asks first`() {
        kit.pair(edit = Kit::calm)
        phone {
            kit.app.home.home.side(HomeArrangement.Side.Settings)
            waitFor("settings side") { tagged("settings-side") }
            press(WordsServers.connectionLog)
            waitFor("log of all") { sp.log != null && sp.log!!.server == null && tagged("connection-log") }
            press(sp.log!!.clear)
            waitFor("asked") { sp.asking != null }
            onAllNodes(hasText(sp.asking!!.yes), useUnmergedTree = true).let { it[it.fetchSemanticsNodes().size - 1] }.performClick()
            waitFor("cleared") { sp.asking == null && sp.log!!.stretches.isEmpty() && sp.log!!.empty != null && has(sp.log!!.empty!!) }
        }
    }

    @Test fun `this app's debug log is kept from the settings side with its switch`() {
        kit.pair(edit = Kit::calm)
        phone {
            kit.app.home.home.side(HomeArrangement.Side.Settings)
            waitFor("settings side") { tagged("settings-side") }
            seek(nebrio.home.WordsHomeFrame.debugLogOn, "settings-side")
            val before = kit.app.manage.appSettings().let { s -> s.picture.value.logOn.also { s.close() } }
            assertTrue(!before)
            press(nebrio.home.WordsHomeFrame.debugLogOn)
            waitFor("on") { kit.app.manage.appSettings().let { s -> s.picture.value.logOn.also { s.close() } } }
        }
    }
}
