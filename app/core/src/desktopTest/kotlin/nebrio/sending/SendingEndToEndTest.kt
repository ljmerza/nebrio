package nebrio.sending

import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import nebrio.model.common.Outcome
import nebrio.model.common.SessionId
import nebrio.model.sending.OutboxMessage
import nebrio.model.wire.AnswerAsk
import nebrio.model.wire.ChangeSetting
import nebrio.model.wire.LookUpSession
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.eventually
import nebrio.testing.jarr
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SendingEndToEndTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    @Test fun `V-21 V-22 connection lost at each point of a message - nothing lost, nothing sent as new twice`() {
        val points = listOf<FakeServer.Policy>(FakeServer.Policy.DropBeforeDoing, FakeServer.Policy.DropAfterDoing, FakeServer.Policy.Hold)
        for (p in points) {
            val t = Setup()
            val box = t.w.server(t.key).outbox
            var first = true
            t.s.policy = { r -> if (r.s("type") == "message.send" && first) { first = false; p } else FakeServer.Policy.Answer }
            val m = runBlocking { box.send(choirbook, "use the staging database instead") }
            if (p == FakeServer.Policy.Hold) {
                eventually("sent") { t.s.requests.any { it.s("messageId") == m.messageId.value } }
                t.s.lives.last().drop()
            }
            t.eventually("delivered after $p") { box.messages.value.isEmpty() }
            val frames = t.s.requests.filter { it.s("messageId") == m.messageId.value }
            assertTrue("$p: sent again", frames.size >= 2)
            assertEquals("$p: same requestId", 1, frames.map { it.s("requestId") }.distinct().size)
            assertEquals("$p: done once", 1, t.s.done.count { it.s("messageId") == m.messageId.value })
            t.w.close(); t.s.close()
        }
    }

    @Test fun `sent while away - waits, then goes in order on reconnecting`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        val ms = runBlocking { listOf("one", "two", "three").map { box.send(choirbook, it) } }
        assertTrue(box.messages.value.all { it.state == OutboxMessage.State.Waiting })
        t.g.reopen()
        t.w.connections.retryNow()
        t.eventually("all sent") { box.messages.value.isEmpty() }
        assertEquals(ms.map { it.messageId.value }, t.s.done.filter { it.s("type") == "message.send" }.map { it.s("messageId") })
    }

    @Test fun `requests - a read is asked again, an answer to an ask is never repeated, a dropped one is not known`() = runBlocking {
        val t = Setup()
        val server = t.w.server(t.key)
        // A dropped connection before the answer: not known.
        t.s.policy = { FakeServer.Policy.DropAfterDoing }
        val o = server.request(ChangeSetting(RequestIds.next(), "continue_after_signin", true))
        assertEquals(Outcome.NotKnown(Outcome.NotKnown.Why.NothingAnswered), o)
        t.reconnected(1)
        // An answer to an ask is sent once, even with sendUntilKnown.
        t.s.policy = { r -> if (r.s("type") == "ask.answer") FakeServer.Policy.DropAfterDoing else FakeServer.Policy.Answer }
        val ask = Fixtures.obj("ask.answer.request")
        val req = nebrio.model.wire.Interpreter.readRequest(nebrio.model.wire.Json.write(ask)).let { (it as nebrio.model.wire.Decoded.Ok).value as AnswerAsk }.copy(requestId = RequestIds.next())
        val r = server.requests.sendUntilKnown(req)
        assertTrue(r is Outcome.NotKnown)
        assertEquals(1, t.s.requests.count { it.s("requestId") == req.requestId.value })
        t.reconnectedAfterGap(2)
        // A read whose connection dropped is asked again on the next connection with the same requestId.
        t.s.policy = { r -> if (r.s("type") == "session.lookup" && t.s.requests.count { it.s("type") == "session.lookup" } == 1) FakeServer.Policy.DropBeforeDoing else FakeServer.Policy.Answer }
        val look = LookUpSession(RequestIds.next(), choirbook)
        val asking = async(kotlinx.coroutines.Dispatchers.Default) { server.requests.sendUntilKnown(look) }
        t.reconnectedAfterGap(3)
        val lr = asking.await()
        assertTrue("$lr", lr is Outcome.Succeeded)
        assertEquals(2, t.s.requests.count { it.s("requestId") == look.requestId.value })
        // Not connected: nothing sent, not known.
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        val n = t.s.requests.size
        assertTrue(server.request(LookUpSession(RequestIds.next(), choirbook)) is Outcome.NotKnown)
        assertEquals(n, t.s.requests.size)
    }

    @Test fun `what never left is given up after an answer's time, not kept for days to change something then`() {
        val t = Setup(); t.g.refuse(); t.g.dropAll(); eventually { !t.view.live }
        val r = runBlocking {
            val d = async(kotlinx.coroutines.Dispatchers.Default) { t.w.server(t.key).requests.trySendUntilKnown(ChangeSetting(RequestIds.next(), "continue_after_signin", true)) }
            eventually("waits") { t.w.clock.waitingAt(t.w.clock.now() + RequestPolicies.DeadlineMillis) > 0 }
            t.w.clock.advanceBy(RequestPolicies.DeadlineMillis); d.await()
        }
        assertEquals(Sent.NotSent, r)
    }

    @Test fun `what is repeated by itself is what is done twice as once - never an answer, a press or a stop`() {
        for (t in listOf("message.send", "session.awaited.count", "session.go_on", "settings.change")) assertEquals(t, WhenLost.RepeatSameId, RequestPolicies.whenLost(t))
        for (t in listOf("session.awaited", "session.rules", "session.tool_calls")) assertEquals(t, WhenLost.Reread, RequestPolicies.whenLost(t))
        for (t in listOf("ask.answer", "ask.allow_many", "menu.choose")) assertEquals(t, WhenLost.ShowAgain, RequestPolicies.whenLost(t))
        for (t in listOf("session.stop", "session.tool_call.stop", "refused.let_through")) assertEquals(t, WhenLost.SayNotKnown, RequestPolicies.whenLost(t))
    }

    @Test fun `a deadline passing says took too long`() {
        val t = Setup()
        t.s.policy = { FakeServer.Policy.Hold }
        val deadline = t.w.clock.now() + nebrio.sending.RequestPolicies.deadlineMillis("session.lookup")
        val others = t.w.clock.waitingAt(deadline)
        val r = runBlocking {
            val d = async(kotlinx.coroutines.Dispatchers.Default) { t.w.server(t.key).request(LookUpSession(RequestIds.next(), choirbook)) }
            eventually { t.s.requests.any { it.s("type") == "session.lookup" } }
            // The clock moves only once the request waits for it: moved before, the wait would run from the later moment.
            // Counted, since something else may wait for the same moment.
            eventually("the deadline waits") { t.w.clock.waitingAt(deadline) > others }
            t.w.clock.advanceTo(deadline)
            d.await()
        }
        assertEquals(Outcome.NotKnown(Outcome.NotKnown.Why.TookTooLong), r)
    }

    @Test fun `an upload cut half way resumes where the server got to, and the message waits for it`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        val bytes = ByteArray(300_000) { (it * 31).toByte() }
        t.w.localFiles.put("photo", bytes)
        t.s.uploadKeepOnly = 100_000
        val id = (runBlocking { box.attach("photo", "IMG_2041.jpg", "image/jpeg") } as AttachResult.Added).id
        runBlocking { box.send(choirbook, "look at this", uploads = listOf(id)) }
        t.eventually("uploaded and sent") { box.messages.value.isEmpty() }
        assertArrayEquals(bytes, t.s.uploads[id.value]!!.toByteArray())
        val puts = t.s.seen.filter { it.method == "PUT" && it.path == "/v1/uploads/${id.value}" }
        assertTrue(puts.size >= 2)
        assertEquals("bytes 100000-299999/300000", puts.last().headers["content-range"])
        assertTrue(t.s.seen.any { it.method == "HEAD" && it.path == "/v1/uploads/${id.value}" })
        val send = t.s.done.single { it.s("type") == "message.send" }
        assertTrue(nebrio.model.wire.Json.write(send).contains(id.value))
    }

    @Test fun `a message the server returns goes back to its box`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        t.s.answerOk = { r -> if (r.s("type") == "message.send") nebrio.testing.jobj("delivered" to jstr("kept"), "sessionId" to r.members["sessionId"], "missing" to jarr()) else t.s.defaultOk(r) }
        val m = runBlocking { box.send(choirbook, "use the staging database instead") }
        eventually { box.messages.value.singleOrNull()?.state == OutboxMessage.State.KeptByServer }
        t.live.event("message_returned") { it["messageId"] = jstr(m.messageId.value) }
        eventually { box.returned.value.any { it.messageId == m.messageId } && box.messages.value.isEmpty() }
    }

    @Test fun `a kept message that left the queue and is in the chat is done`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        t.s.answerOk = { r ->
            when (r.s("type")) {
                "message.send" -> nebrio.testing.jobj("delivered" to jstr("kept"), "sessionId" to r.members["sessionId"], "missing" to jarr())
                "chat.page" -> Fixtures.obj("chat.page.answer").members["ok"] as nebrio.model.wire.JsonObject
                else -> t.s.defaultOk(r)
            }
        }
        val m = runBlocking { box.send(choirbook, "hello") }
        eventually { box.messages.value.singleOrNull()?.state == OutboxMessage.State.KeptByServer }
        // The chat now holds it: the page's person entry carries its messageId.
        t.s.answerOk = { r ->
            if (r.s("type") == "chat.page") {
                val ok = Fixtures.obj("chat.page.answer").members["ok"] as nebrio.model.wire.JsonObject
                val person = (ok.members["entries"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }.first { it.s("kind") == "person" }
                person.members["messageId"] = jstr(m.messageId.value)
                ok
            } else t.s.defaultOk(r)
        }
        // A fresh snapshot without it in the queue.
        t.live.close(4120)
        eventually("done") { box.messages.value.isEmpty() && box.returned.value.isEmpty() }
    }
}
