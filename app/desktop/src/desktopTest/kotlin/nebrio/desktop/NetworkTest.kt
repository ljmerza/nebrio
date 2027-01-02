package nebrio.desktop

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import nebrio.model.connection.NetworkSeen
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The network changing; asleep and awake again. */
class NetworkTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val s = Substitutes()
    @After fun done() { scope.cancel(); s.close() }

    private val radio = Iface("wlp2s0", Leads.ByRadio, listOf("192.168.1.40/24"))
    private val cable = Iface("enp3s0", Leads.ByCable, listOf("172.24.8.7/20"))
    private val tunnel = Iface("wg0", Leads.ThroughTunnel, listOf("100.90.7.2/32"))
    private val containers = Iface("docker0", Leads.Nowhere, listOf("172.17.0.1/16"))

    @Test fun `what the interfaces say`() {
        val w = NetworkReading.state(listOf(radio, containers), "wlp2s0")
        assertEquals(NetworkSeen.Kind.Wifi, w.kind); assertFalse(w.vpn)
        assertEquals(listOf("192.168.1.40/24"), w.ownSubnets)   // containers' bridges aren't a network of the person's
        assertEquals(NetworkSeen.Kind.Ethernet, NetworkReading.state(listOf(radio, cable)).kind)
        val v = NetworkReading.state(listOf(radio, tunnel))
        assertTrue(v.vpn); assertEquals(NetworkSeen.Kind.Wifi, v.kind)
        assertEquals("a tunnel alone is still a network", NetworkSeen.Kind.Other, NetworkReading.state(listOf(tunnel)).kind)
        assertTrue(NetworkReading.state(listOf(containers)).none)
        assertTrue("without an address", NetworkReading.state(listOf(radio.copy(addresses = emptyList()))).none)
        // In a container the way out is what looks like a part of the computer everywhere else.
        assertEquals(NetworkSeen.Kind.Other, NetworkReading.state(listOf(containers.copy(name = "eth0")), "eth0").kind)
    }

    /** The kernel's folder for one interface; [has]: what lies in it. */
    private fun iface(name: String, type: Int, vararg has: String) {
        val d = File(s.root, "net/$name").apply { mkdirs() }
        File(d, "type").writeText("$type\n"); has.forEach { File(d, it).mkdir() }
    }

    @Test fun `Linux's kernel says what each interface is, whatever it is called`() {
        iface("radio", 1, "device", "phy80211"); iface("cable", 1, "device"); iface("modem", 519, "device")
        iface("home", 1, "lower_cable", "bridge"); iface("office", 1, "lower_home"); iface("docker0", 1, "bridge", "lower_veth1"); iface("veth1", 1, "master")
        iface("mine", 65534); iface("dial", 512); iface("tap0", 1, "tun_flags"); iface("vnet0", 1, "tun_flags", "master")
        iface("round", 1, "lower_about"); iface("about", 1, "lower_round")
        val l = LinuxNetwork(File(s.root, "net"))
        val said = mapOf("radio" to Leads.ByRadio, "cable" to Leads.ByCable, "modem" to Leads.SomehowOut, "home" to Leads.ByCable, "office" to Leads.ByCable, "docker0" to Leads.Nowhere, "veth1" to Leads.Nowhere,
            "mine" to Leads.ThroughTunnel, "dial" to Leads.ThroughTunnel, "tap0" to Leads.ThroughTunnel, "vnet0" to Leads.Nowhere, "round" to Leads.Nowhere)
        for ((name, leads) in said) assertEquals(name, leads, l.leads(name))
    }

    @Test fun `where the kernel's folder is kept from the app, the names systemd and the kernel give`() {
        val l = LinuxNetwork(File(s.root, "not there"))
        for ((name, leads) in mapOf("wlp2s0" to Leads.ByRadio, "wlan0" to Leads.ByRadio, "enp3s0" to Leads.ByCable, "eth0" to Leads.ByCable, "wwan0" to Leads.SomehowOut, "wg0" to Leads.ThroughTunnel, "tun1" to Leads.ThroughTunnel,
            "docker0" to Leads.Nowhere, "br-1f2e" to Leads.Nowhere, "virbr0" to Leads.Nowhere)) assertEquals(name, leads, l.leads(name))
    }

    @Test fun `Windows' descriptions and a Mac's names`() {
        for ((words, leads) in mapOf("Intel(R) Wi-Fi 6 AX201 160MHz" to Leads.ByRadio, "Realtek PCIe GbE Family Controller" to Leads.ByCable, "Intel(R) Ethernet Connection (7) I219-V" to Leads.ByCable,
            "TAP-Windows Adapter V9" to Leads.ThroughTunnel, "WireGuard Tunnel" to Leads.ThroughTunnel, "Hyper-V Virtual Ethernet Adapter" to Leads.Nowhere, "VirtualBox Host-Only Ethernet Adapter" to Leads.Nowhere,
            "Bluetooth Device (Personal Area Network)" to Leads.SomehowOut)) assertEquals(words, leads, NetworkReading.leads("eth9", words, SystemKind.Windows))
        for ((name, leads) in mapOf("en0" to Leads.SomehowOut, "utun3" to Leads.ThroughTunnel, "bridge100" to Leads.Nowhere)) assertEquals(name, leads, NetworkReading.leads(name, name, SystemKind.Mac))
    }

    @Test fun `the way out from Linux's route table`() {
        fun way(table: String) = LinuxNetwork(routes = File(s.root, "route").apply { writeText(table) }).way()
        val head = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n"
        val table = head + "wlp2s0\t0001A8C0\t00000000\t0001\t0\t0\t600\t00FFFFFF\t0\t0\t0\n" + "wlp2s0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n"
        assertEquals("wlp2s0", way(table))
        assertEquals("of two the kernel takes the smaller metric", "enp3s0", way(table + "enp3s0\t00000000\t0100000A\t0003\t0\t0\t100\t00000000\t0\t0\t0\n"))
        assertEquals("a tunnel", "tun0", way(head + "tun0\t00000000\t00000000\t0001\t0\t0\t50\t00000000\t0\t0\t0\n"))
        assertNull(way(head))
        assertNull(way("garbage that lies\n\u0000\n"))
        assertNull(LinuxNetwork(routes = File(s.root, "none")).way())
    }

    @Test fun `another network is a new generation, the same one is not`() {
        var now = listOf(radio)
        val n = DesktopNetwork(scope, { now }, { null }, everyMillis = 45_000)
        val g0 = n.state.value.generation
        n.poke(false); assertEquals(g0, n.state.value.generation)
        now = listOf(radio.copy(addresses = listOf("192.168.7.9/24")))
        n.poke(false); assertEquals(g0 + 1, n.state.value.generation)
        now = emptyList(); n.poke(false)
        assertTrue(n.state.value.none)
    }

    @Test fun `asleep, then awake again, which reads the network anew`() {
        val n = DesktopNetwork(scope, { listOf(radio) }, { null }, everyMillis = 45_000)
        val g0 = n.state.value.generation
        n.asleep(true); assertTrue(n.state.value.asleep)
        n.asleep(false); assertFalse(n.state.value.asleep)
        assertTrue(n.state.value.generation > g0)
    }

    @Test fun `a look that comes long after it was due is a waking`() {
        val l = SleepWatch.Looks(2_000)
        assertFalse(l.look(1_000_000))
        assertFalse(l.look(1_002_000))
        assertFalse("a busy computer is late, not asleep", l.look(1_010_000))
        assertTrue(l.look(1_610_000))
        assertFalse(l.look(1_612_000))
        assertFalse("the clock set back is no sleep", l.look(900_000))
    }

    @Test fun `logind's words, and a stand-in gdbus telling sleep and waking`() {
        assertEquals(true, SleepWatch.parseLogind("/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForSleep (true,)"))
        assertEquals(false, SleepWatch.parseLogind("/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForSleep (false,)"))
        assertNull(SleepWatch.parseLogind("Monitoring signals on object /org/freedesktop/login1 owned by org.freedesktop.login1"))
        assertNull(SleepWatch.parseLogind("org.freedesktop.login1.Manager.PrepareForSleep (maybe,)"))
        s.script("gdbus", "echo 'Monitoring signals'; echo '/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForSleep (true,)'; " +
            "echo '/org/freedesktop/login1: org.freedesktop.login1.Manager.PrepareForSleep (false,)'; sleep 600")
        val p = s.programs()
        val heard = java.util.concurrent.CopyOnWriteArrayList<Boolean>()
        SleepWatch(scope, { heard += it }, everyMillis = 45_000).start(p)
        val until = System.currentTimeMillis() + 5000
        while (heard.size < 2 && System.currentTimeMillis() < until) Thread.sleep(20)
        assertEquals(listOf(true, false), heard)
        assertEquals(1, p.runningCount())
        p.stopAll()
        assertEquals(0, p.runningCount())
    }

    @Test fun `no gdbus is no harm`() {
        SleepWatch(scope, { }, everyMillis = 45_000).start(s.programs())
    }
}
