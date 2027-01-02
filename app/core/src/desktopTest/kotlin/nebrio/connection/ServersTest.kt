package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.EndReason
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Route
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.model.connection.Reachability
import nebrio.model.wire.LookUpSession
import nebrio.sending.RequestIds
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.s
import nebrio.testing.a
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServersTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    @Test fun `CS-6 CS-62 two servers at once - one installation key, each its own connection, picture and outbox, one away doesn't touch the other`() {
        val t = Setup()
        val s2 = FakeServer(name = "vestry-mac", serverId = "srv-0a1b2c", now = t.w.clock::now).closing()
        val g2 = s2.gate(); s2.reportedAddresses = listOf(g2.address)
        val k2 = t.w.pairAndConnect(s2, listOf(g2.address))
        assertEquals(listOf("attic-box", "vestry-mac"), t.w.connections.views.value.map { it.record.pairedName })
        // One installation key serves both; each has its own certificate.
        assertEquals(1, t.w.keys.made)
        assertTrue(!t.view.record.certificate!!.der.contentEquals(t.w.view(k2).record.certificate!!.der))
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        assertTrue(t.w.view(k2).live)
        runBlocking { t.w.server(k2).outbox.send(choirbook, "to the vestry") }
        eventually { t.w.server(k2).outbox.messages.value.isEmpty() }
        assertEquals(1, s2.done.count { it.s("type") == "message.send" })
        assertTrue(t.s.done.none { it.s("type") == "message.send" })
        // CS-62: only the live one may be offered for an answer, a switch or a new session.
        assertFalse(t.w.connections.canAct(t.key))
        assertTrue(t.w.connections.canAct(k2))
    }

    @Test fun `C-24 the picture is kept while away, marked old, and across a restart`() {
        val t = Setup()
        val sessions = t.view.picture!!.sessions.keys
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        assertEquals(sessions, t.view.picture!!.sessions.keys)
        val w2 = t.w.restart().closing()
        val v = w2.view(t.key)
        assertNotNull("picture kept on disk", v.picture)
        assertFalse(v.live)
        assertEquals(sessions, v.picture!!.sessions.keys)
        t.g.reopen()
        w2.connections.retryNow()
        eventually { w2.view(t.key).live }
    }

    @Test fun `on a full disk a server is paired and connected all the same, and kept once there is room`() {
        val files = InMemoryFileStore()
        val w = World(files = files).closing()
        val srv = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = srv.gate(); srv.reportedAddresses = listOf(g.address)
        w.start()
        files.full = true
        val key = w.pairAndConnect(srv, listOf(g.address))
        files.full = false
        w.connections.appOpened()
        eventually("written") { ServerStore.FILE in files.list() }
        val again = w.restart().closing()
        eventually("back on the line") { again.view(key).live }
    }

    @Test fun `forgotten on a full disk, the key stays as long as the list on the disk still has a server for it`() {
        val t = Setup()
        (t.w.files as InMemoryFileStore).full = true
        runBlocking { t.w.connections.forget(t.key) }
        assertTrue(t.w.connections.views.value.isEmpty())
        never("the key taken before the list is written", 300) { !t.w.keys.has(t.w.app.keyAlias) }
        (t.w.files as InMemoryFileStore).full = false
        t.w.connections.appOpened()
        eventually("written, and then the key goes") { !t.w.keys.has(t.w.app.keyAlias) }
    }

    @Test fun `C-23 CS-61 forgetting a reachable server tells it, and a request for it afterwards is dropped`() {
        val t = Setup()
        val r = runBlocking { t.w.connections.forget(t.key) }
        assertEquals(ForgetResult.ToldServer, r)
        assertTrue(t.s.requests.any { it.s("type") == "server.forget_me" })
        assertTrue(t.w.connections.views.value.isEmpty())
        assertFalse("the last pairing gone, the key goes too", t.w.keys.has(t.w.app.keyAlias))
        assertTrue(t.w.connections.log.entries.value.none { it.server == t.key })
        assertTrue(t.w.files.list().none { it.contains(t.key.value) })
        // An old notification's Allow: the key is no longer in the list, nothing is sent anywhere.
        val n = t.s.requests.size
        assertNull(runBlocking { t.w.connections.request(t.key, LookUpSession(RequestIds.next(), choirbook)) })
        assertFalse(t.w.connections.canAct(t.key))
        never("anything sent", 200) { t.s.requests.size > n }
        // Nothing of it comes back after a restart.
        val w2 = t.w.restart().closing()
        assertTrue(w2.connections.views.value.isEmpty())
    }

    /** Forgets [t]'s server while it holds `server.forget_me` unanswered and closes the live connection with [code]. */
    @OptIn(DelicateCoroutinesApi::class)
    private fun forgetClosedWith(t: Setup, code: Int): ForgetResult? {
        t.s.policy = { if (it.s("type") == "server.forget_me") FakeServer.Policy.Hold else FakeServer.Policy.Answer }
        val live = t.live
        val result = kotlinx.coroutines.GlobalScope.async { t.w.connections.forget(t.key) }
        t.eventually("forget_me sent") { t.s.requests.any { it.s("type") == "server.forget_me" } }
        live.close(code)
        return runBlocking { kotlinx.coroutines.withTimeout(15_000) { result.await() } }
    }

    @Test fun `forgetting - closed with 4330 before the answer is read counts as told`() {
        val t = Setup()
        assertEquals(ForgetResult.ToldServer, forgetClosedWith(t, 4330))
        assertTrue(t.w.connections.views.value.isEmpty())
        assertTrue("nothing kept to tell it later", t.w.connections.forgottenServers.value.isEmpty())
        assertFalse(t.w.keys.has(t.w.app.keyAlias))
    }

    @Test fun `forgetting - any other close before the answer is read still says the server lists this device`() {
        val t = Setup()
        assertEquals(ForgetResult.ServerStillListsThisDevice, forgetClosedWith(t, 4110))
        assertTrue(t.w.connections.views.value.isEmpty())
        assertEquals(1, t.w.connections.forgottenServers.value.size)
        assertTrue(t.w.keys.has(t.w.app.keyAlias))
    }

    @Test fun `forgetting a server that can't be reached keeps only what's needed to tell it later, then tells it`() {
        val t = Setup()
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        val r = runBlocking { t.w.connections.forget(t.key) }
        assertEquals(ForgetResult.ServerStillListsThisDevice, r)
        assertTrue(t.w.connections.views.value.isEmpty())
        assertEquals(1, t.w.connections.forgottenServers.value.size)
        assertTrue("the key stays while a server must still be told", t.w.keys.has(t.w.app.keyAlias))
        // Back on the network: told, and then nothing is kept.
        t.g.reopen()
        t.w.network.set(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        eventually("told") { t.s.requests.any { it.s("type") == "server.forget_me" } }
        eventually("dropped") { t.w.connections.forgottenServers.value.isEmpty() }
        eventually { !t.w.keys.has(t.w.app.keyAlias) }
        assertTrue(t.w.connections.views.value.isEmpty())
    }

    @Test fun `a forgotten server that never answers is dropped after 30 days`() {
        val t = Setup()
        t.g.refuse(); t.g.dropAll()
        eventually { !t.view.live }
        runBlocking { t.w.connections.forget(t.key) }
        t.w.clock.advanceBy(31L * 86_400_000)
        t.w.connections.appOpened()
        eventually { t.w.connections.forgottenServers.value.isEmpty() && !t.w.keys.has(t.w.app.keyAlias) }
        val w2 = t.w.restart().closing()
        assertTrue(w2.connections.forgottenServers.value.isEmpty())
    }

    @Test fun `pairing again after being removed starts clean`() {
        val t = Setup()
        runBlocking { t.w.server(t.key).outbox.send(choirbook, "x") }
        eventually { t.w.server(t.key).outbox.messages.value.isEmpty() }
        t.s.removeDevice(t.s.devices.single().deviceId)
        eventually { t.reach == Reachability.Unpaired }
        t.s.code = FakeServer.newCode(); t.s.codeShowing = true
        val k = t.w.pair(t.s, listOf(t.g.address))
        assertEquals(t.key, k)
        eventually { t.w.view(k).live }
        assertNull(t.w.view(k).record.unpairedAt)
    }

    @Test fun `C-47 CS-55 CS-56 the connection log - fixed words, hosts and ports, no secrets, pins, codes or paths, and only the latest kept`() {
        val t = Setup()
        t.live.close(4110)
        eventually { t.reach is Reachability.Reconnecting }
        t.w.clock.advanceBy(3_000); t.reconnected(1)
        val text = t.w.connections.log.copy("1.0.0")
        assertTrue(text, Regex("Copied .+ from Nebrio 1\\.0\\.0\n" + Regex.escape(ConnectionLog.Heading) + "\n").matchesAt(text, 0))
        assertTrue(text.contains("directly, 127.0.0.1:${t.g.address.port}: connected after "))
        assertTrue(text.contains(": Nebrio there closed it, close code 4110"))
        assertTrue(text, Regex("""\n\S+: connected from [-0-9]+ [:0-9]+ until now \(directly, 127\.0\.0\.1:\d+\)\n""").containsMatchIn(text))
        val dev = t.s.devices.single()
        for (secret in listOf(dev.key, dev.deviceId, t.s.fingerprint, dev.certificatePin!!, t.s.code, "/home/priya")) assertFalse(secret, text.contains(secret))
        // Kept across a restart; at most [ConnectionLog.Keep]; cleared on request.
        val w2 = t.w.restart().closing()
        assertTrue(w2.connections.log.entries.value.isNotEmpty())
        repeat(ConnectionLog.Keep + 10) { w2.connections.log.add(ServerKey("s-x"), "x", it.toLong(), nebrio.model.connection.What.CertificateRenewed) }
        assertEquals(ConnectionLog.Keep, w2.connections.log.entries.value.size)
        w2.connections.log.clear()
        assertTrue(w2.connections.log.entries.value.isEmpty())
        val w3 = w2.restart().closing()
        eventually { w3.connections.log.entries.value.all { it.server == t.key } }
    }

    @Test fun `every way a try or a connection ends has words of its own in the log`() {
        val log = ConnectionLog(InMemoryFileStore(), World().clock)
        val tries = TryResult.entries.map { log.line(What.Tried(Route.Direct, "172.26.9.7", 6327, it, 5, null)) }
        val ends = EndReason.entries.map { log.line(What.Ended(it, null, 5_000)) }
        for (lines in listOf(tries, ends)) {
            assertEquals(lines.size, lines.toSet().size)
            for (l in lines) assertFalse(l, Regex("[a-z][A-Z]").containsMatchIn(l))
        }
    }

    @Test fun `a damaged servers file is set aside and pairing again is asked for`() {
        val w = World()
        (w.files as InMemoryFileStore).plant("servers.json", "{\"format\":1,\"records\":[{\"oops\":".toByteArray())
        w.start().closing()
        assertTrue(w.connections.storeDamaged)
        assertTrue(w.connections.views.value.isEmpty())
        assertTrue(w.files.list().any { it.startsWith("servers.json.damaged") })
    }

    @Test fun `asleep from the platform - no tries until awake`() {
        val t = Setup()
        t.w.network.update { it.copy(asleep = true) }
        t.live.close(4130)
        val n = t.s.lives.size
        never("a try while asleep", 300) { t.s.lives.size > n }
        t.w.network.update { it.copy(asleep = false) }
        t.reconnected(n)
    }

    @Test fun `TS-32 CS-61 two servers with a session of the same id - a press goes to the server it was shown for, and to no other`() {
        val t = Setup()
        val s2 = FakeServer(name = "vestry-mac", serverId = "srv-0a1b2c", now = t.w.clock::now).closing()
        val g2 = s2.gate(); s2.reportedAddresses = listOf(g2.address)
        val k2 = t.w.pairAndConnect(s2, listOf(g2.address))
        assertTrue(choirbook in t.view.picture!!.sessions && choirbook in t.w.view(k2).picture!!.sessions)
        runBlocking { t.w.connections.request(k2, nebrio.model.wire.LookUpSession(nebrio.sending.RequestIds.next(), choirbook)) }
        assertEquals(1, s2.requests.count { it.s("type") == "session.lookup" })
        assertEquals(0, t.s.requests.count { it.s("type") == "session.lookup" })
        // One that doesn't answer is named, keeps its rows as last heard, and can't be asked.
        g2.refuse(); g2.dropAll()
        eventually("vestry-mac away") { !t.w.view(k2).live }
        val all = OverServers.of(t.w.connections.views.value) { v -> v.picture!!.sessions.keys.toList() }
        val away = all.parts.single { it.server == k2 }
        assertEquals(nebrio.model.device.ServerPart.Standing.NotAnswering, OverServers.standing(t.w.view(k2)))
        assertTrue(choirbook in away.rows)
        assertTrue(OverServers.says(all, t.w.connections.views.value, t.w.clock.now()).single { it.server == k2 }.says!!.startsWith("Can't reach vestry-mac."))
        assertFalse(t.w.connections.canAct(k2))
    }

    @Test fun `CS-7 the key is in the protected store alone - no file has it, nor the log`() {
        val t = Setup()
        val key = runBlocking { t.w.keys.existing(t.w.app.keyAlias) }!!.privateKey as java.security.interfaces.ECPrivateKey
        t.live.close(4130); t.reconnected(1)
        // The number that makes the key, in the ways one could write it down.
        val n = key.s.toByteArray().let { it.copyOfRange(maxOf(0, it.size - 32), it.size) }
        val ways = listOf(String(n, Charsets.ISO_8859_1), n.joinToString("") { "%02x".format(it) }, java.util.Base64.getEncoder().encodeToString(key.encoded))
        val files = t.w.files
        assertTrue(files.list().contains(ServerStore.FILE))
        for (f in files.list()) for (w in ways) assertFalse(f, String(files.read(f)!!, Charsets.ISO_8859_1).contains(w))
        for (w in ways) assertFalse(t.w.connections.log.copy("1.0.0").contains(w))
    }

    @Test fun `a server put back from an older copy ends the pairing where that copy is from before it, and renews the certificate where it is from after it`() {
        val t = Setup()
        // The copy is from before the certificate was renewed: the key is known, the certificate isn't the one it gave last.
        t.s.devices.single().certificatePin = "0".repeat(64)
        t.live.drop()
        t.reconnected(1)
        assertNull(t.view.record.unpairedAt)
        assertEquals(2, t.s.certificatesIssued.get())
        // The copy is from before the pairing.
        t.s.devices.clear()
        t.s.lives.last().drop()
        t.w.until("unpaired", 10_000) { t.reach == Reachability.Unpaired }
    }

    @Test fun `a device whose clock is hours wrong connects, and knows how far it is off`() {
        val t = Setup(serverAhead = -5 * 3_600_000L)
        assertTrue(t.view.live)
        assertTrue("${t.view.picture!!.clock}", kotlin.math.abs(t.view.picture!!.clock.millis + 5 * 3_600_000L) < 1_000)
    }

    @Test fun `a session the app can't read keeps its row as last known, marked old, through a restart, until it can be read again`() {
        val t = Setup()
        val before = t.view.picture!!.sessions[choirbook]!!
        t.s.snapshotEdit = { s -> s.a("sessions").items.forEach { x -> (x as nebrio.model.wire.JsonObject).let { if (it.s("id") == choirbook.value) it["state"] = nebrio.testing.jnum(7) } } }
        t.live.close(4130); t.reconnected(1)
        assertEquals(before, t.view.picture!!.sessions[choirbook])
        assertEquals(setOf(choirbook), t.view.picture!!.sessionsOld)
        val w2 = t.w.restart().closing()
        eventually("old after a restart") { w2.view(t.key).live && w2.view(t.key).picture!!.let { it.sessions[choirbook] == before && it.sessionsOld == setOf(choirbook) } }
        t.s.snapshotEdit = { }
        val n = t.s.lives.size
        t.s.lives.last().close(4130)
        w2.until("read again", 10_000) { t.s.lives.size > n && w2.view(t.key).live && w2.view(t.key).picture!!.sessionsOld.isEmpty() }
    }
}
