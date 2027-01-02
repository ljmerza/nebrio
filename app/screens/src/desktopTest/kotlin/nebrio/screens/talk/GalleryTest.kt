package nebrio.screens.talk


import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.FontChoice
import kotlin.test.assertTrue
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.screens.Room
import nebrio.screens.parts.PlainSurroundings
import nebrio.screens.problems
import nebrio.talk.ChatRow
import nebrio.talk.LocalFileRef
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Test

/** Speaking and the system's pickers, as a phone has them, so the gallery shows the keys that lead to them. */
val phone = PlainSurroundings(
    choosePictures = { listOf(LocalFileRef("content://pictures/1", "screenshot.png", "image/png", LocalFileRef.Kind.Screenshot)) },
    takePhoto = { null },
    chooseFiles = { emptyList() },
)

fun JsonObject.session(id: String): JsonObject = a("sessions").items.map { it as JsonObject }.first { it.s("id") == id }

/**
 * Every screen of a session in every state that looks different, drawn over the real core and the made-up server, written to
 * `gallery/talk/`. Each shot is also checked: nothing cut, covered or smaller than its target.
 */
@OptIn(ExperimentalTestApi::class)
class GalleryTest {
    /** Every shot is checked; what is wrong is gathered so one run shows it all, and fails the test at its end. */
    private val wrong = mutableListOf<String>()
    @org.junit.After fun nothingWrong() { assertTrue(wrong.isEmpty(), wrong.joinToString("\n\n")) }
    private fun pane(b: Bed, id: String, name: String, w: Int = 360, h: Int = 800, room: Room = Room.One, font: FontChoice = FontChoice.Jakarta,
                     scale: Float = 1f, ui: PaneState = PaneState(), check: Boolean = true, where: PlainSurroundings = phone, then: (ComposeUiTest.() -> Unit)? = null) {
        b.ready(id)
        val content: @Composable () -> Unit = {
            if (room == Room.SideBySide) Row(Modifier.fillMaxSize()) {
                Box(Modifier.width((w * 0.36f).dp).fillMaxHeight().background(Atlas.colors.box))
                nebrio.screens.SessionPane(b.app, PlainSurroundings(room = Room.SideBySide), b.key, SessionId(id), Modifier.weight(1f), ui)
            } else nebrio.screens.SessionPane(b.app, where, b.key, SessionId(id), Modifier, ui)
        }
        onScreen(w, h, font, scale, content) {
            until("drawn") { b.screen(id).picture.value.chat.rows.isNotEmpty() || b.screen(id).picture.value.chat.state != nebrio.talk.ChatState.Shown }
            then?.invoke(this)
            Thread.sleep(300); waitForIdle()
            shoot(this, name)
            if (check) {
                val problems = problems(w.toFloat(), 1f, mayCut = { cutByCore(b, id, it) }, crowded = true)
                if (problems.isNotEmpty()) wrong += "$name:\n" + problems.joinToString("\n")
            }
        }
    }

    @Test fun sessions() {
        Bed().use { b ->
            pane(b, Choirbook, "session-ask-tool")
            pane(b, Choirbook, "session-ask-tool-without-speaking", where = PlainSurroundings())
            pane(b, Ferry, "session-ask-question")
            pane(b, Tariffs, "session-ask-plan")
            pane(b, Spokes, "session-working")
            pane(b, Spokes, "session-working-open", ui = PaneState().apply { workOpen = true })
            pane(b, Reports, "session-done")
            pane(b, Docs, "session-docs")
            pane(b, Garden, "session-cut-short")
            pane(b, Choirbook, "session-all-asks", ui = PaneState().apply { everyAsk = true })
            pane(b, Choirbook, "session-allow-always", ui = PaneState().apply { alwaysFor = b.screen(Choirbook).picture.value.asks.cards.first().id })
        }
    }

    @Test fun sizes() {
        Bed().use { b ->
            for (w in listOf(320, 600)) pane(b, Choirbook, "size-$w-choirbook", w = w)
            pane(b, Spokes, "size-320-spokes-200", w = 320, scale = 2f)
            pane(b, Reports, "size-360-reports-85", scale = 0.85f)
            // The same chat in the two other fonts of words a person may choose.
            for (f in listOf(FontChoice.Atkinson, FontChoice.Noto)) pane(b, Reports, "chat-${f.name.lowercase()}", font = f)
            pane(b, Choirbook, "size-1100-side", w = 1100, h = 760, room = Room.SideBySide)
            pane(b, Spokes, "size-1600-side", w = 1600, h = 900, room = Room.SideBySide)
        }
    }

