package nebrio.connection

import nebrio.model.common.DeviceId
import nebrio.model.common.ServerId
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.connection.ServerRecord
import nebrio.platform.InMemoryNetwork
import nebrio.platform.NetworkState
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The direct way is tried when the phone is itself the hotspot, without knowing who is on it. */
class HotspotTest : Base() {
    private val t = Timings()
    private fun rec(direct: List<Address>, paired: Address? = null) = ServerRecord(
        key = ServerKey("s-1"), serverId = ServerId("srv-7f3a91"), pairedName = "attic-box", lastName = null, machine = nebrio.model.connection.MachineKind.Linux,
        pins = listOf(ServerRecord.Pin("a".repeat(64), null, Long.MAX_VALUE)), directAddresses = direct, pairedAddress = paired,
        deviceId = DeviceId("d-lantern"), certificate = ServerRecord.DeviceCertificate(ByteArray(3), Long.MAX_VALUE, Long.MAX_VALUE), pairedAt = 0, ordinal = 1, unpairedAt = null, disconnectedAt = null)

    private val onHotspot = Address("192.168.43.208", 6327)
    private val vpn = Address("100.88.14.6", 6327)

    @Test fun `on mobile data the phone that is the hotspot tries the server's own addresses, with no client count`() {
        val hotspot = NetworkState(NetworkSeen.Kind.Mobile, phoneIsHotspot = true)
        val c = Routes.candidates(rec(listOf(onHotspot, Address("8.8.8.8", 6327)), vpn), hotspot, t)
        assertEquals(listOf(onHotspot), c.filter { it.route == Route.Direct }.map { it.address })
        assertEquals(vpn, c.single { it.route == Route.PairedAddress }.address)
        // Clients it does know of are tried too, on the server's port; still never a public address.
        val told = Routes.candidates(rec(listOf(onHotspot)), hotspot.copy(hotspotClients = listOf("192.168.43.131", "9.9.9.9")), t)
        assertEquals(setOf(onHotspot, Address("192.168.43.131", 6327)), told.filter { it.route == Route.Direct }.map { it.address }.toSet())
        // Not the hotspot: mobile data alone still tries only the paired address.
        assertEquals(listOf(Route.PairedAddress), Routes.candidates(rec(listOf(onHotspot), vpn), hotspot.copy(phoneIsHotspot = false), t).map { it.route })
    }

    @Test fun `the paired address is silent and the computer hangs on the phone's hotspot - the way there is the direct one`() {
        val w = World(network = InMemoryNetwork(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))).start().closing()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        val g = s.gate().closing()
        val dead = s.gate().closing().also { it.refuse() }
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address), paired = dead.address)
        assertEquals(Route.Direct, (w.reach(key) as Reachability.Connected).route)
        // The phone becomes a hotspot on mobile data, the computer joins it; who is on it isn't known.
        w.network.set(NetworkState(NetworkSeen.Kind.Mobile, phoneIsHotspot = true, generation = 1))
        s.openLives().forEach { it.drop() }
        nebrio.testing.eventually("dropped") { !w.connected(key) }
        w.until("connected directly over the hotspot", 300_000) { w.connected(key) && (w.reach(key) as? Reachability.Connected)?.route == Route.Direct }
        assertTrue((w.reach(key) as Reachability.Connected).address == g.address)
    }
}
