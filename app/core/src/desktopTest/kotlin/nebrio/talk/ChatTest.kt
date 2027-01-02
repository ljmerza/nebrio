package nebrio.talk

import nebrio.model.chat.StepState
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import nebrio.testing.never
import nebrio.testing.set

class ChatTest : TalkBase() {
    private fun T.chatOf(id: String = Choirbook): ViewedSession {
        val sc = screen(id)
        eventually("chat shown") { sc.picture.value.chat.state == ChatState.Shown && sc.picture.value.chat.rows.isNotEmpty() }
        return sc
    }

    @Test fun `every entry kind becomes its typed row`() {
        val t = T()
        val c = t.chatOf().picture.value.chat
        val kinds = c.rows.map { it::class.simpleName }.toSet()
        assertTrue(kinds.toString(), kinds.containsAll(listOf("Person", "Command", "Reply", "Thinking", "Step", "Chart", "AskRecord", "Helper", "Workflow", "AfterTurn", "Event")))
        val reply = c.rows.filterIsInstance<ChatRow.Reply>().first()
        assertTrue(reply.blocks.any { it is Block.Table })
        val end = c.rows.filterIsInstance<ChatRow.AfterTurn>().first()
        assertEquals("3 min", end.took)
        assertEquals("about $0.42", end.cost)
        val ev = c.rows.filterIsInstance<ChatRow.Event>().map { it.words }
        assertTrue(ev.toString(), ev.contains("Stopped by you"))
        assertTrue(ev.any { it.contains("The service is busy") })
        assertTrue(t.got("chat.follow").isNotEmpty())
    }

    @Test fun `V-34 a kind of chat line never seen - the rest shows as usual`() {
        val t = T()
        val sc = t.chatOf()
        val before = sc.picture.value.chat.rows.size
        t.event("chat_update~unknown-entry") { e -> e.o("conversation")["helperId"] = null; e["epoch"] = jstr("ep-5"); e["revision"] = jnum(2) }
        t.eventually("still shown") { sc.picture.value.chat.state == ChatState.Shown }
        assertEquals(before, sc.picture.value.chat.rows.size)
        assertTrue(sc.picture.value.chat.rows.none { it.id == "e-z1" })
    }

