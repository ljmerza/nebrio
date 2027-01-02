package nebrio.screens

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.Density
import kotlin.random.Random
import kotlin.test.assertTrue
import nebrio.model.device.LastScreen
import nebrio.screens.uitest.runSkikoComposeUiTest
import org.junit.Test

/** A session opened shows its last words, from wherever and however often: from Home, from another session, and out of one of its panes. */
@OptIn(ExperimentalTestApi::class)
class OpenedAgainTest {
    @Test fun `each session shows its own last words whichever way it is opened, and however often`() {
        val late = mutableListOf<String>()
        for (seed in 1..ROUNDS) Kit().use { k ->
            val r = Random(seed); val a = k.pair(edit = Kit::calm)
            runSkikoComposeUiTest(Size(360f, 900f), Density(1f)) {
                setContent { Drawn(k) { WholeApp(k.app, k.where) } }
                k.app.home.alerts.dismissBanner()
                val path = StringBuilder()
                repeat(12) {
                    val id = Kit.sid(listOf("reports", "spokes", "choirbook", "garden").random(r))
                    path.append(" >").append(id.value.takeLast(8))
                    k.app.home.nav.open(LastScreen.Screen.Session(a.key, id))
                    fun last() = k.app.session(a.key, id).picture.value.chat.rows.lastOrNull()?.id
                    fun there() = onAllNodes(hasTestTag("session:" + id.value), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() &&
                        onAllNodes(hasTestTag(nebrio.screens.talk.ChatTags.list), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() && last() != null
                    if (runCatching { waitFor("its text", 6_000) { there() } }.isFailure) late += "seed $seed:$path; pane ${k.app.window.picture.value.pane}, rows ${k.app.session(a.key, id).picture.value.chat.rows.size}, ${k.app.session(a.key, id).picture.value.chat.state}"
                    when (r.nextInt(4)) {
                        0 -> { k.app.window.openPane(listOf(nebrio.model.device.PaneContent.Changes, nebrio.model.device.PaneContent.Board).random(r)); path.append(" pane"); if (r.nextBoolean()) waitForIdle() }
                        1 -> { k.app.home.nav.back(); path.append(" back") }
                        2 -> { k.app.home.nav.open(LastScreen.Screen.Home); path.append(" home"); if (r.nextBoolean()) waitForIdle() }
                        else -> Unit
                    }
                }
            }
        }
        assertTrue(late.isEmpty(), "${late.size} times:\n" + late.take(12).joinToString("\n"))
    }
    private companion object { const val ROUNDS = 12 }
}
