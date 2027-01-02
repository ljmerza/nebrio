package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.model.sessions.Group
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.has
import nebrio.screens.of
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.testing.a
import nebrio.testing.copyDeep
import org.junit.After
import org.junit.Test

/**
 * Hundreds of sessions: the list draws only what is on screen, each card keyed by its server and id, a change elsewhere
 * redraws nothing on screen, a change to a card redraws that card alone, and what is on screen doesn't move.
 */
@OptIn(ExperimentalTestApi::class)
class ListTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private val many = 300

    private fun job(i: Int, name: String = "Job %03d".format(i), like: String = "reports"): JsonObject = Kit.session(like).copyDeep().also {
        it.members["id"] = JsonString("%08x-job$i".format(i))
        it.members["shortId"] = JsonString("%04x".format(0x1000 + i))
        ((it.members["name"] as JsonObject).members["text"] as JsonObject).members["text"] = JsonString(name)
    }

    @Test fun `three hundred sessions are drawn lazily, keyed, and a change redraws only its own card without moving the list`() {
        val a = kit.pair(edit = { snap -> Kit.calm(snap); val list = snap.a("sessions").items; repeat(many) { list.add(job(it)) } })
        val ui = HomeUi.of(kit.app)
        val start = cardDraws.get()  // the counter is shared by every test in this JVM
        runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
            setContent { Drawn(kit) }
            kit.app.home.alerts.dismissBanner()
            waitFor("all there") { kit.app.home.home.picture.value.groups.sumOf { it.cards.size } >= many }
            waitFor("drawn") { ui.liveList.layoutInfo.totalItemsCount > many }
            waitForIdle()
            val drawnFirst = cardDraws.get() - start
            // Lazy: only the cards near the screen were composed, not three hundred.
            val visible = ui.liveList.layoutInfo.visibleItemsInfo.size
            assertTrue(visible in 3..30, "visible rows: $visible")

            // To the middle of the resting group.
            val target = ui.liveList.layoutInfo.totalItemsCount / 2
            onNode(hasTestTag("home-list")).performScrollToIndex(target)
            waitForIdle()
            val keyAt = ui.liveList.layoutInfo.visibleItemsInfo.first().key
            val offsetAt = ui.liveList.firstVisibleItemScrollOffset
            val onScreen = ui.liveList.layoutInfo.visibleItemsInfo.map { it.key }
            assertTrue(onScreen.all { it is String }, "every row keyed: $onScreen")

            // A change to a card far off screen: nothing on screen is redrawn, nothing moves.
            val far = (0 until many).first { i -> onScreen.none { (it as String).endsWith("job$i") } }
            val before = cardDraws.get()
            a.changed(job(far, "Job far, renamed"))
            waitFor("renamed") { kit.app.home.home.picture.value.groups.flatMap { it.cards }.any { it.title.text == "Job far, renamed" } }
            waitForIdle()
            assertEquals(0L, cardDraws.get() - before, "cards redrawn for a change off screen")
            assertEquals(keyAt, ui.liveList.layoutInfo.visibleItemsInfo.first().key)
            assertEquals(offsetAt, ui.liveList.firstVisibleItemScrollOffset)

            // A change to a card on screen: that card alone.
            val shownKey = onScreen.map { it as String }.first { it.contains("job") }
            val i = shownKey.substringAfterLast("job").toInt()
            val before2 = cardDraws.get()
            a.changed(job(i, "Job %03d, renamed".format(i)))
            waitFor("renamed on screen") { has("Job %03d, renamed".format(i), substring = true) }
            waitForIdle()
            assertEquals(1L, cardDraws.get() - before2, "only the changed card is redrawn")
            assertEquals(keyAt, ui.liveList.layoutInfo.visibleItemsInfo.first().key)
            assertEquals(offsetAt, ui.liveList.firstVisibleItemScrollOffset)

            // A new session arriving in a group above: what the person is looking at stays where it is.
            a.changed(job(many + 1, "Newcomer", like = "spokes"))
            waitFor("newcomer") { kit.app.home.home.picture.value.groups.first { it.group == Group.Working }.cards.any { it.title.text == "Newcomer" } }
            waitForIdle()
            assertEquals(keyAt, ui.liveList.layoutInfo.visibleItemsInfo.first().key, "the row on top stays on top")
            assertTrue(drawnFirst < 60, "first drawing composed $drawnFirst cards")
        }
    }
}
