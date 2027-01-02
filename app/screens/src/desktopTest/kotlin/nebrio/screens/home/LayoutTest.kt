package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Density
import atlas.FontChoice
import kotlin.test.assertTrue
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Room
import nebrio.screens.WholeApp
import nebrio.screens.of
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.problems
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.testing.eventually
import org.junit.AfterClass
import org.junit.BeforeClass
import org.junit.Test

/**
 * Every screen of this folder upright at 320, 360 and 600dp and side by side at 1100 and 1600dp, text at 85, 100 and 200%, in
 * each of the three fonts: nothing pressable is smaller than its target or on top of another, no words are cut or on
 * top of other words, nothing is outside the screen. Lists are checked as they are scrolled through.
 */
@OptIn(ExperimentalTestApi::class)
class LayoutTest {
    companion object {
        private lateinit var kit: Kit
        private lateinit var desk: Kit

        @BeforeClass @JvmStatic fun open() {
            kit = Kit().also { it.pair(); it.pair("vestry-mac", sessions = listOf("spokes", "garden")) }
            desk = Kit(desktop = true).also { it.pair(edit = Kit::calm) }
        }
        @AfterClass @JvmStatic fun close() { kit.close(); desk.close() }

        private val widths = listOf(320, 360, 600)
        private val scales = listOf(0.85f, 1f, 2f)
    }

    /** Draws the whole app at [width]×[height]dp and checks it, scrolling the list tagged [list] through [scrolls] times. */
    private fun check(k: Kit, width: Int, height: Int, scale: Float, font: FontChoice, list: String?, scrolls: Int, room: Room = Room.One) {
        k.app.home.alerts.dismissBanner()
        val where = PlainSurroundings(room)
        val failures = mutableListOf<String>()
        runSkikoComposeUiTest(Size(width.toFloat(), height.toFloat()), Density(1f)) {
            setContent { Drawn(k, font, scale) { WholeApp(k.app, where) } }
            waitForIdle()
            repeat(scrolls + 1) { step ->
                // The notices folded into one line are cut there on purpose, their end told by "…"; the
                // line's name says each whole.
                val folded = k.app.home.home.picture.value.notices.filter { !it.urgent && it.kind != nebrio.home.NoticeCard.Kind.VersionsApart && it.kind != nebrio.home.NoticeCard.Kind.Unpaired }.joinToString(" · ") { it.title }
                // The server's name in Home's bar is cut before the bar would wrap.
                val chip = k.app.home.home.picture.value.top?.name
                val found = problems(width.toFloat(), 1f, mayCut = { (it.length > 18 && room == Room.SideBySide) || it == folded || it == chip })
                if (found.isNotEmpty()) shame("${width}_${(scale * 100).toInt()}_${font}_$step")
                failures += found.map { "[$step] $it" }
                if (list != null && step < scrolls) {
                    runCatching { onNode(hasTestTag(list)).performTouchInput { swipeUp() } }
                    waitForIdle()
                }
            }
        }
        assertTrue(failures.isEmpty(), "at ${width}dp, ${(scale * 100).toInt()}%, $font:\n" + failures.distinct().joinToString("\n"))
    }

    /** Keeps a picture of a screen that failed, for a person to look at. */
    private fun ComposeUiTest.shame(name: String) {
        val dir = java.io.File("build/layout-failures").apply { mkdirs() }
        val img = onRoot().captureToImage().toAwtImage()
        javax.imageio.ImageIO.write(img, "png", java.io.File(dir, "$name.png"))
    }

    private fun everyWay(k: Kit, list: String?, scrolls: Int, fonts: List<FontChoice> = FontChoice.entries, setup: () -> Unit) {
        setup()
        Thread.sleep(100)
        for (w in widths) for (s in scales) for (f in fonts) check(k, w, 900, s, f, list, scrolls)
    }

    private fun home(side: HomeArrangement.Side = HomeArrangement.Side.Live) {
        kit.app.home.nav.open(LastScreen.Screen.Home)
        kit.app.home.home.side(side)
        eventually("side") { kit.app.home.home.picture.value.side == side }
    }

    @Test fun `home, every card and notice`() = everyWay(kit, "home-list", 8) { home() }

    @Test fun `home, the ended side and settings`() {
        everyWay(kit, "ended-list", 1, listOf(FontChoice.Jakarta)) { home(HomeArrangement.Side.Ended) }
        everyWay(kit, "settings-side", 3) { home(HomeArrangement.Side.Settings) }
        home()
    }

    @Test fun `a server's page and the connection log`() {
        val k = kit.app.home.inputs.value.keys.first()
        everyWay(kit, "server-page", 6, listOf(FontChoice.Jakarta, FontChoice.Noto)) { kit.app.home.servers.openPage(k) }
        everyWay(kit, "connection-log", 2, listOf(FontChoice.Jakarta)) { kit.app.home.servers.openLog(k) }
        kit.app.home.servers.closeLog(); home()
    }

    @Test fun `the welcome`() {
        Kit().use { k ->
            eventually("welcome") { k.app.home.welcome.picture.value.showing is nebrio.home.WelcomePicture.Showing.FirstMeeting }
            everyWay(k, "welcome", 2) { }
            k.w.parts.clipboard.clipboard = "eggs, milk"
            k.app.home.welcome.paste()
            everyWay(k, "welcome", 2, listOf(FontChoice.Jakarta)) { }
        }
    }

    @Test fun `the sheets`() {
        val ui = HomeUi.of(kit.app)
        for (s in HomeUi.Sheet.entries) {
            everyWay(kit, null, 0, listOf(FontChoice.Jakarta)) { home(); ui.sheet.value = s }
        }
        ui.sheet.value = null
        everyWay(kit, null, 0, listOf(FontChoice.Noto)) {
            kit.app.home.home.longPress(kit.app.home.inputs.value.keys.first(), Kit.sid("reports"))
        }
        kit.app.home.home.closeMenu()
    }

    @Test fun `a wide window has list and session next to each other`() {
        for ((w, h) in listOf(1100 to 760, 1600 to 900)) for (s in listOf(1f, 2f)) {
            check(desk, w, h, s, FontChoice.Jakarta, "home-list", 4, Room.SideBySide)
        }
        desk.app.home.servers.openPage(desk.app.home.inputs.value.keys.first())
        check(desk, 1100, 760, 1f, FontChoice.Jakarta, "server-page", 3, Room.SideBySide)
        desk.app.home.nav.open(LastScreen.Screen.Home)
    }
}
