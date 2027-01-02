package nebrio.talk

import kotlinx.coroutines.runBlocking
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.asks.MenuPress
import nebrio.model.common.AskId
import nebrio.model.common.SessionId
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AskTest : TalkBase() {
    private fun T.ask(session: String, id: String): Ask = setup.view.picture!!.sessions[SessionId(session)]!!.asks.first { it.id.value == id }

    @Test fun `V-5 allowed on the phone as the terminal refused first - settled on the computer, said so`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "ask.answer") FakeServer.Policy.Refuse(Fixtures.obj("ask.answer.answer~already-settled").o("refused")) else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook)
        t.eventually("asks shown") { sc.picture.value.asks.cards.size == 2 }
        sc.asks.allowOnce(AskId("asked-7b"))
        t.eventually("settled elsewhere") { sc.picture.value.asks.cards.first().press == Press.Done(Words.answeredElsewhereShort()) }
        assertTrue(t.notes.said.toString(), t.notes.said.any { it.contains("at the computer") && it.contains("denied", ignoreCase = true) })
        assertEquals(1, t.got("ask.answer").size)
    }

    @Test fun `V-6 a 900 character command - whole in the chat, the desktop card offers only refusing and opening`() {
        val long = "echo " + "x".repeat(895)
        val t = T(edit = { snap -> snap.session(Choirbook).a("asks").items.first().let { it as nebrio.model.wire.JsonObject }.let { a ->
            a.o("action")["command"] = jstr(long); a.o("short")["text"] = jstr(long.take(120)); a.o("short")["cut"] = jbool(true) } })
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val card = sc.picture.value.asks.cards.first()
        assertEquals(long, card.action!!.what)
        // The desktop may refuse but not allow a cut command.
        val ask = t.ask(Choirbook, "asked-7b")
        val end = runBlocking { t.talk.askReplies.answer(t.key, ask, AskReply.AllowOnce, AnsweredVia.Desktop) }
        assertEquals(AnswerEnd.Refused(Words.desktopOpenToAllow()), end)
        val refuse = runBlocking { t.talk.askReplies.answer(t.key, ask, AskReply.Refuse(null), AnsweredVia.Desktop) }
        assertEquals(AnswerEnd.Done, refuse)
        // A notification may allow: the whole is one tap away and the short form says it is cut.
        assertEquals(1, t.got("ask.answer").size)
    }

    @Test fun `V-7 VS-2 VS-3 a command with a reversing character - not from the desktop, not with others`() {
        val sneaky = "rm -rf build\u202e/ txt.exe"
        val t = T(edit = { snap -> val asks = snap.session(Choirbook).a("asks").items.map { it as nebrio.model.wire.JsonObject }
            asks[0].o("action")["command"] = jstr(sneaky); asks[0]["cleaned"] = jbool(true) })
        val sc = t.screen(Choirbook)
        t.eventually("cards") { sc.picture.value.asks.cards.size == 2 }
        val card = sc.picture.value.asks.cards.first()
        assertTrue("reversing character made visible", card.action!!.what.contains("⟨U+202E⟩"))
        assertTrue(card.action!!.cleaned)
        val end = runBlocking { t.talk.askReplies.answer(t.key, t.ask(Choirbook, "asked-7b"), AskReply.AllowOnce, AnsweredVia.Desktop) }
        assertTrue(end is AnswerEnd.Refused)
        // Allow-many: only one ask left that may go together, so it isn't offered; the cleaned one is never in it.
        assertFalse(sc.picture.value.asks.allowMany.can)
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `VS-2 hidden characters are made visible in every part of a deed, not in the command alone`() {
        val turned = "\u202E"; val sign = "⟨U+202E⟩"
        fun deed(a: nebrio.model.asks.ToolAction) = spellOut(a, "tool", "?", whole = true, cleaned = false)
        val all = listOf(
            deed(nebrio.model.asks.ToolAction.Run("ls", "/rounds/${turned}tenor")), deed(nebrio.model.asks.ToolAction.Edit("/rounds/tenor$turned.kt", "+fine")), deed(nebrio.model.asks.ToolAction.Edit("/rounds/tenor.kt", "-old\n+ne${turned}w")),
            deed(nebrio.model.asks.ToolAction.Write("/rounds/tenor$turned.kt", "x", 1)), deed(nebrio.model.asks.ToolAction.Write("/rounds/tenor.kt", "x$turned", 1)), deed(nebrio.model.asks.ToolAction.Read("/rounds/tenor$turned.kt")))
        for (d in all) { assertTrue("$d", d.cleaned); assertTrue("$d", d.toString().contains(sign)); assertFalse("$d", d.toString().contains(turned)) }
        val plain = deed(nebrio.model.asks.ToolAction.Edit("/rounds/tenor.kt", "@@ -1 +1 @@\r\n-old\r\n+new\r\n same"))
        assertFalse(plain.cleaned)
        assertEquals(listOf(DiffLine(DiffLine.Kind.Header, "@@ -1 +1 @@"), DiffLine(DiffLine.Kind.Removed, "old"), DiffLine(DiffLine.Kind.Added, "new"), DiffLine(DiffLine.Kind.Context, "same")), plain.diff)
    }

    @Test fun `an ask found on its terminal's screen is refused here or allowed there, and nothing is said of a time that never was`() {
        val t = T(edit = { snap -> (snap.session(Choirbook).a("asks").items[0] as nebrio.model.wire.JsonObject).let { a ->
            a["leftStack"] = jbool(true); a["whole"] = jbool(false); a["answers"] = nebrio.model.wire.JsonArray(arrayListOf(jstr("refuse")))
            a["silence"] = nebrio.testing.jobj("then" to jstr("terminal_keeps"), "at" to a["openedAt"]) } })
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val c = sc.picture.value.asks.cards.first()
        assertEquals(listOf(AnswerKind.Refuse), c.buttons.map { it.kind })
        assertEquals(Words.cutAtTerminal(), c.atTerminal)
        assertEquals(null, c.leftStack); assertEquals(null, c.silence)
    }

    @Test fun `V-8 an ask that left the stack can still be answered an hour later`() {
        val t = T(edit = { snap -> (snap.session(Choirbook).a("asks").items[0] as nebrio.model.wire.JsonObject)["leftStack"] = jbool(true) })
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val c = sc.picture.value.asks.cards.first()
        assertEquals(Words.leftStack(), c.leftStack)
        assertTrue(c.canAnswer.can)
        // The order it failed in, once in three full runs. At the jump of an hour the app reads what the session
        // has used (`session.use`, on the clock's tick); its answer was heard before the watchdog judged the silence, and
        // an hour without a word counted as none. The watchdog is held here until a frame has been heard after the jump.
        val conn = t.w.server(t.key).connection
        val jump = t.w.clock.now() + 3_600_000
        val heard = kotlinx.coroutines.CompletableDeferred<Long>()
        conn.heardSeam = { now -> if (now >= jump) heard.complete(now) }
        conn.watchdogSeam = { now -> if (now >= jump) kotlinx.coroutines.withTimeoutOrNull(20_000) { heard.await() } }
        try { t.later(3_600_000) } finally { conn.watchdogSeam = null; conn.heardSeam = null }
        assertTrue("the order happened", heard.isCompleted)
        t.eventually("still answerable") { sc.picture.value.asks.cards.firstOrNull()?.canAnswer?.can == true }
        sc.asks.allowOnce(AskId("asked-7b"))
        t.eventually("sent") { t.got("ask.answer").size == 1 }
    }

    @Test fun `V-10 VS-3 allowing several lists only whole tool asks, and says how many were settled already`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "ask.allow_many") jobj("results" to jarr(
            jobj("askId" to jstr("asked-7b"), "result" to jstr("allowed")),
            jobj("askId" to jstr("ask-2"), "result" to jstr("already_settled")))) else t.s.defaultOk(r) }
        val sc = t.screen(Choirbook)
        t.eventually("allow many offered") { sc.picture.value.asks.allowMany.can }
        assertTrue(sc.picture.value.asks.allowManyWords!!.contains("2"))
        sc.asks.allowMany()
        t.eventually("done") { sc.picture.value.asks.allowManyPress is Press.Done }
        assertEquals(Press.Done(Words.allowedMany(1, 1)), sc.picture.value.asks.allowManyPress)
        val items = t.got("ask.allow_many").single().a("items").items
        assertEquals(2, items.size)
        // Questions and plans are never in it.
        val ferry = t.screen(Ferry)
        t.eventually("ferry") { ferry.picture.value.asks.cards.isNotEmpty() }
        assertFalse(ferry.picture.value.asks.allowMany.can)
    }

    @Test fun `V-30 VS-4 a menu press as the menu closes - nothing pressed, the phone says the menu has gone`() {
        val menu = jobj("showingId" to jstr("sh-1"), "kind" to jstr("choices"), "question" to jobj("text" to jstr("Pick a model"), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)),
            "options" to jarr(*listOf("Opus", "Sonnet", "Haiku").map { jobj("label" to jobj("text" to jstr(it), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)), "current" to jbool(false)) }.toTypedArray()),
            "multiple" to jbool(false), "more" to jbool(false))
        val t = T(edit = { snap -> snap.session(Choirbook)["menu"] = menu })
        t.s.policy = { r -> if (r.s("type") == "menu.choose") FakeServer.Policy.Refuse(Fixtures.obj("menu.choose.answer~menu-changed").o("refused")) else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook)
        t.eventually("menu") { sc.picture.value.asks.menu?.options?.size == 3 }
        sc.asks.press(MenuPress.Pick(1))
        t.eventually("failed") { sc.picture.value.asks.menu?.press is Press.Failed }
        assertEquals(Press.Failed(Words.menuChanged()), sc.picture.value.asks.menu!!.press)
        val sent = t.got("menu.choose").single()
        assertEquals("sh-1", sent.s("showingId"))
        // A press outside the menu's options is never sent.
        sc.asks.press(MenuPress.Pick(7))
        never("a second press") { t.got("menu.choose").size > 1 }
    }

    @Test fun `VS-4 an answer to an ask whose words changed since shown sends nothing`() {
        val t = T()
        val shown = t.ask(Choirbook, "asked-7b")
        t.change(Choirbook) { o -> (o.a("asks").items[0] as nebrio.model.wire.JsonObject)["digest"] = jstr("f".repeat(64)) }
        val end = runBlocking { t.talk.askReplies.answer(t.key, shown, AskReply.AllowOnce, AnsweredVia.Notification) }
        assertEquals(AnswerEnd.Refused(Words.askMovedOn()), end)
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `VS-1 an answer whose outcome is lost is not a yes and is not sent again by itself`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "ask.answer") FakeServer.Policy.DropAfterDoing else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        sc.asks.allowOnce(AskId("asked-7b"))
        t.eventually("not known") { t.talk.askReplies.onTheWay.value[AskId("asked-7b")] == AnswerState.DidntGetThrough }
        t.setup.reconnected(1)
        never("sent again", 1500) { t.got("ask.answer").size > 1 }
        assertTrue(sc.picture.value.asks.cards.first().press is Press.NotKnown)
        assertTrue(sc.picture.value.asks.cards.first().canAnswer.can)
    }

    @Test fun `VS-2 CS-32 CS-33 outside the app - no lasting permission, questions and plans open the app, a cut ask can't be allowed`() {
        val t = T(edit = { snap -> (snap.session(Choirbook).a("asks").items[0] as nebrio.model.wire.JsonObject)["whole"] = jbool(false) })
        val a = t.ask(Choirbook, "asked-7b")
        assertEquals(AnswerEnd.Refused(Words.lastingNotHere()), runBlocking { t.talk.askReplies.answer(t.key, a, AskReply.AllowAlways("Bash(npm run *)", nebrio.model.asks.RuleScope.Project), AnsweredVia.Widget) })
        assertEquals(AnswerEnd.Refused(Words.notWholeCantAllow()), runBlocking { t.talk.askReplies.answer(t.key, a, AskReply.AllowOnce, AnsweredVia.Notification) })
        val q = t.ask(Ferry, "ask-7d0")
        assertEquals(AnswerEnd.Refused(Words.openToAnswer()), runBlocking { t.talk.askReplies.answer(t.key, q, AskReply.Decline, AnsweredVia.Notification) })
        // In the app, a cut ask's allow button says why it can't be pressed.
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val allow = sc.picture.value.asks.cards.first().buttons.first { it.kind == AnswerKind.AllowOnce }
        assertFalse(allow.offer.can)
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `VS-10 allow_lookups is offered only for look-only asks`() {
        val t = T(edit = { snap -> val a = snap.session(Choirbook).a("asks").items[0] as nebrio.model.wire.JsonObject
            a["answers"] = jarr(jstr("allow_once"), jstr("refuse"), jstr("allow_lookups")) })
        val sc = t.screen(Choirbook)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        assertTrue(sc.picture.value.asks.cards.first().buttons.none { it.kind == AnswerKind.AllowLookups })
        sc.asks.allowLookups(AskId("asked-7b"))
        t.eventually("refused locally") { sc.picture.value.asks.cards.first().press is Press.Failed }
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `a session only watched says that typing happens at its terminal, and nothing of answers, which can be given here`() {
        assertEquals("Only its own terminal can do this: here you can only watch.", Words.onlyWatched())
        val t = T(edit = { snap -> snap.session(Choirbook).members["control"] = jstr("watches") })
        val sc = t.screen(Choirbook)
        t.eventually("cards") { sc.picture.value.asks.cards.size == 2 }
        assertTrue(sc.picture.value.asks.cards.first().canAnswer.can)
    }

    @Test fun `CS-61 CS-62 VS-6 nothing is answered to a server that isn't connected, and a gone ask's buttons vanish`() {
        val t = T()
        val a = t.ask(Choirbook, "asked-7b")
        val sc = t.screen(Choirbook)
        t.eventually("cards") { sc.picture.value.asks.cards.size == 2 }
        t.disconnect()
        val end = runBlocking { t.talk.askReplies.answer(t.key, a, AskReply.AllowOnce, AnsweredVia.Notification) }
        assertEquals(AnswerEnd.Refused(Words.notConnectedNothingSent("attic-box")), end)
        t.eventually("buttons say why") { !sc.picture.value.asks.cards.first().canAnswer.can }
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `VS-6 when the answered ask goes, its buttons don't move to the next ask`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("cards") { sc.picture.value.asks.cards.size == 2 }
        t.change(Choirbook) { o -> o.a("asks").items.removeAt(0) }
        t.eventually("one card") { sc.picture.value.asks.cards.size == 1 }
        val c = sc.picture.value.asks.cards.single()
        assertEquals("ask-2", c.id.value)
        assertEquals(Press.Idle, c.press)
        sc.asks.allowOnce(AskId("asked-7b"))
        never("sent for a gone ask") { t.got("ask.answer").isNotEmpty() }
    }

    @Test fun `questions - every question answered before sending, own words kept`() {
        val t = T()
        val sc = t.screen(Ferry)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val card = sc.picture.value.asks.cards.first()
        assertEquals(AskPicture.Kind.Questions, card.kind)
        sc.asks.sendAnswers(card.id)
        assertTrue(t.notes.said.contains(Words.answerEveryQuestion()))
        card.questions.forEach { q -> sc.asks.pick(card.id, q.id, 0) }
        t.eventually("picked") { sc.picture.value.asks.cards.first().questions.all { q -> q.options.firstOrNull()?.picked == true } }
        sc.asks.sendAnswers(card.id)
        t.eventually("sent") { t.got("ask.answer").size == 1 }
        assertEquals("answer", t.got("ask.answer").single().o("reply").s("kind"))
    }

    @Test fun `plan - shown as typed blocks, approving sends approve_plan`() {
        val t = T()
        val sc = t.screen(Tariffs)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val card = sc.picture.value.asks.cards.first()
        assertEquals(AskPicture.Kind.Plan, card.kind)
        assertNotNull(card.plan)
        assertTrue(card.buttons.map { it.kind }.containsAll(listOf(AnswerKind.PlanIsGood, AnswerKind.PlanOn)))
        card.buttons.forEach { assertTrue(it.does.isNotBlank()) }
        sc.asks.acceptPlan(card.id)
        t.eventually("sent") { t.got("ask.answer").size == 1 }
        assertNull(t.got("ask.answer").single().o("reply").s("note"))
    }
}
