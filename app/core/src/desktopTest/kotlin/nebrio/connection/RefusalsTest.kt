package nebrio.connection

import kotlinx.coroutines.runBlocking
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Reachability
import nebrio.model.sending.OutboxMessage
import nebrio.model.wire.LookUpSession
import nebrio.sending.AttachResult
import nebrio.sending.RequestIds
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every refusal the app can meet (PROTOCOL.md §2.2, §1.3, §2.4, §5), each with what the person is told. */
class RefusalsTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    private fun World.failure(): PairingFailure? {
        eventually("pairing finished") { connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Failed || it is PairingAttempt.Stage.Paired } }
        return (connections.pairing.attempt.value!!.stage as? PairingAttempt.Stage.Failed)?.failure
    }

    @Test fun `every refusal of the code - versions, too many, none showing, spent, wrong, broke, unknown`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        val cases = listOf(
            (426 to Fixtures.obj("http.refusal~version")) to PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.Server),
            (429 to Fixtures.obj("http.refusal")) to PairingFailure.TooManyCodes(7),
            (409 to FakeServer.cause("no_code_showing")) to PairingFailure.NoCodeShowing,
            (410 to Fixtures.obj("http.refusal~code-spent")) to PairingFailure.CodeSpent,
            (403 to FakeServer.cause("code_wrong")) to PairingFailure.CodeWrong,
        )
        for ((refusal, expected) in cases) {
            s.pairRefusals.add(refusal)
            w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
            assertEquals("${refusal.second.s("cause")}", expected, w.failure())
        }
        s.pairRefusals.add(500 to FakeServer.cause("server_broke", "A fault in the server stopped this.", "now"))
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        val broke = w.failure() as PairingFailure.ServerSaid
        assertTrue(broke.canRetrySameLink)
        assertEquals("A fault in the server stopped this.", broke.says)
        s.pairRefusals.add(400 to Fixtures.obj("http.refusal~unknown-cause"))
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertTrue(w.failure() is PairingFailure.ServerSaid)
        // None of them saved anything, and the code still works.
        assertTrue(w.connections.views.value.isEmpty() && s.devices.isEmpty())
        w.pair(s, listOf(g.address))
    }

    @Test fun `CS-8 renewal refused too often - a note, retried later, never removed`() {
        val t = Setup()
        t.s.certificateRefusals.add(429 to FakeServer.cause("wait_first", retry = "later"))
        t.live.close(4220)
        t.eventually("too often") { t.conn.note.value == ConnectionNote.CertificateWaits && (t.reach as? Reachability.Reconnecting)?.failures == 1 }
        assertNull(t.view.record.unpairedAt)
        t.w.clock.advanceTo((t.reach as Reachability.Reconnecting).nextTryAt)
        t.reconnected(1)
    }

    @Test fun `CS-8 renewal answered device_unknown ends the pairing`() {
        val t = Setup()
        t.s.certificateRefusals.add(401 to Fixtures.obj("http.refusal~device-unknown"))
        t.live.close(4220)
        t.eventually("unpaired") { t.reach == Reachability.Unpaired }
    }

    @Test fun `a request answered device_unknown ends the pairing, other refusals are just answers`() = runBlocking {
        val t = Setup()
        t.s.policy = { FakeServer.Policy.Refuse(FakeServer.cause("forbidden")) }
        val o = t.w.server(t.key).request(LookUpSession(RequestIds.next(), choirbook))
        assertEquals(Refusal.Cause.Forbidden, (o as Outcome.Refused).refusal.cause)
        assertTrue(t.view.live)
        t.s.policy = { FakeServer.Policy.Refuse(Fixtures.obj("http.refusal~device-unknown")) }
        t.w.server(t.key).request(LookUpSession(RequestIds.next(), choirbook))
        t.eventually("unpaired") { t.reach == Reachability.Unpaired }
    }

    @Test fun `upload refusals - too large stays with the message, too often waits and goes on`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        t.w.localFiles.put("a", ByteArray(5000) { 1 })
        t.w.localFiles.put("b", ByteArray(5000) { 2 })
        t.s.uploadRefusals.add(413 to Fixtures.obj("http.refusal~too-large"))
        val a = (runBlocking { box.attach("a", "a.bin", "application/octet-stream") } as AttachResult.Added).id
        t.eventually("refused") { box.uploads.value.single { it.id == a }.refusal != null }
        assertEquals(Refusal.Cause.TooLarge, box.uploads.value.single { it.id == a }.refusal!!.cause)
        runBlocking { box.send(choirbook, "with a", uploads = listOf(a)) }
        t.eventually("message refused") { (box.messages.value.single().state as? OutboxMessage.State.Refused)?.refusal?.cause == Refusal.Cause.TooLarge }
        assertTrue(t.s.done.none { it.s("type") == "message.send" })
        runBlocking { box.discard(box.messages.value.single().messageId) }
        // Too often: waits what the server says, then goes on.
        t.s.uploadRefusals.add(429 to FakeServer.cause("wait_first", retry = "later").also { it.members["retryAfterSeconds"] = nebrio.testing.jnum(20) })
        // The twenty seconds the server asks for wait on the clock before it moves. Counted,
        // since something else may wait for the same moment.
        val waitAt = t.w.clock.now() + 20_000
        val others = t.w.clock.waitingAt(waitAt)
        val b = (runBlocking { box.attach("b", "b.bin", "application/octet-stream") } as AttachResult.Added).id
        t.eventually("waiting") { t.s.seen.count { it.method == "PUT" } >= 1 }
        t.eventually("the wait begins") { t.w.clock.waitingAt(waitAt) > others }
        t.w.clock.advanceBy(20_000)
        t.eventually("uploaded") { box.uploads.value.single { it.id == b }.done != null }
    }

    @Test fun `a file the server has less of than was thought is asked about again and goes on, never refused`() {
        val t = Setup()
        val box = t.w.server(t.key).outbox
        t.w.localFiles.put("c", ByteArray(5000) { 3 })
        t.s.uploadRefusals.add(409 to FakeServer.cause("invalid").also { it.members["field"] = nebrio.testing.jstr("content-range") })
        val c = (runBlocking { box.attach("c", "c.bin", "application/octet-stream") } as AttachResult.Added).id
        t.w.until("uploaded", 60_000) { box.uploads.value.single { it.id == c }.done != null }
        assertNull(box.uploads.value.single { it.id == c }.refusal)
    }
}
