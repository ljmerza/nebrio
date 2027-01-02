package nebrio.screens.talk

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.unit.dp
import atlas.FontChoice
import kotlin.test.assertTrue
import nebrio.model.common.SessionId
import nebrio.screens.Room
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.problems
import org.junit.Test

/**
 * Upright at 320, 360 and 600dp and side by side at 1100 and 1600dp; text at 85, 100 and 200%; each of the three fonts:
 * nothing cut, nothing on top of anything, nothing smaller than its target. The sessions are the fixtures' busiest: an
 * ask with its command, a question, work with helpers, and a stop with its actions.
 */
@OptIn(ExperimentalTestApi::class)
class LayoutTest {
    private val sizes = listOf(Triple(320, 640, Room.One), Triple(360, 800, Room.One), Triple(600, 960, Room.One), Triple(1100, 760, Room.SideBySide), Triple(1600, 900, Room.SideBySide))
    private val scales = listOf(0.85f, 1f, 2f)

    private fun sweep(edit: ((nebrio.model.wire.JsonObject) -> Unit)?, ids: List<String>) {
        val wrong = mutableListOf<String>()
        Bed(edit).use { b ->
            for (id in ids) {
                b.ready(id)
                for ((w, h, room) in sizes) for (s in scales) for (f in FontChoice.entries) {
                    val listWidth = if (room == Room.SideBySide) (w * 0.36f).toInt() else 0
                    onScreen(w, h, f, s, content = {
                        Row(Modifier.fillMaxSize()) {
                            if (listWidth > 0) Spacer(Modifier.width(listWidth.dp))
                            nebrio.screens.SessionPane(b.app, PlainSurroundings(room = room), b.key, SessionId(id), Modifier.weight(1f))
                        }
                    }) {
                        until("drawn") { b.screen(id).picture.value.chat.rows.isNotEmpty() }
                        waitForIdle()
                        val p = problems(w.toFloat(), 1f, mayCut = { cutByCore(b, id, it) }, crowded = true)
                        if (p.isNotEmpty()) wrong += "$id at ${w}dp ${(s * 100).toInt()}% $f:\n" + p.distinct().take(8).joinToString("\n")
                    }
                }
            }
        }
        assertTrue(wrong.isEmpty(), "${wrong.size} screens wrong\n" + wrong.take(12).joinToString("\n\n"))
    }

    @Test fun asks() = sweep(null, listOf(Choirbook, Ferry))
    @Test fun workAndStop() = sweep(::noAsks, listOf(Spokes, Reports))

    /** Each of the session's pages, as a part of its details, once read. */
    @Test fun pages() {
        val wrong = mutableListOf<String>()
        Bed(edit = ::noAsks).use { b ->
            b.ready(Choirbook)
            for (part in listOf(DetailsPart.Permissions, DetailsPart.Commands, DetailsPart.ToolServers))
                for ((w, h, room) in sizes) for (s in scales) for (f in FontChoice.entries) {
                    val listWidth = if (room == Room.SideBySide) (w * 0.36f).toInt() else 0
                    // The screen before has gone, and its page with it: while the picture still has that open, a new screen takes it for one opened from elsewhere.
                    nebrio.testing.eventually("the page before is put away") { b.screen(Choirbook).picture.value.let { listOf(it.refused.status, it.background.status, it.toolServers.status, it.rules.status) }.none { it.open } }
                    val ui = PaneState().apply { openDetails(part) }
                    onScreen(w, h, f, s, content = {
                        Row(Modifier.fillMaxSize()) {
                            if (listWidth > 0) Spacer(Modifier.width(listWidth.dp))
                            nebrio.screens.SessionPane(b.app, PlainSurroundings(room = room), b.key, SessionId(Choirbook), Modifier.weight(1f), ui)
                        }
                    }) {
                        until("read") {
                            val pc = b.screen(Choirbook).picture.value
                            val st = when (part) { DetailsPart.Commands -> pc.background.status; DetailsPart.ToolServers -> pc.toolServers.status; else -> pc.rules.status }
                            st.open && st.readAt != null && st.waiting == null
                        }
                        waitForIdle()
                        val p = problems(w.toFloat(), 1f, crowded = true)
                        if (p.isNotEmpty()) wrong += "$part at ${w}dp ${(s * 100).toInt()}% $f:\n" + p.distinct().take(8).joinToString("\n")
                    }
                }
        }
        assertTrue(wrong.isEmpty(), "${wrong.size} screens wrong\n" + wrong.take(12).joinToString("\n\n"))
    }

    @Test fun startingSheet() {
        val wrong = mutableListOf<String>()
        Bed(edit = ::noAsks).use { b ->
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
            nebrio.testing.eventually("can start") { b.app.talk.sheet.picture.value?.start?.can == true }
            for ((w, h, _) in sizes) for (s in scales) for (f in FontChoice.entries) onScreen(w, h, f, s, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
                waitForIdle()
                val p = problems(w.toFloat(), 1f, crowded = true)
                if (p.isNotEmpty()) wrong += "start at ${w}dp ${(s * 100).toInt()}% $f:\n" + p.distinct().take(8).joinToString("\n")
            }
        }
        assertTrue(wrong.isEmpty(), "${wrong.size} screens wrong\n" + wrong.take(12).joinToString("\n\n"))
    }
}
