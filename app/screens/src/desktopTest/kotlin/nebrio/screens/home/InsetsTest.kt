package nebrio.screens.home

import nebrio.screens.tagged
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.platform.PlatformInsets
import androidx.compose.ui.platform.PlatformWindowInsets
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.InternalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.model.sessions.Group
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.rect
import nebrio.screens.waitFor
import org.junit.After
import org.junit.Test

/**
 * A phone's own bars, its cut-out and its keyboard, given to the screens as the platform gives them: nothing of the app
 * goes under them, and what is typed into stays above the keyboard.
 */
@OptIn(ExperimentalTestApi::class, InternalComposeUiApi::class, ExperimentalComposeUiApi::class, InternalTestApi::class)
class InsetsTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private val status = 28
    private val cutout = 36
    private val nav = 40
    private val keyboard = mutableIntStateOf(0)
    private val h = 800f

    private val insets = object : PlatformWindowInsets {
        override val statusBars: PlatformInsets get() = PlatformInsets(0, status, 0, 0)
        override val displayCutout: PlatformInsets get() = PlatformInsets(0, cutout, 0, 0)
        override val navigationBars: PlatformInsets get() = PlatformInsets(0, 0, 0, nav)
        override val systemBars: PlatformInsets get() = PlatformInsets(0, status, 0, nav)
        override val ime: PlatformInsets get() = PlatformInsets(0, 0, 0, keyboard.intValue)
    }

    private fun phone(block: suspend SkikoComposeUiTest.() -> Unit) =
        // The test host given the insets as a platform gives them to its window.
        SkikoComposeUiTest(360, h.toInt(), density = Density(1f), semanticsOwnerListener = null, windowInsets = insets,
            useStandardTestDispatcherForComposition = false).runTest {
            setContent { Drawn(kit) }
            kit.app.home.alerts.dismissBanner()
            block()
        }

    private fun SkikoComposeUiTest.rectOf(words: String) =
        onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true).fetchSemanticsNodes().first().rect()
    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick()

    @Test fun `Home keeps clear of the bars and the cut-out`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val key = rectOf(WordsHomeFrame.whatIsLeft)
            assertTrue(key.top >= cutout, "the top bar is below the cut-out: $key")
            val foot = rectOf(WordsHome.side(nebrio.model.device.HomeArrangement.Side.Ended))
            assertTrue(foot.bottom <= h - nav, "the keys at the foot are above the phone's own bar: $foot")
            val list = onNode(hasTestTag("home-list")).fetchSemanticsNode().rect()
            assertTrue(list.bottom <= foot.top + 1f, "and the list ends above them: $list")
        }
    }

    @Test fun `a sheet keeps clear of the phone's own bar`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            press(WordsHomeFrame.filterTitle)
            waitFor("sheet") { has(WordsHomeFrame.done) }
            onNode(hasText(WordsHomeFrame.done) and hasClickAction()).performScrollTo()
            val done = onAllNodes(hasText(WordsHomeFrame.done), useUnmergedTree = true).fetchSemanticsNodes().last().rect()
            assertTrue(done.bottom <= h - nav, "Done is above the phone's own bar: $done")
        }
    }

    @Test fun `with the keyboard up, the field and the rename box stay above it`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            onNode(hasTestTag(HomeTags.search)).performClick(); waitFor("the field") { tagged(HomeTags.find) }
            keyboard.intValue = 450
            waitForIdle()
            val field = onAllNodes(hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().first().rect()
            assertTrue(field.bottom <= h - 450, "the field is above the keyboard: $field")
            keyboard.intValue = 0
            val k = kit.app.home.inputs.value.keys.first()
            kit.app.home.home.longPress(k, Kit.sid("reports"))
            waitFor("menu") { kit.app.home.home.picture.value.menu != null }
            kit.app.home.home.choose(kit.app.home.home.picture.value.menu!!.items.first())
            waitFor("rename box") { kit.app.home.home.picture.value.renaming != null && has(WordsHome.save) }
            keyboard.intValue = 450
            waitForIdle()
            val box = onAllNodes(hasSetTextAction(), useUnmergedTree = true).fetchSemanticsNodes().first().rect()
            val save = rectOf(WordsHome.save)
            assertTrue(box.bottom <= h - 450 && save.bottom <= h - 450, "the rename box and Save are above the keyboard: $box $save")
        }
    }
}
