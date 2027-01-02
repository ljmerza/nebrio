package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.NoticeCard
import nebrio.home.WordsHome
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.of
import nebrio.screens.seek
import nebrio.screens.tagged
import nebrio.screens.typeInto
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import org.junit.After
import org.junit.Test

/** Home pressed as a person would: folding, narrowing, ordering, swipes, notices, the ended side, two servers, offline. */
@OptIn(ExperimentalTestApi::class)
class HomeMoreTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private fun phone(block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(360f, 1100f), Density(1f)) { setContent { Drawn(kit) }; kit.app.home.alerts.dismissBanner(); block() }

    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick()
    private val p get() = kit.app.home.home.picture.value

    @Test fun `a group folds under its heading and opens again`() {
        kit.pair(edit = Kit::calm)
        phone {
            val g = p.groups.first { it.group == Group.Resting }
            val first = g.cards.first().title.text
            seek(g.title)
            seek(first)
            press(g.title)
            waitFor("folded") { p.groups.first { it.group == Group.Resting }.folded && !has(first) }
            press(g.title)
            waitFor("open") { !p.groups.first { it.group == Group.Resting }.folded }
            seek(first)
        }
    }

    @Test fun `Enter keeps what was typed as a word of its own, and the field's cross shows all`() {
        kit.pair(edit = Kit::calm)
        phone {
            waitFor("groups") { p.groups.sumOf { it.cards.size } > 1 }
            val all = p.groups.sumOf { it.cards.size }
            typeInto(HomeTags.find, "garden")
            waitFor("found as it is typed") { p.groups.sumOf { it.cards.size } == 1 }
            onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(HomeTags.find)), useUnmergedTree = true).performImeAction()
            waitFor("kept") { p.finding.typed.isEmpty() && p.finding.words.map { it.kind } == listOf(nebrio.home.FindWord.Kind.Words) }
            assertEquals(1, p.groups.sumOf { it.cards.size })
            press(p.finding.words.single().spoken)
            waitFor("all again") { p.finding.empty && p.groups.sumOf { it.cards.size } == all }
        }
    }

    @Test fun `a word taken into the field shows the narrowed list from its beginning, wherever the list stood`() {
        kit.pair(edit = Kit::calm)
        phone {
            seek(p.groups.last().cards.last().title.text); waitFor("scrolled") { HomeUi.of(kit.app).liveList.firstVisibleItemIndex > 0 }
            kit.app.home.home.take(nebrio.home.FindWord(nebrio.home.FindWord.Kind.Project, "spokes", "spokes"))
            waitFor("at its beginning") { HomeUi.of(kit.app).liveList.firstVisibleItemIndex == 0 && p.finding.words.isNotEmpty() }
        }
    }

    @Test fun `the order sheet changes the order, and swipes chosen there act on a card, by hand or by a screen reader`() {
        kit.pair(edit = Kit::calm)
        phone {
            press(nebrio.home.WordsHomeFrame.iconOrder)
            val other = p.arranging.orders.first { it.first != p.arranging.order }
            waitFor("sheet") { has(other.second) }
            press(other.second)
            waitFor("order changed") { p.arranging.order == other.first }
            kit.app.home.nav.back()
            waitFor("sheet gone") { !has(other.second) || HomeUi.of(kit.app).sheet.value == null }
            kit.app.home.home.swipes(SwipeAction.Open, SwipeAction.MarkRead)
            waitFor("swipes on cards") { p.groups.flatMap { it.cards }.all { it.faded || it.swipeLeft == SwipeAction.Open } }
            val card = p.groups.first { it.group == Group.Resting }.cards.first()
            seek(card.title.text)
            onAllNodes(hasContentDescription(card.title.text, substring = true))[0].performTouchInput { swipeLeft() }
            waitFor("opened by the swipe") { kit.app.screen.value is LastScreen.Screen.Session }
            kit.app.home.nav.back()
            waitFor("home") { kit.app.screen.value == LastScreen.Screen.Home && tagged("home-list") }
            // A screen reader gets the same swipe as a named action on the card.
            seek(card.title.text)
            val node = onAllNodes(hasContentDescription(card.title.text, substring = true))[0]
            val actions = node.fetchSemanticsNode().config.getOrNull(SemanticsActions.CustomActions)!!
            assertTrue(actions.any { it.label == WordsHome.swipe(SwipeAction.Open) }, "actions: ${actions.map { it.label }}")
            actions.first { it.label == WordsHome.swipe(SwipeAction.Open) }.action()
            waitFor("opened by the action") { kit.app.screen.value is LastScreen.Screen.Session }
        }
    }

    @Test fun `a notice put away stands as a line at the foot of the list, and a press brings it back`() {
        kit.pair()
        phone {
            val n = p.notices.first { it.canPutAway }
            seek(n.title)
            press("Dismiss: ${n.title}")
            waitFor("put away") { p.notices.single { it.key == n.key }.away }
            seek(n.title); assertTrue(tagged("read-notice")); press(n.title)
            waitFor("back") { p.notices.any { it.key == n.key && !it.away } && has(n.title) }
        }
    }

    @Test fun `the ended side lists what ended, in its parts, and Live returns`() {
        kit.pair(edit = Kit::calm)
        phone {
            press(WordsHome.side(HomeArrangement.Side.Ended))
            waitFor("ended side") { p.side == HomeArrangement.Side.Ended && tagged("ended-list") }
            waitFor("ended loaded") { val e = p.ended; e != null && e.loading == null }
            val e = p.ended!!
            if (e.parts.isNotEmpty()) waitFor("a part") { has(e.parts.first().title) && has(e.parts.first().items.first().title.text, substring = true) }
            else waitFor("empty") { has(e.empty!!) }
            press(WordsHome.side(HomeArrangement.Side.Live))
            waitFor("live") { tagged("home-list") }
        }
    }

    @Test fun `with two servers the chip chooses them, all together shows the computer on each card, and holding steps`() {
        val a = kit.pair(edit = Kit::calm)
        kit.pair("vestry-mac", sessions = listOf("spokes", "garden"), edit = Kit::calm)
        phone {
            waitFor("two") { kit.app.home.servers.picture.value.chooser.rows.size == 2 }
            onNode(hasTestTag("home-computer")).performClick()
            val all = kit.app.home.servers.picture.value.chooser.all!!
            waitFor("chooser") { has(all) }
            press(all)
            waitFor("together") { kit.app.home.inputs.value.combined && p.groups.flatMap { it.cards }.any { it.computer != null } }
            val c = p.groups.flatMap { it.cards }.first { it.computer == "attic-box" }
            // The card's name line carries the computer (its words are the card's one spoken line).
            seek(c.spoken)
            assertTrue(c.spoken.contains("attic-box") && has(c.spoken))
            // Back to one, then holding the chip steps to the next server.
            kit.app.home.servers.choose(a.key)
            waitFor("one") { kit.app.home.inputs.value.chosen == a.key && !kit.app.home.inputs.value.combined }
            onNode(hasTestTag("home-computer")).performTouchInput { longClick() }
            waitFor("stepped") { kit.app.home.inputs.value.chosen != a.key }
        }
    }

    @Test fun `out of reach, the list fades and says so, and its cards offer no buttons that can't work`() {
        val a = kit.pair(edit = Kit::calm)
        phone {
            waitFor("drawn") { tagged("home-list") }
            a.g.refuse(); a.g.dropAll()
            kit.w.until("offline", 300_000) { p.notices.any { it.kind == NoticeCard.Kind.Offline } }
            waitFor("faded and said") { p.groups.flatMap { it.cards }.all { it.faded } && has(p.top!!.state, substring = true) }
            val card = p.groups.first { it.group == Group.Waiting }.cards.first()
            seek(card.title.text)
            card.outOfReach?.let { waitFor("out of reach said") { has(it, substring = true) } }
            if (card.ask?.allow == null) assertTrue(!has(Kit.allowWords), "no allow button on a faded card")
            // Swipes do nothing on a faded card.
            onAllNodes(hasContentDescription(card.title.text, substring = true))[0].performTouchInput { swipeLeft() }
            assertEquals(LastScreen.Screen.Home, kit.app.screen.value)
        }
    }
}
