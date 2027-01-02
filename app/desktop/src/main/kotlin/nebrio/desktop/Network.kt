package nebrio.desktop

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import nebrio.model.connection.NetworkSeen
import nebrio.platform.NetworkMonitor
import nebrio.platform.NetworkState
import java.io.File
import java.net.NetworkInterface

/** What a network interface is: a radio, a cable, a tunnel (a VPN), something else that leads out, or a part of this computer alone (containers, virtual machines). */
enum class Leads { ByRadio, ByCable, ThroughTunnel, SomehowOut, Nowhere }

/** One interface that is up, with its addresses and their prefix lengths ("192.168.1.40/24"). */
data class Iface(val name: String, val leads: Leads, val addresses: List<String>)

/** What the interfaces mean for the core's [NetworkState]. A desktop is never a phone's hotspot and has no battery saver. */
object NetworkReading {
    /** [way]: the interface the default route goes through, where the system says so. */
    fun state(ifaces: List<Iface>, way: String? = null): NetworkState {
        // Inside a container the way out is itself half of a pair that has no hardware: where the route goes is out, whatever it is.
        val out = ifaces.map { if (it.leads == Leads.Nowhere && it.name == way) it.copy(leads = Leads.SomehowOut) else it }
            .filter { it.leads != Leads.Nowhere && it.addresses.isNotEmpty() }
        val ways = out.map { it.leads }.toSet()
        return NetworkState(
            kind = when {
                ways.isEmpty() -> NetworkSeen.Kind.None
                // With both, the system itself takes the cable.
                Leads.ByCable in ways -> NetworkSeen.Kind.Ethernet
                Leads.ByRadio in ways -> NetworkSeen.Kind.Wifi
                else -> NetworkSeen.Kind.Other
            },
            vpn = Leads.ThroughTunnel in ways,
            ownSubnets = out.flatMap { it.addresses }.distinct().sorted(),
        )
    }

    /** The interfaces that are up, as Java lists them and the system describes them. */
    fun interfaces(system: SystemKind): List<Iface> = try {
        NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp && !it.isLoopback }.map { n ->
            Iface(n.name, leads(n.name, n.displayName ?: n.name, system),
                n.interfaceAddresses.filter { it.address?.isLinkLocalAddress == false }.map { "${it.address.hostAddress.substringBefore('%')}/${it.networkPrefixLength}" })
        }
    } catch (_: java.io.IOException) { emptyList() }

    fun leads(name: String, described: String, system: SystemKind): Leads = when (system) {
        SystemKind.Linux -> LinuxNetwork().leads(name)
        SystemKind.Mac -> onMac(name)
        SystemKind.Windows -> onWindows(described)
    }

    /**
     * macOS calls radio and cable alike `en…`: which of them it is can't be told by the name, only that it leads out. Its own tunnels
     * are `utun`, `ipsec` and `ppp`; `bridge` is what it shares with virtual machines (and Thunderbolt's, which has no address by itself).
     */
    private fun onMac(name: String): Leads = when (name.trimEnd { it.isDigit() }) {
        "utun", "ipsec", "ppp" -> Leads.ThroughTunnel
        "bridge", "vmnet", "vmenet" -> Leads.Nowhere
        else -> Leads.SomehowOut
    }

    /**
     * Windows gives each adapter the description its maker wrote. The virtual ones come first, since most of them call themselves
     * Ethernet besides: Hyper-V's and WSL's switch, VirtualBox, VMware; then what makes tunnels; then radio before cable.
     */
    private fun onWindows(described: String): Leads {
        fun says(vararg words: String) = words.any { described.contains(it, ignoreCase = true) }
        return when {
            says("Hyper-V Virtual Ethernet", "VirtualBox Host-Only", "VMware Virtual Ethernet") -> Leads.Nowhere
            says("VPN", "WireGuard", "Wintun", "TAP-Windows", "WAN Miniport", "Tailscale", "AnyConnect") -> Leads.ThroughTunnel
            says("Wi-Fi", "WiFi", "Wireless", "WLAN", "802.11") -> Leads.ByRadio
            says("Ethernet", "GbE", "Gigabit") -> Leads.ByCable
            else -> Leads.SomehowOut
        }
    }
}

/**
 * What Linux's kernel says of its interfaces, asked of the kernel and not guessed from their names, which anybody may give. [sys] is
 * `/sys/class/net` (the kernel's `Documentation/ABI/testing/sysfs-class-net`), [routes] `/proc/net/route`.
 */
class LinuxNetwork(private val sys: File = File("/sys/class/net"), private val routes: File = File("/proc/net/route")) {
    fun leads(name: String): Leads {
        val of = File(sys, name)
        return when {
            !of.isDirectory -> byName(name)
            hardware(of) -> if (File(of, "phy80211").exists() || File(of, "wireless").exists()) Leads.ByRadio else if (type(of) == Ethernet) Leads.ByCable else Leads.SomehowOut
            // A virtual machine's cable is made by the same driver as a VPN's tunnel, and is plugged into a bridge.
            type(of) in Tunnels || File(of, "tun_flags").exists() && !File(of, "master").exists() -> Leads.ThroughTunnel
            else -> Leads.Nowhere
        }
    }

    /** Whether hardware is behind it: its own, or that of one it is laid over (a bridge or a bond over the computer's cable, a VLAN on it). */
    private fun hardware(of: File, deep: Int = 0): Boolean = File(of, "device").exists() ||
        deep < MostLayers && of.list().orEmpty().any { it.startsWith("lower_") && hardware(File(sys, it.removePrefix("lower_")), deep + 1) }

