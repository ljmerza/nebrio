package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.runBlocking
import nebrio.model.connection.Address
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.connection.ServerRecord
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Gate
import nebrio.testing.Impostor
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.newIdentity
import okhttp3.Request
import mockwebserver3.MockResponse
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.Proxy

class SecurityTest : Base() {

    private fun Impostor.sawNothing() {
        assertTrue("the impostor was reached", connections.get() > 0)
        eventually("impostor done") { seen.size == connections.get() }
        for (s in seen) {
            assertEquals("no client certificate is offered to a stranger", 0, s.clientCertificates)
            assertEquals("nothing is sent after the handshake", 0, s.bytesAfterHandshake)
        }
    }

    @Test fun `C-14 CS-1 CS-2 CS-3 the old address now another machine - nothing sent after its certificate, the other way used`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g1 = s.gate(); val g2 = s.gate()
        s.reportedAddresses = listOf(g1.address, g2.address)
        val key = w.pair(s, listOf(g1.address))
        eventually("connected on the first") { w.view(key).live }
        assertEquals(g1.address, (w.reach(key) as Reachability.Connected).address)
        w.clock.advanceBy(61_000)
        eventually("still connected") { w.view(key).live }
        val impostor = Impostor(newIdentity("attic-box")).closing()
        g1.targetPort = impostor.address.port
        g1.dropAll()
        // Nothing here says in which order the addresses are tried, only where that ends and what the stranger got to see.
        eventually("connected on the other") { (w.reach(key) as? Reachability.Connected)?.address == g2.address }
        impostor.sawNothing()
        val tried = w.connections.log.entries.value.map { it.what }.filterIsInstance<What.Tried>()
        assertTrue(tried.any { it.port == g1.address.port && it.result == TryResult.OtherCertificate })
    }

    @Test fun `C-14 with no other way the server shows as a different machine`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        val impostor = Impostor().closing()
        g.targetPort = impostor.address.port
        g.dropAll()
        eventually { (w.reach(key) as? Reachability.Reconnecting)?.failures == 1 }
        w.until("offline", 31_000, 1_000) { w.reach(key) is Reachability.Offline }
        assertEquals(OfflineReason.OTHER_IDENTITY, (w.reach(key) as Reachability.Offline).reason)
        impostor.sawNothing()
    }

    @Test fun `CS-1 a certificate from an authority is no better than any other`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val ca = HeldCertificate.Builder().certificateAuthority(0).commonName("Trusted Root").build()
        val leaf = HeldCertificate.Builder().commonName("attic-box").addSubjectAlternativeName("127.0.0.1").signedBy(ca).build()
        val impostor = Impostor(leaf, listOf(leaf.certificate, ca.certificate)).closing()
        val g = Gate(impostor.address.port).closing()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Failed }
        assertEquals(nebrio.model.connection.OfflineReason.OTHER_IDENTITY, ((w.connections.pairing.attempt.value!!.stage as PairingAttempt.Stage.Failed).failure as PairingFailure.NotReached).reason)
        impostor.sawNothing()
    }

    @Test fun `CS-12 the pairing code never reaches a machine that couldn't prove itself`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val impostor = Impostor().closing()
        val bad = Gate(impostor.address.port).closing()
        val good = s.gate()
        val key = w.pair(s, listOf(bad.address, good.address))
        impostor.sawNothing()
        assertTrue(w.connections.views.value.any { it.record.key == key })
    }

    @Test fun `CS-1 the pinned certificate outside its dates is refused`() {
        val w = World().start().closing()
        val soon = w.clock.now() + 5L * 86_400_000
        val s = FakeServer(now = w.clock::now, identity = newIdentity("attic-box", notAfter = soon)).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        w.clock.advanceTo(soon + 86_400_000)
        try { eventually("refused") { (w.reach(key) as? Reachability.Reconnecting)?.failures == 1 } }
        catch (e: AssertionError) { throw AssertionError("${w.reach(key)} / ${w.connections.log.entries.value.take(6)}", e) }
        val n = s.seen.size
        val tried = w.connections.log.entries.value.map { it.what }.filterIsInstance<What.Tried>().first()
        assertEquals(TryResult.SecureConnectionFailed, tried.result)
        never("a request to the expired server", 200) { s.seen.size > n }
    }

    @Test fun `CS-4 whoever answers with a redirect isn't Nebrio, and nobody goes where it points`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        val elsewhere = s.gate()
        s.helloOverride = { MockResponse(code = 302, headers = okhttp3.Headers.headersOf("Location", "https://${elsewhere.address.host}:${elsewhere.address.port}/v1/hello")) }
        s.lives.last().close(4130)
        eventually { (w.reach(key) as? Reachability.Reconnecting)?.failures == 1 }
        val tried = w.connections.log.entries.value.map { it.what }.filterIsInstance<What.Tried>().first()
        assertEquals(TryResult.NotNebrio, tried.result)
        assertEquals(0, elsewhere.accepted.get())
    }

    @Test fun `CS-4 no proxy, no cache, no redirects, and plain http is refused before connecting`() {
        val g = Gate(1).closing()
        val c = Tls.client({ listOf(ServerRecord.Pin("a".repeat(64), null, Long.MAX_VALUE)) }, { null }, VirtualClock(), okhttp3.Dns.SYSTEM)
        assertEquals(Proxy.NO_PROXY, c.http.proxy)
        assertNull(c.http.cache)
        assertFalse(c.http.followRedirects)
        assertFalse(c.http.followSslRedirects)
        assertTrue(ServerHttp.url(Address("127.0.0.1", 6327), "/v1/hello").isHttps)
        val r = runCatching { c.http.newCall(Request.Builder().url("http://127.0.0.1:${g.port}/v1/hello").build()).execute() }
        assertTrue(r.isFailure)
        assertEquals(0, g.accepted.get())
        c.close()
    }

    @Test fun `CS-3 the device certificate is offered only on a handshake that matched the pin`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        val rec = w.view(key).record
        val cred = runBlocking { DeviceCredential(certificateFromDer(rec.certificate!!.der), w.keys.existing(w.app.keyAlias)!!.privateKey) }
        val impostor = Impostor().closing()
        val c = Tls.client({ rec.pins }, { cred }, w.clock, PrivateOnlyDns(LoopbackResolverForTests))
        val r = runCatching { c.http.newCall(Request.Builder().url(ServerHttp.url(impostor.address, "/v1/hello")).build()).execute() }
        assertTrue(r.isFailure)
        assertEquals(0, c.keys.offered)
        impostor.sawNothing()
        // On the right server it is offered.
        val ok = c.http.newCall(Request.Builder().url(ServerHttp.url(g.address, "/v1/hello")).build()).execute()
        ok.close()
        assertEquals(1, c.keys.offered)
        assertEquals(s.devices.single().certificatePin, s.seen.last().clientCertificate)
        c.close()
    }

    @Test fun `a name with several addresses is reached though the first is dead, and the certificate is still compared`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val pins = listOf(ServerRecord.Pin(s.fingerprint, null, Long.MAX_VALUE))
        // Nobody listens on this port at the second loopback address.
        val twice = okhttp3.Dns { listOf("127.0.0.2", "127.0.0.1").map(java.net.InetAddress::getByName) }
        val hello = Request.Builder().url(ServerHttp.url(Address("attic-box.test", s.port), "/v1/hello")).build()
        val c = Tls.client({ pins }, { null }, w.clock, twice)
        c.http.newCall(hello).execute().use { assertEquals(200, it.code) }
        c.close()
        val other = Tls.client({ listOf(ServerRecord.Pin("a".repeat(64), null, Long.MAX_VALUE)) }, { null }, w.clock, twice)
        assertTrue(runCatching { other.http.newCall(hello).execute() }.isFailure)
        other.close()
        assertEquals("nothing was asked over the refused one", 1, s.seen.size)
    }

    @Test fun `the route a connection took is told`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        assertEquals(Route.Direct, (w.reach(key) as Reachability.Connected).route)
    }
}

private object LoopbackResolverForTests : NameResolver {
    override fun lookup(host: String) = listOf(java.net.InetAddress.getByName("127.0.0.1"))
}