    @Test fun sheets() {
        Bed(edit = ::noAsks).use { b ->
            pane(b, Reports, "sheet-details", ui = PaneState().apply { details = true })
            pane(b, Reports, "sheet-name-choices", ui = PaneState().apply { choices = true }, check = false)
            pane(b, Reports, "sheet-rename", ui = PaneState().apply { sheet = ChangeSheet.Rename })
            pane(b, Reports, "sheet-model", ui = PaneState().apply { sheet = ChangeSheet.Model })
            pane(b, Reports, "sheet-mode", ui = PaneState().apply { sheet = ChangeSheet.Mode })
            pane(b, Reports, "sheet-move-agent", ui = PaneState().apply { sheet = ChangeSheet.MoveAgent })
            pane(b, Reports, "sheet-attach", ui = PaneState().apply { attachSheet = true })
            b.screen(Reports).box.openLaterChoices(); pane(b, Reports, "sheet-later", ui = PaneState()); b.screen(Reports).box.closeLaterChoices()
            pane(b, Reports, "sheet-side-question", ui = PaneState().apply { openDetails(DetailsPart.Side) })
            pane(b, Reports, "sheet-details-session", ui = PaneState().apply { openDetails(DetailsPart.Session) })
            pane(b, Spokes, "sheet-details-helpers", ui = PaneState().apply { openDetails(DetailsPart.Agents) })
            pane(b, Reports, "sheet-prompts", ui = PaneState().apply { promptsSheet = true })
            val row = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Person }
            pane(b, Reports, "sheet-message-menu", ui = PaneState().apply { menuFor = row })
            pane(b, Reports, "terminal", then = { b.app.window.openPane(nebrio.model.device.PaneContent.Terminal); until("open") { b.screen(Reports).picture.value.terminal is nebrio.talk.TerminalPicture.Open } })
            b.app.window.closePane()
        }
    }

    @Test fun boxStates() {
        Bed(edit = ::noAsks).use { b ->
            pane(b, Reports, "box-typed", then = { b.screen(Reports).box.type("Now make the summary shorter, and keep the totals as they are") })
            pane(b, Reports, "box-commands", then = { b.screen(Reports).box.type("/") ; until("commands") { b.screen(Reports).picture.value.box.commands != null } })
            pane(b, Reports, "box-attached", then = {
                b.w.localFiles.put("shot-1", ByteArray(2_000) { it.toByte() })
                b.screen(Reports).box.attach(LocalFileRef("shot-1", "screenshot.png", "image/png", LocalFileRef.Kind.Screenshot))
                until("attached") { b.screen(Reports).picture.value.box.attachments.isNotEmpty() }
            })
        }
    }

    @Test fun terminalMenu() {
        val menu = Fixtures.obj("session_changed").o("session").members["menu"]
        Bed(edit = { snap -> noAsks(snap); if (menu != null) snap.session(Garden)["menu"] = menu }).use { b ->
            pane(b, Garden, "session-terminal-menu")
        }
    }

    @Test fun offlineAndOld() {
        Bed(edit = ::noAsks).use { b ->
            b.ready(Reports)
            b.g.refuse(); b.s.lives.forEach { it.drop() }
            nebrio.testing.eventually("offline") { b.app.connections.view(b.key)?.value?.live != true }
            pane(b, Reports, "session-offline")
        }
    }

    /** What opens within the chat and the box, and the new session's sheet with the keyboard up. */
    @Test fun chatAndBox() {
        Bed().use { b ->
            val card = b.ready(Choirbook).let { b.screen(Choirbook).picture.value.asks.cards.first().id }
            pane(b, Choirbook, "session-ask-explained", ui = PaneState().apply { explained.add(card) })
            val queued = b.screen(Choirbook).picture.value.box.queue.first().messageId
            pane(b, Choirbook, "session-queue-menu", ui = PaneState().apply { queueMenu = queued })
        }
        Bed(edit = ::noAsks).use { b ->
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
            nebrio.testing.eventually("can start") { b.app.talk.sheet.picture.value?.start?.can == true }
            for ((name, h) in listOf("start-sheet-keyboard" to 460, "start-effort" to 800)) onScreen(360, h, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
                if (name == "start-effort") { onNodeWithTag(StartTags.effort).performClick() }
                Thread.sleep(300); waitForIdle(); shoot(this, name)
                val problems = problems(360f, 1f, crowded = true)
                if (problems.isNotEmpty()) wrong += "$name:\n" + problems.joinToString("\n")
            }
        }
    }

    @Test fun starting() {
        Bed(edit = { partThree(it); noAsks(it) }).use { b ->
            fun sheet(name: String, then: ComposeUiTest.() -> Unit = {}) = onScreen(360, 800, content = { nebrio.screens.StartingSheet(b.app, phone) }) {
                then(); Thread.sleep(300); waitForIdle(); shoot(this, name)
                val problems = problems(360f, 1f, crowded = true)
                if (problems.isNotEmpty()) wrong += "$name:\n" + problems.joinToString("\n")
            }
            b.app.talk.newSessions.begin(b.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
            nebrio.testing.eventually("can start") { b.app.talk.sheet.picture.value?.start?.can == true }
            sheet("start-sheet")
            sheet("start-sheet-with-a-long-task", then = { b.app.talk.sheet.type("Find out why the importer drops the last row of every file, fix it, and add a test that would have caught it. ".repeat(3)) })
            b.app.talk.sheet.sealed(true)
            sheet("start-sheet-sealed")
            b.app.talk.sheet.sealed(false)
            b.s.policy = { r -> if (r.s("type") == "session.start" && r.members["trust"] == null) FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-trust").o("refused")) else FakeServer.Policy.Answer }
            b.app.talk.sheet.start()
            nebrio.testing.eventually("trust") { b.app.talk.sheet.picture.value?.trust != null }
            sheet("start-trust")
            b.app.talk.sheet.trust(false)
            b.s.policy = { r -> if (r.s("type") == "session.start" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~needs-confirmation").o("refused")) else FakeServer.Policy.Answer }
            b.app.talk.sheet.start()
            nebrio.testing.eventually("confirmation") { b.app.talk.sheet.picture.value?.confirmation != null }
            sheet("start-confirmation")
        }
    }

    /** The session's pages as parts of its details, a question with what is at stake, a chat to try again, the helper's way back. */
    @Test fun partsAndQuestions() {
        Bed(edit = ::noAsks).use { b ->
            b.ready(Choirbook)
            pane(b, Choirbook, "sheet-details-overview-notes", ui = PaneState().apply { openDetails() }, then = {
                until("links") { b.screen(Choirbook).picture.value.pages.isNotEmpty() } })
            for ((part, name) in listOf(DetailsPart.Permissions to "sheet-details-permissions", DetailsPart.Commands to "sheet-details-commands",
                    DetailsPart.ToolServers to "sheet-details-tool-servers"))
                pane(b, Choirbook, name, ui = PaneState().apply { openDetails(part) }, then = {
                    until("read") {
                        val pc = b.screen(Choirbook).picture.value
                        val st = when (part) { DetailsPart.Commands -> pc.background.status; DetailsPart.ToolServers -> pc.toolServers.status; else -> pc.rules.status }
                        st.readAt != null && st.waiting == null
                    }
                })
            // A session's caution that stops asking: what is at stake, and the ways with less of it.
            b.s.policy = { r -> if (r.s("type") == "session.set_caution" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty())
                FakeServer.Policy.Refuse(Fixtures.obj("session.start.answer~skip-asking-needs-confirmation").o("refused").copyDeep().also { it.o("confirmation").members["kind"] = jstr("skip_asking_mode") }) else FakeServer.Policy.Answer }
            b.ready(Reports)
            b.screen(Reports).changes.setCaution(nebrio.model.accounts.Caution.SkipAsking)
            nebrio.testing.eventually("asked") { b.screen(Reports).picture.value.changes.confirmation?.stakesTitle != null }
            pane(b, Reports, "session-confirm-stakes")
            b.screen(Reports).changes.decline()
            b.s.policy = { FakeServer.Policy.Answer }
            // The way back from a helper, its chat scrolled to the end.
            val helper = b.screen(Reports).picture.value.chat.rows.first { it is ChatRow.Helper } as ChatRow.Helper
            b.screen(Reports).chat.openHelper(nebrio.model.common.HelperId(helper.helperId))
            nebrio.testing.eventually("helper") { b.screen(Reports).picture.value.chat.helper != null && b.screen(Reports).picture.value.chat.rows.isNotEmpty() }
            pane(b, Reports, "session-helper-scrolled", then = {
                onNodeWithTag(ChatTags.list).performScrollToIndex(b.screen(Reports).picture.value.chat.rows.size) })
            b.screen(Reports).chat.closeHelper()
        }
        Bed(edit = ::noAsks).use { b ->
            b.s.policy = { r -> if (r.s("type") == "chat.follow") FakeServer.Policy.Refuse(FakeServer.cause("server_broke", retry = "no")) else FakeServer.Policy.Answer }
            nebrio.testing.eventually("not held") { b.screen(Ferry).picture.value.chat.state is nebrio.talk.ChatState.NotHeld }
            pane(b, Ferry, "session-not-held", then = { until("offered") { onAllNodesWithTag(ChatTags.tryAgain, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() } })
        }
    }
}

/** Texts the core itself cut (it says so), which the screen shows cut. */
fun cutByCore(b: Bed, id: String, text: String): Boolean = b.screen(id).picture.value.header.name.cut && text.startsWith(b.screen(id).picture.value.header.name.text.take(10))
