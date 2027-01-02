package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import nebrio.model.chat.ConversationRef
import nebrio.model.common.MessageId
import nebrio.model.common.Outcome
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.wire.RenameSession
import nebrio.platform.InMemoryLocalFiles
import nebrio.sending.Outbox
import nebrio.sending.RequestIds
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Inline
import nebrio.testing.LiveWatch
import nebrio.testing.StubLink
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Nobody ever sees a server as live that can't take a request, or has one refused while they do; the same
 * for everything else published in two steps. Each check runs on [Inline], at the very moment a value is published, so a
 * bad order shows every time (no load, no luck).
 */
class OrderTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val scope = CoroutineScope(SupervisorJob() + Inline)

    init { AutoCloseable { scope.cancel() }.closing() }

    private fun watch(w: World, key: ServerKey) = LiveWatch(w.server(key).connection, w.connections.views).closing()

    /** A world paired with a server that holds its snapshot until the test sends it. */
    private fun pairedNotYetLive(): Triple<World, FakeServer, ServerKey> {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate(); s.reportedAddresses = listOf(g.address)
        s.autoSnapshot = false
        val key = w.pair(s, listOf(g.address))
        return Triple(w, s, key)
    }

    @Test fun `connected is published only once its request channel is set (view, reachability, the hub's list)`() {
        val (w, s, key) = pairedNotYetLive()
        val watch = watch(w, key)
        s.awaitLive().sendSnapshot()
        eventually("live") { w.view(key).live }
        eventually("the watch, a listener of its own, saw it go live") { watch.wentLive >= 1 }
        watch.assertKept()
        scope.cancel()
    }

    @Test fun `a press at the moment the screen first shows connected goes out and is answered, never NotKnown`() {
        val (w, s, key) = pairedNotYetLive()
        val conn = w.server(key).connection
        val outcomes = CopyOnWriteArrayList<Outcome<*>>()
        var pressed = false
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            conn.view.collect { v ->
                // The screen draws "connected" and the person presses at once.
                if (v.live && !pressed) { pressed = true; scope.launch { outcomes += conn.requests.send(RenameSession(RequestIds.next(), choirbook, "Winter tariffs 2")) } }
            }
        }
        s.awaitLive().sendSnapshot()
        eventually("answered") { outcomes.isNotEmpty() }
        assertTrue("answered: ${outcomes.single()}", outcomes.single() is Outcome.Succeeded)
        assertEquals(1, s.requests.count { it.s("type") == "session.rename" })
        scope.cancel()
    }

    @Test fun `not connected is published before the channel goes - close codes, a drop, silence`() {
        val ends: List<Pair<String, (Setup) -> Unit>> = listOf(
            "4210" to { t -> t.live.close(4210) }, "4110" to { t -> t.live.close(4110) }, "4130" to { t -> t.live.close(4130) },
            "4310" to { t -> t.live.close(4310) }, "1011" to { t -> t.live.close(1011) }, "4330" to { t -> t.s.removeDevice(t.s.devices.single().deviceId) },
            "drop" to { t -> t.live.drop() },
            "silence" to { t -> t.s.answerTicks = false; t.g.frozen = true; t.w.clock.advanceBy(91_000) },
        )
        for ((what, end) in ends) {
            val t = Setup()
            val watch = watch(t.w, t.key)
            end(t)
            t.eventually("down after $what") { !t.view.live }
            t.eventually("channel gone after $what") { t.conn.live.value == null }
            assertTrue("$what: the watch saw it go down", watch.wentDown >= 1)
            watch.assertKept()
        }
        scope.cancel()
    }

    @Test fun `C-12 moving to the direct way - shown live throughout, and always on a channel that takes requests`() {
        val w = World(network = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Mobile, vpn = false))).start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val direct = s.gate(); val vpn = s.gate()
        s.reportedAddresses = listOf(direct.address)
        val key = w.pair(s, listOf(direct.address), paired = vpn.address)
        eventually("connected by the paired address") { w.view(key).live }
        val watch = watch(w, key)
        w.network.set(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        eventually("direct") { (w.reach(key) as? Reachability.Connected)?.route == Route.Direct && w.server(key).connection.live.value?.route == Route.Direct }
        eventually("old closed") { !s.lives.first().open }
        assertEquals("never shown down on the way", 0, watch.wentDown)
        watch.assertKept()
        scope.cancel()
    }

    @Test fun `stopping and forgetting - never shown live without a channel`() {
        val t = Setup()
        val watch = watch(t.w, t.key)
        val conn = t.conn
        runBlocking { t.w.connections.forget(t.key) }
        assertTrue(!conn.view.value.live)
        watch.assertKept()
        val t2 = Setup()
        val watch2 = watch(t2.w, t2.key)
        val conn2 = t2.conn
        runBlocking { t2.w.connections.close() }
        assertTrue("an ended connection isn't shown live", !conn2.view.value.live)
        watch2.assertKept()
        scope.cancel()
    }

    @Test fun `pairing again - the server never leaves the list, and Paired comes when the list has it`() {
        val t = Setup()
        val missing = CopyOnWriteArrayList<String>()
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            t.w.connections.views.collect { vs -> if (vs.none { it.record.key == t.key }) missing += "left the list" }
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            t.w.connections.pairing.attempt.collect { a ->
                val st = a?.stage
                if (st is PairingAttempt.Stage.Paired) {
                    if (t.w.connections.views.value.none { it.record.key == st.server }) missing += "Paired before the list had it"
                    if (t.w.connections.server(st.server) == null) missing += "Paired before the server could be found"
                }
            }
        }
        t.s.code = FakeServer.newCode(); t.s.codeShowing = true
        t.w.connections.pairing.offer(t.s.link(listOf(t.g.address)), PairingLink.From.Pasted)
        eventually("paired again") { t.w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        eventually("back on the line") { t.view.live }
        assertTrue(missing.distinct().joinToString(), missing.isEmpty())
        scope.cancel()
    }

    @Test fun `a chat's copy is never shown live while its server isn't`() {
        val t = Setup()
        val copy = t.w.server(t.key).chats.follow(ConversationRef(choirbook, null))
        eventually("fetched") { copy.value.live }
        val wrong = CopyOnWriteArrayList<String>()
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            t.conn.view.collect { v -> if (!v.live && copy.value.live) wrong += "server down, chat live" }
        }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            copy.collect { c -> if (c.live && !t.conn.view.value.live) wrong += "chat live, server down" }
        }
        t.live.close(4110)
        eventually("down") { !t.view.live }
        t.w.clock.advanceBy(3_000)
        t.reconnected(1)
        eventually("chat live again") { copy.value.live }
        assertTrue(wrong.distinct().joinToString(), wrong.isEmpty())
        scope.cancel()
    }

    @Test fun `words handed back leave the outbox only once they are among the returned words`() {
        val clock = VirtualClock()
        val link = StubLink(clock)
        val box = Outbox(ServerKey("s-order"), InMemoryFileStore(), InMemoryLocalFiles(), clock, link, CoroutineScope(SupervisorJob() + kotlinx.coroutines.Dispatchers.Default).also { s -> AutoCloseable { s.cancel() }.closing() })
        link.policy = { FakeServer.Policy.Answer }
        link.ok = { req -> nebrio.testing.jobj("delivered" to nebrio.testing.jstr("kept"), "sessionId" to req.members["sessionId"], "missing" to nebrio.testing.jarr()) }
        link.connect()
        val m = runBlocking { box.send(choirbook, "use the staging database instead") }
        eventually("kept") { box.messages.value.single().state == nebrio.model.sending.OutboxMessage.State.KeptByServer }
        val lost = CopyOnWriteArrayList<String>()
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            box.messages.collect { ms -> if (ms.none { it.messageId == m.messageId } && box.returned.value.none { it.messageId == m.messageId }) lost += "words in neither" }
        }
        runBlocking { box.returnedByServer(choirbook, m.messageId, m.text, emptyList(), "The session ended; the message is back in the box.") }
        eventually("returned") { box.returned.value.any { it.messageId == m.messageId } && box.messages.value.isEmpty() }
        assertTrue(lost.distinct().joinToString(), lost.isEmpty())
        assertEquals(MessageId(m.messageId.value), box.returned.value.single().messageId)
        scope.cancel()
    }
}
