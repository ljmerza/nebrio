package nebrio.connection

import nebrio.platform.*
import nebrio.model.connection.Address
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.UnknownHostException

/**
 * Addresses: parsing `host:port` (IPv6 in brackets), telling IP literals from host names without ever asking a name
 * service, and the private ranges of PROTOCOL.md §1.1 (CS-9, CS-19).
 */
object Addresses {
    /** The longest name of a host (RFC 1035), as text. */
    private const val MaxHost = 253
    /** The same with brackets, a colon and a port of five digits, and room for spaces: longer isn't an address, and isn't read. */
    private const val MaxText = 300
    /** The longest IPv6 address as text: six groups of four and an IPv4 address behind them. */
    private const val MaxV6 = 45

    /** Parses `host:port` or `[v6]:port`. Null when it isn't one. Host names are lower-cased. */
    fun parse(text: String): Address? {
        val t = text.trim()
        if (t.isEmpty() || t.length > MaxText) return null
        val host: String
        val portText: String
        if (t.startsWith("[")) {
            val close = t.indexOf(']')
            if (close < 0 || close + 1 >= t.length || t[close + 1] != ':') return null
            host = t.substring(1, close)
            portText = t.substring(close + 2)
            if (ipv6Literal(host) == null) return null
        } else {
            val colon = t.lastIndexOf(':')
            if (colon <= 0 || t.indexOf(':') != colon) return null
            host = t.substring(0, colon)
            portText = t.substring(colon + 1)
        }
        val port = portText.toIntOrNull()?.takeIf { portText.all { it in '0'..'9' } && it in 1..65535 } ?: return null
        val h = normaliseHost(host) ?: return null
        return Address(h, port)
    }

    /** A host as it may be used: an IP literal (normalised) or a valid host name (lower case). Null otherwise. */
    fun normaliseHost(host: String): String? {
        if (host.isEmpty()) return null
        ipv4Literal(host)?.let { return it.hostAddress }
        if (host.contains(':')) return ipv6Literal(host)?.let { canonicalV6(it) }
        return host.lowercase().takeIf { isHostName(it) }
    }

    fun isHostName(h: String): Boolean {
        if (h.length > MaxHost || h.isEmpty()) return false
        val labels = h.trimEnd('.').split('.')
        // All-numeric last label would be a mangled IPv4 address, not a name.
        if (labels.last().all { it in '0'..'9' }) return false
        return labels.all { l -> l.length in 1..63 && l.first() != '-' && l.last() != '-' && l.all { it in 'a'..'z' || it in '0'..'9' || it == '-' } }
    }

    /** The IP literal [host] stands for, or null when it is a name. Never asks a name service. */
    fun literal(host: String): InetAddress? = ipv4Literal(host) ?: if (host.contains(':')) ipv6Literal(host) else null

    /** Four decimal numbers and nothing else. A leading nought is turned away: some systems read what follows as octal. */
    fun ipv4Literal(s: String): InetAddress? {
        val parts = s.split('.')
        if (parts.size != 4) return null
        val bytes = ByteArray(4)
        for ((i, p) in parts.withIndex()) {
            if (p.isEmpty() || p.length > 3 || !p.all { it in '0'..'9' }) return null
            if (p.length > 1 && p[0] == '0') return null
            val v = p.toInt()
            if (v > 255) return null
            bytes[i] = v.toByte()
        }
        return InetAddress.getByAddress(bytes)
    }