    @Test fun `runs of three or more small steps fold, failures and changes never do, a step still running after its turn shows stopped`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "chat.follow") {
            val ok = Fixtures.obj("chat.follow.answer").o("ok")
            val tools = (1..4).map { n -> jobj("kind" to jstr("tool"), "id" to jstr("e-f$n"), "order" to jnum(30_000L + n), "tool" to jstr("File"), "work" to jstr("read"),
                "summary" to jobj("text" to jstr("Read f$n"), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)), "state" to jstr("succeeded"), "seconds" to jnum(2)) }
            val running = jobj("kind" to jstr("tool"), "id" to jstr("e-run"), "order" to jnum(29_000), "tool" to jstr("Bash"), "work" to jstr("run"),
                "summary" to jobj("text" to jstr("Ran it"), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)), "state" to jstr("running"))
            val end = jobj("kind" to jstr("turn_end"), "id" to jstr("e-end2"), "order" to jnum(29_500), "seconds" to jnum(10))
            tools.forEach { ok.a("entries").items.add(it) }; ok.a("entries").items.add(running); ok.a("entries").items.add(end)
            ok } else t.s.defaultOk(r) }
        val sc = t.chatOf()
        val rows = sc.picture.value.chat.rows
        val fold = rows.filterIsInstance<ChatRow.Folded>().single { it.id == "e-f1" }
        assertEquals(4, fold.count)
        assertEquals("4 files read", fold.counts)
        assertFalse(fold.open)
        assertEquals(StepState.Stopped, rows.filterIsInstance<ChatRow.Step>().single { it.id == "e-run" }.state)
        sc.chat.openFold(EntryId("e-f1"))
        t.eventually("opened") { sc.picture.value.chat.rows.filterIsInstance<ChatRow.Folded>().single { it.id == "e-f1" }.steps.size == 4 }
    }

    @Test fun `V-26 reading above while a long reply arrives - the place holds, new things gather below, a button goes to the end`() {
        val t = T()
        val sc = t.chatOf()
        sc.chat.scrolled(atEnd = false)
        t.event("chat_update") { e -> e.o("conversation")["helperId"] = null; e["epoch"] = jstr("ep-5"); e["revision"] = jnum(2)
            e["upserts"] = jarr(jobj("kind" to jstr("reply"), "id" to jstr("e-r9"), "order" to jnum(40_000), "markdown" to jstr("Every hymn"), "writing" to jbool(true))); e["removed"] = jarr(); e["appends"] = jarr() }
        t.eventually("new below") { sc.picture.value.chat.newBelow == 1 }
        assertFalse(sc.picture.value.chat.atEnd)
        assertEquals(Words.newBelow(1), sc.picture.value.chat.newWords)
        sc.chat.jumpToEnd()
        t.eventually("at end") { sc.picture.value.chat.atEnd && sc.picture.value.chat.newBelow == 0 }
    }

    @Test fun `V-25 VS-28 a link labelled as a bank - the whole address and the real site before it opens`() {
        val t = T()
        val sc = t.chatOf()
        val url = "https://www.mybank.com@evil.example.net/login"
        sc.chat.link(url)
        t.eventually("checking") { sc.picture.value.chat.link != null }
        val check = sc.picture.value.chat.link!!
        val web = check.target as LinkTarget.Web
        assertEquals("evil.example.net", web.site)
        assertNotNull(web.notTheSite)
        assertTrue(t.parts.outside.opened.isEmpty())
        sc.chat.openLink()
        assertEquals(listOf(web.whole), t.parts.outside.opened)
        // Other schemes do nothing.
        sc.chat.link("javascript:alert(1)")
        sc.chat.openLink()
        assertEquals(1, t.parts.outside.opened.size)
    }

    @Test fun `VS-29 a development server on the computer opens through the app`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "web.open") jobj("url" to jstr("https://view.example/t/abc"), "expiresAt" to jnum(t.w.clock.now() + 43_200_000)) else t.s.defaultOk(r) }
        val sc = t.chatOf()
        sc.chat.link("http://localhost:5173/app")
        t.eventually("checking") { sc.picture.value.chat.link?.target is LinkTarget.OnComputer }
        sc.chat.openLink()
        t.eventually("opened in app") { t.parts.outside.openedInApp.isNotEmpty() }
        assertEquals(5173L, t.got("web.open").single().o("target").let { (it.members["port"] as nebrio.model.wire.JsonNumber).toLongExactOrNull() })
        assertTrue(t.parts.outside.opened.isEmpty())
    }

    @Test fun `copying a reply, a code block and a table`() {
        val t = T()
        val sc = t.chatOf()
        sc.chat.copy(EntryId("ln-17"))
        sc.chat.copyBlock(EntryId("ln-17"), 1)
        assertEquals(2, t.parts.clipboard.copied.size)
        assertTrue(t.parts.clipboard.copied[0].startsWith("Split. Two booklets:"))
        assertEquals("Voice\tPages\nAlto\t48\nTenor\t52", t.parts.clipboard.copied[1])
    }

    @Test fun `a command stands as it was typed, with one slash and nothing after it where it had no words`() {
        val t = T()
        val sc = t.chatOf()
        val rows = sc.picture.value.chat.rows.filterIsInstance<ChatRow.Command>()
        assertEquals("/cost", rows.first { it.id == "ln-12" }.line)
        sc.chat.copy(EntryId("ln-12"))
        assertTrue(t.parts.clipboard.copied.single(), t.parts.clipboard.copied.single().startsWith("/cost\n"))
    }

    @Test fun `V-35 a chat held from before is read with the server away, marked as it was`() {
        val w = World()
        val t = T(world = w)
        t.chatOf()
        t.eventually("saved") { t.w.files.read(ChatCache.fileOf(t.key, nebrio.model.chat.ConversationRef(nebrio.model.common.SessionId(Choirbook), null))) != null }
        t.talk.close()
        val t2talk = Talk(t.w.connections, nebrio.platform.Ticker(t.w.clock, t.w.scope), t.w.files, t.w.scope, t.w.parts.platform, FakeWhereabouts(), FakeNotes(), FakeStanding(), FakeReadMarks())
        try {
            t.disconnect()
            val sc = t2talk.session(t.key, nebrio.model.common.SessionId(Choirbook))
            t.eventually("kept copy shown") { sc.picture.value.chat.rows.isNotEmpty() }
            val c = sc.picture.value.chat
            assertFalse(c.live)
            assertNotNull(c.stale)
            assertFalse(c.older.can)
            assertNotNull(sc.picture.value.header.connection)
        } finally { t2talk.close() }
    }

    @Test fun `a helper's own conversation is read only and back again`() {
        val t = T()
        val sc = t.chatOf()
        sc.chat.openHelper(HelperId("agent-a41"))
        t.eventually("helper view") { sc.picture.value.chat.helper != null }
        assertEquals(Words.helperReadOnly(), sc.picture.value.chat.helper!!.says)
        t.eventually("helper followed") { t.got("chat.follow").any { it.o("conversation").s("helperId") == "agent-a41" } }
        sc.chat.closeHelper()
        t.eventually("own again") { sc.picture.value.chat.helper == null }
    }

    @Test fun `older pages are asked only while connected, and the start is said`() {
        val t = T()
        val sc = t.chatOf()
        sc.chat.older()
        t.eventually("page asked") { t.got("chat.page").size == 1 }
        t.disconnect()
        sc.chat.older()
        t.eventually("refused here") { sc.picture.value.chat.olderPress is Press.Failed }
        assertEquals(1, t.got("chat.page").size)
    }

    @Test fun `what was shown at the end counts as seen`() {
        val t = T()
        t.chatOf()
        // Told to the list's unread marks (the one place they are kept), up to the latest entry shown.
        t.eventually("seen") { t.marks.shown.keys.any { it.first == t.key && it.second.value == Choirbook } }
        assertTrue(t.marks.shown.values.all { it > 0 })
    }

    @Test fun `V-38 three minutes working, forty waiting, two working reads as five minutes`() {
        val t = T(edit = { snap -> val s = snap.session(Spokes)
            val now = snap.members["serverTime"].let { (it as nebrio.model.wire.JsonNumber).toLongExactOrNull()!! }
            s["turn"] = jobj("startedAt" to jnum(now - 45 * 60_000L), "waitedSeconds" to jnum(40 * 60L)) })
        val sc = t.screen(Spokes)
        t.eventually("work shown") { sc.picture.value.work.turn != null }
        assertEquals("5 min", sc.picture.value.work.turn)
        assertTrue(sc.picture.value.work.helpers.isNotEmpty())
        assertNull(sc.picture.value.work.written?.takeIf { it.contains(" 0 ") })
    }

    @Test fun `V-29 a background command whose owner crashed is can't tell, not counted running`() {
        val t = T(edit = { snap -> val s = snap.session(Spokes); s.o("backgroundCommands")["running"] = jnum(0); s.o("backgroundCommands")["cantTell"] = jnum(1) })
        val sc = t.screen(Spokes)
        t.eventually("background said") { sc.picture.value.work.background != null }
        assertEquals(Words.background(0, 1), sc.picture.value.work.background)
        assertFalse(sc.picture.value.work.background!!.contains("still run"))
    }

    @Test fun `a link to the computer cancelled while it is asked for - nothing opens, the check stays gone`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "web.open") jobj("url" to jstr("https://view.example/t/abc"), "expiresAt" to jnum(t.w.clock.now() + 43_200_000)) else t.s.defaultOk(r) }
        val sc = t.chatOf()
        sc.chat.link("http://localhost:5173/app")
        t.eventually("checking") { sc.picture.value.chat.link?.target is LinkTarget.OnComputer }
        // The server's answer is held until the person has cancelled.
        val asked = t.s.holdBack { it.s("type") == "web.open" }
        sc.chat.openLink()
        t.eventually("asked") { asked.count == 1 }
        sc.chat.cancelLink()
        t.eventually("gone") { sc.picture.value.chat.link == null }
        asked.let()
        never("opened or shown again after cancelling") { t.parts.outside.openedInApp.isNotEmpty() || sc.picture.value.chat.link != null }
    }
}
