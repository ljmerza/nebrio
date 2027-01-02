package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import nebrio.model.common.LocalAt
import nebrio.model.connection.Address
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.Route
import nebrio.model.connection.ServerRecord

/** One address to try by one way, and when its turn comes. */
data class Candidate(val route: Route, val address: Address, val turn: Turn, val timeoutMillis: Long)

enum class Turn {
    AtOnce,
    /** A moment after the first ([Timings.pairedAfterMillis]), or as soon as they have all failed. */
    SoonAfter,
    /** Only when nothing else answers. */
    LastResort,
}

/** What one try at one address gave. */
sealed interface Probe<out R> {
    /** It answered as our server: this way wins. */
    data class Win<R>(val value: R) : Probe<R>
    /** It answered with something that ends the race at once (versions apart). */
    data class Stop<R>(val value: R) : Probe<R>
    data class Lose(val reason: OfflineReason) : Probe<Nothing>
}

sealed interface RaceResult<out R> {
    data class Won<R>(val candidate: Candidate, val value: R) : RaceResult<R>
    data class Stopped<R>(val candidate: Candidate, val value: R) : RaceResult<R>
    /** Every way failed: the reason per way (the most specific of its addresses). */
    data class AllFailed(val perRoute: Map<Route, OfflineReason>, val perAddress: Map<Address, OfflineReason> = emptyMap()) : RaceResult<Nothing>
}

/**
 * Ways that keep breaking on the network the device stands in (DESIGN §5.2). A way is judged by how long the connections on it held,
 * never by how long they took to come about: [Timings.shakyAfter] in a row that broke soon make it shaky. The mark goes with the network,
 * with one connection that holds, or with time; so it can cost comfort for a while, never the connection.
 */
class ShakyWays(private val t: Timings) {
    private class Way(var brokenInARow: Int = 0, var markedAt: LocalAt? = null)
    private val ways = HashMap<Address, Way>()
    private var network: Long? = null

    /** The network the device stands in now: another one starts with a clean sheet. */
    fun on(generation: Long) { if (network != generation) { ways.clear(); network = generation } }

    /** A connection on [way] broke after [lived] while the network itself stayed. */
    fun broke(way: Address, lived: Long, now: LocalAt) {
        if (lived >= t.steadyMillis) { ways.remove(way); return }
        val w = ways.getOrPut(way) { Way() }
        w.brokenInARow = if (lived < t.brokeSoonMillis) w.brokenInARow + 1 else 0
        if (w.brokenInARow >= t.shakyAfter && w.markedAt == null) w.markedAt = now
    }

    fun shaky(way: Address, now: LocalAt): Boolean {
        val marked = ways[way]?.markedAt ?: return false
        if (now < marked + t.shakyMillis) return true
        ways.remove(way)
        return false
    }
}

/**
 * Finding the way (DESIGN §5.2, CS-9): the addresses the server reported, the paired address, and whoever is on the phone's own
 * hotspot; never a public address, and nobody is looked for. The address of the network's own router is one like the others: where the computer
 * shares its connection and the phone has joined it, that is the computer. Whoever else has it now can't prove to be the server.
 * The direct ones go first, all at once; the paired one joins a moment later.
 */
object Routes {
    /** [shaky]: a way that is tried only when nothing else answers. */
    fun candidates(record: ServerRecord, net: NetworkState, timings: Timings, shaky: (Address) -> Boolean = { false }): List<Candidate> {
        if (net.none) return emptyList()
        fun turn(a: Address, usual: Turn) = if (shaky(a)) Turn.LastResort else usual
        val direct = direct(record, net)
        val paired = record.pairedAddress?.takeIf { usable(it) && it !in direct }
        return direct.map { Candidate(Route.Direct, it, turn(it, Turn.AtOnce), timings.directMillis) } +
            listOfNotNull(paired?.let { Candidate(Route.PairedAddress, it, turn(it, Turn.SoonAfter), timings.pairedMillis) })
    }

    /** The addresses the direct way can go to from [net]; empty: nothing would come of trying, and nothing is spent on it. */
    fun direct(record: ServerRecord, net: NetworkState): List<Address> {
        if (net.none) return emptyList()
        // On its own hotspot a phone is the network: the computer there is reached only directly, and Android rarely says who is on it.
        if (net.phoneIsHotspot) {
            val port = (record.directAddresses.firstOrNull() ?: record.pairedAddress)?.port
            val clients = if (port == null) emptyList() else net.hotspotClients.mapNotNull(Addresses::normaliseHost).map { Address(it, port) }
            return (record.directAddresses + clients).filter { usable(it) }.distinct()
        }
        return record.directAddresses.filter { usable(it) && withinReach(it, net) }.distinct()
    }

    private fun usable(a: Address) = !Addresses.isPublicLiteral(a.host)

    /** A private address leads somewhere only from a network of its own range, or through a VPN. */
    private fun withinReach(a: Address, net: NetworkState): Boolean =
        net.vpn || net.kind != NetworkSeen.Kind.Mobile && Addresses.sameRange(a.host, net.ownSubnets)

    /**
     * Tries [candidates], each when its [Turn] comes: the first that wins is taken and the others are dropped. A turn also comes as soon as
     * everything begun before it has failed, so a way that is known not to answer costs no waiting.
     */
    suspend fun <R> race(candidates: List<Candidate>, clock: Clock, soonAfterMillis: Long, probe: suspend (Candidate) -> Probe<R>): RaceResult<R> = coroutineScope {
        val answers = Channel<Pair<Candidate, Probe<R>>>(Channel.UNLIMITED)
        val waiting = candidates.toMutableList()
        val running = HashMap<Candidate, Job>()
        val lost = LinkedHashMap<Candidate, OfflineReason>()
        fun begin(turn: Turn) { waiting.filter { it.turn == turn }.forEach { c -> waiting -= c; running[c] = launch { answers.send(c to probe(c)) } } }

        val soon = clock.now() + soonAfterMillis
        val timer = launch(start = CoroutineStart.LAZY) { clock.delayUntil(soon) }
        try {
            begin(Turn.AtOnce)
            while (true) {
                while (running.isEmpty()) begin((waiting.minByOrNull { it.turn } ?: return@coroutineScope failed(lost)).turn)
                val answer = select<Pair<Candidate, Probe<R>>?> {
                    answers.onReceive { it }
                    if (waiting.any { it.turn == Turn.SoonAfter }) timer.onJoin { null }
                }
                if (answer == null) { begin(Turn.SoonAfter); continue }
                val (from, got) = answer
                running -= from
                when (got) {
                    is Probe.Win -> return@coroutineScope RaceResult.Won(from, got.value)
                    is Probe.Stop -> return@coroutineScope RaceResult.Stopped(from, got.value)
                    is Probe.Lose -> lost[from] = got.reason
                }
            }
            @Suppress("UNREACHABLE_CODE") failed(lost)
        } finally {
            timer.cancel()
            running.values.forEach { it.cancel() }
        }
    }

    private fun failed(lost: Map<Candidate, OfflineReason>) =
        RaceResult.AllFailed(lost.entries.groupBy({ it.key.route }, { it.value }).mapValues { Failures.overall(it.value) }, lost.mapKeys { it.key.address })
}
