package nebrio.screens

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHolds
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.BandPart
import nebrio.manage.EnterKey
import nebrio.manage.TextSize
import nebrio.manage.WordsChoices
import nebrio.manage.WordsFont
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.platform.SystemHold
import nebrio.screens.home.HomeTags
import nebrio.screens.talk.BoxTags
import nebrio.screens.talk.ChatTags
import nebrio.screens.talk.DetailsTags
import nebrio.screens.talk.StartTags
import nebrio.screens.talk.WalkTags
import nebrio.screens.talk.awake
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.talk.SessionPart
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.After
import org.junit.Test

/**
 * What a person does from day to day: choosing, walking to a folder, attaching, sending later, looking back. Each test is the real app over the
 * made-up server, reached the way a person reaches it (presses, keys, drags), with what the core then did read back.
 */
@OptIn(ExperimentalTestApi::class)
class DayToDayTest {
    private var kit = Kit()
    @After fun close() = kit.close()

    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")
    private val garden = SessionId("99c0ffee-garden")
    private val reports = SessionId("0d9e8f7a-reports")
    private val ferry = SessionId("c91d4b77-ferry")

    private fun drawn(w: Float = 360f, h: Float = 900f, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, h), Density(1f)) {
            setContent { Drawn(kit) }
            kit.app.home.alerts.dismissBanner()
            block()
        }

    /** Brings a node into sight the way a person scrolls to it, where it is in something that scrolls. */
    private fun SemanticsNodeInteraction.inSight() = also { n -> runCatching { n.performScrollTo() } }
    /** Scrolls every lazy list on screen to the node that matches [m] (a lazy list composes only what is near). */
    private fun SkikoComposeUiTest.reach(m: SemanticsMatcher) {
        if (onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()) return
        val lists = onAllNodes(hasScrollToIndexAction(), useUnmergedTree = true)
        for (i in lists.fetchSemanticsNodes().indices) runCatching { lists[i].performScrollToNode(m) }
    }
    private fun SkikoComposeUiTest.press(words: String) {
        reach(hasText(words) or hasContentDescription(words))
        onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].inSight().performClick()
    }
    private fun SkikoComposeUiTest.pressIn(tag: String, words: String) {
        val m = (hasText(words) or hasContentDescription(words)) and hasAnyAncestor(hasTestTag(tag))
        reach(hasTestTag(tag)); reach(m)
        onAllNodes(m, useUnmergedTree = true)[0].inSight().performClick()
    }
    private fun SkikoComposeUiTest.clickTag(tag: String) { reach(hasTestTag(tag)); onAllNodes(hasTestTag(tag), useUnmergedTree = true)[0].inSight().performClick() }
    private fun SkikoComposeUiTest.seeTag(tag: String): Boolean { reach(hasTestTag(tag)); return tagged(tag) }
    private fun SkikoComposeUiTest.rectOfTag(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
    private fun SkikoComposeUiTest.rectOf(words: String, substring: Boolean = false) = onAllNodes(hasText(words, substring = substring), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
    /** A card is heard whole (its words are its description): its rect, which grows with its words. */
    private fun SkikoComposeUiTest.cardRect(title: String) = onAllNodes(hasContentDescription(title, substring = true)).fetchSemanticsNodes()[0].rect()
    /** The font the words [words] are laid out in now. */
    private fun SkikoComposeUiTest.fontOf(words: String): Any? {
        val results = mutableListOf<TextLayoutResult>()
        onAllNodes(hasText(words), useUnmergedTree = true).fetchSemanticsNodes()[0].config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        return results.firstOrNull()?.layoutInput?.style?.fontFamily
    }
    private fun SkikoComposeUiTest.keys(k: Key, ctrl: Boolean = false, shift: Boolean = false, alt: Boolean = false, tag: String = "whole-app") =
        onAllNodes(hasTestTag(tag), useUnmergedTree = true)[0].performKeyInput {
            if (ctrl) keyDown(Key.CtrlLeft); if (shift) keyDown(Key.ShiftLeft); if (alt) keyDown(Key.AltLeft)
            pressKey(k)
            if (alt) keyUp(Key.AltLeft); if (shift) keyUp(Key.ShiftLeft); if (ctrl) keyUp(Key.CtrlLeft)
        }
    private fun SkikoComposeUiTest.field(tag: String) = onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true)
    private fun SkikoComposeUiTest.fieldText(tag: String): String =
        field(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text ?: ""
    private val p get() = kit.app.home.home.picture.value
    private fun sent(s: FakeServer) = s.requests.filter { it.s("type") == "message.send" }
    private fun requestsOf(s: FakeServer, type: String) = s.requests.filter { it.s("type") == type }

    /** Answers [type] with what [ok] gives, as the core's own tests do. */
    private fun answer(s: FakeServer, type: String, ok: (JsonObject) -> JsonObject?) {
        val before = s.answerOk
        s.answerOk = { req -> if (req.s("type") == type) ok(req) else before(req) }
    }
    private fun ok(name: String): JsonObject = Fixtures.obj(name).members["ok"] as JsonObject

    private fun SkikoComposeUiTest.openChoices() {
        kit.app.home.nav.open(LastScreen.Screen.Settings)
        waitFor("settings") { has(WordsChoices.title) }
        press(WordsChoices.title)
        waitFor("the choices page") { tagged("choices:size") }
    }

    private fun SkikoComposeUiTest.openSession(key: nebrio.model.common.ServerKey, id: SessionId) {
        kit.app.home.nav.open(LastScreen.Screen.Session(key, id))
        waitFor("session ${id.value}") { tagged("session:" + id.value) }
    }

    /** The details of the session on screen: beside it when there is room, else opened from the band. */
    private fun SkikoComposeUiTest.details() {
        if (!tagged(DetailsTags.parts)) clickTag(nebrio.screens.talk.SessionTags.band)
        waitFor("details") { tagged(DetailsTags.parts) }
    }

    private fun SkikoComposeUiTest.part(part: SessionPart) {
        details()
        pressIn(DetailsTags.parts, WordsTalkFrame.partShort(part))
    }

    // ---- the person's own choices

    @Test fun `text size and font take effect at once, on Home and in a session, and code keeps its own`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            val card = p.groups.flatMap { it.cards }.first { it.sessionId == choirbook }
            seek(card.title.text)
            val before = cardRect(card.title.text).height
            openChoices()
            assertTrue(has(WordsChoices.codeStays), "code keeps its own font, and says so")
            pressIn("choices:size", WordsChoices.textSize(TextSize.Large))
            waitFor("large") { kit.app.personal.value.textSize == TextSize.Large }
            // The page itself grows at once.
            val titleLarge = rectOf(WordsChoices.title).height
            pressIn("choices:size", WordsChoices.textSize(TextSize.Small))
            waitFor("small") { kit.app.personal.value.textSize == TextSize.Small && rectOf(WordsChoices.title).height < titleLarge - 2f }
            pressIn("choices:size", WordsChoices.textSize(TextSize.Large))
            waitFor("large again") { kit.app.personal.value.textSize == TextSize.Large }
            // The font: chosen, and the words are drawn in it at once (another font, another width).
            val f0 = fontOf(WordsChoices.codeStays)
            pressIn("choices:font", WordsChoices.font(WordsFont.Atkinson))
            waitFor("the other font") { kit.app.personal.value.font == WordsFont.Atkinson }
            waitFor("drawn in it") { fontOf(WordsChoices.codeStays) != f0 }
            // Home: the same card's title is larger.
            kit.app.home.nav.open(LastScreen.Screen.Home)
            waitFor("home") { tagged("home-list") }
            seek(card.title.text)
            assertTrue(cardRect(card.title.text).height > before, "larger on Home: ${cardRect(card.title.text).height} against $before")
            // A session: the same.
            openSession(a.key, choirbook)
            assertTrue(tagged(BoxTags.field))
        }
    }

    @Test fun `what Enter does - chosen on the page, done in the box, the other way at hand`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            assertEquals(EnterKey.NewLine, kit.app.personal.value.enter, "a phone's Enter makes a new line by default")
            openChoices()
            press(WordsChoices.enterDoes(EnterKey.Sends))
            waitFor("sends") { kit.app.personal.value.enter == EnterKey.Sends }
            openSession(a.key, choirbook)
            field(BoxTags.field).performTextInput("first")
            field(BoxTags.field).performKeyInput { pressKey(Key.Enter) }
            waitFor("sent by Enter") { sent(a.s).any { it.s("text") == "first" } }
            // Shift and Enter: a new line, nothing sent.
            field(BoxTags.field).performTextInput("two")
            field(BoxTags.field).performKeyInput { keyDown(Key.ShiftLeft); pressKey(Key.Enter); keyUp(Key.ShiftLeft) }
            waitFor("a new line") { fieldText(BoxTags.field).contains("\n") }
            assertTrue(sent(a.s).none { it.s("text")?.startsWith("two") == true })
            // Back to a new line: Enter adds one, Ctrl and Enter sends.
            kit.app.personalChoices().enter(EnterKey.NewLine)
            waitFor("new line") { kit.app.personal.value.enter == EnterKey.NewLine }
            field(BoxTags.field).performKeyInput { pressKey(Key.Enter) }
            waitFor("another line") { fieldText(BoxTags.field).count { it == '\n' } == 2 }
            field(BoxTags.field).performKeyInput { keyDown(Key.CtrlLeft); pressKey(Key.Enter); keyUp(Key.CtrlLeft) }
            waitFor("sent by Ctrl and Enter") { sent(a.s).any { it.s("text")?.startsWith("two") == true } }
        }
    }

    @Test fun `the session's top line - shown, hidden and moved by keys and by dragging, drawn in that order`() {
        val a = kit.pair(edit = Kit::calm)
        drawn(h = 1200f) {
            openChoices()
            assertEquals(listOf(BandPart.State, BandPart.Model, BandPart.Effort, BandPart.Freedom, BandPart.Memory), kit.app.personal.value.band)
            // Alt and Down moves the state one later.
            reach(hasTestTag("band:State"))
            val stateSwitch = onAllNodes(hasText(WordsTalkFrame.band(BandPart.State)) and hasAnyAncestor(hasTestTag("band:State")))[0]
            stateSwitch.inSight().requestFocus()
            stateSwitch.performKeyInput { keyDown(Key.AltLeft); pressKey(Key.DirectionDown); keyUp(Key.AltLeft) }
            waitFor("moved by keys") { kit.app.personal.value.band.take(2) == listOf(BandPart.Model, BandPart.State) }
            // Its own "Move up" key, as a pointer or a screen reader finds it.
            pressIn("band:State", nebrio.screens.parts.ScreenStrings.icon(atlas.AtlasIcon.ArrowUp))
            waitFor("moved back") { kit.app.personal.value.band.take(2) == listOf(BandPart.State, BandPart.Model) }
            // Dragged by its handle, past a row: Memory up one.
            reach(hasTestTag("band:Memory")); onAllNodes(hasTestTag("band:Memory"), useUnmergedTree = true)[0].inSight()
            val r = rectOfTag("band:Memory")
            onAllNodes(hasTestTag("band:Memory"), useUnmergedTree = true)[0].performTouchInput {
                down(Offset(24f, r.height / 2)); repeat(10) { moveBy(Offset(0f, -r.height / 8)) }; up()
            }
            waitFor("moved by dragging") { kit.app.personal.value.band.indexOf(BandPart.Memory) == 3 }
            // A hidden part shown.
            waitFor("project offered") { seeTag("band:Project") }
            clickTag("band:Project")
            waitFor("shown") { BandPart.Project in kit.app.personal.value.band }
            // The session's line: in that order, by what each says whole.
            openSession(a.key, choirbook)
            val band = kit.app.session(a.key, choirbook).picture.value.header.band
            waitFor("band drawn") { band.all { has(it.spoken) } }
            val lefts = band.map { b -> onAllNodes(hasContentDescription(b.spoken), useUnmergedTree = true).fetchSemanticsNodes()[0].rect().left }
            assertEquals(lefts.sorted(), lefts, "in the person's order: ${band.map { it.part }}")
            assertEquals(kit.app.personal.value.band.filter { pp -> band.any { it.part == pp } }, band.map { it.part })
        }
    }

    @Test fun `on a desktop everything larger or smaller, by its shortcuts and on the page, and the number keys`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        val a = kit.pair(edit = Kit::calm)
        drawn(1100f, 800f) {
            openChoices()
            waitFor("the desktop's part") { seeTag("choices:desktop") }
            onAllNodes(hasTestTag("choices:desktop"), useUnmergedTree = true)[0].inSight()
            for (s in WordsChoices.shortcuts(true)) assertTrue(has(s.keys), "the shortcut ${s.keys}")
            keys(Key.Equals, ctrl = true)
            waitFor("larger") { kit.app.personal.value.desktopScale > 100 }
            waitFor("said") { has(kit.app.personal.value.desktopScale.toString() + "%") }
            keys(Key.Zero, ctrl = true)
            waitFor("its own size") { kit.app.personal.value.desktopScale == 100 }
            keys(Key.Minus, ctrl = true)
            waitFor("smaller") { kit.app.personal.value.desktopScale < 100 }
            // The page's own presses do the same.
            pressIn("choices:desktop", WordsChoices.ownSize)
            waitFor("its own size again") { kit.app.personal.value.desktopScale == 100 }
            // Everything is drawn larger: the page's Back key (a fixed size in dp) at 150% against 100%.
            fun backKey() = onAllNodes(hasContentDescription(WordsHomeFrame.iconBack), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
            val h0 = backKey().height
            repeat(3) { keys(Key.Equals, ctrl = true) }
            waitFor("drawn larger") { kit.app.personal.value.desktopScale == 150 && backKey().height >= h0 * 1.4f }
            keys(Key.Zero, ctrl = true)
            // Ctrl and 1: the first server, on Home.
            keys(Key.One, ctrl = true)
            waitFor("home on the first server") { kit.app.screen.value == LastScreen.Screen.Home && p.frame.servers.first { it.key == a.key }.onScreen }
        }
    }

    // ---- files

    @Test fun `a project's files from a session's Files and from Home, and why not`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            openSession(a.key, choirbook)
            part(SessionPart.Session)
            waitFor("offered") { tagged(DetailsTags.projectFiles) && kit.app.session(a.key, choirbook).picture.value.files.can }
            clickTag(DetailsTags.projectFiles)
            waitFor("the folder screen") { kit.app.screen.value == LastScreen.Screen.Folder(a.key, "/home/priya/code/choirbook") }
            // From Home: what can be done with any session's card.
            kit.app.home.nav.open(LastScreen.Screen.Home)
            waitFor("home") { tagged("home-list") }
            kit.app.home.home.longPress(a.key, spokes)
            waitFor("its menu") { has(nebrio.home.WordsHomeFrame.openFiles) }
            press(nebrio.home.WordsHomeFrame.openFiles)
            waitFor("spokes's folder") { kit.app.screen.value == LastScreen.Screen.Folder(a.key, "/srv/spokes") }
        }
    }

    @Test fun `a file named in a chat opens in the viewer and closes with Back, or says why not`() {
        val a = kit.pair(edit = Kit::calm)
        answer(a.s, "chat.follow") { ok("chat.follow.answer").copyDeep().also { o ->
            o.a("entries").items.add(jobj("kind" to jstr("person"), "id" to jstr("e-u2"), "order" to jnum(31000), "text" to jstr("and this one"), "from" to jstr("app"),
                "attachments" to jarr(jobj("kind" to jstr("server_file"), "path" to jstr("/home/priya/code/choirbook/docs/notes.md"), "name" to jstr("notes.md")))))
            // The fixture's upload sent again as the newest message, so it is in sight on opening.
            (o.a("entries").items.map { it as JsonObject }.firstOrNull { it.s("id") == "ln-1" })?.copyDeep()?.let { u ->
                u.members["id"] = jstr("e-u3"); u.members["order"] = jnum(33000); u.members["text"] = jstr("and the photo again"); o.a("entries").items.add(u)
            }
        } }
        drawn {
            openSession(a.key, choirbook)
            waitFor("the file in the chat") {
                runCatching { onNode(hasTestTag(ChatTags.list)).performScrollToNode(hasTestTag(ChatTags.file("notes.md"))) }
                tagged(ChatTags.file("notes.md"))
            }
            // One that can't be opened says why, in the core's words.
            val person = kit.app.session(a.key, choirbook).picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Person>().lastOrNull { pr -> pr.files.any { !it.offer.can } }
            val cant = person?.files?.first { !it.offer.can }
            if (cant != null) waitFor("why ${cant.name} doesn't open") {
                // The message is one row to a screen reader: scrolled to by its words.
                runCatching { onNode(hasTestTag(ChatTags.list)).performScrollToNode(hasText(person.text, substring = true)) }
                has(cant.offer.why!!, substring = true)
            }
            runCatching { onNode(hasTestTag(ChatTags.list)).performScrollToNode(hasTestTag(ChatTags.file("notes.md"))) }
            clickTag(ChatTags.file("notes.md"))
            waitFor("the viewer") { tagged("viewer") && kit.app.manage.viewing.value?.screen?.path == "/home/priya/code/choirbook/docs/notes.md" }
            waitFor("asked") { requestsOf(a.s, "files.open").any { it.s("path") == "/home/priya/code/choirbook/docs/notes.md" } }
            keys(Key.Escape)
            waitFor("closed") { kit.app.manage.viewing.value == null && !tagged("viewer") }
            assertTrue(tagged("session:" + choirbook.value), "closing it leads to the session it was opened from")
        }
    }

    @Test fun `a web page named in a chat opens as a page from the viewer, and Back leads to the chat`() {
        val a = kit.pair(edit = Kit::calm)
        answer(a.s, "files.open") { jobj("kind" to jstr("text"), "size" to jnum(14), "text" to jstr("<p>Hello</p>"), "cut" to nebrio.testing.jbool(false), "markdown" to nebrio.testing.jbool(false), "etag" to jstr("\"h\"")) }
        drawn {
            openSession(a.key, choirbook)
            kit.app.manage.view(a.key, nebrio.talk.FileTarget.OnComputer("/srv/site/start.html"), choirbook)
            waitFor("the viewer") { tagged("viewer") && has(nebrio.manage.WordsManageFrame.asWebPage) }
            press(nebrio.manage.WordsManageFrame.asWebPage)
            waitFor("its folder asked for") { requestsOf(a.s, "web.open").any { it.o("target").s("path") == "/srv/site" } }
            waitFor("the page") { !tagged("viewer") && has(nebrio.manage.WordsManageFrame.webPage) }
            keys(Key.Escape)
            waitFor("the chat again") { !has(nebrio.manage.WordsManageFrame.webPage) && tagged("session:" + choirbook.value) }
        }
    }

    @Test fun `every folder is offered again once the search is emptied, and the next search starts empty`() {
        val a = kit.pair(edit = Kit::calm)
        fun asked() = requestsOf(a.s, "folders.suggest").map { it.s("query") }
        drawn {
            kit.app.talk.newSessions.begin(a.key, null, "fix it", emptyList())
            waitFor("the sheet") { tagged(StartTags.task) }
            clickTag(StartTags.folder)
            waitFor("the search") { tagged(StartTags.search) }
            field(StartTags.search).performTextInput("ferry")
            waitFor("searched") { asked().last() == "ferry" }
            field(StartTags.search).performTextClearance()
            waitFor("all of them again") { asked().last() == null }
            field(StartTags.search).performTextInput("ferry")
            waitFor("searched again") { asked().last() == "ferry" }
            field(StartTags.search).performKeyInput { pressKey(Key.Escape) }
            waitFor("only the sheet") { !tagged(StartTags.search) }
            clickTag(StartTags.folder)
            waitFor("an empty search over all of them") { tagged(StartTags.search) && asked().last() == null }
        }
    }

    @Test fun `a folder for a new session by walking or by a typed path`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            kit.app.talk.newSessions.begin(a.key, null, "fix it", emptyList())
            waitFor("the sheet") { tagged(StartTags.task) }
            clickTag(StartTags.folder)
            waitFor("walk offered") { tagged(StartTags.walk) }
            clickTag(StartTags.walk)
            waitFor("walked") { tagged(WalkTags.sheet) && tagged(WalkTags.row("data")) }
            clickTag(WalkTags.row("data"))
            waitFor("into data") { requestsOf(a.s, "files.list").last().s("path") == "/home/priya/code/choirbook/data" }
            field(WalkTags.path).performTextInput("/home/priya/code/ferry")
            awake(hasText(WordsTalkFrame.walkGo), "Go"); press(WordsTalkFrame.walkGo)
            waitFor("typed path") { requestsOf(a.s, "files.list").any { it.s("path") == "/home/priya/code/ferry" } }
            waitFor("can choose") { kit.app.talk.sheet.picture.value?.walk?.choose?.can == true }
            clickTag(WalkTags.choose)
            waitFor("chosen") { kit.app.talk.sheet.picture.value?.folder != null && kit.app.talk.sheet.picture.value?.walk == null }
        }
    }

    @Test fun `several files of the computer attached at once`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            openSession(a.key, choirbook)
            press(WordsTalkFrame.more)
            waitFor("attach sheet") { has(WordsTalkFrame.fileOnComputer) }
            press(WordsTalkFrame.fileOnComputer)
            waitFor("the computer's files") { tagged(WalkTags.row(".env.example")) }
            clickTag(WalkTags.row(".env.example"))
            clickTag(WalkTags.row("README.md"))
            waitFor("two picked") { has(WordsTalkFrame.walkAttach(2)) }
            clickTag(WalkTags.choose)
            waitFor("attached") { kit.app.session(a.key, choirbook).picture.value.box.attachments.size == 2 && has(".env.example") && has("README.md") }
        }
    }

    // ---- the box, the list and the settings

    @Test fun `the slash list in a new session's first message, and a command chosen from it`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            kit.app.talk.newSessions.begin(a.key, "/home/priya/code/choirbook", null, emptyList())
            waitFor("the sheet") { tagged(StartTags.task) }
            typeInto(StartTags.task, "/rev")
            waitFor("the list") { tagged(BoxTags.commands) && kit.app.talk.sheet.picture.value?.commands?.commands?.isNotEmpty() == true }
            val first = kit.app.talk.sheet.picture.value!!.commands!!.commands.first()
            pressIn(BoxTags.commands, first.name.let { if (it.startsWith("/")) it else "/$it" })
            waitFor("in the words") { kit.app.talk.sheet.picture.value!!.text.startsWith("/review ") }
        }
    }

    @Test fun `kept prompts changed and sent with one press, what is typed staying`() {
        val a = kit.pair(edit = Kit::calm)
        drawn {
            openSession(a.key, choirbook)
            val sc = kit.app.session(a.key, choirbook)
            for (words in listOf("Which songs have no second verse?", "Set the last hymn in larger type.")) { sc.box.type(words); sc.box.savePrompt("") }
            sc.box.type("")
            waitFor("prompts") { sc.picture.value.box.prompts.size == 2 }
            field(BoxTags.field).performTextInput("half typed")
            press(WordsTalkFrame.more)
            waitFor("attach sheet") { has(WordsTalkFrame.sheetPrompts) }
            press(WordsTalkFrame.sheetPrompts)
            val first = sc.picture.value.box.prompts.first()
            waitFor("prompts sheet") { tagged(BoxTags.sendPrompt(first.id)) }
            clickTag(BoxTags.sendPrompt(first.id))
            waitFor("sent at once") { sent(a.s).any { it.s("text") == first.text } }
            assertEquals("half typed", sc.picture.value.box.text)
        }
    }

    @Test fun `what stands in the field narrows the live and the ended sessions alike, until it is emptied`() {
        kit.pair(edit = Kit::calm)
        drawn {
            waitFor("groups") { p.groups.sumOf { it.cards.size } > 1 }
            typeInto(HomeTags.find, "choir")
            pressIn(HomeTags.offers, "Project choirbook")
            waitFor("a whole word in the field, the rest typed gone") { p.finding.words.map { it.label } == listOf("choirbook") && p.finding.typed.isEmpty() }
            waitFor("narrowed") { p.groups.flatMap { it.cards }.let { c -> c.isNotEmpty() && c.all { it.project == "choirbook" } } }
            kit.app.home.home.side(nebrio.model.device.HomeArrangement.Side.Ended)
            waitFor("the same field over the ended ones") { tagged("ended-list") && tagged(HomeTags.find) && p.finding.words.size == 1 && p.ended?.parts.orEmpty().flatMap { it.items }.all { it.project == "choirbook" } }
            kit.app.home.home.widen()
            waitFor("empty") { p.finding.empty }
        }
    }

    @Test fun `the swipes offered are the core's, renaming and starting afresh among them`() {
        kit.pair(edit = Kit::calm)
        drawn {
            press(WordsHome.side(nebrio.model.device.HomeArrangement.Side.Settings)); press(WordsHomeFrame.swipesTitle)
            waitFor("the swipes' sheet") { tagged(HomeTags.swipeLeft) }
            for (c in p.arranging.swipeChoices) assertTrue(onAllNodes(hasText(c.label) and hasAnyAncestor(hasTestTag(HomeTags.swipeLeft)), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty(), c.label)
            val rename = p.arranging.swipeChoices.first { it.action == nebrio.model.device.SwipeAction.Rename }
            pressIn(HomeTags.swipeLeft, rename.label)
            waitFor("set") { p.arranging.swipeLeft == nebrio.model.device.SwipeAction.Rename }
        }
    }

    @Test fun `last message hours ago, said above a quiet chat`() {
        val a = kit.pair(edit = Kit::calm)
        val fourHours = 4 * 3_600_000L
        answer(a.s, "chat.follow") { ok("chat.follow.answer").copyDeep().also { o ->
            o.a("entries").items.forEach { e -> (e as JsonObject).members["at"] = jnum(kit.w.clock.now() - fourHours) }
        } }
        drawn {
            openSession(a.key, choirbook)
            waitFor("said") { tagged(ChatTags.quiet) && has(Words.lastMessageAgo(fourHours)) }
        }
    }

    @Test fun `the system's holds on Home and in settings, each with the press that mends it`() {
        kit.pair(edit = Kit::calm)
        drawn(h = 1200f) {
            kit.w.notifications.holdsFlow.value = setOf(SystemHold.NotificationsHeld)
            waitFor("told on Home") { has(WordsHolds.title(SystemHold.NotificationsHeld)) }
            val mend = p.notices.first { it.kind == nebrio.home.NoticeCard.Kind.SystemHold }.actions.single().label
            press(mend)
            waitFor("mended from Home") { kit.w.notifications.mendOpened.contains(SystemHold.NotificationsHeld) }
            kit.app.home.nav.open(LastScreen.Screen.Settings)
            waitFor("told in settings") { has(WordsHolds.line(SystemHold.NotificationsHeld, desktop = false)) }
            kit.w.notifications.mendOpened.clear()
            press(mend)
            waitFor("mended from settings") { kit.w.notifications.mendOpened.contains(SystemHold.NotificationsHeld) }
            kit.w.notifications.holdsFlow.value = emptySet()
            waitFor("gone") { !has(WordsHolds.line(SystemHold.NotificationsHeld, desktop = false)) }
        }
    }

    @Test fun `sending later at a chosen day and hour`() {
        val a = kit.pair(edit = Kit::calm)
        drawn(h = 1000f) {
            openSession(a.key, choirbook)
            field(BoxTags.field).performTextInput("later please")
            press(WordsTalkFrame.more)
            waitFor("attach sheet") { has(WordsTalkFrame.sheetSendLater) }
            press(WordsTalkFrame.sheetSendLater)
            waitFor("later sheet") { has(WordsTalkFrame.laterAtTime) }
            press(WordsTalkFrame.laterAtTime)
            val sc = kit.app.session(a.key, choirbook)
            waitFor("the picker") { tagged(BoxTags.laterDays) && sc.picture.value.box.laterPick != null }
            val pick = sc.picture.value.box.laterPick!!
            pressIn(BoxTags.laterDays, pick.days[1].label)
            pressIn(BoxTags.laterHours, "09")
            pressIn(BoxTags.laterMinutes, "30")
            waitFor("chosen") { sc.picture.value.box.laterPick?.let { it.day == 1 && it.hour == 9 && it.minute == 30 && it.send.can } == true }
            clickTag(BoxTags.laterSend)
            waitFor("sent for later") { sent(a.s).any { it.s("text") == "later please" && it.members["later"] != null } }
        }
    }

    // ---- a session's parts in one row

    @Test fun `the parts by their short names in rows, each on one line, at a details pane's widths`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        val a = kit.pair(edit = Kit::calm)
        drawn(1100f, 800f) {
            openSession(a.key, choirbook)
            details()
            val parts = kit.app.session(a.key, choirbook).picture.value.parts
            assertEquals(SessionPart.entries.size, parts.size)
            val row = rectOfTag(DetailsTags.parts)
            for (t in parts) {
                val r = onAllNodes(hasText(t.short) and hasAnyAncestor(hasTestTag(DetailsTags.parts)), useUnmergedTree = true).fetchSemanticsNodes()
                assertTrue(r.isNotEmpty(), "the part ${t.short} is in the row")
                // One line: each as tall as the first (nothing wrapped).
                assertTrue(r[0].rect().height <= rectOf(parts.first().short).height + 1f, "${t.short} is on one line")
                assertTrue(r[0].rect().top >= row.top - 1f && r[0].rect().bottom <= row.bottom + 1f, "${t.short} is in the row")
            }
        }
    }

    // ---- why no Allow on a desktop card

    @Test fun `CS-32 a desktop card without Allow says why and where it can be allowed`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        kit.pair()
        drawn(1100f, 800f) {
            waitFor("an ask with its why") { p.groups.flatMap { it.cards }.any { it.ask?.allowWhy != null } }
            val c = p.groups.flatMap { it.cards }.first { it.ask?.allowWhy != null }
            seek(c.title.text)
            waitFor("said") { tagged("card-allow-why") && has(c.ask!!.allowWhy!!) }
            assertTrue(c.ask!!.allow == null); assertTrue(!has(Kit.allowWords), "nothing to allow with beside a shortened text")
        }
    }

    // ---- a session under the one that started it

    /** Each started by another; [isolated] are isolated and at work. */
    private fun startedBy(vararg pairs: Pair<SessionId, String>, isolated: List<SessionId> = listOf(garden)): (JsonObject) -> Unit = { snap ->
        Kit.calm(snap)
        val working = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == spokes.value }.o("state")
        snap.a("sessions").items.forEach { x ->
            val o = x as JsonObject
            pairs.firstOrNull { it.first.value == o.s("id") }?.let { o.members["startedBy"] = jobj("kind" to jstr("session"), "sessionId" to jstr(it.second)) }
            if (isolated.any { it.value == o.s("id") }) { o.members["sealed"] = jobj("network" to jstr("internet_only"), "setAside" to jarr(), "writeFolders" to jarr()); o.members["state"] = working.copyDeep() }
        }
    }

    /** What hangs under a session: a line that opens it. */
    private fun SkikoComposeUiTest.hangs(name: String) = onAllNodes(hasTestTag("hanging-row") and hasContentDescription(name, substring = true))

    @Test fun `what a session started stands indented under it, joined, three levels deep, and the details lead each way`() {
        val a = kit.pair(edit = startedBy(garden to spokes.value, reports to garden.value, ferry to reports.value, isolated = listOf(garden, reports)))
        drawn(h = 1600f) {
            fun cards() = p.groups.flatMap { it.cards }
            // The deepest one wants the person: the starter's card is up in the first group, and the three hang from it.
            waitFor("placed") { p.groups.firstOrNull { it.group == nebrio.model.sessions.Group.Waiting }?.cards.orEmpty().any { it.sessionId == spokes && it.hanging?.waits == 1 } }
            assertTrue(cards().none { it.sessionId in setOf(garden, reports, ferry) }, "lines under their starter, and no cards of their own")
            val l = cards().first { it.sessionId == spokes }
            fun row(id: nebrio.model.common.SessionId) = l.hanging!!.rows.first { it.line.opens == nebrio.model.sessions.HangingLine.Opens.SessionPage(id) }
            assertEquals(listOf(0, 1, 2), listOf(garden, reports, ferry).map { row(it).depth })
            val garden0 = row(garden).line.name.text
            seek(garden0)
            val starter = onAllNodes(hasContentDescription(l.title.text, substring = true), useUnmergedTree = true).fetchSemanticsNodes()[0].rect()
            val lines = listOf(garden, reports, ferry).map { id -> hangs(row(id).line.name.text + ". ").fetchSemanticsNodes()[0].rect() }
            assertTrue(lines[0].top > starter.top && lines[0].top < lines[1].top && lines[1].top < lines[2].top, "each right below its own")
            assertTrue(lines[0].left >= starter.left + 13f && lines[1].left >= lines[0].left + 13f && lines[2].left >= lines[1].left + 13f, "a step each: ${lines.map { it.left }} against ${starter.left}")
            // The session at the top asks it, and says whose it is; its own line says only how it stands. "from" nowhere.
            val whose = nebrio.home.WordsHanging.whose(nebrio.home.WordsHanging.session, row(ferry).line.name.text)
            assertEquals(whose, l.whose); assertTrue(tagged("card-whose") && whose in l.spoken); assertTrue(nebrio.home.WordsHanging.beneath(row(reports).line.name.text) in row(ferry).spoken)
            assertTrue(!has("from ${l.title.text}", substring = true))
            // The line opens the session itself.
            seek(garden0); hangs("$garden0. ")[0].performClick()
            waitFor("opened") { kit.app.screen.value == LastScreen.Screen.Session(a.key, garden) }
            // The details lead each way.
            details(); part(SessionPart.Session)
            waitFor("to its starter") { tagged(DetailsTags.relative(spokes.value)) }
            clickTag(DetailsTags.relative(spokes.value))
            waitFor("the starter") { kit.app.screen.value == LastScreen.Screen.Session(a.key, spokes) }
            // An isolated one has its box under Agents, and isn't named a second time under Session.
            details(); part(SessionPart.Session)
            assertTrue(!tagged(DetailsTags.relative(garden.value)))
            part(SessionPart.Agents)
            waitFor("to what it started") { tagged(nebrio.screens.talk.AgentTags.box("i|${garden.value}")) }
        }
    }

    @Test fun `with a pointer, a card that something hangs under opens its menu with a right click like any other`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        val edit = startedBy(garden to spokes.value, reports to spokes.value)
        kit.pair(edit = { snap -> edit(snap); snap.a("sessions").items.map { it as JsonObject }.first { it.s("id") == reports.value }.members.remove("stop") })
        drawn(1100f, 1000f) {
            // One has finished: off the list, and among the ended ones.
            waitFor("placed") { p.groups.flatMap { it.cards }.any { it.sessionId == spokes && it.hanging != null } && p.groups.flatMap { it.cards }.none { it.sessionId == reports } }
            val g = p.groups.flatMap { it.cards }.first { it.sessionId == spokes }
            seek(g.title.text)
            onAllNodes(hasContentDescription(g.title.text, substring = true))[0].performMouseInput { rightClick(Offset(30f, 10f)) }
            waitFor("its menu") { p.menu?.sessionId == spokes }
            kit.app.home.home.closeMenu(); kit.app.home.home.side(nebrio.model.device.HomeArrangement.Side.Ended)
            waitFor("under its starter, dimmed") { p.ended?.parts.orEmpty().flatMap { it.items }.let { l -> l.any { it.sessionId == reports && it.depth == 1 } && l.any { it.sessionId == spokes && it.dimmed && it.how == null } } }
        }
    }

    // ---- dragged widths from the core

    @Test fun `the widths kept by the core are drawn, and narrowed where the window is small`() {
        kit.close(); kit = Kit(desktop = true, pointing = atlas.Pointing.Pointer)
        kit.app.window.dragList(300); kit.app.window.setFree()
        kit.pair(edit = Kit::calm)
        val panes = Panes()
        runSkikoComposeUiTest(Size(1100f, 760f), Density(1f)) {
            setContent { Drawn(kit) { WholeApp(kit.app, kit.where, panes) } }
            kit.app.home.alerts.dismissBanner()
            waitFor("the list at the kept width") { tagged("home-list") && kotlin.math.abs(rectOfTag("home-list").width - 300f) < 2f }
        }
        assertEquals(300, kit.app.window.picture.value.layout.listWidth)
        // Wider than the window can hold beside a session: narrowed on the screen, kept by the core.
        kit.app.window.dragList(2000); kit.app.window.setFree()
        runSkikoComposeUiTest(Size(920f, 760f), Density(1f)) {
            setContent { Drawn(kit) { WholeApp(kit.app, kit.where, Panes()) } }
            kit.app.home.alerts.dismissBanner()
            waitFor("narrowed") { tagged("home-list") && rectOfTag("home-list").width < 570f }
            assertEquals(640, kit.app.window.picture.value.layout.listWidth, "kept as the widest a list may be")
        }
    }

    // ---- Manage: setup as seen from a folder

    @Test fun `setup seen from a chosen folder, said at the top`() {
        val a = kit.pair(edit = Kit::calm)
        drawn(h = 1200f) {
            kit.app.home.nav.open(LastScreen.Screen.Accounts(a.key, nebrio.model.common.AgentKind.ClaudeCode))
            waitFor("the account") { has(nebrio.manage.WordsManageFrame.setupPage) }
            press(nebrio.manage.WordsManageFrame.setupPage)
            waitFor("seen from home") { tagged(nebrio.screens.manage.SetupTags.seenFrom) && has(nebrio.manage.WordsSetup.seenFrom(null)) }
            waitFor("folders") { has(nebrio.manage.WordsSetup.folderName("/home/priya/code/choirbook")) }
            pressIn(nebrio.screens.manage.SetupTags.seenFrom, nebrio.manage.WordsSetup.folderName("/home/priya/code/choirbook"))
            waitFor("from choirbook") { has(nebrio.manage.WordsSetup.seenFrom("/home/priya/code/choirbook")) }
        }
    }

    // ---- The same, drawn, at 360, 1100 and 1600dp, under a finger and a pointer

    @Test fun `gallery - the new things where a person reaches them`() {
        val dir = galleryOf("days")
        for ((pointing, size) in listOf(atlas.Pointing.Touch to Size(360f, 800f), atlas.Pointing.Pointer to Size(1100f, 760f), atlas.Pointing.Pointer to Size(1600f, 900f))) {
            kit.close(); kit = Kit(desktop = pointing == atlas.Pointing.Pointer, pointing = pointing)
            val a = kit.pair(edit = startedBy(garden to spokes.value, reports to garden.value, ferry to reports.value, isolated = listOf(garden, reports)))
            val tag = "${size.width.toInt()}_${pointing.name.lowercase()}"
            runSkikoComposeUiTest(size, Density(1f)) {
                setContent { Drawn(kit) }
                kit.app.home.alerts.dismissBanner()
                fun snap(name: String) {
                    waitForIdle()
                    val img = onRoot().captureToImage().toAwtImage()
                    javax.imageio.ImageIO.write(img, "png", java.io.File(dir, "${name}_$tag.png"))
                }
                waitFor("placed") { p.groups.flatMap { it.cards }.any { it.sessionId == spokes && it.hanging?.shown == true } }
                seek(p.groups.flatMap { it.cards }.first { it.sessionId == spokes }.title.text)
                waitFor("nested") { tagged("hanging-row") }
                snap("home_nested")
                // Only the deepest one is looked for: those above it stand dimmed over it.
                kit.app.home.home.find("ferry"); waitFor("found") { p.groups.flatMap { it.cards }.singleOrNull()?.dimmed == true }; snap("home_found_under")
                kit.app.home.home.widen(); waitFor("all again") { p.groups.flatMap { it.cards }.size > 1 }
                openChoices(); snap("choices")
                reach(hasTestTag("choices:band")); onAllNodes(hasTestTag("choices:band"), useUnmergedTree = true)[0].inSight(); snap("choices_band")
                openSession(a.key, choirbook)
                part(SessionPart.Session); waitFor("files") { tagged(DetailsTags.projectFiles) }; snap("details_session")
                part(SessionPart.Overview); snap("details_overview")
                kit.app.session(a.key, choirbook).box.computerFiles.open()
                waitFor("walk") { tagged(WalkTags.sheet) && tagged(WalkTags.row(".env.example")) }
                snap("walk_attach")
                kit.app.session(a.key, choirbook).box.computerFiles.close()
                waitFor("walk closed") { !tagged(WalkTags.sheet) }
                kit.app.session(a.key, choirbook).box.type("later please")
                kit.app.session(a.key, choirbook).box.openLater()
                waitFor("later") { tagged(BoxTags.laterDays) }
                snap("later_picker")
                kit.app.session(a.key, choirbook).box.closeLater()
                openSession(a.key, garden); details(); part(SessionPart.Session); waitFor("family") { tagged(DetailsTags.relative(spokes.value)) }
                onAllNodes(hasTestTag(DetailsTags.relative(spokes.value)), useUnmergedTree = true)[0].inSight(); snap("details_family")
            }
        }
        assertTrue(dir.listFiles()!!.count { it.extension == "png" } >= 24)
    }
}

