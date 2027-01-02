package nebrio.talk

import nebrio.platform.*
import nebrio.platform.VirtualClock
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MoreExamplesTest : TalkBase() {
    @Test fun `V-9 Codex unanswered - the card says it will be refused, nothing is allowed by silence`() {
        val t = T(world = World(clock = VirtualClock(1_797_238_800_000L)))
        val sc = t.screen(Ferry)
        t.eventually("card") { sc.picture.value.asks.cards.isNotEmpty() }
        val c = sc.picture.value.asks.cards.first()
        assertTrue(c.silence!!, c.silence!!.startsWith("Denied by itself in "))
        never("anything answered by itself") { t.got("ask.answer").isNotEmpty() }
    }

    @Test fun `V-12 the connection drops just after the message arrived - sent again with the same id, done once, one row`() {
        val t = T()
        var dropped = false
        t.s.policy = { r -> if (r.s("type") == "message.send" && !dropped) { dropped = true; FakeServer.Policy.DropAfterDoing } else FakeServer.Policy.Answer }
        val sc = t.screen(Spokes)
        sc.box.type("run the slow tests"); sc.box.send()
        t.w.until("sent again", 300_000) { t.got("message.send").size >= 2 && t.setup.view.live }
        val ids = t.got("message.send").map { it.s("messageId") }.distinct()
        assertEquals(1, ids.size)
        assertEquals(1, t.s.done.count { it.s("type") == "message.send" })
        assertTrue(sc.picture.value.chat.rows.filterIsInstance<ChatRow.Person>().count { it.text == "run the slow tests" } <= 1)
    }

    @Test fun `V-13 yes twice on purpose, a minute apart - two messages`() {
        val t = T()
        val sc = t.screen(Spokes)
        sc.box.type("yes"); sc.box.send()
        t.eventually("first") { t.s.done.count { it.s("type") == "message.send" } == 1 && t.w.server(t.key).outbox.messages.value.isEmpty() }
        t.w.clock.advanceBy(60_000)
        sc.box.type("yes"); sc.box.send()
        try { t.eventually("second", 6) { t.s.done.count { it.s("type") == "message.send" } == 2 } }
        catch (e: AssertionError) { throw AssertionError("box=" + sc.picture.value.box.sendPress + " text=" + sc.picture.value.box.text + " outbox=" + t.w.server(t.key).outbox.messages.value + " live=" + t.setup.view.live) }
        assertEquals(2, t.got("message.send").map { it.s("messageId") }.distinct().size)
    }

    @Test fun `A-36 a model change made at the keyboard shows in the header within seconds`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("header") { sc.picture.value.header.model != null }
        t.change(Choirbook) { s -> s["model"] = jobj("id" to jstr("haiku"), "label" to jstr("Haiku 5.5")) }
        t.eventually("new model") { sc.picture.value.header.model == "Haiku 5.5" }
    }
}
