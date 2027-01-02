package nebrio.connection

import nebrio.platform.*
import nebrio.model.chat.ConversationRef
import nebrio.model.common.SessionId
import nebrio.model.connection.EndReason
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.connection.What
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.n
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RouteSwitchTest : Base() {
    private val choirbook = ConversationRef(SessionId("6b1f0e2a-choirbook"), null)

    @Test fun `C-12 on the VPN then Wi-Fi - moves to the direct way with no jump, the chat catching up by cursor`() {
        val w = World(network = nebrio.platform.InMemoryNetwork(NetworkState(NetworkSeen.Kind.Mobile, vpn = false))).start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val direct = s.gate(); val vpn = s.gate()
        s.reportedAddresses = listOf(direct.address)
        val key = w.pair(s, listOf(direct.address), paired = vpn.address)
        eventually("connected by the paired address") { w.view(key).live }
        assertEquals(Route.PairedAddress, (w.reach(key) as Reachability.Connected).route)
        // A chat open on the phone.
        val copy = w.server(key).chats.follow(choirbook)
        eventually("chat fetched") { copy.value.live && copy.value.entries.isNotEmpty() }
        val cursor = copy.value.cursor!!
        val seen = record(w.server(key).connection.reachability)
        // A catch-up answer for the follow on the new connection.
        s.answerOk = { req -> if (req.s("type") == "chat.follow") Fixtures.obj("chat.follow.answer~catch-up").o("ok").also { it["epoch"] = nebrio.testing.jstr("ep-5"); it["revision"] = jnum(2); it["removed"] = nebrio.testing.jarr(nebrio.testing.jstr("ln-18")) } else s.defaultOk(req) }
        w.network.set(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        eventually("direct") { (w.reach(key) as? Reachability.Connected)?.route == Route.Direct }
        assertEquals(direct.address, (w.reach(key) as Reachability.Connected).address)
        // No jump: never "reconnecting" on the way, the picture never gone.
        assertTrue(seen.none { it is Reachability.Reconnecting || it is Reachability.Offline })
        assertNotNull(w.view(key).picture)
        assertTrue(w.connections.log.entries.value.any { (it.what as? What.Ended)?.why == EndReason.SwitchedRoute })
        // The chat follows again on the new connection with the cursor it held, and gets only what changed.
        val newLive = s.lives.last()
        eventually("follow on the new connection") { newLive.requestsOf("chat.follow").isNotEmpty() }
        val follow = newLive.requestsOf("chat.follow").single()
        assertEquals(cursor.revision, follow.o("cursor").n("revision"))
        assertEquals(cursor.epoch, follow.o("cursor").s("epoch"))
        eventually("caught up") { copy.value.cursor?.revision == 2L }
        assertTrue(copy.value.entries.any { it.id.value == "ln-97" })
        assertTrue(copy.value.entries.none { it.id.value == "ln-18" })
        // Old connection closed.
        eventually { !s.lives.first().open }
    }

    @Test fun `chat updates apply in revision order, appends extend, a gap follows again`() {
        val t = Setup()
        val copy = t.w.server(t.key).chats.follow(choirbook)
        eventually("fetched") { copy.value.cursor != null }
        val rev = copy.value.cursor!!.revision
        val reply = copy.value.entries.first { it.id.value == "ln-17" } as nebrio.model.chat.ChatEntry.Reply
        t.live.event("chat_update") { u ->
            u["epoch"] = nebrio.testing.jstr("ep-5"); u["revision"] = jnum(rev + 1)
            u["upserts"] = nebrio.testing.jarr(); u["removed"] = nebrio.testing.jarr()
            u.a("appends").items.forEach { x -> val a = x as nebrio.model.wire.JsonObject; a["from"] = jnum(reply.markdown.length.toLong()); a["id"] = nebrio.testing.jstr("ln-17") }
        }
        eventually("appended") { (copy.value.entries.first { it.id.value == "ln-17" } as nebrio.model.chat.ChatEntry.Reply).markdown.endsWith("Then I'll rerun the tests.") }
        assertEquals(rev + 1, copy.value.cursor!!.revision)
        val follows = t.live.requestsOf("chat.follow").size
        t.live.event("chat_update") { u -> u["epoch"] = nebrio.testing.jstr("ep-5"); u["revision"] = jnum(rev + 5); u["appends"] = nebrio.testing.jarr() }
        eventually("followed again") { t.live.requestsOf("chat.follow").size == follows + 1 }
        assertEquals(rev + 1, t.live.requestsOf("chat.follow").last().o("cursor").n("revision"))
    }

    @Test fun `an older page joins by order without showing anything twice`() {
        val t = Setup()
        val copy = t.w.server(t.key).chats.follow(choirbook)
        eventually("fetched") { copy.value.cursor != null }
        val before = copy.value.entries.size
        val o = kotlinx.coroutines.runBlocking { t.w.server(t.key).chats.olderPage(choirbook) }
        assertTrue(o is nebrio.model.common.Outcome.Succeeded)
        val ids = copy.value.entries.map { it.id }
        assertEquals(ids.size, ids.toSet().size)
        assertTrue(copy.value.entries.size >= before)
        assertEquals(copy.value.entries.sortedBy { it.order }, copy.value.entries)
        t.w.server(t.key).chats.unfollow(choirbook)
        eventually { t.live.requestsOf("chat.unfollow").isNotEmpty() && !copy.value.live }
    }

    @Test fun `a chat copy kept from before is shown at once and followed from its cursor after a restart`() {
        val t = Setup()
        val first = t.w.server(t.key).chats.follow(choirbook)
        eventually("fetched") { first.value.cursor != null && first.value.entries.isNotEmpty() }
        val saved = first.value
        val w2 = t.w.restart().closing()
        eventually("back on the line") { w2.connections.server(t.key)?.view?.value?.live == true }
        val lives = t.s.lives.size
        val copy = w2.server(t.key).chats.follow(choirbook, saved)
        // Shown at once, before anything is answered, and not marked live.
        assertEquals(saved.entries, copy.value.entries)
        val newLive = t.s.lives[lives - 1]
        eventually("followed") { newLive.requestsOf("chat.follow").isNotEmpty() }
        val follow = newLive.requestsOf("chat.follow").single()
        assertEquals(saved.cursor!!.revision, follow.o("cursor").n("revision"))
        assertEquals(saved.cursor!!.epoch, follow.o("cursor").s("epoch"))
        eventually("live again") { copy.value.live }
    }
}
