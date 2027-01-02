package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.connection.Persist.bool
import nebrio.connection.Persist.int
import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.obj
import nebrio.connection.Persist.objects
import nebrio.connection.Persist.str
import nebrio.connection.Persist.strOrNull
import nebrio.model.common.ServerKey
import nebrio.model.connection.ConnectionLogEntry
import nebrio.model.connection.EndReason
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.Route
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.model.wire.JsonObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicLong

/**
 * The connection log (C-47, CS-56): every try and what became of it, newest first, the latest [Keep] entries, kept on
 * disk, and read as [stretches]. It holds hosts, ports and fixed words only: no secret, code, pin, path or conversation, and every free text in it
 * is cut to one short line. The person can clear it and copy it whole.
 */
class ConnectionLog(private val files: FileStore, private val clock: Clock) {
    companion object {
        const val Keep = nebrio.model.common.Limits.CONNECTION_LOG
        const val FILE = "connection-log.json"
        /** One line of the log on a phone, two at most. */
        const val MaxDetail = 80
        /** A server's name in a line, beside what happened. */
        const val MaxName = 64
        /** The longest name of a version (contract/ts/frames.ts, `HelloFrame`). */
        const val MaxVersion = 40
        /** What the copied text begins with. */
        const val Heading = "The way from this app to your computers. Every time is the clock of UTC, to the second."
    }

    private val lock = Any()
    private val flow = MutableStateFlow<List<ConnectionLogEntry>>(emptyList())
    private val groups = AtomicLong(clock.now())

    /** Newest first. */
    val entries: StateFlow<List<ConnectionLogEntry>> get() = flow

    init { load() }

    /** A new group for tries that belong together (one connection attempt across both ways). */
    fun newGroup(): Long = groups.incrementAndGet()

    fun add(server: ServerKey, serverName: String, group: Long, what: What) {
        val entry = ConnectionLogEntry(clock.now(), server, PairingLinks.cleanClaim(serverName, MaxName), group, safe(what))
        synchronized(lock) {
            flow.value = (listOf(entry) + flow.value).take(Keep)
            save()
        }
    }

    fun clear() = synchronized(lock) { flow.value = emptyList(); save() }

    /** The lines of one server go: it was forgotten, or the person emptied its log. */
    fun forget(server: ServerKey) = synchronized(lock) { flow.value = flow.value.filter { it.server != server }; save() }

    /**
     * What somebody who wasn't watching wants to know first: when the computer could be reached and when not, and why it changed. So the
     * single entries are told as stretches of time of one computer, the newest first, each with its [entries] in the order they came.
     * [till] null: it is the present one, or its end was never noted ([endUnseen]: the app was ended by the system, say).
     */
    data class Stretch(val server: ServerKey, val serverName: String, val connected: Boolean, val from: Long, val till: Long?, val endUnseen: Boolean, val entries: List<ConnectionLogEntry>)

    fun stretches(entries: List<ConnectionLogEntry>): List<Stretch> = entries.groupBy { it.server }.values.flatMap { of ->
        val all = ArrayList<Stretch>()
        fun begin(connected: Boolean, e: ConnectionLogEntry) { all += Stretch(e.server, e.serverName, connected, e.at, null, false, listOf(e)) }
        fun end(at: Long?) { all.removeLastOrNull()?.let { all += it.copy(till = at, endUnseen = at == null) } }
        var changingWays = false   // the connection goes on by another way: no stretch ends
        for (e in of.asReversed()) {
            val now = all.lastOrNull(); val what = e.what
            when {
                what is What.Settled && !(now?.connected == true && changingWays) -> { end(e.at.takeIf { now?.connected != true }); begin(true, e); changingWays = false }
                what is What.Ended && what.why != EndReason.SwitchedRoute && now?.connected != false -> { end(e.at); begin(false, e) }
                now == null -> begin(false, e)
                else -> { all += all.removeAt(all.size - 1).copy(entries = now.entries + e, serverName = e.serverName); changingWays = what is What.Ended }
            }
        }
        all.asReversed()   // two that began in the same moment stay the right way round
    }.sortedByDescending { it.from }

    /** Why it was so: how it was reached; or what ended the connection, and what the tries since then came to. */
    fun why(s: Stretch): String {
        if (s.connected) return s.entries.map { it.what }.filterIsInstance<What.Settled>().last().let { "${route(it.route)}, ${host(it.host, it.port)}" }
        val over = (s.entries.first().what as? What.Ended)?.let { over(it.why) }
        val vain = s.entries.map { it.what }.filterIsInstance<What.Tried>().filter { it.result != TryResult.Connected && it.result != TryResult.GivenUp }
        val tries = if (vain.isEmpty()) null else (if (vain.size == 1) "1 try" else "${vain.size} tries") + " in vain: " + vain.map { outcome(it.result) }.distinct().joinToString(", ")
        return listOfNotNull(over, tries).joinToString("; ").ifEmpty { "not connected yet" }
    }

