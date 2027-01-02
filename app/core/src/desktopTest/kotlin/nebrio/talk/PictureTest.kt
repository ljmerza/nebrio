package nebrio.talk

import nebrio.model.common.AskId
import nebrio.model.wire.JsonObject
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jnum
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

/** Each picture with the server offline, old, newer than the app, and with words and lists as long as they get. */
class PictureTest : TalkBase() {
    @Test fun `offline - the session stays, dimmed, with when it was last heard, and nothing can be pressed`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.asks.cards.size == 2 && sc.picture.value.chat.rows.isNotEmpty() }
        t.disconnect()
        t.eventually("dimmed") { !sc.picture.value.header.live }
        val p = sc.picture.value
        assertNotNull(p.header.connection)
        assertEquals("Print the alto parts", p.header.name.text)
        assertTrue(p.asks.cards.all { !it.canAnswer.can })
        assertFalse(p.changes.rename.can)
        assertFalse(p.changes.clear.can)
        assertTrue(p.chat.rows.isNotEmpty())
        assertNotNull(p.box.send) // the box still takes words: they wait
    }

    @Test fun `a session whose news couldn't be read says on its own page that it may be out of date, until it can be`() {
        val t = T(); val sc = t.screen(Choirbook); t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }; assertNull(sc.picture.value.header.old)
        val s = t.s.snapshot("dev").session(Choirbook)
        t.live.event(jobj("type" to jstr("session_changed"), "session" to s.copyDeep().also { it["state"] = jnum(7) }))
        t.eventually("said") { sc.picture.value.header.old == nebrio.home.WordsHome.sessionOld }; assertEquals("Print the alto parts", sc.picture.value.header.name.text)
        t.live.event(jobj("type" to jstr("session_changed"), "session" to s))
        t.eventually("no more") { sc.picture.value.header.old == null }
    }

    @Test fun `V-35 one of two computers lost - the other's sessions can still be answered`() {
        val t = T()
        val other = Setup(t.w, name = "garage-box")
        other.s.answerOk = { r -> other.s.defaultOk(r) }
        val onOther = t.talk.session(other.key, nebrio.model.common.SessionId(Choirbook))
        t.eventually("other shown") { onOther.picture.value.asks.cards.size == 2 }
        t.disconnect()
        t.eventually("still answerable") { onOther.picture.value.asks.cards.first().canAnswer.can }
        onOther.asks.allowOnce(AskId("asked-7b"))
        t.eventually("answered on the other") { other.s.requests.any { it.s("type") == "ask.answer" } }
        assertTrue(t.got("ask.answer").isEmpty())
    }

    @Test fun `an old server - what it lacks isn't offered and says it needs updating`() {
        val t = T(edit = { snap -> snap.features().items.clear() })
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        val p = sc.picture.value
        assertEquals(Words.notOnThisServer(), p.changes.goBack.why)
        assertEquals(Words.notOnThisServer(), p.changes.moveAgent.why)
        assertFalse(p.box.later.can)
        assertFalse(p.box.side.offer.can)
        assertFalse(p.box.queue.single().change.can)
        sc.box.askAside("anything")
        never("asked") { t.got("session.side_question").isNotEmpty() }
    }

    @Test fun `a newer server - unknown kinds of state, ask, menu, stop and entry show neutrally`() {
        val t = T()
        t.event("session_changed~unknown-state-and-ask")
        val id = Fixtures.obj("session_changed~unknown-state-and-ask").o("session").s("id")!!
        val sc = t.screen(id)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        val p = sc.picture.value
        p.asks.cards.filter { it.kind == AskPicture.Kind.Unrecognised }.forEach { c ->
            assertFalse(c.canAnswer.can)
            assertEquals(Words.answerAtTerminal(), c.atTerminal)
            assertTrue(c.buttons.isEmpty())
        }
        p.stop?.let { assertTrue(it.title.isNotBlank()) }
        // Nothing in the picture shows a raw word of the wire.
        val text = p.toString()
        assertFalse(text, Regex("""says=[a-z]+_[a-z_]+\b""").containsMatchIn(text))
    }

    @Test fun `long words and lists - a 20,000 character command whole, 100 asks, 100 queued messages, a long name`() {
        val long = "x".repeat(20_000)
        val t = T(edit = { snap ->
            val s = snap.session(Choirbook)
            val first = s.a("asks").items[0] as JsonObject
            first.o("action")["command"] = jstr(long)
            val asks = (0 until 100).map { n -> nebrio.testing.Household.snapshot().let { it.a("sessions").items.map { x -> x as JsonObject }.first { x -> x.s("id") == Choirbook } }.a("asks").items[0].let { a ->
                (a as JsonObject).also { it["id"] = jstr("ask-$n"); it.o("action")["command"] = jstr(if (n == 0) long else "echo $n") } } }
            s["asks"] = jarr(*asks.toTypedArray())
            s["queue"] = jarr(*(0 until 100).map { n -> nebrio.testing.Household.snapshot().a("sessions").items.map { x -> x as JsonObject }.first { x -> x.s("id") == Choirbook }.a("queue").items[0].let { (it as JsonObject).also { o -> o["messageId"] = jstr("msg-$n"); o["text"] = jstr("message $n " + "y".repeat(500)) } } }.toTypedArray())
            s.o("name").o("text")["text"] = jstr("N".repeat(200))
        })
        val sc = t.screen(Choirbook)
        t.eventually("shown", 30) { sc.picture.value.asks.cards.size == 100 }
        val p = sc.picture.value
        assertEquals(long, p.asks.cards.first().action!!.what)
        assertEquals(100, p.box.queue.size)
        assertTrue(p.header.name.text.length >= 100)
        assertTrue(p.asks.allowManyWords!!.contains("100"))
    }

    @Test fun `VS-19 the log holds kinds and lengths, never the words of a command, message, question or menu`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("cards") { sc.picture.value.asks.cards.size == 2 }
        sc.asks.refuse(AskId("asked-7b"), "not that secret-note")
        sc.box.type("the private prompt words"); sc.box.send()
        sc.changes.rename("hidden name words")
        t.eventually("done") { t.got("message.send").isNotEmpty() && t.got("ask.answer").isNotEmpty() && t.got("session.rename").isNotEmpty() }
        t.eventually("logged") { t.log.lines.any { it.startsWith("box.send") } }
        val all = t.log.lines.joinToString("\n")
        for (w in listOf("secret-note", "private prompt", "hidden name", "npm run", "Bearer", "importer")) assertFalse(w, all.contains(w))
        assertTrue(all.contains("chars="))
    }

    @Test fun `the header - project, server and agent tell two sessions of the same name apart`() {
        val t = T(edit = { snap -> snap.session(Ferry).o("name").o("text")["text"] = jstr("Print the alto parts") })
        val a = t.screen(Choirbook); val b = t.screen(Ferry)
        t.eventually("both") { a.picture.value.header.name.text.isNotEmpty() && b.picture.value.header.name.text.isNotEmpty() }
        assertEquals(a.picture.value.header.name.text, b.picture.value.header.name.text)
        assertTrue(a.picture.value.header.project != b.picture.value.header.project)
        assertNotNull(b.picture.value.header.agent)
        assertTrue(b.picture.value.header.spoken.contains(b.picture.value.header.project))
    }
}
