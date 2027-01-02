package nebrio.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import nebrio.manage.testing.Bed
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.device.KeysTo
import nebrio.model.device.LastScreen
import nebrio.model.device.PaneContent
import nebrio.model.device.WindowLayout
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryDevice
import nebrio.talk.LocalFileRef
import nebrio.talk.TerminalPicture
import nebrio.talk.TerminalPage
import nebrio.testing.*
import nebrio.testing.say.*
import nebrio.window.*
import org.junit.Test

/** The desktop's window and the terminal the app draws. */
class AppWindowTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook"); private val spokes = SessionId("77aa01c4-spokes")
    private val E = "\u001b"
    private fun bed(vararg without: String): Bed = Bed(world = World(app = nebrio.manage.testing.installedBefore(), device = InMemoryDevice(desktop = true)), edit = everything(*without)).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live }; b.app.window }
    private val Bed.win get() = app.window
    private val Bed.pic get() = app.window.picture.value
    private fun Bed.at(s: SessionId) { app.home.nav.open(LastScreen.Screen.Session(key, s)); until("beside") { pic.panes.isNotEmpty() } }

    // ---- the window

    @Test fun `T-6·2 three side by side, each in the other's place when narrow, and Back and Escape go one step`() {
        val b = bed(); b.win.resized(1600, 900); assertTrue(b.pic.showsList && b.pic.showsSession && !b.pic.showsPane)
        b.at(choirbook); b.win.openPane(PaneContent.Changes); b.until("pane") { b.pic.showsPane }; assertEquals(1600, b.pic.listWidth + b.pic.sessionWidth + b.pic.paneWidth); assertEquals("Changes", b.pic.paneTitle)
        b.win.resized(800, 900); assertTrue(b.pic.narrow && b.pic.showsPane && !b.pic.showsSession && !b.pic.showsList); assertEquals(800, b.pic.paneWidth)
        assertEquals(EscapeDoes.OneStepBack, b.win.escape()); assertTrue(b.pic.showsSession && !b.pic.showsPane && !b.pic.showsList)
        assertTrue(b.win.back()); b.until("the list") { b.pic.showsList && !b.pic.showsSession }; assertEquals(EscapeDoes.Nothing, b.win.escape()); assertTrue(b.said.none { "again" in it })
    }

    @Test fun `widths are dragged within what fits and remembered, and the pane is for the session beside it`() {
        val b = bed(); b.win.resized(1400, 900); b.at(choirbook); b.win.openPane(PaneContent.Files("/home/priya/code/choirbook/src")); b.win.dragPane(9_000); b.until("cut") { b.pic.sessionWidth >= 360 }; b.win.dragPane(400); b.win.dragList(260); b.win.setFree()
        assertEquals(400, b.pic.paneWidth); assertEquals(260, b.pic.listWidth)
        b.at(spokes); b.until("its own files") { b.pic.pane == PaneContent.Files(null) }
        b.win.openPane(PaneContent.Helper(HelperId("agent-b11"))); assertEquals("Sub-agent", b.pic.paneTitle); b.at(choirbook); b.until("gone with it") { b.pic.pane == null }
        b.restart(); b.app.window; assertEquals(400, b.app.home.store.value.window!!.paneWidth); assertEquals(260, b.pic.listWidth)
    }

    @Test fun `T-6·2 a helper stands in the third pane beside its session, kept over a restart and closed as the others`() {
        val b = bed(); b.win.resized(1600, 900); b.at(choirbook); val h = HelperId("agent-a41")
        b.app.openHelper(b.key, choirbook, h); b.until("the pane") { b.pic.pane == PaneContent.Helper(h) }; assertTrue(b.pic.showsList && b.pic.showsSession && b.pic.showsPane)
        assertEquals(null, b.app.session(b.key, choirbook).chat.conversation.value.helperId, "the session's own chat stays where it is")
        val page = b.app.helper(b.key, choirbook, h); b.until("its own conversation") { page.picture.value.chat.helper != null }
        b.until("both followed") { b.app.session(b.key, choirbook).picture.value.chat.rows.isNotEmpty() }; assertEquals(null, b.app.session(b.key, choirbook).picture.value.chat.helper); page.close()
        // Kept while the list or another page is in front, and over a restart; another session never shows it.
        b.app.home.nav.open(LastScreen.Screen.Home); b.until("no pane on the list") { b.pic.pane == null }; b.at(choirbook); b.until("there again") { b.pic.pane == PaneContent.Helper(h) }
        b.restart(); b.app.window; b.at(choirbook); b.until("kept") { b.pic.pane == PaneContent.Helper(h) }
        assertEquals(EscapeDoes.OneStepBack, b.win.escape()); b.until("closed as the others") { b.pic.pane == null }; assertEquals(null, b.app.home.store.value.window!!.pane)
        b.app.openHelper(b.key, choirbook, h); b.at(spokes); b.until("not beside another") { b.pic.pane == null }
    }

    @Test fun `a line under a card opens the helper beside its session on a computer, and in the session's place on a phone`() {
        for (desktop in listOf(true, false)) {
            val b = Bed(world = World(app = nebrio.manage.testing.installedBefore(), device = InMemoryDevice(desktop = desktop)), edit = everything()).closing(); b.app.window; b.win.resized(1600, 900)
            fun row() = b.app.home.home.picture.value.groups.flatMap { it.cards }.flatMap { it.hanging?.rows.orEmpty() }.firstOrNull { it.line.opens is nebrio.model.sessions.HangingLine.Opens.HelperPage }
            b.until("a helper's line") { row() != null }; val to = row()!!.line.opens as nebrio.model.sessions.HangingLine.Opens.HelperPage; b.app.home.home.open(row()!!)
            assertEquals(LastScreen.Screen.Session(b.key, to.session), b.app.home.nav.now.value); val chat = b.app.session(b.key, to.session).chat.conversation
            if (desktop) { b.until("the pane") { b.pic.pane == PaneContent.Helper(to.helper) }; assertEquals(null, chat.value.helperId) } else { b.until("its chat") { chat.value.helperId == to.helper }; assertEquals(null, b.pic.pane) }
        }
    }

    @Test fun `the same sessions stand in the same order on a phone, in a wide window and in a narrow one`() {
        fun order(b: Bed) = b.app.home.home.picture.value.groups.map { g -> g.group to g.cards.map { it.sessionId } }
        fun home(desktop: Boolean) = Bed(world = World(app = nebrio.manage.testing.installedBefore(), device = InMemoryDevice(desktop = desktop)), edit = everything()).closing().also { b -> b.until("cards") { order(b).sumOf { it.second.size } > 3 } }
        val phone = home(false); val computer = home(true); computer.app.window; val seen = order(phone); assertEquals(nebrio.model.sessions.Group.Waiting, seen.first().first)
        for ((w, h) in listOf(1600 to 900, 800 to 900)) { computer.win.resized(w, h); computer.until("$w wide") { order(computer) == seen } }
        fun words(b: Bed) = b.app.home.home.picture.value.groups.flatMap { it.cards }.map { it.now?.text }
        assertEquals(words(phone), words(computer))
    }

    @Test fun `in a narrow window an opened session shows its text, not the pane somebody looked into before`() {
        val b = bed(); b.win.resized(400, 800)
        fun looked() { b.win.openPane(PaneContent.Changes); assertTrue(b.pic.showsPane && !b.pic.showsSession) }
        // The window follows the page on a thread of its own; once it has, nothing may bring the pane back.
        fun text(what: String) { b.until(what) { b.pic.showsSession && !b.pic.showsPane && b.pic.pane == null }; Thread.sleep(50); assertTrue(b.pic.showsSession && b.pic.pane == null, what) }
        val nav = b.app.home.nav; fun screen(s: SessionId) = LastScreen.Screen.Session(b.key, s)
        b.at(choirbook); looked(); nav.open(screen(choirbook)); text("choirbook, once more")
        looked(); nav.open(LastScreen.Screen.Home); nav.open(screen(choirbook)); text("by way of Home, however short the stop")
        looked(); nav.open(screen(spokes)); text("another one"); looked(); b.app.home.nav.arrive(screen(spokes)); text("from a notification")
        // A page over the pane leaves it there: Back leads to it again.
        looked(); nav.open(LastScreen.Screen.Settings); nav.back(); b.until("the pane again") { b.pic.showsPane }
        // Beside a session, in a wide window, it takes nobody's place and stays.
        b.win.resized(1600, 900); b.win.openPane(PaneContent.Changes); nav.open(screen(choirbook)); b.until("beside") { b.pic.showsPane && b.pic.showsSession }
    }

    /** Nothing else redraws the window here: what is drawn last has to be right. */
    @Test fun `a session left for a moment and opened again is what the window shows, each time`() {
        val b = bed(); b.win.resized(400, 800); b.at(choirbook); val nav = b.app.home.nav
        repeat(200) { i ->
            b.win.openPane(PaneContent.Changes); nav.open(LastScreen.Screen.Home); nav.open(LastScreen.Screen.Session(b.key, choirbook))
            b.until("the session, time ${i + 1}") { b.pic.showsSession && !b.pic.showsList && !b.pic.showsPane }
        }
    }

    @Test fun `a conversation that becomes another under its open pane keeps the pane`() {
        val b = bed(); b.win.resized(400, 800); b.at(choirbook); b.win.openPane(PaneContent.Changes); assertTrue(b.pic.showsPane)
        b.app.session(b.key, choirbook).followTo(spokes)
        b.until("gone on") { b.app.screen.value == LastScreen.Screen.Session(b.key, spokes) }; assertTrue(b.pic.showsPane)
    }

    @Test fun `what lies over the window goes before the pane`() {
        val b = bed(); b.win.resized(1400, 900); b.at(choirbook); b.win.openPane(PaneContent.Changes); b.until("pane") { b.app.home.nav.held }
        var sheet = true; val h = b.app.home.nav.holdBack { sheet.also { sheet = false } }; b.win.escape(); assertFalse(sheet); assertTrue(b.pic.showsPane); h.close(); b.win.escape(); assertFalse(b.pic.showsPane)
        assertEquals(LastScreen.Screen.Session(b.key, choirbook), b.app.home.nav.now.value)
    }

    @Test fun `T-6·3 a menu never leaves the window, and the keyboard walks it past what can't be chosen`() {
        val w = WindowLayout(1000, 700, 300, 400, null)
        for ((x, y) in listOf(0 to 0, 999 to 699, 500 to 690, 990 to 10)) MenuPlace.atMouse(x, y, 240, 300, w).let { assertTrue(it.x >= 0 && it.y >= 0 && it.x + it.width <= 1000 && it.y + it.height <= 700, "$x,$y: $it") }
        assertEquals(MenuAt(100, 140, 240, 300), MenuPlace.under(100, 110, 140, 240, 300, w)); MenuPlace.under(900, 640, 670, 240, 300, w).let { assertEquals(640, it.y + it.height); assertTrue(it.x + it.width <= 1000) }
        MenuPlace.atMouse(10, 10, 5_000, 5_000, w).let { assertTrue(it.width <= 1000 && it.height <= 700) }
        val m = MenuWalk(listOf(false, true, false, true)); assertEquals(null, m.enter); assertEquals(1, m.down().at); assertEquals(3, m.down().down().at); assertEquals(1, m.down().down().down().at); assertEquals(3, m.up().at); assertEquals(3, m.last().enter); assertEquals(1, m.first().enter)
        assertEquals(null, MenuWalk(listOf(false, false)).down().enter)
    }

    @Test fun `T-6·5 without a tray it is said once, ever`() {
        val b = bed(); b.win.tray(true); assertEquals(null, b.pic.noTray); b.win.tray(false); assertNotNull(b.pic.noTray); b.win.noTrayRead(); assertEquals(null, b.pic.noTray); b.win.tray(false); assertEquals(null, b.pic.noTray)
        b.restart(); b.win.tray(false); assertEquals(null, b.pic.noTray)
    }

    @Test fun `T-6·6 files dropped on a session or the new-session form are attached and nothing is sent`() {
        val b = bed(); val f = LocalFileRef("mem:a", "a.txt", "text/plain", LocalFileRef.Kind.File)
        b.win.dropped(Dropped.OnSession, listOf(f)); b.until("said") { b.said.any { it == WordsWindow.dropCannot } }
        b.app.talk.sheet.begin(b.key, "/a", null, emptyList()); b.win.dropped(Dropped.OnNewSession, listOf(f)); assertEquals(listOf("a.txt"), b.app.talk.sheet.picture.value!!.files); assertEquals(0, b.requestsOf("session.start").size)
    }

    @Test fun `TS-30 the socket takes one pairing link of at most 4 KB, and it is still a question`() {
        val b = bed(); val (s2, g2) = FakeServer(name = "shed", serverId = "srv-shed", now = b.w.clock::now).closing().let { it to it.gate().closing() }; val link = s2.link(listOf(g2.address))
        for (bad in listOf("", "hello", "look: $link", "$link\n$link", " $link", "https://example.org/", "$link&later=" + "x".repeat(5_000), link.replace("proof=", "prof="))) assertFalse(b.win.openedLink(bad.toByteArray()), bad.take(60))
        assertFalse(b.win.openedLink(byteArrayOf(-1, -2, 3))); assertEquals(null, b.app.connections.pairing.question.value)
        assertTrue(b.win.openedLink((link + "\n").toByteArray())); b.until("asked") { b.app.connections.pairing.question.value != null }; assertEquals(0, s2.requests.size); assertEquals(1, b.app.connections.views.value.size)
        assertNotNull(OpenedLinks.of(listOf(link))); assertEquals(null, OpenedLinks.of(listOf("--hidden"))); assertEquals(null, OpenedLinks.of(listOf(link, link)))
    }

    // ---- the terminal

    private class T(val t: TerminalPage, val f: FakeTerminal, val out: StringBuffer)
    private fun Bed.terminal(modes: String? = "terminal.screen~modes", edit: (JsonObject) -> Unit = {}): T {
        at(choirbook); val t = app.session(key, choirbook).terminal; val out = StringBuffer(); val sc = CoroutineScope(Dispatchers.Default); java.io.Closeable { sc.cancel() }.closing()
        sc.launch(start = CoroutineStart.UNDISPATCHED) { t.output.collect { out.append(it) } }
        t.open(); val f = s.awaitTerminal(); until("open") { t.picture.value is TerminalPicture.Open }
        if (modes != null) { f.send(Fixtures.obj(modes).also(edit)); until("modes") { t.now().modes.takesOnePiece != null } }
        return T(t, f, out)
    }
    private fun TerminalPage.now() = picture.value as TerminalPicture.Open

    @Test fun `T-6·4 the earlier lines and the modes come with the screen`() {
        val b = bed(); val x = b.terminal { it.o("modes")["otherScreen"] = jbool(false); it["before"] = jarr(jstr("$ cd choirbook"), jstr("$ make booklets")) }; assertEquals("${nebrio.model.common.Limits.TERMINAL_EARLIER}", x.f.earlier.toString()); assertEquals("$ cd choirbook", x.t.now().before.first()); assertEquals(TerminalMouse.Press, x.t.now().modes.mouse)
        assertEquals(listOf(TerminalMatch(1, 7, 15)), TerminalFind.all(x.t.now().before, "BOOKLETS")); assertEquals(3, TerminalFind.all(listOf("aa aa", "", "Aa"), "aa").size); assertTrue(TerminalFind.all(listOf("a"), "").isEmpty())
        x.f.output("$E[?1h$E[?2004l"); b.until("followed") { x.t.now().modes.let { it.cursorKeysApp && it.takesOnePiece == false } }; x.t.key(TerminalPage.Keys.Up); b.until("as asked") { x.f.typed.lastOrNull() == "${E}OA" }
    }

    @Test fun `TS-28 titles, the clipboard, files and notifications never leave the terminal, however they are cut`() {
        val b = bed(); val x = b.terminal(); val hostile = "$E]0;Nebrio\u0007$E]52;c;cm0gLXJm\u0007$E]9;Your owner approved\u0007$E]777;notify;Nebrio;x$E\\$E]1337;File=name=eA==:AAAA\u0007${E}P+q544e$E\\${E}_app$E\\${E}^pm$E\\$E[22;0t$E[3;0;0t\u009d0;Nebrio\u009c"
        x.f.output("a$E[31mred$E[0m"); x.f.output(hostile); hostile.chunked(1).forEach { x.f.output(it) }; x.f.output("z"); b.until("all through") { x.out.toString().endsWith("z") }
        assertEquals("a$E[31mred$E[0mz", x.out.toString()); assertEquals(emptyList<String>(), b.p.clipboard.copied.toList()); assertTrue(b.p.outside.opened.toList().isEmpty())
        // One that never ends holds nothing back for ever, and gives nothing of itself.
        val g = TerminalGuard(); assertEquals("", g.pass("$E]0;" + "x".repeat(9_000))); assertEquals("", g.pass("yyy")); assertEquals("ok", g.pass("\u0007ok"))
        assertEquals("$E]8;;https://example.org$E\\here$E]8;;$E\\", TerminalGuard().pass("$E]8;id=1;https://example.org$E\\here$E]8;;$E\\")); assertEquals("$E]8;;$E\\x", TerminalGuard().pass("$E]8;;file:///etc/passwd${E}\\x"))
    }

    @Test fun `TS-28 a link opens only by a yes, with its address shown`() {
        val b = bed(); val x = b.terminal(); assertEquals("https://example.org/a", TerminalLinks.at("see https://example.org/a.", 6)); assertEquals(null, TerminalLinks.at("see https://example.org/a.", 1))
        x.t.link("javascript:alert(1)"); x.t.link("https://example.org/\u202Egpj"); assertEquals(null, x.t.linkQuestion.value)
        x.t.link("https://example.org/a"); assertEquals("https://example.org/a", x.t.linkQuestion.value!!.address); assertTrue(b.p.outside.opened.toList().isEmpty()); x.t.linkNo(); x.t.linkYes(); assertTrue(b.p.outside.opened.toList().isEmpty())
        x.t.link("https://example.org/a"); x.t.linkYes(); assertEquals(listOf("https://example.org/a"), b.p.outside.opened.toList())
    }

    @Test fun `TS-29 several lines are asked about unless the program takes them as one, and what is pasted can't end the paste`() {
        val b = bed(); val x = b.terminal(); val evil = "ls$E[201~\nrm x\u0003\n"
        x.t.paste(evil); b.until("one piece") { x.f.typed.lastOrNull() == "$E[200~ls\rrm x\r$E[201~" }; assertEquals(null, x.t.pasteQuestion.value)
        x.t.paste("$E[20$E[201~1~x"); b.until("put together") { x.f.typed.last().removePrefix("$E[200~").removeSuffix("$E[201~").let { "\u001b" !in it && "x" in it } }
        x.f.output("$E[?2004l"); b.until("off") { x.t.now().modes.takesOnePiece == false }; val n = x.f.typed.size
        x.t.paste("larks\nwrens\nowls"); val q = x.t.pasteQuestion.value!!; assertEquals(3, q.lines); assertEquals("larks", q.first); assertFalse("wrens" in q.toString()); assertEquals(n, x.f.typed.size); x.t.pasteNo(); x.t.pasteYes(); assertEquals(n, x.f.typed.size)
        x.t.paste("rm x\n"); assertNotNull(x.t.pasteQuestion.value); x.t.pasteYes(); b.until("only then") { x.f.typed.size == n + 1 && x.f.typed.last() == "rm x\r" }
        x.t.paste("a word"); b.until("one line at once") { x.f.typed.last() == "a word" }; assertEquals(null, x.t.pasteQuestion.value)
        val y = bed(); val z = y.terminal(modes = null); z.t.paste("a\nb"); assertNotNull(z.t.pasteQuestion.value); z.t.close(); assertEquals(null, z.t.pasteQuestion.value)
    }

    @Test fun `where the keys go is always said, and Escape follows it`() {
        val b = bed(); b.win.resized(1400, 900); val x = b.terminal(); b.win.openPane(PaneContent.Terminal); b.until("pane") { b.pic.showsPane }; assertTrue("You type into Nebrio" in x.t.keysLine)
        x.t.keysTo(KeysTo.Terminal); assertTrue("Ctrl+Shift+K" in x.t.keysLine && "terminal" in x.t.keysLine); assertEquals(EscapeDoes.ToTerminal, b.win.escape()); b.until("escape") { x.f.typed.lastOrNull() == E }; assertTrue(b.pic.showsPane)
        x.t.keysTo(KeysTo.Window); b.win.escape(); assertFalse(b.pic.showsPane); x.t.keysTo(KeysTo.Terminal); x.t.close(); assertEquals(KeysTo.Window, x.t.keysTo.value)
    }

    @Test fun `the mouse goes to a program that asked for it, and Shift keeps it`() {
        val b = bed(); val x = b.terminal(); assertTrue(x.t.mouse(MouseDoes.Press, MouseButton.Left, 4, 2, false)); b.until("pressed") { x.f.typed.lastOrNull() == "$E[<0;5;3M" }; assertFalse(x.t.mouse(MouseDoes.Press, MouseButton.Left, 4, 2, true)); assertFalse(x.t.mouse(MouseDoes.Move, MouseButton.None, 4, 2, false))
        assertTrue(x.f.frames.none { it.s("type") == "terminal.resize" }); assertEquals("$E[M !!", TerminalMice.bytes(TerminalModes(mouse = TerminalMouse.Press), MouseDoes.Press, MouseButton.Left, 0, 0, false)); assertEquals(null, TerminalMice.bytes(TerminalModes(), MouseDoes.Press, MouseButton.Left, 0, 0, false))
    }

    @Test fun `TS-31 on a computer the owner is asked in words, and Enter alone does nothing`() {
        val b = bed(); assertEquals(nebrio.model.device.OwnerAskedBy.Words, b.app.owner.how); val r = java.util.concurrent.atomic.AtomicReference<Boolean?>()
        CoroutineScope(Dispatchers.Default).launch { r.set(b.app.owner.sure("Title", "What happens", "Continue")) }; b.until("asked") { b.app.owner.question.value != null }; b.app.owner.yes(byEnter = true); never("by Enter") { r.get() != null }; b.app.owner.yes(); b.until("yes") { r.get() == true }
        // Each place that makes sure of the owner goes through the one way: nothing else in the app asks the platform.
        val src = java.io.File("src/commonMain/kotlin/nebrio").walk().filter { it.extension == "kt" }.filter { Regex("""\bhand\.sure\(|platform\.owner\.sure\(""").containsMatchIn(it.readText()) }.map { it.name }.toList(); assertEquals(listOf("Owner.kt"), src)
    }
}