    private fun type(of: File): Int? = try { File(of, "type").readText().trim().toInt() } catch (_: java.io.IOException) { null } catch (_: NumberFormatException) { null }

    /** Where `/sys` is kept from the app (a sandbox): by systemd's way of naming (systemd.net-naming-scheme), and the kernel's own. */
    private fun byName(name: String): Leads = when {
        name.startsWith("wl") -> Leads.ByRadio
        name.startsWith("en") || name.startsWith("eth") -> Leads.ByCable
        name.startsWith("ww") -> Leads.SomehowOut
        name.startsWith("tun") || name.startsWith("wg") || name.startsWith("ppp") -> Leads.ThroughTunnel
        else -> Leads.Nowhere
    }

    /** The interface of the default route the kernel would take: that of the smallest metric. */
    fun way(): String? {
        val table = try { routes.readLines() } catch (_: java.io.IOException) { return null }
        return table.drop(1).map { it.trim().split(Regex("\\s+")) }
            .filter { it.size >= 8 && it[1] == "00000000" && it[7] == "00000000" }
            .minByOrNull { it[6].toIntOrNull() ?: Int.MAX_VALUE }
            ?.get(0)
    }

    private companion object {
        /** ARP hardware types as the kernel's `if_arp.h` numbers them. */
        const val Ethernet = 1
        /** PPP; IP in IP, over both versions, and in GRE; and "none", which WireGuard and a `tun` have. */
        val Tunnels = setOf(512, 768, 769, 776, 778, 823, 65534)
        /** A VLAN on a bridge over a bond of two cables: more isn't built, and a circle would end here. */
        const val MostLayers = 4
    }
}

/**
 * The network as the core sees it: read from the interfaces every few seconds, and at once on [poke] (the
 * computer awake again). A different network, or the same kind with other addresses, is a new [NetworkState.generation],
 * so connections try again at once. [asleep] is set while the computer sleeps (when the system says so) and cleared on
 * waking.
 */
class DesktopNetwork(
    private val scope: CoroutineScope,
    private val read: () -> List<Iface>,
    private val way: () -> String?,
    /** Java tells of no change by itself, so it is looked for: seldom enough to cost nothing, soon enough that a cable pulled out is seen before the person wonders. */
    private val everyMillis: Long = 5_000,
) : NetworkMonitor {
    constructor(scope: CoroutineScope, system: SystemKind) :
        this(scope, { NetworkReading.interfaces(system) }, { if (system == SystemKind.Linux) LinuxNetwork().way() else null })

    private fun now() = NetworkReading.state(read(), way())
    private val flow = MutableStateFlow(now())
    override val state: StateFlow<NetworkState> get() = flow
    private val lock = Any()

    fun start(): DesktopNetwork {
        scope.launch { while (isActive) { delay(everyMillis); poke(false) } }
        return this
    }

    /** Reads the interfaces now. [anew]: count it as another network even if nothing looks different (after sleeping). */
    fun poke(anew: Boolean = true) = synchronized(lock) {
        val was = flow.value
        val seen = now().copy(asleep = was.asleep && !anew, generation = was.generation)
        if (anew || seen != was) flow.value = seen.copy(generation = was.generation + 1)
    }

    /** The computer is going to sleep (true) or has woken (false). Waking reads the network as new. */
    fun asleep(on: Boolean) { if (on) synchronized(lock) { flow.value = flow.value.copy(asleep = true) } else poke(anew = true) }
}

/**
 * Sleep and waking. Every system: nothing of the app runs while the computer sleeps, so a look at the clock that comes long after it was
 * due is a waking. Only the clock on the wall is asked: whether the other one goes on in the sleep is different on each system
 * (on Windows it does). Linux also says so beforehand: logind's `PrepareForSleep`, heard through `gdbus monitor` running beside the app.
 */
class SleepWatch(
    private val scope: CoroutineScope,
    private val onSleep: (Boolean) -> Unit,
    private val wall: () -> Long = System::currentTimeMillis,
    /** A waking is noticed within this, and before anybody has found the window; a look at a clock costs nothing. */
    private val everyMillis: Long = 2_000,
) {
    /** One look after the other, each due [everyMillis] after the last. */
    class Looks(private val everyMillis: Long) {
        private var last: Long? = null
        /** True when this one came [LateMillis] after it was due. */
        fun look(wall: Long): Boolean = (last?.let { wall - it > everyMillis + LateMillis } == true).also { last = wall }
    }

    fun start(programs: Programs?): SleepWatch {
        val looks = Looks(everyMillis)
        looks.look(wall())
        scope.launch { while (isActive) { delay(everyMillis); if (looks.look(wall())) onSleep(false) } }
        if (programs != null && programs.system == SystemKind.Linux) {
            programs.start("gdbus", listOf("monitor", "--system", "--dest", "org.freedesktop.login1", "--object-path", "/org/freedesktop/login1"), { line ->
                parseLogind(line)?.let(onSleep)
            })
        }
        return this
    }

    companion object {
        /** A connection bears being still for this long without being given up on either side (PROTOCOL.md §3.1: 90 seconds), and a busy computer is never this late. */
        const val LateMillis = 15_000L

        /** `…org.freedesktop.login1.Manager.PrepareForSleep (true,)`: true going to sleep, false awake again. */
        fun parseLogind(line: String): Boolean? =
            Regex("\\.PrepareForSleep \\((true|false),\\)").find(line)?.groupValues?.get(1)?.toBooleanStrict()
    }
}
