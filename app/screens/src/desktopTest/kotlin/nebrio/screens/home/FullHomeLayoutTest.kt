package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import atlas.FontChoice
import kotlin.test.assertTrue
import nebrio.model.device.LastScreen
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Room
import nebrio.screens.WholeApp
import nebrio.screens.of
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.problems
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.testing.eventually
import org.junit.Test

/** Home's new screens measured as [LayoutTest] measures the others, the ways it leads out by, and what outlives a restart. */
@OptIn(ExperimentalTestApi::class)
class FullHomeLayoutTest {
    private fun lines(k: Kit) = linesOf(k.app.connections.views.value, k.app.home.home.picture.value).sumOf { it.rows.size }

    private fun check(k: Kit, w: Int, scale: Float, font: FontChoice, list: String?, scrolls: Int, room: Room = Room.One, over: Boolean = false, setup: () -> Unit) {
        val failures = mutableListOf<String>()
        runSkikoComposeUiTest(Size(w.toFloat(), 900f), Density(1f)) {
            setup()
            setContent { Drawn(k, font, scale) { WholeApp(k.app, PlainSurroundings(room)) } }
            waitForIdle()
            repeat(scrolls + 1) { step ->
                val p = k.app.home.home.picture.value
                val folded = p.notices.filter { it.folds }.joinToString(" · ") { it.title }
                // The server's name in the bar is cut before the bar would wrap; words of a session's own may be cut.
                val own = setOf(folded, p.top?.name)
                failures += problems(w.toFloat(), 1f, mayCut = { it in own || (it.length > 18 && room == Room.SideBySide) }).filter { !over || it.startsWith("cut") }.map { "[$step] $it" }
                if (list != null && step < scrolls) { runCatching { onNode(hasTestTag(list)).performTouchInput { swipeUp() } }; waitForIdle() }
            }
        }
        assertTrue(failures.isEmpty(), "at ${w}dp, ${(scale * 100).toInt()}%, $font:\n" + failures.distinct().joinToString("\n"))
    }

    private fun everyWay(k: Kit, list: String?, scrolls: Int, over: Boolean = false, setup: () -> Unit) {
        for (w in listOf(320, 360, 600)) for (s in listOf(0.85f, 1f, 2f)) check(k, w, s, if (w == 600) FontChoice.Noto else FontChoice.Jakarta, list, scrolls, over = over, setup = setup)
        check(k, 360, 1f, FontChoice.Jakarta, list, scrolls, over = over, setup = setup)
    }

    @Test fun `the hanging lines, the page of what waits, the setting and the banner, at every width and size of text`() = Kit().use { k ->
        val p = k.pair("heron") { FullHome.edit(it); FullHome.later(it) }
        eventually("line") { lines(k) == 2 }
        k.app.home.alerts.dismissBanner()
        everyWay(k, "home-list", 8) { }
        everyWay(k, "waiting-page", 4) { k.app.home.nav.openWaiting(null) }
        k.app.home.nav.open(LastScreen.Screen.Home)
        everyWay(k, null, 0) { HomeUi.of(k.app).sheet.value = HomeUi.Sheet.Sort }
        p.s.snapshotEdit = FullHome::editTold; p.resnap()
        eventually("told") { k.app.home.alerts.banner.value?.notification?.moreTime != null }
        // The banner lies over the list, as the other banners do: only that none of its words are cut.
        everyWay(k, null, 0, over = true) { }
    }

    @Test fun `side by side on a computer`() = Kit(desktop = true).use { k ->
        k.pair("heron", edit = FullHome::edit)
        eventually("line") { lines(k) == 2 }
        for (w in listOf(1100, 1600)) {
            check(k, w, 1f, FontChoice.Jakarta, "home-list", 4, Room.SideBySide) { k.app.home.nav.open(LastScreen.Screen.Home) }
            check(k, w, 1f, FontChoice.Jakarta, "waiting-page", 1, Room.SideBySide) { k.app.home.nav.openWaiting(null) }
        }
    }

    @Test fun `what changed in a session's folder is in its card's menu, and it leads there`() = Kit().use { k ->
        k.pair("heron", edit = FullHome::edit)
        runSkikoComposeUiTest(Size(360f, 2400f), Density(1f)) {
            setContent { Drawn(k) { WholeApp(k.app, k.where) } }
            k.app.home.alerts.dismissBanner(); waitForIdle()
            val card = k.app.home.home.picture.value.groups.flatMap { it.cards }.first { it.project == "moorings" }
            k.app.home.home.longPress(card.server, card.sessionId)
            val changes = nebrio.changes.WordsChanges.title
            waitFor("changes") { onAllNodes(hasText(changes), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            onAllNodes(hasText(changes))[0].performClick()
            waitFor("the page of what changed") { onAllNodes(hasTestTag("changed-page"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        }
    }
}