    /**
     * The log as text to paste, of all servers or [of] one: the app's version and the time at the top, then the stretches with every entry in them (C-47).
     * Every time is the clock's, in UTC and to the second: whoever helps lays it beside the server's own log.
     */
    fun copy(appVersion: String, of: ServerKey? = null): String {
        val f = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
        fun t(at: Long) = f.format(Date(at))
        val sb = StringBuilder()
        sb.append("Copied ").append(t(clock.now())).append(" from Nebrio ").append(PairingLinks.cleanClaim(appVersion, MaxVersion)).append('\n')
        sb.append(Heading).append('\n')
        for (s in stretches(flow.value.filter { of == null || it.server == of })) {
            sb.append('\n').append(s.serverName).append(if (s.connected) ": connected from " else ": out of reach from ").append(t(s.from))
                .append(s.till?.let { " to " + t(it) } ?: if (s.endUnseen) ", its end wasn't seen" else " until now").append(" (").append(why(s)).append(")\n")
            for (e in s.entries) sb.append("  ").append(t(e.at)).append("  ").append(line(e.what)).append('\n')
        }
        return sb.toString()
    }

    /** How long something lasted. */
    fun age(ms: Long): String {
        val s = maxOf(0L, ms) / 1000
        return when {
            s < 60 -> "${s}s"
            s < 3600 -> "${s / 60}m ${s % 60}s"
            s < 86400 -> "${s / 3600}h ${(s % 3600) / 60}m"
            else -> "${s / 86400}d ${(s % 86400) / 3600}h"
        }
    }

    fun line(w: What): String = when (w) {
        is What.OtherNetwork -> "on ${network(w.network.kind)}" + (if (w.network.vpn) ", through a VPN" else "") + (if (w.network.phoneIsHotspot) ", being a hotspot itself" else "")
        is What.Tried -> "${route(w.route)}, ${host(w.host, w.port)}: ${outcome(w.result)} after ${w.tookMillis} ms" + (w.detail?.let { " ($it)" } ?: "")
        is What.Settled -> "connected ${route(w.route)}, ${host(w.host, w.port)}; ${clocks(w.clockAheadMillis)}"
        is What.Ended -> "connection over after ${age(w.livedMillis)}: ${over(w.why)}" + (w.closeCode?.let { ", close code $it" } ?: "")
        is What.Waiting -> "resting ${age(w.millis)}" + (w.cutShortBy?.let { ", woken early: $it" } ?: "")
        is What.AddressesChanged -> "the computer has other addresses now, ${w.count} of them"
        is What.VersionChanged -> "Nebrio there went from ${w.from} to ${w.to}"
        What.CertificateRenewed -> "safe connection renewed"
    }

    /** Which way the computer's clock is off, seen from here; the lines of both logs are to the second. */
    private fun clocks(ahead: Long) = if (kotlin.math.abs(ahead) < 1000) "its clock is this one's" else "its clock is ${age(kotlin.math.abs(ahead))} ${if (ahead > 0) "ahead" else "behind"}"

    private fun outcome(r: TryResult) = when (r) {
        TryResult.Connected -> "connected"
        TryResult.NoNetwork -> "no network here"
        TryResult.NoAnswer -> "no answer"
        TryResult.NameNotFound -> "nobody knows that name"
        TryResult.NothingListening -> "Nebrio isn't running there"
        TryResult.NotNebrio -> "something other than Nebrio answered"
        TryResult.WayInOff -> "the way in is switched off there"
        TryResult.ServerTrouble -> "Nebrio there has a fault"
        TryResult.SecureConnectionFailed -> "no safe connection came about"
        TryResult.OtherCertificate -> "another computer answered"
        TryResult.VersionsApart -> "the versions are too far apart"
        TryResult.DeviceUnknown -> "this device isn't paired there any more"
        TryResult.GivenUp -> "given up, another way was quicker"
    }

    private fun over(why: EndReason) = when (why) {
        EndReason.SilenceTimeout -> "nothing was heard any more"
        EndReason.ClosedByServer -> "Nebrio there closed it"
        EndReason.NetworkLost -> "the network went away"
        EndReason.AppClosed -> "the app was closed"
        EndReason.PersonDisconnected -> "you disconnected"
        EndReason.SwitchedRoute -> "a better way was found"
        EndReason.Removed -> "the pairing ended"
        EndReason.CredentialReplaced -> "the device was paired again"
        EndReason.Gap -> "something was missing in between"
        EndReason.Unreadable -> "what came first couldn't be read"
    }

