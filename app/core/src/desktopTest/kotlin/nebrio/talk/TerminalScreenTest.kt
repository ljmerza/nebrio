package nebrio.talk

import nebrio.model.wire.JsonObject
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.never
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The terminal's first screen as output, asks kept out of screenshots while a secret shows whole, a chat's record of
 * what was asked, and the one rule for Enter.
 */
class TerminalScreenTest : TalkBase() {
    @Test fun `the terminal's first screen comes as output a terminal takes, with what a screen reader hears`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.terminal.open()
        t.s.awaitTerminal()
        t.eventually("screen") { sc.terminal.picture.value is TerminalPicture.Open }
        val o = sc.terminal.picture.value as TerminalPicture.Open
        // The fixture's screen: three lines, the cursor below them (both from 0).
        assertEquals("\u001b[2J\u001b[H" + o.lines.joinToString("\r\n") + "\u001b[4;1H", o.firstScreen)
        assertEquals(WordsTalkPages.terminalSpoken("$ npm test. 34 passed, 2 failed"), o.spoken)
    }

    @Test fun `a line of the screen that carries control characters comes revealed, never as a control`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.terminal.open()
        val ft = t.s.awaitTerminal()
        t.eventually("screen") { sc.terminal.picture.value is TerminalPicture.Open }
        ft.send(jobj("type" to jstr("terminal.screen"), "cols" to jnum(80), "rows" to jnum(24), "lines" to nebrio.testing.jarr(jstr("a\u001b[31mred\u0007")),
            "cursor" to jobj("row" to jnum(0), "col" to jnum(0)), "sizeFrom" to jstr("computer")))
        t.eventually("the new screen") { (sc.terminal.picture.value as? TerminalPicture.Open)?.cols == 80 }
        val o = sc.terminal.picture.value as TerminalPicture.Open
        assertTrue(o.firstScreen, o.firstScreen.contains("red"))
        val body = o.firstScreen.removePrefix("\u001b[2J\u001b[H").substringBeforeLast("\u001b[")
        assertFalse(body, body.any { it == '\u001b' || it == '\u0007' })
    }

    @Test fun `the asks are kept out of screenshots while an ask with a secret in it shows whole`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("asks") { sc.picture.value.asks.cards.size == 2 }
        // asked-7b is shown whole here; the server covered a secret in its short form.
        assertTrue(sc.picture.value.asks.secure)
        val ferry = t.screen(Ferry)
        t.eventually("asks") { ferry.picture.value.asks.cards.isNotEmpty() }
        assertFalse(ferry.picture.value.asks.secure)
        // Answered elsewhere: the secret ask goes, and with it the flag.
        t.change(Choirbook) { s -> s.a("asks").items.removeIf { (it as JsonObject).s("id") == "asked-7b" } }
        t.eventually("gone") { sc.picture.value.asks.cards.size == 1 }
        assertFalse(sc.picture.value.asks.secure)
    }

    @Test fun `a question whose answer is a secret keeps the asks out of screenshots, and the answer goes to the agent alone`() {
        val t = T()
        t.s.change("session_changed~secret-answer")
        // Opened before the news of it is in, it would be asked after instead.
        t.eventually("on the list") { t.setup.view.picture?.sessions?.containsKey(nebrio.model.common.SessionId("cx-41d0")) == true }
        val sc = t.screen("cx-41d0")
        t.eventually("asked") { sc.picture.value.asks.cards.isNotEmpty() }
        assertTrue(sc.picture.value.asks.secure)
        val card = sc.picture.value.asks.cards.single()
        assertTrue(card.questions.single().secret)
        val own = sc.asks.own(card.id, card.questions.single().id)
        own.type("plum-stone-41"); sc.asks.sendAnswers(card.id)
        t.eventually("sent") { t.got("ask.answer").isNotEmpty() }
        assertTrue(nebrio.model.wire.Json.write(t.got("ask.answer").single()).contains("plum-stone-41"))
    }

    @Test fun `a chat's ask record says whether it was a command or a question`() {
        val t = T()
        val before = t.s.answerOk
        t.s.answerOk = { req ->
            if (req.s("type") == "chat.follow" && req.o("conversation").s("sessionId") == Choirbook) Fixtures.obj("chat.follow.answer").o("ok").also { ok ->
                ok.a("entries").items.add(jobj("kind" to jstr("ask"), "id" to jstr("e-q9"), "order" to jnum(19500), "askId" to jstr("ask-q9"), "askKind" to jstr("question"),
                    "short" to jobj("text" to jstr("Which timetable source should I use?"), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)),
                    "stillOpen" to jbool(true)))
                // The server says "still open" only of what the agent's own screen has; this one waits here.
                ok.a("entries").items.add(jobj("kind" to jstr("ask"), "id" to jstr("asked-7b"), "order" to jnum(19600), "askId" to jstr("asked-7b"), "askKind" to jstr("tool"),
                    "short" to jobj("text" to jstr("make harvest"), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)), "stillOpen" to jbool(false)))
            } else before(req)
        }
        val sc = t.screen(Choirbook)
        t.eventually("chat") { sc.picture.value.chat.rows.filterIsInstance<ChatRow.AskRecord>().size == 4 }
        val rows = sc.picture.value.chat.rows.filterIsInstance<ChatRow.AskRecord>().associateBy { it.askId }
        assertEquals(ChatRow.AskRecord.RecordKind.Tool, rows.getValue("ask-77").kind)
        assertTrue(rows.getValue("ask-77").code)
        assertEquals(ChatRow.AskRecord.RecordKind.Question, rows.getValue("ask-q9").kind)
        assertFalse(rows.getValue("ask-q9").code)
        assertTrue(rows.getValue("asked-7b").open)
        assertEquals("Needs your answer", rows.getValue("asked-7b").words)
        t.change(Choirbook) { s -> s.a("asks").items.removeIf { (it as JsonObject).s("id") == "asked-7b" } }
        t.eventually("it is over") { sc.picture.value.chat.rows.filterIsInstance<ChatRow.AskRecord>().single { it.askId == "asked-7b" }.let { !it.open && it.words == "Ended without an answer" } }
    }

    @Test fun `Enter's one rule, Ctrl with Enter always sends, Shift with Enter always makes a line`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        // A phone's default: Enter makes a new line.
        sc.box.type("one")
        assertEquals(EnterResult.NewLine, sc.box.keyEnter(shift = false, command = false))
        assertEquals(EnterResult.NewLine, sc.box.keyEnter(shift = true, command = false))
        never("sent") { t.got("message.send").isNotEmpty() }
        assertEquals(EnterResult.Sent, sc.box.keyEnter(shift = false, command = true))
        t.eventually("sent with Ctrl") { t.got("message.send").size == 1 }
        // The words say the same rule.
        assertEquals("For a new line press Shift and Enter.", nebrio.manage.WordsChoices.otherWay(nebrio.manage.EnterKey.Sends, desktop = true))
        assertTrue(nebrio.manage.WordsChoices.otherWay(nebrio.manage.EnterKey.NewLine, desktop = true).startsWith("To send press Ctrl and Enter"))
    }
}
