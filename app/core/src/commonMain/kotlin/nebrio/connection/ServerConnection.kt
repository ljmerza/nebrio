package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.sync.withLock
import nebrio.model.common.ClockOffset
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.model.connection.EndReason
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.model.connection.ServerFacts
import nebrio.model.connection.ServerPicture
import nebrio.model.connection.ServerRecord
import nebrio.model.connection.ServerView
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.model.wire.ChangesChanged
import nebrio.model.wire.Decoded
import nebrio.model.wire.ForgetMe
import nebrio.model.wire.HelloAnswer
import nebrio.model.wire.HelloFrame
import nebrio.model.wire.LiveFrame
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.TickFrame
import nebrio.model.wire.Interpreter
import nebrio.sending.RequestIds
import nebrio.sending.Requests

/**
 * Things that cut a wait short or end a live connection, handed in by the hub. [Disconnected]: the person's own choice was
 * written to the record, or taken back there. [Left]: the app went away and isn't to stay connected; it ends when the
 * app is opened.
 */
enum class Nudge { OtherNetwork, /** Home or a chat was opened in the app. */ PageOpened, AppOpened, ScreenOn, RetryPressed, KeychainRetry, Disconnected, Left, Stop }

/**
 * What else the person is told beside [Reachability]: values, never sentences. The words are made for the computer
 * ("your Mac") where they are shown.
 */
enum class ConnectionNote {
    /** "Nebrio is running but turned off its way in". */
    WayInTurnedOff,
    /** The server is restarting or updating. */
    ServerRestarting,
    /** Too many connections; waiting a minute. */
    TooManyConnections,
    /** The server closed for a reason only the person can mend, in its own words ([ServerConnection.said]). */
    ServerSaid,
    /** The device key is gone from the protected store: pairing again is needed. */
    KeyGone,
    /** A certificate made just now isn't taken either: "secure connection failed", never "removed". */
    CertificateNotTaken,
    /** The server is too busy for a new certificate now (`wait_first`). */
    CertificateWaits,
}

/** What a server's connection reports besides its picture. */
sealed interface News {
    /** A new snapshot replaced the whole picture (after any gap): what isn't in it is gone (PROTOCOL.md §3.2). */
    data class Replaced(val picture: ServerPicture) : News
    /** An event after the snapshot, already applied to the picture. */
    data class Event(val event: ServerEvent) : News
}

/** The records, as the hub keeps them (persisted). */
interface RecordBook {
    fun record(key: ServerKey): ServerRecord?
    fun update(key: ServerKey, change: (ServerRecord) -> ServerRecord): ServerRecord?
    fun lastWorked(key: ServerKey): Address?
    fun worked(key: ServerKey, address: Address)
}

/**
 * One server's connection: finding the way, the live WebSocket, its snapshot and numbered events, gaps, silence, ticks,
 * retries with a countdown, every close code, certificate renewal, and moving to the direct way (PROTOCOL.md §3, DESIGN
 * §5). Runs on [scope] until [stop]. Its picture is kept while away, marked old ([ServerView.live] false).
 */