    private fun network(k: NetworkSeen.Kind) = when (k) {
        NetworkSeen.Kind.None -> "no network"; NetworkSeen.Kind.Wifi -> "Wi-Fi"; NetworkSeen.Kind.Mobile -> "mobile data"
        NetworkSeen.Kind.Ethernet -> "a cable"; NetworkSeen.Kind.Other -> "another kind of network"
    }
    private fun route(r: Route) = if (r == Route.Direct) "directly" else "by the address it was paired at"
    private fun host(h: String, p: Int) = if (h.contains(':')) "[$h]:$p" else "$h:$p"

    /** Every text in an entry cut to one short line (CS-56). */
    private fun safe(w: What): What = when (w) {
        is What.Tried -> w.copy(host = cut(w.host), detail = w.detail?.let(::cut))
        is What.Settled -> w.copy(host = cut(w.host))
        is What.Waiting -> w.copy(cutShortBy = w.cutShortBy?.let(::cut))
        is What.VersionChanged -> w.copy(from = cut(w.from), to = cut(w.to))
        else -> w
    }

    private fun cut(s: String) = PairingLinks.cleanClaim(s, MaxDetail)

    // ---- disk

    private fun save() {
        try { files.write(FILE, Persist.file("entries" to flow.value.map(::encode))) } catch (_: Exception) { /* the log is best effort */ }
    }

    private fun load() {
        val bytes = try { files.read(FILE) } catch (_: Exception) { null } ?: return
        val root = Persist.read(bytes)
        val list = try { root?.objects("entries")?.mapNotNull(::decode) } catch (_: Persist.Broken) { null }
        if (list == null) { try { files.setAside(FILE, clock.now()) } catch (_: Exception) { }; return }
        flow.value = list.take(Keep)
        list.maxOfOrNull { it.group }?.let { g -> if (g >= groups.get()) groups.set(g) }
    }

    private fun encode(e: ConnectionLogEntry): JsonObject {
        val w: JsonObject = when (val x = e.what) {
            is What.OtherNetwork -> Persist.obj("event" to "network", "kind" to x.network.kind.name, "vpn" to x.network.vpn, "hotspot" to x.network.phoneIsHotspot)
            is What.Tried -> Persist.obj("event" to "tried", "route" to x.route.name, "host" to x.host, "port" to x.port, "result" to x.result.name, "took" to x.tookMillis, "detail" to x.detail)
            is What.Settled -> Persist.obj("event" to "settled", "route" to x.route.name, "host" to x.host, "port" to x.port, "clockAhead" to x.clockAheadMillis)
            is What.Ended -> Persist.obj("event" to "ended", "why" to x.why.name, "code" to x.closeCode, "lived" to x.livedMillis)
            is What.Waiting -> Persist.obj("event" to "waiting", "millis" to x.millis, "cut" to x.cutShortBy)
            is What.AddressesChanged -> Persist.obj("event" to "addresses", "count" to x.count)
            is What.VersionChanged -> Persist.obj("event" to "version", "from" to x.from, "to" to x.to)
            What.CertificateRenewed -> Persist.obj("event" to "renewed")
        }
        return Persist.obj("at" to e.at, "server" to e.server.value, "name" to e.serverName, "group" to e.group, "what" to w)
    }

    private fun decode(o: JsonObject): ConnectionLogEntry? = try {
        val w = o.obj("what")
        val what: What = when (w.str("event")) {
            "network" -> What.OtherNetwork(NetworkSeen(NetworkSeen.Kind.valueOf(w.str("kind")), w.bool("vpn"), w.bool("hotspot")))
            "tried" -> What.Tried(Route.valueOf(w.str("route")), w.str("host"), w.int("port"), TryResult.valueOf(w.str("result")), w.long("took"), w.strOrNull("detail"))
            "settled" -> What.Settled(Route.valueOf(w.str("route")), w.str("host"), w.int("port"), w.long("clockAhead"))
            "ended" -> What.Ended(EndReason.valueOf(w.str("why")), w.longOrNull("code")?.toInt(), w.long("lived"))
            "waiting" -> What.Waiting(w.long("millis"), w.strOrNull("cut"))
            "addresses" -> What.AddressesChanged(w.int("count"))
            "version" -> What.VersionChanged(w.str("from"), w.str("to"))
            "renewed" -> What.CertificateRenewed
            else -> return null
        }
        ConnectionLogEntry(o.long("at"), ServerKey(o.str("server")), o.str("name"), o.long("group"), what)
    } catch (_: IllegalArgumentException) { null }
}
