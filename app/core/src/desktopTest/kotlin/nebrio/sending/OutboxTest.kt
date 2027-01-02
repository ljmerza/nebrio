package nebrio.sending

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import nebrio.platform.InMemoryFileStore
import nebrio.platform.StoppedException
import nebrio.platform.VirtualClock
import nebrio.model.common.MessageId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.sending.OutboxMessage
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.StubLink
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.a
import nebrio.testing.o
import nebrio.testing.s
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OutboxTest {
    private val key = ServerKey("s-test")
    private val a = SessionId("6b1f0e2a-choirbook")
    private val b = SessionId("c91d4b77-ferry")
    private val scopes = ArrayList<CoroutineScope>()
    @After fun tearDown() { scopes.forEach { it.cancel() } }

    /** One app's outbox; [link] is the server, which outlives the app when passed to the next start. */
    private inner class Box(val files: InMemoryFileStore = InMemoryFileStore(), val clock: VirtualClock = VirtualClock(1_797_000_000_000), val link: StubLink = StubLink(clock)) {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default).also { scopes += it }
        val local = InMemoryLocalFiles()
        val outbox = Outbox(key, files, local, clock, link, scope)
        fun send(s: SessionId, text: String) = runBlocking { outbox.send(s, text) }
        fun texts(): List<String> = link.sent().map { it.s("text")!! }
    }

    @Test fun `V-21 messages go in order per session, each after the one before is answered`() {
        val x = Box()
        x.send(a, "one"); x.send(a, "two"); x.send(b, "other"); x.send(a, "three")
        never("anything sent while not connected", 200) { x.link.frames.isNotEmpty() }
        assertEquals(4, x.outbox.messages.value.size)
        assertTrue(x.outbox.messages.value.all { it.state == OutboxMessage.State.Waiting })
        x.link.policy = { FakeServer.Policy.Hold }
        x.link.connect()
        eventually { x.link.sent().size == 2 }
        // One per session in flight: "two" waits for "one"; the other session doesn't wait for this one.
        assertEquals(setOf("one", "other"), x.texts().toSet())
        never("two before one is answered", 200) { x.link.sent().size > 2 }
        x.link.policy = { FakeServer.Policy.Answer }
        x.link.release()
        eventually { x.outbox.messages.value.isEmpty() }
        assertEquals(listOf("one", "two", "three"), x.texts().filter { it != "other" })
    }

    @Test fun `written half a day ago or more, it goes only once the person says so, and what came after it waits too`() {
        val x = Box()
        x.send(a, "delete the old branch"); x.send(b, "other")
        x.clock.advanceBy(Outbox.GoesUnaskedMillis - 1000)
        x.send(a, "and tell me")
        x.clock.advanceBy(2000)
        x.link.connect()
        eventually { x.outbox.messages.value.count { it.state == OutboxMessage.State.Overslept } == 2 }
        never("words sent that nobody may expect any more", 200) { x.link.sent().isNotEmpty() }
        val old = x.outbox.messages.value.first { it.text == "delete the old branch" }
        // Asked once and for all: it is still asked after the app was closed.
        val y = Box(x.files, x.clock, x.link)
        assertEquals(OutboxMessage.State.Overslept, y.outbox.messages.value.first { it.messageId == old.messageId }.state)
        assertTrue(runBlocking { x.outbox.retry(old.messageId) })
        eventually { x.outbox.messages.value.map { it.text } == listOf("other") }
        assertEquals(listOf("delete the old branch", "and tell me"), x.texts())
        assertTrue(runBlocking { x.outbox.recall(x.outbox.messages.value.single().messageId) })
        never("words taken back", 100) { "other" in x.texts() }
    }

    @Test fun `a message set for an hour counts from that hour`() {
        val x = Box()
        val at = x.clock.now() + 2 * Outbox.GoesUnaskedMillis
        runBlocking { x.outbox.send(a, "morning", later = nebrio.model.sessions.Later.AtTime(at)) }
        x.clock.advanceBy(2 * Outbox.GoesUnaskedMillis + 1000)
        x.link.connect()
        eventually { x.texts() == listOf("morning") }
    }

    @Test fun `V-22 a message whose answer was lost is sent again with the same requestId and done once`() {
        for (p in listOf(FakeServer.Policy.DropBeforeDoing, FakeServer.Policy.DropAfterDoing)) {
            val x = Box()
            x.link.policy = { p }
            x.link.connect()
            x.send(a, "hello")
            eventually("not known ($p)") { x.outbox.messages.value.single().state == OutboxMessage.State.NotKnown }
            x.link.policy = { FakeServer.Policy.Answer }
            x.link.connect()
            eventually("delivered ($p)") { x.outbox.messages.value.isEmpty() }
            val sent = x.link.sent()
            assertEquals(2, sent.size)
            assertEquals(sent[0].s("requestId"), sent[1].s("requestId"))
            assertEquals(1, x.link.done.size)
        }
    }

    @Test fun `took too long - the same frame again after 30 s, never a second message`() {
        val x = Box()
        x.link.policy = { FakeServer.Policy.Hold }
        x.link.connect()
        x.send(a, "slow")
        eventually { x.link.sent().size == 1 && x.clock.pendingWaits() > 0 }
        x.clock.advanceBy(10_000)
        eventually { x.outbox.messages.value.single().state == OutboxMessage.State.NotKnown }
        x.link.release()   // the server did it after all
        x.clock.advanceBy(30_000)
        eventually { x.outbox.messages.value.isEmpty() }
        assertEquals(1, x.link.done.size)
        assertEquals(1, x.link.sent().map { it.s("requestId") }.distinct().size)
    }

    @Test fun `busy and server_broke are tried again after 5 s with the same requestId`() {
        val x = Box()
        var n = 0
        x.link.policy = { if (n++ == 0) FakeServer.Policy.Refuse(FakeServer.cause("busy", retry = "soon")) else FakeServer.Policy.Answer }
        x.link.connect()
        x.send(a, "hi")
        eventually { x.link.sent().size == 1 && x.clock.pendingWaits() > 0 }
        x.clock.advanceBy(5_000)
        eventually { x.outbox.messages.value.isEmpty() }
        assertEquals(1, x.link.sent().map { it.s("requestId") }.distinct().size)
        assertEquals(2, x.link.sent().size)
    }

    @Test fun `refusals each leave the message with what to do next`() {
        val x = Box()
        val moved = Fixtures.obj("message.send.answer~moved").o("refused")
        val words = Fixtures.obj("message.send.answer~terminal-words").o("refused")
        x.link.policy = { r -> when (r.s("text")) { "m" -> FakeServer.Policy.Refuse(moved); "w" -> FakeServer.Policy.Refuse(words); "g" -> FakeServer.Policy.Refuse(FakeServer.cause("gone")); else -> FakeServer.Policy.Answer } }
        x.link.connect()
        x.send(a, "m"); x.send(b, "w"); x.send(SessionId("e0a3f5c2-tariffs"), "g")
        eventually { x.outbox.messages.value.none { it.state == OutboxMessage.State.Waiting || it.state == OutboxMessage.State.Sending } }
        val byText = x.outbox.messages.value.associateBy { it.text }
        assertEquals(OutboxMessage.State.Moved(SessionId("c0dec0de-bookbus")), byText["m"]!!.state)
        assertEquals("check why the cover", (byText["w"]!!.state as OutboxMessage.State.TerminalHasWords).words)
        assertTrue(byText["g"]!!.state is OutboxMessage.State.SessionGone)
        // Moving it to the new conversation sends it there with a new requestId (its fields differ).
        x.link.policy = { FakeServer.Policy.Answer }
        val old = byText["m"]!!
        assertTrue(runBlocking { x.outbox.redirect(old.messageId, SessionId("c0dec0de-bookbus")) })
        eventually { x.outbox.messages.value.none { it.messageId == old.messageId } }
        val again = x.link.sent().last { it.s("messageId") == old.messageId.value }
        assertEquals("c0dec0de-bookbus", again.s("sessionId"))
        assertTrue(again.s("requestId") != old.requestId.value)
        // Replacing the terminal's words sends their digest.
        assertTrue(runBlocking { x.outbox.replaceTerminalWords(byText["w"]!!.messageId) })
        eventually { x.outbox.messages.value.none { it.text == "w" } }
        assertEquals(words.o("terminalWords").s("digest"), x.link.sent().last { it.s("text") == "w" }.o("terminalWords").s("digest"))
        // They were somebody's: now they lie by the box, and nobody has sent them.
        assertEquals(listOf("check why the cover"), x.outbox.returned.value.map { it.text })
        assertEquals(b, x.outbox.returned.value.single().sessionId)
        assertFalse("check why the cover" in x.texts())
    }

    @Test fun `a message the server keeps stays until it is in the chat, comes back, or is lost`() {
        val x = Box()
        x.link.ok = { r -> nebrio.testing.jobj("delivered" to nebrio.testing.jstr("kept"), "sessionId" to r.members["sessionId"], "missing" to nebrio.testing.jarr()) }
        x.link.connect()
        val m1 = x.send(a, "kept one").messageId
        val m2 = x.send(b, "kept two").messageId
        val m3 = x.send(SessionId("e0a3f5c2-tariffs"), "kept three").messageId
        x.link.queues = mapOf(a to setOf(m1), b to setOf(m2), SessionId("e0a3f5c2-tariffs") to setOf(m3))
        x.link.chat = null
        eventually { x.outbox.messages.value.size == 3 && x.outbox.messages.value.all { it.state == OutboxMessage.State.KeptByServer } }
        // In the chat now.
        runBlocking { x.outbox.seenInChat(m1) }
        eventually { x.outbox.messages.value.none { it.messageId == m1 } }
        // Came back.
        runBlocking { x.outbox.returnedByServer(b, m2, "kept two", emptyList(), "The terminal closed when its session was over.") }
        eventually { x.outbox.returned.value.any { it.messageId == m2 && it.why == ReturnedWords.Why.ReturnedByServer } }
        // Gone from the queue and not in the chat: lost by the server, back to the box with a note.
        x.link.queues = emptyMap(); x.link.chat = emptySet()
        x.outbox.queuesChanged(fresh = true)
        eventually { x.outbox.returned.value.any { it.messageId == m3 && it.why == ReturnedWords.Why.LostByServer } }
        assertTrue(x.outbox.messages.value.isEmpty())
        assertEquals(listOf(m2), runBlocking { x.outbox.takeReturned(b) }.map { it.messageId })
        assertTrue(runBlocking { x.outbox.takeReturned(b) }.isEmpty())
        // Never resent by itself.
        assertEquals(3, x.link.sent().size)
    }

    @Test fun `within a week the very same frame goes again, a day less than the server remembers it`() {
        assertEquals(7 * 24 * 60 * 60_000L, RequestPolicies.RepeatWindowMillis)
        val x = Box(); x.link.policy = { FakeServer.Policy.DropAfterDoing }; x.link.connect(); x.send(a, "late")
        eventually { x.outbox.messages.value.single().state == OutboxMessage.State.NotKnown }
        x.clock.advanceBy(RequestPolicies.RepeatWindowMillis - 1); x.link.policy = { FakeServer.Policy.Answer }; x.link.chat = null; x.link.connect(); eventually { x.outbox.messages.value.isEmpty() }
        assertEquals(1, x.link.sent().map { it.s("requestId") }.toSet().size); assertEquals(1, x.link.done.size)
    }

    @Test fun `a frame over the server's limit never goes again, and its words stay with the reason`() {
        val x = Box(); x.link.policy = { FakeServer.Policy.Hold }; val c = x.link.connect(); x.send(a, "far too long"); eventually { x.link.sent().size == 1 }
        x.link.requests.tooLargeOn(c); x.link.drop(); eventually { (x.outbox.messages.value.single().state as? OutboxMessage.State.Refused)?.refusal?.says == "This is more than one message can hold. Shorten it, or attach it as a file." }
        x.link.policy = { FakeServer.Policy.Answer }; x.link.connect(); never("again", 200) { x.link.sent().size > 1 }; assertEquals("far too long", x.outbox.messages.value.single().text)
    }

    @Test fun `not known for longer than the server remembers - looked for before it is sent again`() {
        for (where in listOf("chat", "queue", "nowhere")) {
            val x = Box()
            x.link.policy = { FakeServer.Policy.DropAfterDoing }
            x.link.connect()
            val m = x.send(a, "late")
            eventually { x.outbox.messages.value.single().state == OutboxMessage.State.NotKnown }
            x.clock.advanceBy(RequestPolicies.RepeatWindowMillis)
            x.link.policy = { FakeServer.Policy.Answer }
            when (where) {
                "chat" -> { x.link.chat = setOf(m.messageId) }
                "queue" -> { x.link.queues = mapOf(a to setOf(m.messageId)); x.link.chat = null }
                else -> { x.link.chat = emptySet() }
            }
            x.link.connect()
            when (where) {
                "chat" -> { eventually { x.outbox.messages.value.isEmpty() }; assertEquals(1, x.link.sent().size) }
                "queue" -> { eventually { x.outbox.messages.value.singleOrNull()?.state == OutboxMessage.State.KeptByServer }; assertEquals(1, x.link.sent().size) }
                else -> {
                    // It never arrived, and days have gone by: the person says whether it still should.
                    eventually { x.outbox.messages.value.singleOrNull()?.state == OutboxMessage.State.Overslept }
                    assertEquals(1, x.link.sent().size)
                    assertTrue(runBlocking { x.outbox.retry(m.messageId) })
                    eventually { x.outbox.messages.value.isEmpty() }
                    assertEquals(2, x.link.sent().size)
                    assertTrue(x.link.sent()[0].s("requestId") != x.link.sent()[1].s("requestId"))
                }
            }
        }
    }

    @Test fun `a message being sent when the app stopped is resent with its requestId at the next start`() {
        val x = Box()
        x.link.policy = { FakeServer.Policy.Hold }
        x.link.connect()
        x.send(a, "on its way")
        eventually { x.link.sent().size == 1 }
        val rid = x.link.sent().single().s("requestId")
        x.scope.cancel(); x.link.drop()
        x.link.policy = { FakeServer.Policy.Answer }
        val y = Box(x.files.survivor(), x.clock, x.link)
        assertEquals(OutboxMessage.State.NotKnown, y.outbox.messages.value.single().state)
        y.link.connect()
        eventually { y.outbox.messages.value.isEmpty() }
        assertEquals(listOf(rid, rid), y.link.sent().map { it.s("requestId") })
        assertEquals(1, y.link.done.size)
    }

    @Test fun `stopped between any two disk steps - the outbox is whole at the next start, nothing lost, nothing sent as new twice`() {
        // How many steps the whole sequence takes, unstopped.
        val total = run { val x = Box(); sequence(x, null); x.files.stepsTaken() }
        assertTrue(total > 10)
        for (n in 0..total) {
            val x = Box()
            val written = sequence(x, n)
            val disk = x.files.survivor()
            x.scope.cancel(); x.link.drop()
            x.link.policy = { FakeServer.Policy.Answer }
            val y = Box(disk, x.clock, x.link)
            assertFalse("damaged after a stop at step $n", y.outbox.damaged.value)
            // Everything send() returned for is there (or already carried out); nothing is there twice.
            val present = y.outbox.messages.value.map { it.text }
            assertEquals("duplicates at step $n", present.size, present.toSet().size)
            for (t in written) assertTrue("lost '$t' at step $n", t in present || x.link.done.any { it.s("text") == t })
            // Sending what is left: each message carried out once, every send of it with one requestId.
            y.link.connect()
            eventually("drained after a stop at step $n") { y.outbox.messages.value.isEmpty() }
            for ((mid, frames) in y.link.sent().groupBy { it.s("messageId") }) {
                assertEquals("one requestId for $mid at step $n", 1, frames.map { it.s("requestId") }.distinct().size)
            }
            val done = y.link.done.map { it.s("text") }
            assertEquals("done twice at step $n", done.size, done.toSet().size)
            for (t in written) assertTrue("never carried out '$t' at step $n", t in done)
        }
    }

    /** Sends three messages (one answered, one lost on the way, one waiting); stops the disk after [stopAt] steps. */
    private fun sequence(x: Box, stopAt: Long?): List<String> {
        if (stopAt != null) x.files.stopAfterSteps(stopAt)
        val written = ArrayList<String>()
        fun send(s: SessionId, t: String) { try { x.send(s, t); written += t } catch (_: StoppedException) { } }
        x.link.connect()
        send(a, "first")
        waitFor { x.files.stopped || x.outbox.messages.value.none { it.text == "first" } }
        x.link.policy = { FakeServer.Policy.DropAfterDoing }
        send(a, "second")
        waitFor { x.files.stopped || x.outbox.messages.value.any { it.text == "second" && it.state == OutboxMessage.State.NotKnown } }
        send(b, "third")
        try { runBlocking { x.outbox.edit(x.outbox.messages.value.firstOrNull { it.text == "third" }?.messageId ?: MessageId("none"), "third") } } catch (_: StoppedException) { }
        return written
    }

    private fun waitFor(cond: () -> Boolean) { eventually(seconds = 10) { cond() } }

    @Test fun `a damaged outbox file is set aside and says words may be missing`() {
        val files = InMemoryFileStore()
        files.plant(Outbox.fileOf(key), "{ not json".toByteArray())
        val x = Box(files)
        assertTrue(x.outbox.damaged.value)
        assertTrue(files.list().any { it.startsWith(Outbox.fileOf(key) + ".damaged") })
        x.send(a, "fresh")
        assertEquals(1, x.outbox.messages.value.size)
    }

    @Test fun `a reason for words that came back which this app can't read sets the file aside too`() {
        val files = InMemoryFileStore()
        files.plant(Outbox.fileOf(key), """{"format":1,"nextOrdinal":1,"messages":[],"uploads":[],"returned":[{"sessionId":"x","messageId":"m","text":"t","attachments":[],"why":"Smudged"}]}""".toByteArray())
        assertTrue(Box(files).outbox.damaged.value)
    }

    @Test fun `fields a newer version wrote are kept when the outbox file is rewritten`() {
        val x = Box()
        x.send(a, "kept for later")
        x.scope.cancel()
        // A newer version added fields to the file and to the message.
        val root = nebrio.model.wire.Json.parse(String(x.files.read(Outbox.fileOf(key))!!)) as nebrio.model.wire.JsonObject
        root.members["fromNewer"] = nebrio.testing.jstr("yes")
        (root.a("messages").items.single() as nebrio.model.wire.JsonObject).members["tone"] = nebrio.testing.jstr("warm")
        val files = x.files.survivor().also { it.plant(Outbox.fileOf(key), nebrio.model.wire.Json.write(root).toByteArray()) }
        val y = Box(files, x.clock, x.link)
        y.send(a, "and another")
        val after = nebrio.model.wire.Json.parse(String(files.read(Outbox.fileOf(key))!!)) as nebrio.model.wire.JsonObject
        assertEquals("yes", after.s("fromNewer"))
        val msgs = after.a("messages").items.map { it as nebrio.model.wire.JsonObject }
        assertEquals(2, msgs.size)
        assertEquals("warm", msgs.first { it.s("text") == "kept for later" }.s("tone"))
        assertEquals(null, msgs.first { it.s("text") == "and another" }.s("tone"))
    }

    @Test fun `attachments - empty, too large and unreadable are refused, a message waits for its upload`() {
        val x = Box()
        x.local.put("empty", ByteArray(0))
        x.local.put("big", ByteArray((Outbox.MaxUploadBytes + 1).toInt()))
        assertEquals(AttachResult.Empty, runBlocking { x.outbox.attach("empty", "e.txt", "text/plain") })
        assertTrue(runBlocking { x.outbox.attach("big", "b.bin", "application/octet-stream") } is AttachResult.PastLimit)
        assertEquals(AttachResult.Unreadable, runBlocking { x.outbox.attach("nothing", "n", "text/plain") })
        x.local.put("pic", ByteArray(1000) { it.toByte() })
        val id = (runBlocking { x.outbox.attach("pic", "IMG_2041.jpg", "image/jpeg") } as AttachResult.Added).id
        runBlocking { x.outbox.send(a, "see picture", uploads = listOf(id)) }
        never("sent before connected", 100) { x.link.frames.isNotEmpty() }
        x.link.connect()
        eventually { x.outbox.messages.value.isEmpty() }
        val att = x.link.sent().single().members["attachments"] as nebrio.model.wire.JsonArray
        assertEquals(id.value, (att.items.single() as nebrio.model.wire.JsonObject).s("uploadId"))
        eventually("once it is in the chat, nothing is kept for the file") { x.outbox.uploads.value.isEmpty() }
    }

    @Test fun `a file goes from the outbox with the last message that needs it, and one still in a box stays`() {
        val x = Box()
        x.local.put("pic", ByteArray(1000) { it.toByte() })
        fun attach() = (runBlocking { x.outbox.attach("pic", "IMG_2041.jpg", "image/jpeg") } as AttachResult.Added).id
        val gone = attach(); val waiting = attach(); val boxed = attach()
        val m = runBlocking { x.outbox.send(a, "not this one", uploads = listOf(gone)) }
        runBlocking { x.outbox.send(b, "still to go", uploads = listOf(waiting)) }
        assertTrue(runBlocking { x.outbox.discard(m.messageId) })
        assertEquals(setOf(waiting, boxed), x.outbox.uploads.value.map { it.id }.toSet())
    }
}
