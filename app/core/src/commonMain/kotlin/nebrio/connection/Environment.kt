package nebrio.connection

import nebrio.model.common.Limits
import nebrio.model.common.LocalAt
import nebrio.platform.*
import kotlin.random.Random

/** Every timing of the connection (PROTOCOL.md §9), each with its reason. One place, so a test can read them. */
data class Timings(
    /** Hello for each address while pairing, all at once. A lost first packet goes again after 1 s and 3 s; 1 s is left for TLS. */
    val helloMillis: Long = 4_000,
    /** A direct address: the same reckoning, on a near network. */
    val directMillis: Long = 4_000,
    /** The paired address: through a VPN a fourth first packet goes after 7 s; 3 s for its way and TLS. */
    val pairedMillis: Long = 10_000,
    /** The paired address joins this long after the direct ones: a near computer has answered by then, and who is away hardly notices. */
    val pairedAfterMillis: Long = 1_000,
    /** The WebSocket's upgrade once an address answered: the slow way's answer. */
    val upgradeMillis: Long = 10_000,
    /** A request over HTTP (pair, certificate, the head of a transfer): the slow way's answer. */
    val httpMillis: Long = 10_000,
    /** One attached file on its way up: 25 MB take 40 s at a mobile uplink of 5 Mbit/s; three times that. Cut, it goes on where it stopped. */
    val uploadMillis: Long = 120_000,
    /** Either side ticks after this long without sending: well inside the minutes after which home routers forget a quiet connection. */
    val tickMillis: Long = 40_000,
    /** Silence that means the connection is dead: two ticks missed and 10 s for the slow way. */
    val silenceMillis: Long = 90_000,
    /** The same after the tick sent when the app is opened: the slow way there and back, with room for the second the server may take. */
    val openedSilenceMillis: Long = 10_000,
    /** Silence before the first picture came: 4 MiB, the largest frame, take 27 s at 1.25 Mbit/s. */
    val snapshotMillis: Long = 30_000,
    /**
     * When it is tried again, counted from the moment the connection broke: each time the break has lasted twice as long, then every
     * [retryEvery]. A server that restarts is found within seconds. The longest wait is felt only with the phone in a pocket, as whoever opens
     * the app has a try at once: there a question comes later by it, and five minutes are less than a phone usually lies before somebody looks at it.
     */
    val retryMoments: List<Long> = listOf(3_000, 6_000, 12_000, 24_000, 48_000, 96_000, 192_000),
    val retryEvery: Long = 5 * 60_000,
    /** Each try is a random part of this later, so that a restarted server isn't met by all its devices at once. */
    val retrySpreadMillis: Long = 2_000,
    /** Without a connection for this long a server is offline, however many tries that was. */
    val offlineAfterMillis: Long = Limits.OFFLINE_AFTER_MS,
    /** In place of [retryEvery] while the versions don't fit: only an update helps, and opening the app tries at once anyway. */
    val versionsEvery: Long = 30 * 60_000,
    /** After "restarting": a random moment between these, so that all devices don't come at once. */
    val restartMinMillis: Long = 1_000,
    val restartMaxMillis: Long = 3_000,
    /** After "too many connections": within it the 90 s of silence have closed the first dead ones on average. */
    val tooManyMillis: Long = 60_000,
    /** A network just joined often carries nothing yet: the direct way is looked for at once, and once more after this. */
    val lookAgainMillis: Long = 30_000,
    /** With a page opened in the app, the direct way is looked for if the last look is older than this. */
    val lookOpenedMillis: Long = 5 * 60_000,
    /** A connection that breaks sooner than this has broken soon: [shakyAfter] of them in a row make its way shaky ([ShakyWays]). */
    val brokeSoonMillis: Long = 2 * 60_000,
    val shakyAfter: Int = 3,
    /** One connection that lasts this long proves the way again. */
    val steadyMillis: Long = 10 * 60_000,
    /** Whatever broke it, an hour later it gets its turn again. */
    val shakyMillis: Long = 60 * 60_000,
    /** How often it is looked whether every answer has come before switching ways, so work under way isn't disturbed. */
    val switchWaitStepMillis: Long = 1_000,
    /** A download from which nothing has come for this long is cut: three goes at the slow way. */
    val transferIdleMillis: Long = 30_000,
    /** A keychain (or a phone's protected store) that hasn't answered in this long is taken as hung: a person has typed a password in it. */
    val keychainMillis: Long = 60_000,
    /** With "stay connected" off, the connections end this long after the app left the front: a look at a message and back keeps them. */
    val leaveMillis: Long = 15_000,
) {
    /** The next try of a break that began at [since], as seen [now]; without its random part. */
    fun nextTry(since: LocalAt, now: LocalAt, every: Long = retryEvery): LocalAt =
        retryMoments.firstOrNull { since + it > now }?.let { since + it } ?: (now + every)
}

/** What a [Connections] is made of: the platform's parts and this app's identity. */
class Environment(
    val clock: Clock,
    val network: NetworkMonitor,
    val keys: DeviceKeys,
    val files: FileStore,
    val app: AppIdentity,
    val resolver: NameResolver = SystemResolver,
    val random: Random = Random.Default,
    val timings: Timings = Timings(),
)
