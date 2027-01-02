package nebrio.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.os.PowerManager
import androidx.core.content.ContextCompat
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.SocketException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.connection.NetworkSeen
import nebrio.platform.NetworkMonitor
import nebrio.platform.NetworkState

/**
 * The network as Android tells it, never looked for by the app itself: the default network's kind and VPN
 * ([ConnectivityManager]'s default-network callback) and the phone's own addresses on
 * it; the phone giving out a network itself, by Wi-Fi, cable or Bluetooth and, where Android still lets an app read them,
 * the hotspot's clients; Doze; battery saver. Each change of network (another one, even of the same kind) counts up
 * [NetworkState.generation], so the core sees "another one" and tries again at once.
 */
class PhoneNetwork(private val context: Context, private val reader: Reader = Reader()) : NetworkMonitor {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val power = context.getSystemService(PowerManager::class.java)
    private val flow = MutableStateFlow(NetworkState(NetworkSeen.Kind.None))
    override val state: StateFlow<NetworkState> get() = flow

    @Volatile private var network: Network? = null
    @Volatile private var caps: NetworkCapabilities? = null
    @Volatile private var link: LinkProperties? = null
    private var generation = 0L
    private var started = false

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) = synchronized(this@PhoneNetwork) {
            if (n != network) { network = n; caps = cm.getNetworkCapabilities(n); link = cm.getLinkProperties(n); generation++ }
            publish()
        }
        override fun onCapabilitiesChanged(n: Network, c: NetworkCapabilities) = synchronized(this@PhoneNetwork) {
            if (n != network) { network = n; generation++ }
            caps = c; publish()
        }
        override fun onLinkPropertiesChanged(n: Network, l: LinkProperties) = synchronized(this@PhoneNetwork) {
            if (n != network) { network = n; generation++ }
            link = l; publish()
        }
        override fun onLost(n: Network) = synchronized(this@PhoneNetwork) {
            if (n == network) { network = null; caps = null; link = null; generation++ }
            publish()
        }
    }

    private val system = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { synchronized(this@PhoneNetwork) { publish() } }
    }

    fun start(): PhoneNetwork = synchronized(this) {
        if (started) return this
        started = true
        network = cm.activeNetwork
        network?.let { caps = cm.getNetworkCapabilities(it); link = cm.getLinkProperties(it) }
        publish()
        cm.registerDefaultNetworkCallback(callback)
        val f = IntentFilter().apply {
            addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
            addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
            addAction(WifiApStateChanged)
        }
        // Android 13+ asks whether a receiver is exported; these are the system's own broadcasts.
        ContextCompat.registerReceiver(context, system, f, ContextCompat.RECEIVER_NOT_EXPORTED)
        return this
    }

    /** For whoever can't wait until Android tells of a change: the app coming into view, a test. */
    fun poke() = synchronized(this) { publish() }

    fun stop(): Unit = synchronized(this) {
        if (!started) return
        started = false
        try { cm.unregisterNetworkCallback(callback) } catch (_: Exception) { }
        try { context.unregisterReceiver(system) } catch (_: Exception) { }
    }

    private fun publish() {
        val seen = Seen(
            transports = caps?.let { c -> Transport.entries.filter { c.hasTransport(it.android) }.toSet() } ?: emptySet(),
            connected = network != null,
            addresses = link?.linkAddresses?.mapNotNull { a -> a.address.hostAddress?.substringBefore('%')?.let { "$it/${a.prefixLength}" } } ?: emptyList(),
            hotspot = reader.hotspot(joined()),
            asleep = power.isDeviceIdleMode,
            batterySaver = power.isPowerSaveMode,
        )
        val next = stateOf(seen, generation)
        if (next != flow.value) flow.value = next
    }

    /** The interfaces by which the phone is in a network, as Android has them (one that translates IPv4 for a mobile network stands before the name of what it is over). */
    @Suppress("DEPRECATION")   // Its successor tells of networks as they come and go; here it is asked how things are now.
    private fun joined(): Set<String> = cm.allNetworks.mapNotNull { cm.getLinkProperties(it)?.interfaceName }.flatMap { listOf(it, "v4-$it") }.toSet()

    enum class Transport(val android: Int) {
        Wifi(NetworkCapabilities.TRANSPORT_WIFI), Cellular(NetworkCapabilities.TRANSPORT_CELLULAR),
        Ethernet(NetworkCapabilities.TRANSPORT_ETHERNET), Vpn(NetworkCapabilities.TRANSPORT_VPN),
        Bluetooth(NetworkCapabilities.TRANSPORT_BLUETOOTH),
    }

    /** The phone as its own hotspot: its access-point interface's addresses, and the clients Android lets the app see. */
    data class Hotspot(val subnets: List<String>, val clients: List<String>)

    /** One of the phone's interfaces that is up, with its IPv4 addresses. */
    data class Interface(val name: String, val addresses: List<String>)

    /** What Android said, before it is turned into the core's [NetworkState]. */
    data class Seen(
        val transports: Set<Transport>,
        val connected: Boolean,
        val addresses: List<String>,
        val hotspot: Hotspot?,
        val asleep: Boolean,
        val batterySaver: Boolean,
    )

    /**
     * Reads the phone's interfaces for a hotspot, which Android has no word on for an app. Clients come from the neighbour table,
     * which Android 10+ no longer lets an app read: then there are none, and the core tries the server's own addresses.
     */
    open class Reader(private val arp: File = File("/proc/net/arp")) {
        /** The hotspot the phone is, if it is one; [joined] are the interfaces by which it is in a network of somebody else's. */
        open fun hotspot(joined: Set<String>): Hotspot? {
            val points = accessPoints(interfaces(), joined)
            return if (points.isEmpty()) null else Hotspot(points.flatMap { it.addresses }, clients(points.map { it.name }.toSet()))
        }

        private fun interfaces(): List<Interface> = try {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().filter { it.isUp }
                .map { i -> Interface(i.name, i.interfaceAddresses.filter { it.address is Inet4Address }.map { "${it.address.hostAddress}/${it.networkPrefixLength}" }) }
        } catch (_: SocketException) { emptyList() }

        open fun clients(names: Set<String>): List<String> = try {
            arp.readLines().drop(1).mapNotNull { l ->
                val p = l.trim().split(Regex("\\s+"))
                // IP, HW type, flags (0x2 = complete), MAC, mask, device
                if (p.size >= 6 && p[5] in names && p[2] == "0x2") p[0] else null
            }
        } catch (_: Exception) { emptyList() }
    }

    companion object {
        const val WifiApStateChanged = "android.net.wifi.WIFI_AP_STATE_CHANGED"

        /**
         * What a phone names the interfaces it can give out a network by. Wi-Fi: `wlan`, `ap`, `softap`, some with `ap_br_` before them or an
         * `s`; the USB cable: `rndis`, `usb`, `ncm`; Bluetooth: `bt-pan`. All but the `s` are from Android's own lists for tethering.
         */
        private val GivesOut = Regex("(ap_br_)?(s?wlan|softap|ap)\\d*|(rndis|usb|ncm)\\d+|bt-pan")

        /**
         * The interfaces of the phone's own hotspot. The name doesn't tell: on many a phone the hotspot is `wlan1`, on others the very
         * `wlan0` that at other times joins a network. But such an interface that has an address and is in nobody's network is one where the
         * phone itself gives out the addresses.
         */
        fun accessPoints(all: List<Interface>, joined: Set<String>): List<Interface> = all.filter { GivesOut.matches(it.name) && it.name !in joined && it.addresses.isNotEmpty() }

        fun stateOf(s: Seen, generation: Long): NetworkState {
            val t = s.transports
            val kind = when {
                // The phone's own hotspot with no way out still joins it to the computers on it.
                !s.connected -> if (s.hotspot != null) NetworkSeen.Kind.Other else NetworkSeen.Kind.None
                Transport.Wifi in t -> NetworkSeen.Kind.Wifi
                Transport.Ethernet in t -> NetworkSeen.Kind.Ethernet
                Transport.Cellular in t -> NetworkSeen.Kind.Mobile
                else -> NetworkSeen.Kind.Other
            }
            val hotspot = s.hotspot
            return NetworkState(
                kind = kind,
                vpn = s.connected && Transport.Vpn in t,
                phoneIsHotspot = hotspot != null,
                hotspotClients = hotspot?.clients ?: emptyList(),
                ownSubnets = (s.addresses + (hotspot?.subnets ?: emptyList())).distinct(),
                asleep = s.asleep,
                batterySaver = s.batterySaver,
                generation = generation,
            )
        }
    }
}
