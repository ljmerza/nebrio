package nebrio.sending

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import nebrio.platform.InMemoryFileStore
import nebrio.platform.VirtualClock
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.testing.FakeServer
import nebrio.testing.GatedFileStore
import nebrio.testing.Inline
import nebrio.testing.StubLink
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.concurrent.thread

/**
 * A session's sending job that is on its way out must not swallow a wake-up. The bad order is made to happen
 * every time: the job's last write is held at a gate (holding the outbox's lock) while the connection comes back, and the
 * outbox runs on [Inline], so the wake-up's coroutine runs inside the unlock, before the job has ended.
 */
class OutboxWakeTest {
    private val key = ServerKey("s-wake")
    private val a = SessionId("6b1f0e2a-choirbook")
    private val scope = CoroutineScope(SupervisorJob() + Inline)
    @After fun tearDown() { scope.cancel() }

    @Test fun `a connection back while the session's job is ending still sends the waiting message`() {
        val clock = VirtualClock()
        val files = GatedFileStore(InMemoryFileStore())
        val link = StubLink(clock)
        val outbox = Outbox(key, files, InMemoryLocalFiles(), clock, link, scope)
        link.connect()
        link.policy = { FakeServer.Policy.DropBeforeDoing }
        // Hold the write that marks the message "not known" (the job's last step before it ends for want of a connection).
        files.gate { _, bytes -> String(bytes).contains("\"not_known\"") }
        val sender = thread { runBlocking { outbox.send(a, "use the staging database instead") } }
        files.awaitHeld()
        // The connection is back while the job is still on its way out: the wake-up must not be lost.
        link.policy = { FakeServer.Policy.Answer }
        link.connect()
        files.release()
        sender.join(10_000)
        eventually("sent on the connection that came back", seconds = 5) { outbox.messages.value.isEmpty() }
        val sent = link.sent()
        assertEquals(2, sent.size)
        assertEquals("the same requestId", sent[0].s("requestId"), sent[1].s("requestId"))
        assertEquals(1, link.done.size)
    }
}
