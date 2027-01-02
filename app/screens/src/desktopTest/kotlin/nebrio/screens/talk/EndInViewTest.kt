package nebrio.screens.talk

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Density
import kotlin.random.Random
import kotlin.test.assertTrue
import nebrio.screens.rect
import nebrio.talk.ChatPicture
import nebrio.talk.ChatRow
import nebrio.talk.ChatState
import org.junit.Test

/**
 * Whoever is at the end of a chat sees its last words, however it grows and at whatever moment: new rows, a row that is still being
 * written, and rows that turn out taller after they were measured. All of it may fall into the frame in which the list is just
 * being taken to its end.
 */
@OptIn(ExperimentalTestApi::class)
class EndInViewTest {
    private fun row(n: Int, words: String) = ChatRow.Person("r-$n", words, emptyList(), null, null, null, null, words)
    private fun ChatPicture.with(rows: List<ChatRow>) = copy(rows = rows, state = ChatState.Shown, atEnd = true, olderPress = nebrio.talk.Press.Idle)

    @Test fun `the last words come into view whatever grows in the frame that takes the list there`() = Bed(edit = ::noAsks).use { b ->
        b.ready(Reports)
        val base = b.screen(Reports).picture.value
        val does = object : SessionDoes {}
        val behind = mutableListOf<String>()
        for (seed in 1..60) {
            val r = Random(seed)
            val rows = mutableStateOf(listOf<ChatRow>())
            val scale = mutableStateOf(1f)
            onScreen(360, 500, content = {
                CompositionLocalProvider(LocalDensity provides Density(1f, scale.value)) {
                    Column(Modifier.fillMaxSize()) { ChatList(does, base.copy(chat = base.chat.with(rows.value), asks = base.asks.copy(cards = emptyList(), menu = null, blocked = null)), PaneState(), false, Modifier.weight(1f)) }
                }
            }) {
                mainClock.autoAdvance = false
                var n = 0
                repeat(3) {
                    repeat(r.nextInt(1, 7)) {
                        when (r.nextInt(3)) {
                            0 -> rows.value += (0 until r.nextInt(1, 9)).map { row(++n, "Row $n " + "and so on ".repeat(r.nextInt(30))) }
                            1 -> rows.value.lastOrNull()?.let { l -> rows.value = rows.value.dropLast(1) + row(n, (l as ChatRow.Person).text + " more".repeat(r.nextInt(80))) }
                            else -> scale.value = 1f + r.nextInt(4) * 0.25f
                        }
                        repeat(r.nextInt(3)) { mainClock.advanceTimeByFrame() }
                    }
                    rows.value += row(++n, "The end of it, $n")
                    // And then rows that only grow: nothing of the picture changes with that.
                    repeat(r.nextInt(4)) { repeat(r.nextInt(3)) { mainClock.advanceTimeByFrame() }; scale.value = 1f + r.nextInt(5) * 0.25f }
                    mainClock.autoAdvance = true; waitForIdle(); mainClock.autoAdvance = false
                    val list = onNodeWithTag(ChatTags.list).fetchSemanticsNode().boundsInRoot
                    val last = onAllNodes(hasText("The end of it, $n"), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()?.rect()
                    if (last == null || last.bottom > list.bottom + 0.5f) behind += "seed $seed, after row $n: $last in $list"
                }
            }
        }
        assertTrue(behind.isEmpty(), "${behind.size} times the end was out of sight:\n" + behind.take(8).joinToString("\n"))
    }
}
