package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import nebrio.model.common.DeviceId
import nebrio.model.common.ServerId
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.Route
import nebrio.model.connection.ServerRecord
import nebrio.testing.waitReal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class RoutesTest {
    private val t = Timings()
    private fun rec(direct: List<Address>, paired: Address? = null) = ServerRecord(
        key = ServerKey("s-1"), serverId = ServerId("srv-7f3a91"), pairedName = "attic-box", lastName = null, machine = nebrio.model.connection.MachineKind.Linux,
        pins = listOf(ServerRecord.Pin("a".repeat(64), null, Long.MAX_VALUE)), directAddresses = direct, pairedAddress = paired,
        deviceId = DeviceId("d-lantern"), certificate = ServerRecord.DeviceCertificate(ByteArray(3), Long.MAX_VALUE, Long.MAX_VALUE), pairedAt = 0, ordinal = 1, unpairedAt = null, disconnectedAt = null)

    private val home = Address("172.20.4.8", 6327)
    private val vpn = Address("100.88.14.6", 6327)
    private val wifi = NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("172.20.4.0/24"))

    @Test fun `CS-9 only reported addresses and the paired address, never a public one`() {
        val r = rec(listOf(home, Address("8.8.8.8", 6327)), vpn)
        val c = Routes.candidates(r, wifi, t)
        assertEquals(listOf(home), c.filter { it.route == Route.Direct }.map { it.address })
        assertEquals(vpn, c.single { it.route == Route.PairedAddress }.address)
        assertEquals(t.directMillis, c.first { it.route == Route.Direct }.timeoutMillis)
        assertEquals(t.pairedMillis, c.first { it.route == Route.PairedAddress }.timeoutMillis)
    }

    @Test fun `a computer that shares its own connection with the phone is tried, though it is the router there`() {
        val sharing = Address("10.42.0.1", 6327)
        assertEquals(listOf(sharing), Routes.direct(rec(listOf(home, sharing)), NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("10.42.0.77/24"))))
    }

    @Test fun `the direct addresses go first, all at once, and the paired one joins a moment later`() {
        val other = Address("172.20.4.9", 6327)
        val c = Routes.candidates(rec(listOf(home, other), vpn), wifi, t)
        assertEquals(listOf(Turn.AtOnce, Turn.AtOnce), c.filter { it.route == Route.Direct }.map { it.turn })
        assertEquals(Turn.SoonAfter, c.single { it.route == Route.PairedAddress }.turn)
        assertEquals(1_000, t.pairedAfterMillis)
    }

    @Test fun `a private address is tried only from a network of its own range, or through a VPN`() {
        val elsewhere = NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("10.0.0.0/24"))
        assertEquals(listOf(Route.PairedAddress), Routes.candidates(rec(listOf(home), vpn), elsewhere, t).map { it.route })
        assertTrue(Routes.direct(rec(listOf(home)), elsewhere).isEmpty())
        // Another part of the same range may be the next room of the same house.
        assertEquals(listOf(home), Routes.direct(rec(listOf(home)), wifi.copy(ownSubnets = listOf("172.19.7.0/24"))))
        assertEquals(listOf(home), Routes.direct(rec(listOf(home)), elsewhere.copy(vpn = true)))
        assertTrue(Addresses.sameRange("172.20.4.4", listOf("172.16.0.0/16")))
        // Nebrio on the very computer the app runs on is in reach from everywhere.
        for (self in listOf("127.0.0.1", "::1")) assertEquals(listOf(Address(self, 6327)), Routes.direct(rec(listOf(Address(self, 6327))), elsewhere))
        assertFalse(Addresses.sameRange("172.20.4.4", listOf("192.168.0.0/16", "10.0.0.0/8")))
    }

    @Test fun `on mobile data without a VPN only the paired address is tried, with one the direct ones too`() {
        val mobile = NetworkState(NetworkSeen.Kind.Mobile)
        assertEquals(listOf(Route.PairedAddress), Routes.candidates(rec(listOf(home), vpn), mobile, t).map { it.route })
        assertEquals(setOf(Route.Direct, Route.PairedAddress), Routes.candidates(rec(listOf(home), vpn), mobile.copy(vpn = true), t).map { it.route }.toSet())
        assertTrue(Routes.candidates(rec(listOf(home), vpn), NetworkState(NetworkSeen.Kind.None), t).isEmpty())
    }

    @Test fun `a shaky way is kept for when nothing else answers`() {
        val other = Address("172.20.4.9", 6327)
        val c = Routes.candidates(rec(listOf(home, other), vpn), wifi, t, shaky = { it == home })
        assertEquals(mapOf(home to Turn.LastResort, other to Turn.AtOnce, vpn to Turn.SoonAfter), c.associate { it.address to it.turn })
    }

    @Test fun `three connections in a row that broke within two minutes make a way shaky, on that network only`() {
        fun three(ways: ShakyWays, at: Long = 0) = repeat(3) { ways.broke(home, 119_999, at + it) }
        val twice = ShakyWays(t).apply { on(1); broke(home, 5_000, 0); broke(home, 5_000, 1) }
        assertFalse(twice.shaky(home, 2))
        twice.broke(home, 120_000, 2); twice.broke(home, 5_000, 3); twice.broke(home, 5_000, 4)
        assertFalse("one that held in between begins the count anew", twice.shaky(home, 5))
        val w = ShakyWays(t).apply { on(1) }; three(w)
        assertTrue(w.shaky(home, 10)); assertFalse(w.shaky(vpn, 10))
        // The same network again changes nothing; another one starts clean.
        w.on(1); assertTrue(w.shaky(home, 10))
        w.on(2); assertFalse(w.shaky(home, 10))
        // One that lasts ten minutes takes the mark away, nine don't.
        three(w); w.broke(home, 540_000, 20); assertTrue(w.shaky(home, 20))
        w.broke(home, 600_000, 30); assertFalse(w.shaky(home, 30))
        // And so does an hour, counted from the mark.
        three(w, 100); assertTrue(w.shaky(home, 102 + 3_599_999)); assertFalse(w.shaky(home, 102 + 3_600_000))
    }

    @Test fun `the phone's own hotspot clients are tried on the server's port`() {
        val c = Routes.candidates(rec(listOf(home)), wifi.copy(phoneIsHotspot = true, hotspotClients = listOf("192.168.43.52", "9.9.9.9")), t)
        assertTrue(c.any { it.address == Address("192.168.43.52", 6327) })
        assertTrue(c.none { it.address.host == "9.9.9.9" })
    }

    @Test fun `the race starts the paired way after its moment, and the first win cancels the others`() = runBlocking {
        val clock = VirtualClock(1_000)
        val a = Candidate(Route.Direct, home, Turn.AtOnce, 4000)
        val b = Candidate(Route.PairedAddress, vpn, Turn.SoonAfter, 8000)
        val last = Candidate(Route.Direct, Address("172.20.4.9", 1), Turn.LastResort, 4000)
        val started = java.util.concurrent.CopyOnWriteArrayList<Address>()
        val r = CoroutineScope(Dispatchers.Default).async {
            Routes.race(listOf(last, b, a), clock, 1_000) { c ->
                started += c.address
                if (c == a) { clock.delayUntil(Long.MAX_VALUE); Probe.Lose(OfflineReason.NO_ANSWER) } else Probe.Win("b")
            }
        }
        assertTrue(waitReal(2000) { started.size == 1 && clock.pendingWaits() >= 2 })
        assertEquals(listOf(home), started.toList())
        clock.advanceBy(999)
        assertEquals(listOf(home), started.toList())
        clock.advanceBy(1)
        val res = r.await()
        assertEquals("b", (res as RaceResult.Won).value)
        assertEquals(b, res.candidate)
        assertEquals("what is kept for the last was never asked", listOf(home, vpn), started.toList())
    }

    @Test fun `a turn comes at once when everything before it has failed`() = runBlocking {
        val clock = VirtualClock(1_000)
        val a = Candidate(Route.Direct, home, Turn.AtOnce, 4000)
        val b = Candidate(Route.PairedAddress, vpn, Turn.SoonAfter, 8000)
        val last = Candidate(Route.Direct, Address("172.20.4.9", 1), Turn.LastResort, 4000)
        val started = java.util.concurrent.CopyOnWriteArrayList<Candidate>()
        // The clock never moves: no turn may wait for it here.
        val res = Routes.race(listOf(last, b, a), clock, 1_000) { c -> started += c; if (c == last) Probe.Win("last") else Probe.Lose(OfflineReason.NO_ANSWER) }
        assertEquals(last, (res as RaceResult.Won).candidate)
        assertEquals(listOf(a, b, last), started.toList())
    }

    @Test fun `all failing reports the most specific reason per way`() = runBlocking {
        val clock = VirtualClock(1_000)
        val c1 = Candidate(Route.Direct, home, Turn.AtOnce, 4000)
        val c2 = Candidate(Route.Direct, Address("172.20.4.9", 1), Turn.AtOnce, 4000)
        val c3 = Candidate(Route.PairedAddress, vpn, Turn.SoonAfter, 8000)
        val res = Routes.race(listOf(c1, c2, c3), clock, 250) { c ->
            when (c) { c1 -> Probe.Lose(OfflineReason.NO_ANSWER); c2 -> Probe.Lose(OfflineReason.OTHER_IDENTITY); else -> Probe.Lose(OfflineReason.NOT_RUNNING) }
        } as RaceResult.AllFailed
        assertEquals(OfflineReason.OTHER_IDENTITY, res.perRoute[Route.Direct])
        assertEquals(OfflineReason.NOT_RUNNING, res.perRoute[Route.PairedAddress])
    }

    @Test fun `addresses parse, normalise and judge ranges`() {
        assertEquals(Address("fd7a:115c:a1e0::3", 6327), Addresses.parse("[fd7a:115c:a1e0::3]:6327"))
        assertEquals(Address("box.tail4e2.ts.net", 6327), Addresses.parse("Box.Tail4e2.ts.net:6327"))
        assertNull(Addresses.parse("172.20.4.8"))
        assertNull(Addresses.parse("172.20.4.8:0"))
        assertNull(Addresses.parse("bad host:1"))
        assertTrue(Addresses.isPublicLiteral("8.8.8.8"))
        for (p in listOf("10.200.7.31", "172.31.255.254", "192.168.214.2", "100.127.0.9", "169.254.88.3", "127.4.0.1", "fd6b:41::7", "fe80::9:2"))
            assertFalse(p, Addresses.isPublicLiteral(p))
        assertTrue(Addresses.isPublicLiteral("172.33.1.8"))
        assertFalse(Addresses.isPublicLiteral("attic-box.local"))
        assertTrue(Addresses.inSubnets("172.20.4.8", listOf("172.20.4.0/24")))
        assertFalse(Addresses.inSubnets("172.20.5.8", listOf("172.20.4.0/24")))
        assertEquals("[fd00::1]:5", Addresses.format(Address("fd00::1", 5)))
    }

    @Test fun `CS-9 a name that resolves to a public address is not used`() {
        val dns = PrivateOnlyDns({ h -> if (h == "pub.test") listOf(InetAddress.getByName("8.8.8.8")) else listOf(InetAddress.getByName("9.9.9.9"), InetAddress.getByName("172.20.4.8")) })
        assertEquals(listOf(InetAddress.getByName("172.20.4.8")), dns.lookup("home.test"))
        try { dns.lookup("pub.test"); throw AssertionError() } catch (_: NoUsableAddressException) { }
    }
}