    fun ipv6Literal(s: String): InetAddress? {
        if (s.isEmpty() || s.length > MaxV6 || s.contains('%')) return null
        if (!s.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' || it == ':' || it == '.' }) return null
        if (!s.contains(':')) return null
        return try { InetAddress.getByName(s).takeIf { it is Inet6Address || it is Inet4Address } } catch (_: UnknownHostException) { null } catch (_: IllegalArgumentException) { null }
    }

    /** One way to write each address (RFC 5952): lower case, no leading noughts, the longest run of empty groups left out. */
    private fun canonicalV6(a: InetAddress): String = if (a is Inet4Address) a.hostAddress.orEmpty() else
        a.hostAddress.orEmpty().lowercase().replace(Regex("(^|:)0+([0-9a-f])"), "$1$2").let { compressV6(it) }

    private fun compressV6(full: String): String {
        val groups = full.split(':')
        if (groups.size != 8) return full
        var bestStart = -1; var bestLen = 0; var i = 0
        while (i < 8) {
            if (groups[i] == "0") {
                var j = i
                while (j < 8 && groups[j] == "0") j++
                if (j - i > bestLen && j - i >= 2) { bestStart = i; bestLen = j - i }
                i = j
            } else i++
        }
        if (bestStart < 0) return full
        val left = groups.subList(0, bestStart).joinToString(":")
        val right = groups.subList(bestStart + bestLen, 8).joinToString(":")
        return "$left::$right"
    }

    /** PROTOCOL.md §1.1's ranges: private, shared (VPN), link-local, unique local, loopback. */
    fun isPrivate(a: InetAddress): Boolean {
        val b = a.address
        if (b.size == 16) {
            // IPv4 seen through IPv6: ::ffff:a.b.c.d
            val mapped = (0 until 10).all { b[it] == 0.toByte() } && b[10] == 0xff.toByte() && b[11] == 0xff.toByte()
            if (mapped) return isPrivate(InetAddress.getByAddress(b.copyOfRange(12, 16)))
            if (a.isLoopbackAddress) return true
            val first = b[0].toInt() and 0xff
            val second = b[1].toInt() and 0xff
            if (first and 0xfe == 0xfc) return true                       // fc00::/7
            if (first == 0xfe && second and 0xc0 == 0x80) return true      // fe80::/10
            return false
        }
        val o0 = b[0].toInt() and 0xff
        val o1 = b[1].toInt() and 0xff
        return o0 == 10 || (o0 == 172 && o1 in 16..31) || (o0 == 192 && o1 == 168) || (o0 == 100 && o1 in 64..127) ||
            (o0 == 169 && o1 == 254) || o0 == 127
    }

    /** Whether [host] is an IP literal outside the private ranges (a host name is judged when it is resolved). */
    fun isPublicLiteral(host: String): Boolean = literal(host)?.let { !isPrivate(it) } ?: false

    fun format(a: Address): String = if (a.host.contains(':')) "[${a.host}]:${a.port}" else "${a.host}:${a.port}"

    /**
     * [host] is a name, or an address of a range the device has one in as well: 192.168.178.20 may well be found from 192.168.1.40, never from
     * 10.3.0.7. With nothing known of the device's own addresses it isn't ruled out. The device itself is in reach from every network: Nebrio may
     * run on the very computer whose window this is.
     */
    fun sameRange(host: String, own: List<String>): Boolean {
        if (own.isEmpty() || inSubnets(host, own) || literal(host)?.isLoopbackAddress == true) return true
        val range = PrivateRanges.firstOrNull { inSubnets(host, listOf(it)) } ?: return literal(host) == null
        return own.any { inSubnets(it.substringBefore('/'), listOf(range)) }
    }
    private val PrivateRanges = listOf("192.168.0.0/16", "172.16.0.0/12", "10.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "fd00::/8", "fe80::/10")

    /** Whether [host] (a literal) lies in one of [subnets] ("192.168.1.40/24"). */
    fun inSubnets(host: String, subnets: List<String>): Boolean {
        val addr = literal(host) ?: return false
        return subnets.any { s ->
            val base = literal(s.substringBefore('/')) ?: return@any false
            val bits = s.substringAfter('/', "").toIntOrNull() ?: return@any false
            val x = addr.address; val y = base.address
            if (x.size != y.size) return@any false
            var left = bits
            for (i in x.indices) {
                if (left <= 0) break
                val mask = if (left >= 8) 0xff else (0xff shl (8 - left)) and 0xff
                if ((x[i].toInt() and mask) != (y[i].toInt() and mask)) return@any false
                left -= 8
            }
            true
        }
    }
}

/** A name that resolves only to addresses no phone should use (public ones). */
class NoUsableAddressException(host: String) : UnknownHostException("no private address for a name (${host.length} chars)")

/**
 * OkHttp's name lookup for this piece: literals pass without a lookup, names are resolved by [resolver], and only private
 * addresses are kept (CS-9). Nothing public is ever connected to.
 */
class PrivateOnlyDns(private val resolver: NameResolver) : okhttp3.Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        val lit = Addresses.literal(hostname)
        val found = if (lit != null) listOf(lit) else resolver.lookup(hostname)
        val usable = found.filter(Addresses::isPrivate)
        if (usable.isEmpty()) throw NoUsableAddressException(hostname)
        return usable
    }
}
