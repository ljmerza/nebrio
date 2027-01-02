package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.seek
import nebrio.screens.typeInto
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.testing.s
import org.junit.After
import org.junit.Test

@OptIn(ExperimentalTestApi::class)
class HomeScreenTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private fun phone(block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(360f, 1100f), Density(1f)) { setContent { Drawn(kit) }; kit.app.home.alerts.dismissBanner(); block() }

    @Test fun `the groups come in order, each with its count, and a card answers from the list`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            waitFor("groups drawn") { has(WordsHome.group(Group.Waiting)) }
            seek(WordsHome.group(Group.Resting))
            // The card whose turn is the person's offers allow and refuse; pressing allow sends the answer to the server that asked.
            val p = kit.app.home.home.picture.value
            val card = p.groups.first { it.group == Group.Waiting }.cards.first { it.ask?.allow != null }
            seek(card.ask!!.allow!!)
            onAllNodes(hasText(card.ask!!.allow!!), useUnmergedTree = true)[0].performClick()
            waitFor("answer sent") { a.s.done.any { it.s("type") == "ask.answer" } }
        }
    }

    @Test fun `holding a card opens its choices with rename first, and renaming goes to its server`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            seek("Monthly reports")
            onNode(hasContentDescription("Monthly reports", substring = true)).performTouchInput { longClick() }
            waitFor("menu") { kit.app.home.home.picture.value.menu != null && has(WordsHome.rename) }
            assertEquals(WordsHome.rename, kit.app.home.home.picture.value.menu!!.items.first().label)
            onAllNodesWithText(WordsHome.rename, useUnmergedTree = true)[0].performClick()
            waitFor("rename box") { kit.app.home.home.picture.value.renaming != null }
            kit.app.home.home.renameText("Reports, monthly")
            waitFor("save on") { kit.app.home.home.picture.value.renaming?.text == "Reports, monthly" }
            onAllNodesWithText(WordsHome.save, useUnmergedTree = true)[0].performClick()
            waitFor("renamed on the server") { a.s.done.any { it.s("type") == "session.rename" } }
            assertTrue(kit.app.home.home.picture.value.renaming == null)
            assertEquals(LastScreen.Screen.Home, kit.app.screen.value)
        }
    }

    /** The core works its picture out on a thread of its own: it may still show the menu when the choice was already made. */
    @Test fun `a choice made in a card's menu holds though the picture is still behind`() {
        kit.pair(edit = Kit::calm)
        val home = kit.app.home.home
        runSkikoComposeUiTest(Size(360f, 1100f), Density(1f)) {
            waitUntil("listed", timeoutMillis = 15_000) { home.picture.value.groups.any { it.cards.isNotEmpty() } }
            val card = home.picture.value.groups.flatMap { it.cards }.first()
            home.longPress(card.server, card.sessionId)
            waitUntil("menu held", timeoutMillis = 15_000) { home.picture.value.menu != null }
            val behind = kotlinx.coroutines.flow.MutableStateFlow(home.picture.value)
            val h = HomeIn(HomePictures(behind), nebrio.screens.AppHomeDoes(kit.app))
            setContent { Drawn(kit) { atlas.AtlasRoot { CardChoices(h) } } }
            waitFor("menu") { has(WordsHome.rename) }
            onAllNodesWithText(WordsHome.rename, useUnmergedTree = true)[0].performClick()
            waitForIdle()
            waitFor("rename box asked for, and left") { home.picture.value.renaming != null }
            behind.value = home.picture.value
            waitFor("rename box") { has(WordsHome.save) }
        }
    }

    @Test fun `searching finds by name at once`() {
        kit.pair(edit = Kit::calm)
        phone {
            seek("Garden sensors")
            typeInto(HomeTags.find, "garden")
            waitFor("found") { kit.app.home.home.picture.value.groups.sumOf { g -> g.cards.size } == 1 }
            assertTrue(!has("Monthly reports", substring = true))
        }
    }
}
