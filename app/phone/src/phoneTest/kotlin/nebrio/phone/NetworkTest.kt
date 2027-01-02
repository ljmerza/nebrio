package nebrio.phone

import android.content.Intent
import android.net.ConnectivityManager
import android.os.Looper
import android.os.PowerManager
import nebrio.model.connection.NetworkSeen
import nebrio.phone.PhoneNetwork.Seen
import nebrio.phone.PhoneNetwork.Transport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/** The network as Android tells it, turned into the core's [nebrio.platform.NetworkState]. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class NetworkTest {
    private fun seen(t: Set<Transport>, connected: Boolean = true, hotspot: PhoneNetwork.Hotspot? = null, asleep: Boolean = false, saver: Boolean = false) =
        Seen(t, connected, listOf("192.168.1.40/24", "fe80::1/64"), hotspot, asleep, saver)

    @Test fun `gone, wifi, mobile, ethernet, another`() {
        assertEquals(NetworkSeen.Kind.None, PhoneNetwork.stateOf(seen(emptySet(), connected = false), 0).kind)
        val wifi = PhoneNetwork.stateOf(seen(setOf(Transport.Wifi)), 1)
        assertEquals(NetworkSeen.Kind.Wifi, wifi.kind)
        assertEquals(listOf("192.168.1.40/24", "fe80::1/64"), wifi.ownSubnets)
        assertEquals(1L, wifi.generation)
        assertEquals(NetworkSeen.Kind.Mobile, PhoneNetwork.stateOf(seen(setOf(Transport.Cellular)), 2).kind)
        assertEquals(NetworkSeen.Kind.Ethernet, PhoneNetwork.stateOf(seen(setOf(Transport.Ethernet)), 3).kind)
        assertEquals(NetworkSeen.Kind.Other, PhoneNetwork.stateOf(seen(setOf(Transport.Bluetooth)), 4).kind)
    }

    @Test fun `a VPN over what is under it`() {
        val v = PhoneNetwork.stateOf(seen(setOf(Transport.Vpn, Transport.Cellular)), 1)
        assertTrue(v.vpn); assertEquals(NetworkSeen.Kind.Mobile, v.kind)
        assertEquals(NetworkSeen.Kind.Other, PhoneNetwork.stateOf(seen(setOf(Transport.Vpn)), 1).kind)
        assertFalse(PhoneNetwork.stateOf(seen(setOf(Transport.Vpn), connected = false), 1).vpn)
    }

    @Test fun `the phone as a hotspot, with its clients where Android shows them, even with no way out`() {
        val h = PhoneNetwork.Hotspot(listOf("10.20.30.1/24"), listOf("10.20.30.7"))
        val s = PhoneNetwork.stateOf(seen(setOf(Transport.Cellular), hotspot = h), 1)
        assertTrue(s.phoneIsHotspot)
        assertEquals(listOf("10.20.30.7"), s.hotspotClients)
        assertTrue("10.20.30.1/24" in s.ownSubnets)
        val alone = PhoneNetwork.stateOf(seen(emptySet(), connected = false, hotspot = h), 1)
        assertEquals(NetworkSeen.Kind.Other, alone.kind)
        assertTrue(alone.phoneIsHotspot)
    }

    @Test fun `asleep and battery saver are said`() {
        val s = PhoneNetwork.stateOf(seen(setOf(Transport.Wifi), asleep = true, saver = true), 1)
        assertTrue(s.asleep); assertTrue(s.batterySaver)
    }

    @Test fun `hotspot clients from the neighbour table, complete ones on the hotspot only`() {
        val arp = File.createTempFile("arp", "")
        arp.writeText("""
            IP address       HW type     Flags       HW address            Mask     Device
            10.20.30.7       0x1         0x2         aa:bb:cc:dd:ee:ff     *        ap0
            10.20.30.8       0x1         0x0         00:00:00:00:00:00     *        ap0
            192.168.1.1      0x1         0x2         11:22:33:44:55:66     *        wlan0
        """.trimIndent())
        assertEquals(listOf("10.20.30.7"), PhoneNetwork.Reader(arp).clients(setOf("ap0")))
        assertEquals(emptyList<String>(), PhoneNetwork.Reader(File("/nonexistent/arp")).clients(setOf("ap0")))
    }

    @Test fun `a hotspot is what the phone has an address in and hasn't joined, by Wi-Fi, cable or Bluetooth, whatever its name`() {
        fun up(name: String, vararg at: String) = PhoneNetwork.Interface(name, at.toList())
        fun points(joined: Set<String>, vararg all: PhoneNetwork.Interface) = PhoneNetwork.accessPoints(all.toList(), joined).map { it.name }
        val mobile = up("rmnet_data0", "10.140.3.9/30")
        for (name in listOf("ap0", "swlan0", "softap0", "wlan1", "ap_br_wlan2", "wlan0", "rndis0", "ncm0", "bt-pan")) assertEquals(listOf(name), points(setOf("rmnet_data0"), mobile, up(name, "10.20.30.1/24")))
        assertEquals("joined to one and giving out another", listOf("wlan1"), points(setOf("wlan0"), up("wlan0", "192.168.1.40/24"), up("wlan1", "10.20.30.1/24")))
        assertEquals("only joined", emptyList<String>(), points(setOf("wlan0"), up("wlan0", "192.168.1.40/24")))
        assertEquals("up with nobody on it yet", emptyList<String>(), points(emptySet(), up("wlan0")))
        assertEquals("nothing else", emptyList<String>(), points(emptySet(), mobile, up("tun0", "10.8.0.2/24"), up("p2p-wlan0-0", "192.168.49.1/24"), up("lo", "127.0.0.1/8")))
    }

    @Test fun `Android's own changes reach the state, Doze and battery saver`() {
        val context = Kit.context
        val n = PhoneNetwork(context, object : PhoneNetwork.Reader() { override fun hotspot(joined: Set<String>): PhoneNetwork.Hotspot? = null }).start()
        try {
            val pm = shadowOf(context.getSystemService(PowerManager::class.java))
            pm.setIsDeviceIdleMode(true)
            pm.setIsPowerSaveMode(true)
            context.sendBroadcast(Intent(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED))
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue(n.state.value.asleep)
            assertTrue(n.state.value.batterySaver)
            pm.setIsDeviceIdleMode(false)
            context.sendBroadcast(Intent(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED))
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(n.state.value.asleep)
            // The default network gone: none, and a new generation.
            val cm = context.getSystemService(ConnectivityManager::class.java)
            val before = n.state.value.generation
            shadowOf(cm).networkCallbacks.forEach { it.onLost(cm.activeNetwork ?: return@forEach) }
            assertEquals(NetworkSeen.Kind.None, n.state.value.kind)
            assertTrue(n.state.value.generation > before)
        } finally { n.stop() }
    }
}