class ServerConnection internal constructor(
    val key: ServerKey,
    private val env: Environment,
    private val book: RecordBook,
    private val log: ConnectionLog,
    private val scope: CoroutineScope,
    /** Forgotten-server mode: connect only to send `server.forget_me`, then call [onForgetDone]. */
    private val forgetMode: Boolean = false,
    /** Called once in forget mode: with the key when the server was told, with null when it couldn't be reached this time. */
    private val onForgetDone: (ServerKey?) -> Unit = {},
    /**
     * Called inside every publication of [view], before it returns (the hub's list is updated in the same step, so it is
     * never behind the server's own view).
     */
    private val onView: () -> Unit = {},
) {
    internal val clock = env.clock
    private val t = env.timings
    private val cache = PictureCache(env.files, key)
    private val offsets = ClockOffsets()

    private val reach = MutableStateFlow<Reachability>(if (!forgetMode && book.record(key)?.disconnectedAt != null) Reachability.DisconnectedByPerson else Reachability.Connecting)
    private val picture = MutableStateFlow(if (forgetMode) null else cache.load(ClockOffset(0)))
    private val viewFlow = MutableStateFlow(ServerView(book.record(key)!!, reach.value, picture.value))
    private val liveFlow = MutableStateFlow<LiveSession?>(null)
    private val noteFlow = MutableStateFlow<ConnectionNote?>(null)
    private val saidFlow = MutableStateFlow<String?>(null)
    private val newsFlow = MutableSharedFlow<News>(extraBufferCapacity = NewsAhead)
    private val nudges = Channel<Nudge>(Channel.UNLIMITED)

    /** The server as screens read it: record, reachability, picture (old while away). */
    val view: StateFlow<ServerView> get() = viewFlow
    val reachability: StateFlow<Reachability> get() = reach
    val note: StateFlow<ConnectionNote?> get() = noteFlow
    /** For [ConnectionNote.ServerSaid], and there before it: the sentence the server closed with, made fit to be seen. Null: it closed without one. */
    val said: StateFlow<String?> get() = saidFlow
    val news: SharedFlow<News> get() = newsFlow
    /** The live connection once its snapshot has arrived; null otherwise. */
    val live: StateFlow<LiveSession?> get() = liveFlow
    val requests = Requests(clock, liveFlow, { r -> if (r.cause == Refusal.Cause.DeviceUnknown) unpairNow() }, { picture.value?.facts?.features })

    /**
     * Tests only: called as a frame of the live connection is heard, with the moment it is heard, before
     * anything is done with it.
     */
    @Volatile internal var heardSeam: ((Long) -> Unit)? = null
    /**
     * Tests only: called when the watchdog wakes, with the moment, before it judges the silence. A test holds
     * it there to make the order "a frame heard at the moment the watchdog is due" happen every time.
     */
    @Volatile internal var watchdogSeam: (suspend (Long) -> Unit)? = null

    private var job: Job? = null
    /** Every publication of the view is one step: read what it is made of and write it under this lock. */
    private val viewLock = Any()
    private val downListeners = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
    private val upListeners = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()
    private val tlsMutex = kotlinx.coroutines.sync.Mutex()
    private var client: TlsClient? = null
    private var clientFor: Pair<List<ServerRecord.Pin>, ByteArray>? = null
    private val shaky = ShakyWays(t)
    /** A page was opened in the app: whoever is looking for the direct way may look again. */
    private val pages = Channel<Unit>(Channel.CONFLATED)
    /** When the device last came into another network. */
    @Volatile private var joinedAt: LocalAt = Long.MIN_VALUE / 2
    /** The app went away and isn't to stay connected ([Nudge.Left]). */
    @Volatile private var left = false
    /** Connected is what the person wants: they didn't disconnect this server, and the app is here or may stay connected. */
    private val wanted: Boolean get() = !left && (forgetMode || book.record(key)?.disconnectedAt == null)
    @Volatile private var stopped = false

    companion object {
        /** Characters shown of a close's own words: WebSocket gives it 123 bytes, so nothing honest is cut. */
        const val MaxSaid = 123
        private const val NothingAsked = Long.MIN_VALUE
        /** Events kept for whoever hears them late: a full second of the busiest server, so that hearing never holds the connection. */
        private const val NewsAhead = 1024
    }

    fun start() {
        if (job != null) return
        job = scope.launch {
            coroutineScope {
                val watcher = launch { followNetwork() }
                try { run() } finally { watcher.cancel(); goneDown() }
            }
        }
    }

    fun nudge(n: Nudge) { nudges.trySend(n) }

    /** Ends everything for this server (forgotten, or the app closing). */
    suspend fun stop() {
        stopped = true
        val s = liveFlow.value
        // Not live first, then the channel goes, then the socket.
        goneDown()
        nudge(Nudge.Stop)
        s?.close()
        job?.cancelAndJoin()
        goneDown()
        routesImpl.endAll()
        cache.flush()
        client?.close()
    }

    /**
     * The same as [stop], without waiting (the app closing on the window's thread): the server is told at once
     * (the socket's close goes out on its own thread), the loop is cancelled, and what must last is written now (the
     * picture's last events). The loop ends on its own a moment later.
     */
    fun stopNow() {
        stopped = true
        val s = liveFlow.value
        goneDown()
        nudge(Nudge.Stop)
        s?.close()
        job?.cancel()
        routesImpl.endAll()
        cache.flush()
        client?.close()
    }

    /** The record changed (from the hub): republish the view. */
    fun recordChanged() = publish()

    private fun publish() {
        synchronized(viewLock) {
            // A forgotten server's record is gone first: its last view still has to say it isn't live.
            val r = book.record(key) ?: viewFlow.value.record
            viewFlow.value = ServerView(r, reach.value, picture.value, keychainFlow.value)
            onView()
        }
    }

    /**
     * The one way reachability changes. Live only with a channel: [Reachability.Connected] is set only after
     * the channel ([liveFlow]) is; anything else is published first, and only then does the channel end and go, so nobody
     * sees the server live without a channel, nor a channel gone while it is shown live. Chats are told before the view.
     */
    private fun setReach(r: Reachability, keychain: nebrio.model.connection.KeychainTrouble? = null) {
        val goingDown = r !is Reachability.Connected && (reach.value is Reachability.Connected || liveFlow.value != null)
        if (goingDown) downListeners.forEach { runCatching { it() } }
        synchronized(viewLock) {
            reach.value = r
            // Why it waits for the keychain, in the same view (null once it doesn't).
            keychainFlow.value = if (r == Reachability.WaitingForKeychain) keychain else null
            val rec = book.record(key) ?: viewFlow.value.record
            viewFlow.value = ServerView(rec, r, picture.value, keychainFlow.value); onView()
        }
        if (r !is Reachability.Connected) retire() else upListeners.forEach { runCatching { it() } }
    }

    /** The channel ends and goes; only ever after the view stopped saying live. */
    private fun retire() {
        val s = liveFlow.value ?: return
        s.ended.complete(Unit)
        liveFlow.compareAndSet(s, null)
    }

    /** Whatever happened, a connection that is over isn't shown live and has no channel. */
    private fun goneDown() {
        if (reach.value is Reachability.Connected) setReach(Reachability.Reconnecting(0, clock.now())) else retire()
    }

    /** Told, before a live server is shown otherwise (the chats mark their copies not live in the same step). */
    internal fun onGoingDown(listener: () -> Unit) { downListeners += listener }

    /** Told once a server is shown live (after the publication). */
    internal fun onGoingUp(listener: () -> Unit) { upListeners += listener }

    private val keychainFlow = MutableStateFlow<nebrio.model.connection.KeychainTrouble?>(null)
    /** Why this server waits for the keychain ([Reachability.WaitingForKeychain]); null when it doesn't. */
    val keychain: StateFlow<nebrio.model.connection.KeychainTrouble?> get() = keychainFlow

    // =================================================================================================================
    // The loop

    private sealed interface TryOutcome {
        data class Live(val session: LiveSession) : TryOutcome
        data class Failed(val perRoute: Map<Route, OfflineReason>, val note: ConnectionNote? = null) : TryOutcome
        data class VersionsApart(val update: PairingFailure.VersionsApart.Side) : TryOutcome
        data object Unpaired : TryOutcome
        /** Nothing to try with: the key is gone. Wait for the person. */
        data class Stuck(val note: ConnectionNote) : TryOutcome
        /** The keychain said no to the key: wait for it. */
        data class Keychain(val trouble: nebrio.model.connection.KeychainTrouble) : TryOutcome
    }

    /** Shown waiting for the keychain, with why, until it may be open (the person, the app opened, the platform). */
    private suspend fun waitForKeychain(trouble: nebrio.model.connection.KeychainTrouble) {
        setReach(Reachability.WaitingForKeychain, trouble)
        waitForNudge(setOf(Nudge.KeychainRetry, Nudge.AppOpened, Nudge.RetryPressed))
    }

    private sealed interface LiveEnd {
        data class Closed(val code: Int, val says: String) : LiveEnd
        data object Silence : LiveEnd
        data object Gap : LiveEnd
        data object BadSnapshot : LiveEnd
        data class Lost(val error: Throwable?) : LiveEnd
        data class Switched(val next: LiveSession, val first: String) : LiveEnd
        /** The person disconnected it, or the app went away and isn't to stay connected. */
        data object NotWanted : LiveEnd
        data object Stopped : LiveEnd
        data object ForgetDone : LiveEnd
    }

    private var failures = 0
    /** Since when there is no connection; null while there is one. */
    private var lostAt: LocalAt? = null
    /** From when the tries of this break are counted ([Timings.nextTry]); null: the next failure begins it. */
    private var countedFrom: LocalAt? = null
    /**
     * When the first of several connections ended that all broke soon. Only that one is followed by a try at once: a server that lets the app in and
     * closes again isn't hammered, though each time there was a connection.
     */
    private var breakingSince: LocalAt? = null
    private var apartSince: LocalAt? = null
    private var closedForVersions = false
    /** What the last try gave for each way, for the reason shown once it has lasted too long. */
    private var lastFound: Map<Route, OfflineReason> = emptyMap()
    /** The network the live connection was made on. */
    private var madeOn: Long = 0
    private var stickyReason: OfflineReason? = null

    private suspend fun run() {
        var nextAt: LocalAt = clock.now()
        var renewFirst = false
        lostAt = clock.now()
        while (!stopped) {
            val rec = book.record(key) ?: return
            if (rec.unpairedAt != null && !forgetMode) { setReach(Reachability.Unpaired); return }
            if (!wanted) {
                setReach(Reachability.DisconnectedByPerson)
                while (!wanted && !stopped) waitForNudge(null)
                failures = 0; lostAt = clock.now(); startAfresh(); nextAt = clock.now()
                continue
            }
            if (nextAt > clock.now()) waitUntil(nextAt)
            if (stopped) return
            if (!wanted) continue
            while (env.network.state.value.asleep && wanted && !stopped) waitForNudge(null)
            if (!wanted) continue
            if (env.network.state.value.none) {
                setReach(Reachability.Offline(OfflineReason.PHONE_NO_NETWORK, emptyMap(), null, clock.now()))
                while (env.network.state.value.none && wanted && !stopped) waitForNudge(null)
                // Only from here on could anything be reached: the break is counted anew.
                failures = 0; lostAt = clock.now(); lastFound = emptyMap()
                startAfresh(); nextAt = clock.now(); continue
            }
            if (reach.value is Reachability.Offline && (reach.value as Reachability.Offline).reason == OfflineReason.PHONE_NO_NETWORK) setReach(Reachability.Connecting)
            val outcome = offlineWhenDue({ clock.now() }) { tryOnce(rec, renewFirst) }
            renewFirst = false
            if (outcome !is TryOutcome.VersionsApart && !(outcome is TryOutcome.Live)) closedForVersions = false
            if (forgetMode && outcome !is TryOutcome.Live) { onForgetDone(null); return }
            when (outcome) {
                is TryOutcome.Keychain -> { waitForKeychain(outcome.trouble); nextAt = clock.now() }
                is TryOutcome.Unpaired -> { unpairNow(); return }
                is TryOutcome.Stuck -> {
                    setNote(outcome.note)
                    lastFound = emptyMap(); offline(null, OfflineReason.SERVER_TROUBLE)
                    waitForNudge(setOf(Nudge.AppOpened, Nudge.RetryPressed))
                    nextAt = clock.now()
                }
                is TryOutcome.VersionsApart -> {
                    nextAt = versionsApart(outcome.update)
                    if (nextAt == Long.MAX_VALUE) { waitForNudge(setOf(Nudge.AppOpened, Nudge.RetryPressed)); nextAt = clock.now() }
                }
                is TryOutcome.Failed -> {
                    outcome.note?.let { setNote(it) }
                    // Said at once, without waiting whether it lasts: a new certificate was tried and didn't help (PROTOCOL.md §1.3).
                    nextAt = failed(outcome.perRoute, atOnce = outcome.note == ConnectionNote.CertificateNotTaken)
                }
                is TryOutcome.Live -> {
                    var session = outcome.session
                    madeOn = env.network.state.value.generation
                    var first: String? = null
                    var previous: LiveSession? = null
                    while (true) {
                        val end = runLive(session, first, previous)
                        if (end is LiveEnd.Switched) {
                            log.add(key, name(), log.newGroup(), What.Ended(EndReason.SwitchedRoute, 1000, clock.now() - session.openedAt))
                            // The old one stays the channel until the new one's snapshot is in; that runLive closes it.
                            previous = session
                            session = end.next; first = end.first
                            madeOn = env.network.state.value.generation
                            continue
                        }
                        try {
                            val lived = clock.now() - session.openedAt
                            if (lostAt == null) lostAt = clock.now()
                            if (forgetMode) {
                                onForgetDone(if (end is LiveEnd.ForgetDone || (end is LiveEnd.Closed && end.code == CloseCodes.Removed)) key else null)
                                return
                            }
                            when (end) {
                                is LiveEnd.ForgetDone -> return
                                is LiveEnd.Stopped -> return
                                is LiveEnd.NotWanted -> {
                                    logEnd(if (left) EndReason.AppClosed else EndReason.PersonDisconnected, null, lived); nextAt = clock.now()
                                    setReach(Reachability.DisconnectedByPerson)
                                }
                                is LiveEnd.Closed -> {
                                    val r = afterClose(end.code, end.says, session, lived)
                                    if (r == null) return
                                    nextAt = r.first; renewFirst = r.second
                                }
                                else -> {
                                    val why = when (end) {
                                        LiveEnd.Silence -> EndReason.SilenceTimeout
                                        is LiveEnd.Lost -> EndReason.NetworkLost
                                        LiveEnd.Gap -> EndReason.Gap
                                        LiveEnd.BadSnapshot -> EndReason.Unreadable
                                    }
                                    logEnd(why, null, lived)
                                    val net = env.network.state.value
                                    if (!net.none && net.generation == madeOn) { shaky.on(net.generation); shaky.broke(session.address, lived, clock.now()) }
                                    nextAt = again(lived)
                                }
                            }
                        } finally {
                            // Shown as not live by now (each branch set its own state in one publication); then the
                            // channel goes and the sockets close.
                            goneDown()
                            if (session.closedWith == null) session.close()
                            previous?.close()
                        }
                        break
                    }
                }
            }
        }
    }

    /** After a close code (PROTOCOL.md §3.6): when to try next and whether to renew first; null = stop for good. */
    private fun afterClose(code: Int, says: String, session: LiveSession, lived: Long): Pair<LocalAt, Boolean>? {
        val now = clock.now()
        when (code) {
            CloseCodes.Removed -> { logEnd(EndReason.Removed, code, lived); unpairNow(); return null }
            CloseCodes.CredentialReplaced -> { logEnd(EndReason.CredentialReplaced, code, lived); return again(lived) to false }
            CloseCodes.VersionsApart -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                closedForVersions = true
                val at = versionsApart(PairingFailure.VersionsApart.Side.App)
                return (if (at == Long.MAX_VALUE) now + t.versionsEvery else at) to false
            }
            CloseCodes.CertificateNeeded -> { logEnd(EndReason.ClosedByServer, code, lived); return again(lived) to true }
            CloseCodes.Restarting -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                startAfresh()
                setNote(ConnectionNote.ServerRestarting)
                val at = now + t.restartMinMillis + env.random.nextLong(t.restartMaxMillis - t.restartMinMillis + 1)
                down(at); return at to false
            }
            CloseCodes.TooManyConnections -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                setNote(ConnectionNote.TooManyConnections)
                lastFound = mapOf(session.route to OfflineReason.SERVER_TROUBLE)
                val at = now + t.tooManyMillis
                down(at); return at to false
            }
            CloseCodes.WayInOff -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                setNote(ConnectionNote.WayInTurnedOff)
                return personMust(OfflineReason.WAY_IN_OFF, session, lived) to false
            }
            CloseCodes.FrameTooLarge -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                // Its answer is given here, before the connection is seen to end, so nothing sends it again.
                requests.tooLargeOn(session)
                return again(lived) to false
            }
            else -> {
                logEnd(EndReason.ClosedByServer, code, lived)
                return when (CloseCodes.kind(code)) {
                    CloseCodes.Kind.ComesAgain -> again(lived)
                    // What to do first isn't known here: waited as after too many, so that nothing is asked for on a guess.
                    CloseCodes.Kind.SomethingFirst -> (now + t.tooManyMillis).also { lastFound = mapOf(session.route to OfflineReason.SERVER_TROUBLE); down(it) }
                    CloseCodes.Kind.PersonMust -> {
                        setNote(ConnectionNote.ServerSaid, PairingLinks.cleanClaim(says, MaxSaid).ifEmpty { null })
                        personMust(OfflineReason.SERVER_TROUBLE, session, lived)
                    }
                } to false
            }
        }
    }

    private fun setNote(n: ConnectionNote?, says: String? = null) { saidFlow.value = says; noteFlow.value = n }

    /** After a close that says nothing about what to do but come again: at once, or later when it keeps happening. */
    private fun again(lived: Long): LocalAt = afterDrop(lived).also(::down)

    /** Offline at once, with [why] for as long as nothing else is heard: only the person can mend it. Tried again as after a failed try. */
    private fun personMust(why: OfflineReason, session: LiveSession, lived: Long): LocalAt {
        val now = clock.now()
        stickyReason = why
        lastFound = mapOf(session.route to why)
        val at = afterDrop(lived).takeIf { it > now } ?: nextTry()
        offline(at)
        return at
    }

    /** When to try after a connection that lasted [lived] ended: at once, unless it is one of several that broke soon. */
    private fun afterDrop(lived: Long): LocalAt {
        val now = clock.now()
        val since = breakingSince?.takeIf { lived < t.brokeSoonMillis }
        breakingSince = since ?: now
        countedFrom = since ?: now
        return if (since == null) now else nextTry()
    }

    /** Something changed (a network, the app opened, the person pressed, a restart said): the tries are counted from the next one. */
    private fun startAfresh() { countedFrom = null; breakingSince = null; apartSince = null }

    private fun nextTry(): LocalAt { val now = clock.now(); return spread(t.nextTry(countedFrom ?: now.also { countedFrom = it }, now)) }

    private fun spread(at: LocalAt): LocalAt = at + env.random.nextLong(t.retrySpreadMillis + 1)

    /** Versions too far apart: tried like any break at first, in case an update is under way, then twice an hour; not at all on a battery saver (then only the person or an update brings a try). */
    private fun versionsApart(update: PairingFailure.VersionsApart.Side): LocalAt {
        setReach(Reachability.VersionsApart(update, picture.value?.appOffer))
        if (env.network.state.value.batterySaver) return Long.MAX_VALUE
        val now = clock.now()
        return spread(t.nextTry(apartSince ?: now.also { apartSince = it }, now, t.versionsEvery))
    }

    private fun logEnd(why: EndReason, code: Int?, lived: Long) = log.add(key, name(), log.newGroup(), What.Ended(why, code, lived))

    private fun failed(perRoute: Map<Route, OfflineReason>, atOnce: Boolean): LocalAt {
        failures++
        lastFound = perRoute
        val at = nextTry()
        if (atOnce) offline(at) else down(at)
        return at
    }

    /** Not connected, tried again [at]: reconnecting at first, offline once it has lasted. */
    private fun down(at: LocalAt) { if (clock.now() >= offlineFrom()) offline(at) else setReach(Reachability.Reconnecting(failures, at)) }
    private fun offlineFrom(): LocalAt = (lostAt ?: clock.now()) + t.offlineAfterMillis

    /** [at] null: nothing is tried until the person does something. */
    private fun offline(at: LocalAt?, reason: OfflineReason = stickyReason ?: Failures.overall(lastFound.values)) =
        setReach(Reachability.Offline(reason, lastFound, at, lostAt ?: clock.now()))

    /** Does [block]; should the break come to last too long meanwhile, the server is shown offline at that very moment, not when the try or the wait is over. */
    private suspend fun <T> offlineWhenDue(at: () -> LocalAt, block: suspend () -> T): T = coroutineScope {
        val due = if (reach.value is Reachability.Reconnecting || reach.value == Reachability.Connecting) launch { clock.delayUntil(offlineFrom()); offline(at()) } else null
        try { block() } finally { kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { due?.cancelAndJoin() } }
    }

    /** Marks the pairing over: only `device_unknown` and [CloseCodes.Removed] come here (CS-8). */
    private fun unpairNow() {
        if (forgetMode) return
        // The record first, then the reachability, whose publication carries it: whoever sees "unpaired" sees when.
        book.update(key) { it.copy(unpairedAt = it.unpairedAt ?: clock.now()) }
        setReach(Reachability.Unpaired)
    }

    private fun name(): String = picture.value?.facts?.name ?: book.record(key)?.let { it.lastName ?: it.pairedName } ?: ""

    // =================================================================================================================
    // Waiting

    private suspend fun waitUntil(at: LocalAt) {
        val started = clock.now()
        val cut: Nudge? = offlineWhenDue({ at }) { coroutineScope {
            val timer = async { clock.delayUntil(at); null }
            val n = async { waitNudge(setOf(Nudge.OtherNetwork, Nudge.AppOpened, Nudge.ScreenOn, Nudge.RetryPressed, Nudge.Stop, Nudge.Disconnected, Nudge.Left, Nudge.KeychainRetry)) }
            val r = select<Nudge?> { timer.onAwait { it }; n.onAwait { it } }
            timer.cancel(); n.cancel(); r
        } }
        val words = when (cut) {
            Nudge.OtherNetwork -> "network"; Nudge.AppOpened -> "app opened"; Nudge.ScreenOn -> "screen on"
            Nudge.RetryPressed -> "retry pressed"; else -> null
        }
        if (words != null) startAfresh()
        if (at > started) log.add(key, name(), log.newGroup(), What.Waiting(clock.now() - started, words))
    }

    private suspend fun waitForNudge(kinds: Set<Nudge>?) {
        waitNudge(kinds?.plus(setOf(Nudge.Stop, Nudge.Disconnected, Nudge.Left)))
    }

    private suspend fun waitNudge(kinds: Set<Nudge>?): Nudge {
        while (true) {
            val n = nudges.receive()
            note(n)
            if (kinds == null || n in kinds) return n
        }
    }

    /** Whether the app is away without staying connected, by the order the nudges came in. */
    private fun note(n: Nudge) { if (n == Nudge.Left) left = true else if (n == Nudge.AppOpened || n == Nudge.RetryPressed) left = false }

    private suspend fun followNetwork() {
        var last = env.network.state.value
        // The log's story starts with the network the phone is on.
        if (!forgetMode) log.add(key, name(), log.newGroup(), What.OtherNetwork(last.seen()))
        env.network.state.collect { s ->
            if (s.generation != last.generation || s.kind != last.kind || s.asleep != last.asleep) {
                if (s.kind != last.kind || s.vpn != last.vpn || s.generation != last.generation) log.add(key, name(), log.newGroup(), What.OtherNetwork(s.seen()))
                if (s.generation != last.generation || s.kind != last.kind) joinedAt = clock.now()
                last = s
                nudge(Nudge.OtherNetwork)
            }
        }
    }

    // =================================================================================================================
    // One try: find the way, renew if needed, open the live socket

    private suspend fun tls(rec: ServerRecord): TlsClient = tlsMutex.withLock { tlsLocked(rec) }

    private suspend fun tlsLocked(rec: ServerRecord): TlsClient {
        val credential = credentialFor(rec)
        val k = rec.pins to rec.certificate.der
        val c = client
        if (c != null && clientFor?.first == k.first && clientFor?.second.contentEquals(k.second)) return c
        c?.fresh()
        val made = Tls.client({ book.record(key)?.pins ?: emptyList() }, { credential }, clock, PrivateOnlyDns(env.resolver))
        client = made; clientFor = k
        return made
    }

    /**
     * The device's certificate with its key. The key is asked for through [Keychain] (a no throws
     * [KeychainProblem]), and a key that isn't the one the certificate was made for is not used ([KeychainTrouble.Lying]).
     */
    private suspend fun credentialFor(rec: ServerRecord): DeviceCredential? {
        val key = existingKey() ?: return null
        val certificate = certificateFromDer(rec.certificate.der)
        if (certificate.publicKey != key.publicKey) throw KeychainProblem(nebrio.model.connection.KeychainTrouble.Lying)
        return DeviceCredential(certificate, key.privateKey)
    }

    /** The installation's key, through [Keychain]; null when it is gone. */
    private suspend fun existingKey(): nebrio.platform.DeviceKey? = Keychain.ask(clock, t) { env.keys.existing(env.app.keyAlias) }

    private sealed interface Answered {
        data class Hello(val answer: HelloAnswer) : Answered
        data class Apart(val update: PairingFailure.VersionsApart.Side) : Answered
    }

    private suspend fun probe(http: ServerHttp, c: Candidate, group: Long): Probe<Answered> {
        val started = clock.now()
        val r = http.hello(c.address, started + c.timeoutMillis)
        val took = clock.now() - started
        fun tried(result: TryResult, detail: String?) = log.add(key, name(), group, What.Tried(c.route, c.address.host, c.address.port, result, took, detail))
        return when (r) {
            is HttpResult.Ok -> {
                if (!r.value.speaksOurs) {
                    tried(TryResult.VersionsApart, null)
                    Probe.Stop(Answered.Apart(PairingLinks.sideToUpdate(r.value.speaks)))
                } else { tried(TryResult.Connected, null); Probe.Win(Answered.Hello(r.value)) }
            }
            is HttpResult.TurnedDown -> { tried(TryResult.ServerTrouble, "status ${r.status}"); Probe.Lose(OfflineReason.SERVER_TROUBLE) }
            is HttpResult.NotNebrio -> { tried(TryResult.NotNebrio, "status ${r.status}"); Probe.Lose(OfflineReason.NOT_RUNNING) }
            is HttpResult.Failed -> { tried(r.result, r.detail); Probe.Lose(Failures.reasonOf(r.result)) }
        }
    }

    /** A no of the keychain, whichever it is and wherever in a try, is waited for; the loop never ends for one. */
    private suspend fun tryOnce(rec0: ServerRecord, renewFirst: Boolean): TryOutcome =
        try { tryOnceAsked(rec0, renewFirst) } catch (e: KeychainProblem) { TryOutcome.Keychain(e.trouble) }

    private suspend fun tryOnceAsked(rec0: ServerRecord, renewFirst: Boolean): TryOutcome {
        var rec = rec0
        val group = log.newGroup()
        if (credentialFor(rec) == null) return TryOutcome.Stuck(ConnectionNote.KeyGone)
        val net = env.network.state.value
        shaky.on(net.generation)
        val cands = Routes.candidates(rec, net, t) { shaky.shaky(it, clock.now()) }
        if (cands.isEmpty()) return TryOutcome.Failed(mapOf())
        val http = ServerHttp(tls(rec).fresh(), clock)
        val race = Routes.race(cands, clock, t.pairedAfterMillis) { c -> probe(http, c, group) }
        val winner: Candidate = when (race) {
            is RaceResult.Won -> race.candidate
            is RaceResult.AllFailed -> return TryOutcome.Failed(race.perRoute)
            is RaceResult.Stopped -> return TryOutcome.VersionsApart((race.value as Answered.Apart).update)
        }
        if (reach.value is Reachability.VersionsApart && !closedForVersions) setReach(Reachability.Reconnecting(0, clock.now()))
        var renewed = false
        val now = clock.now()
        if (renewFirst || now >= rec.certificate.renewFrom) {
            when (val r = renew(rec, winner, group)) {
                null -> { renewed = true; rec = book.record(key) ?: return TryOutcome.Failed(mapOf()) }
                else -> return r
            }
        }
        while (true) {
            val openedFrom = clock.now()
            val opened = open(rec, winner)
            val took = clock.now() - openedFrom
            fun tried(result: TryResult, detail: String) = log.add(key, name(), group, What.Tried(winner.route, winner.address.host, winner.address.port, result, took, detail))
            when (opened) {
                is HttpResult.Ok -> return TryOutcome.Live(opened.value)
                is HttpResult.Failed -> {
                    tried(opened.result, opened.detail)
                    return TryOutcome.Failed(mapOf(winner.route to Failures.reasonOf(opened.result)))
                }
                is HttpResult.NotNebrio -> {
                    tried(TryResult.NotNebrio, "status ${opened.status}")
                    return TryOutcome.Failed(mapOf(winner.route to OfflineReason.NOT_RUNNING))
                }
                is HttpResult.TurnedDown -> {
                    val cause = opened.refusal?.cause
                    val result = when {
                        cause == Refusal.Cause.DeviceUnknown -> TryResult.DeviceUnknown
                        cause == Refusal.Cause.VersionMismatch -> TryResult.VersionsApart
                        opened.status in 401..403 -> TryResult.SecureConnectionFailed
                        else -> TryResult.ServerTrouble
                    }
                    tried(result, opened.refusal?.causeRaw?.let { PairingLinks.cleanClaim(it, ConnectionLog.MaxDetail) } ?: "status ${opened.status}")
                    when {
                        cause == Refusal.Cause.DeviceUnknown -> return TryOutcome.Unpaired
                        cause == Refusal.Cause.VersionMismatch ->
                            return TryOutcome.VersionsApart(if (opened.refusal.update == Refusal.UpdateSide.Server) PairingFailure.VersionsApart.Side.Server else PairingFailure.VersionsApart.Side.App)
                        // A new certificate mends it once in one go: whoever turns down that one, too, would turn down the next.
                        cause == Refusal.Cause.CertificateNeeded -> {
                            if (renewed) return TryOutcome.Failed(mapOf(winner.route to OfflineReason.SERVER_TROUBLE), ConnectionNote.CertificateNotTaken)
                            when (val r = renew(rec, winner, group)) {
                                null -> { renewed = true; rec = book.record(key) ?: return TryOutcome.Failed(mapOf()) }
                                else -> return r
                            }
                        }
                        else -> return TryOutcome.Failed(mapOf(winner.route to OfflineReason.SERVER_TROUBLE))
                    }
                }
            }
        }
    }

    private suspend fun open(rec: ServerRecord, c: Candidate): HttpResult<LiveSession> =
        LiveSession.open(tls(rec), c.route, c.address, clock, clock.now() + t.upgradeMillis)

    /** Gets the next certificate for the device's key, silently (PROTOCOL.md §2.2): the one it has shows the key, also when it has ended. Null = done. */
    private suspend fun renew(rec: ServerRecord, c: Candidate, group: Long): TryOutcome? {
        val r = ServerHttp(tls(rec), clock).certificate(c.address, clock.now() + t.httpMillis)
        return when (r) {
            is HttpResult.Ok -> {
                val der = java.util.Base64.getDecoder().decode(r.value.certificate)
                book.update(key) { it.copy(certificate = ServerRecord.DeviceCertificate(der, r.value.notAfter, r.value.renewFrom)) }
                log.add(key, name(), group, What.CertificateRenewed)
                null
            }
            is HttpResult.TurnedDown -> when (r.refusal?.cause) {
                Refusal.Cause.DeviceUnknown -> TryOutcome.Unpaired
                Refusal.Cause.WaitFirst -> TryOutcome.Failed(mapOf(c.route to OfflineReason.SERVER_TROUBLE), ConnectionNote.CertificateWaits)
                else -> TryOutcome.Failed(mapOf(c.route to OfflineReason.SERVER_TROUBLE))
            }
            is HttpResult.NotNebrio -> TryOutcome.Failed(mapOf(c.route to OfflineReason.NOT_RUNNING))
            is HttpResult.Failed -> TryOutcome.Failed(mapOf(c.route to Failures.reasonOf(r.result)))
        }
    }

    private val routesImpl = RoutesImpl(object : RouteWay {
        override val clock: Clock get() = env.clock
        override val timings: Timings get() = env.timings
        override suspend fun <T> way(block: suspend (TlsClient, Address) -> T): T? = connected(block)
        override suspend fun <T> wayOffline(block: suspend (TlsClient, Address) -> T): T? {
            val rec = book.record(key) ?: return null
            val address = liveFlow.value?.address ?: book.lastWorked(key) ?: rec.directAddresses.firstOrNull() ?: rec.pairedAddress ?: return null
            val client = try { tls(rec) } catch (_: KeychainProblem) { return null }
            return block(client.fresh(), address)
        }
    })

    /**
     * Runs [block] with a client that begins with a handshake and the address the live connection uses; null when it isn't connected.
     * A no of the protected store to the client's key is "not connected" too, never thrown.
     */
    private suspend fun <T> connected(block: suspend (TlsClient, Address) -> T): T? {
        val address = liveFlow.value?.address ?: return null
        val rec = book.record(key) ?: return null
        val client = try { tls(rec) } catch (_: KeychainProblem) { return null }
        return block(client.fresh(), address)
    }

    /**
     * This server's other routes (PROTOCOL.md §2.4, §8): over its pinned, mutual TLS, at the
     * address its live connection uses now; [RouteResult.NotConnected] when it isn't connected. They end with it ([stop]).
     */
    val routes: ServerRoutes get() = routesImpl

    /** HTTP beside the live connection (uploads), on the connected address; null when not connected. */
    suspend fun <T> http(block: suspend (ServerHttp, Address) -> T): T? =
        connected { client, address -> block(ServerHttp(client, clock), address) }

    // =================================================================================================================
    // The live connection

    /**
     * One live connection until it ends. [previous] is the connection it replaces when moving to the direct way: it stays
     * the request channel until this one's snapshot is in, then closes.
     */
    private suspend fun runLive(session: LiveSession, firstFrame: String?, previous: LiveSession? = null): LiveEnd = coroutineScope {
        val end = CompletableDeferred<LiveEnd>()
        val snapshotSeen = java.util.concurrent.atomic.AtomicBoolean(false)
        var seq = 0L
        session.lastSignOfLife = clock.now()
        if (!wanted) end.complete(LiveEnd.NotWanted)
        // When the tick sent on opening the app left, until anything is heard after it.
        val askedAt = java.util.concurrent.atomic.AtomicLong(NothingAsked)
        if (firstFrame == null) {
            sayHello(session)
        }

        fun handle(text: String): LiveEnd? {
            val now = clock.now()
            heardSeam?.invoke(now)
            // A connection silent past its limit is dead (PROTOCOL.md §3.1 `tick`), whether the watchdog or a late frame is
            // first to see it: a frame that comes just as an hour of silence ends doesn't make that hour forgotten.
            val limit = if (snapshotSeen.get()) t.silenceMillis else t.snapshotMillis
            if (now >= session.lastSignOfLife + limit) return LiveEnd.Silence
            askedAt.get().let { asked -> if (asked != NothingAsked && now >= asked + t.openedSilenceMillis) return LiveEnd.Silence }
            askedAt.set(NothingAsked)
            session.lastSignOfLife = now
            when (val d = Interpreter.readLive(text)) {
                is Decoded.Failed -> {
                    if (!snapshotSeen.get()) return LiveEnd.BadSnapshot
                    // Dropped, but its number counts: nothing was missed, one unit is only older than the server's.
                    val lost = Unread.of(text) ?: return null
                    if (lost.seq != seq + 1) return LiveEnd.Gap
                    seq = lost.seq
                    picture.value = picture.value?.let { p -> Pictures.unread(p, lost, now) }; publish()
                    return null
                }
                is Decoded.Ok -> when (val f = d.value) {
                    is LiveFrame.Tick -> {
                        val off = offsets.reading(f.at, now)
                        picture.value = picture.value?.copy(clock = off, heardAt = now); publish()
                    }
                    is LiveFrame.Answer -> {
                        requests.answer(f)
                        picture.value = picture.value?.copy(heardAt = now); publish()
                    }
                    is LiveFrame.Event -> {
                        val e = f.event
                        if (!snapshotSeen.get()) {
                            if (e !is ServerEvent.Snapshot || e.seq != 1L) return LiveEnd.BadSnapshot
                            if (stopped) return LiveEnd.Stopped
                            snapshotSeen.set(true); seq = 1
                            offsets.reset()
                            val off = offsets.reading(e.serverTime, now)
                            val before = picture.value
                            val p = Pictures.begunFrom(e, now, off, before)
                            factsArrived(before?.facts, e.server)
                            picture.value = p
                            cache.snapshot(text, now, p.sessionsOld)
                            failures = 0; lostAt = null; countedFrom = null; stickyReason = null; lastFound = emptyMap(); setNote(null); apartSince = null; closedForVersions = false
                            book.worked(key, session.address)
                            log.add(key, name(), log.newGroup(), What.Settled(session.route, session.address.host, session.address.port, off.millis))
                            // The channel first, then "connected": whoever sees it live can send.
                            liveFlow.value = session
                            setReach(Reachability.Connected(session.route, session.address, now))
                            previous?.close()
                            newsFlow.tryEmit(News.Replaced(p))
                            if (forgetMode) scope.launch { sendForgetMe(end) }
                        } else {
                            if (e.seq != seq + 1) return LiveEnd.Gap
                            seq = e.seq
                            val before = picture.value ?: return LiveEnd.Gap
                            if (e is ServerEvent.ServerChanged) factsArrived(before.facts, e.server)
                            picture.value = Pictures.apply(before, e, now)
                            // A view of changes isn't part of the picture (whole and large): not kept with it.
                            if (e !is ChangesChanged) cache.event(text, now)
                            publish()
                            newsFlow.tryEmit(News.Event(e))
                        }
                    }
                }
            }
            return null
        }

        val reader = launch {
            if (firstFrame != null) handle(firstFrame)?.let { end.complete(it) }
            for (msg in session.incoming) {
                when (msg) {
                    is Incoming.Text -> handle(msg.text)?.let { end.complete(it) }
                    is Incoming.Ended -> end.complete(when (val how = msg.how) {
                        is SocketEnd.Closed -> LiveEnd.Closed(how.code, how.says)
                        is SocketEnd.Lost -> LiveEnd.Lost(how.error)
                    })
                }
                if (end.isCompleted) break
            }
        }
        val watchdog = launch {
            // A socket that takes nothing more is ending, and says so by itself: no tick is tried again, only the silence is still
            // watched. Tried at once again and again, it would never pause, and this connection could never be left.
            var takes = true
            while (true) {
                val limit = if (snapshotSeen.get()) t.silenceMillis else t.snapshotMillis
                val deadAt = session.lastSignOfLife + limit
                val tickAt = session.lastSentAt + t.tickMillis
                clock.delayUntil(if (takes) minOf(deadAt, tickAt) else deadAt)
                watchdogSeam?.invoke(clock.now())
                val now = clock.now()
                // The limit as it is now: the snapshot may have come while waiting.
                val patience = if (snapshotSeen.get()) t.silenceMillis else t.snapshotMillis
                if (now >= session.lastSignOfLife + patience) { end.complete(LiveEnd.Silence); break }
                if (takes && now >= session.lastSentAt + t.tickMillis) takes = session.send(Interpreter.write(TickFrame(now)))
            }
        }
        val watcher = launch {
            while (true) {
                val n = nudges.receive()
                note(n)
                if (!wanted) { end.complete(LiveEnd.NotWanted); continue }
                if (n == Nudge.PageOpened || n == Nudge.AppOpened) pages.trySend(Unit)
                when (n) {
                    // Someone looks: is it still there? Asked now, and heard of within a second of the way there and back.
                    Nudge.AppOpened, Nudge.ScreenOn -> {
                        val now = clock.now()
                        if (now >= session.lastSignOfLife + t.silenceMillis) end.complete(LiveEnd.Silence)
                        else if (snapshotSeen.get() && askedAt.compareAndSet(NothingAsked, now)) {
                            session.send(Interpreter.write(TickFrame(now)))
                            launch { clock.delayUntil(now + t.openedSilenceMillis); if (askedAt.get() == now) end.complete(LiveEnd.Silence) }
                        }
                    }
                    Nudge.OtherNetwork -> if (env.network.state.value.none) end.complete(LiveEnd.Lost(null))
                    Nudge.Stop -> end.complete(LiveEnd.Stopped)
                    else -> Unit
                }
            }
        }
        val upgrader = if (session.route == Route.PairedAddress && !forgetMode) launch { lookForDirect(session, end) } else null

        val e = end.await()
        reader.cancel(); watchdog.cancel(); watcher.cancel(); upgrader?.cancel()
        // Nothing is published or ended here: the loop sets the state the end calls for (one publication, so screens
        // never see a passing state), and only then does the channel end and go. The close code is set first,
        // for whoever waits on the channel's end (forgetting reads it).
        if (e is LiveEnd.Closed) session.closedWith = e.code
        cache.flush()
        if (e !is LiveEnd.Switched && e !is LiveEnd.ForgetDone && e !is LiveEnd.Stopped) {
            picture.value?.let { picture.value = it.copy(heardAt = session.lastSignOfLife) }
        }
        e
    }

    /** The first frame of a connection (PROTOCOL.md §3.1): who is here. */
    private fun sayHello(session: LiveSession) =
        session.send(Interpreter.write(HelloFrame(version = env.app.appVersion, versionCode = env.app.versionCode, platform = env.app.platform.wire)))

    private suspend fun sendForgetMe(end: CompletableDeferred<LiveEnd>) {
        when (requests.send(ForgetMe(RequestIds.next()))) {
            is Outcome.Succeeded, is Outcome.Refused -> end.complete(LiveEnd.ForgetDone)
            is Outcome.NotKnown -> Unit
        }
    }

    /** What the server says about itself updates its record: name, addresses, the stated address, a successor pin (DESIGN §5.1). */
    private fun factsArrived(before: ServerFacts?, f: ServerFacts) {
        val cleanName = PairingLinks.cleanClaim(f.name, PairingLinks.MaxName)
        val addresses = f.addresses.filter { !Addresses.isPublicLiteral(it.host) }.mapNotNull { a -> Addresses.normaliseHost(a.host)?.let { Address(it, a.port) } }
        val old = book.record(key) ?: return
        if (before != null && before.version != f.version) log.add(key, name(), log.newGroup(), What.VersionChanged(before.version, f.version))
        if (addresses.toSet() != old.directAddresses.toSet()) log.add(key, cleanName, log.newGroup(), What.AddressesChanged(addresses.size))
        book.update(key) { r ->
            var pins = r.pins
            val succ = f.identity.successor
            if (succ != null && pins.any { it.fingerprint.equals(f.identity.fingerprint, true) } && pins.none { it.fingerprint.equals(succ.fingerprint, true) }) {
                val fp = succ.fingerprint.lowercase()
                if (fp.length == 64 && fp.all { it in '0'..'9' || it in 'a'..'f' }) pins = pins + ServerRecord.Pin(fp, succ.notBefore, succ.notAfter)
            }
            val stated = f.statedAddress?.takeIf { !Addresses.isPublicLiteral(it.host) && it !in addresses }
            r.copy(lastName = cleanName, machine = f.machine, directAddresses = addresses, pins = pins, pairedAddress = stated ?: r.pairedAddress)
        }
    }

    /**
     * While the paired address holds, looks for the direct way when something makes it likelier (DESIGN §5.2): another network, a hotspot or a VPN
     * that went on or off, other addresses told by the server, or a page opened in the app after a while. In a pocket on the same network it never
     * looks. When the direct way answers, the live connection moves there once nothing is under way on the old one.
     */
    private suspend fun lookForDirect(session: LiveSession, end: CompletableDeferred<LiveEnd>) {
        data class Surroundings(val generation: Long, val kind: nebrio.model.connection.NetworkSeen.Kind, val vpn: Boolean, val hotspot: Boolean, val asleep: Boolean, val addresses: Set<Address>)
        fun around(net: nebrio.platform.NetworkState, v: ServerView) = Surroundings(net.generation, net.kind, net.vpn, net.phoneIsHotspot, net.asleep, v.record.directAddresses.toSet())
        val changes = env.network.state.combine(viewFlow, ::around)
        var known = around(env.network.state.value, viewFlow.value)
        // Connecting was a look of its own.
        var last = clock.now()
        var again: LocalAt? = (joinedAt + t.lookAgainMillis).takeIf { it > last }
        pages.tryReceive()
        while (true) {
            var changed = false; var opened = false
            coroutineScope {
                val due = again?.let { at -> async { clock.delayUntil(at) } }
                val change = async { changes.first { it != known } }
                select<Unit> {
                    change.onAwait { known = it; changed = true }
                    due?.onAwait { again = null }
                    pages.onReceive { opened = true }
                }
                due?.cancel(); change.cancel()
            }
            val now = clock.now()
            if (opened && now < last + t.lookOpenedMillis) continue
            if (changed) again = now + t.lookAgainMillis
            if (known.asleep) continue
            last = now
            if (moveToDirect(end)) return
        }
    }

    /** One look: true when there is nothing left to look for on this connection. */
    private suspend fun moveToDirect(end: CompletableDeferred<LiveEnd>): Boolean {
        val rec = book.record(key) ?: return true
        val net = env.network.state.value
        shaky.on(net.generation)
        val ways = Routes.direct(rec, net).filter { !shaky.shaky(it, clock.now()) }.map { Candidate(Route.Direct, it, Turn.AtOnce, t.directMillis) }
        if (ways.isEmpty()) return false
        // The keychain saying no to the key here only ends this looking; the loop waits for it on its next try.
        val http = ServerHttp(try { tls(rec).fresh() } catch (_: KeychainProblem) { return true }, clock)
        val group = log.newGroup()
        val won = Routes.race(ways, clock, 0) { c -> probe(http, c, group) } as? RaceResult.Won ?: return false
        // Work under way isn't disturbed: wait for answers in flight.
        while (requests.onTheirWay() > 0) clock.delayFor(t.switchWaitStepMillis)
        val opened = try { open(rec, won.candidate) } catch (_: KeychainProblem) { return true }
        val next = (opened as? HttpResult.Ok)?.value ?: return false
        sayHello(next)
        val first = try { clock.deadline(clock.now() + t.snapshotMillis) { next.incoming.receive() } } catch (_: ClockTimeoutException) { null }
        if (first !is Incoming.Text) { next.cancel(); return false }
        end.complete(LiveEnd.Switched(next, first.text))
        return true
    }
}
