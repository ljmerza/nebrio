package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import nebrio.model.chat.ConversationRef
import nebrio.model.common.MessageId
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId
import nebrio.model.connection.Address
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.ServerRecord
import nebrio.model.connection.ServerView
import nebrio.model.connection.Reachability
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.ChatPage
import nebrio.model.wire.ForgetMe
import nebrio.model.wire.Request
import nebrio.model.wire.ServerEvent
import nebrio.sending.LiveChannel
import nebrio.platform.LocalFiles
import nebrio.sending.Outbox
import nebrio.sending.OutboxLink
import nebrio.sending.RequestIds
import nebrio.sending.Requests
import nebrio.sending.Sent
import nebrio.sending.UploadHttp
import java.security.SecureRandom

/** One paired server: its connection, outbox and chats, each its own. */
class Server internal constructor(
    val key: ServerKey,
    val connection: ServerConnection,
    val outbox: Outbox,
    val chats: Chats,
    internal val scope: CoroutineScope,
    /** What agents changed, as followed now. */
    val changes: ChangesHub,
) {
    val view: StateFlow<ServerView> get() = connection.view
    val requests: Requests get() = connection.requests
    /** This server's other routes (PROTOCOL.md §2.4, §8): files, private views, the app file, the app's log, terminals. */
    val routes: ServerRoutes get() = connection.routes

    /** One request, sent once, with its outcome ([Outcome.NotKnown] when the connection drops first). */
    suspend fun <T> request(request: Request<T>): Outcome<T> = connection.requests.send(request)

    /** One request, sent once: [Sent.NotSent] when nothing left this app, else its outcome. */
    suspend fun <T> trySend(request: Request<T>): Sent<T> = connection.requests.trySend(request)

    /** One session's summary as the picture holds it; null when not on the list. */
    fun session(id: SessionId): Flow<SessionSummary?> = view.map { it.picture?.sessions?.get(id) }.distinctUntilChanged()
}

/** What forgetting a server came to. */
enum class ForgetResult {
    /** The server was told and removed this device. */
    ToldServer,
    /** The server couldn't be reached: forgotten here anyway; it still lists this device until it can be told (30 days). */
    ServerStillListsThisDevice,
}

/**
 * The apps' connection to servers, for the phone and the desktop alike: every paired server at once, each with its own
 * connection, picture, outbox and chats; pairing; forgetting; the connection log. Screens read flows; nothing here blocks
 * a thread. Start with [start]; end with [close].
 */
class Connections(
    private val env: Environment,
    private val scope: CoroutineScope,
    private val localFiles: LocalFiles = nebrio.platform.InMemoryLocalFiles(),
) {
    private val clock = env.clock
    private val store = ServerStore(env.files, clock)
    private val lock = Any()
    private val mutex = Mutex()
    private val records = LinkedHashMap<ServerKey, ServerRecord>()
    private val lastWorked = HashMap<ServerKey, Address>()
    private val forgotten = ArrayList<ForgottenServer>()
    private val servers = HashMap<ServerKey, Server>()
    private val forgetting = HashMap<ServerKey, ServerConnection>()
    private val serversFlow = MutableStateFlow<List<ServerView>>(emptyList())
    private val forgottenFlow = MutableStateFlow<List<ForgottenServer>>(emptyList())
    private val random = SecureRandom()
    private var damaged = false

    val log = ConnectionLog(env.files, clock)
    val pairing = Pairing(PairingHostImpl(), scope)

    /** Every paired server, in the order they were paired. */
    val views: StateFlow<List<ServerView>> get() = serversFlow
    /** Servers forgotten while they couldn't be told; kept 30 days only to tell them. */
    val forgottenServers: StateFlow<List<ForgottenServer>> get() = forgottenFlow
    /** `servers.json` was damaged and set aside: pairing again is needed. */
    val storeDamaged: Boolean get() = damaged

    /** Loads what was kept and starts connecting to every server. */
    fun start() {
        val saved = store.load()
        damaged = saved.damaged
        synchronized(lock) {
            saved.records.sortedBy { it.ordinal }.forEach { records[it.key] = it }
            lastWorked.putAll(saved.lastWorked)
            forgotten.addAll(saved.forgotten)
        }
        synchronized(lock) { records.keys.toList() }.forEach { startServer(it) }
        publish()
        scope.launch {
            var gen = env.network.state.value.generation
            env.network.state.collect { s -> if (s.generation != gen) { gen = s.generation; checkForgotten() } }
        }
        // The keychain opened (as the platform tells it): whatever waits for it goes on by itself.
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            var was = env.keys.keychain.value
            env.keys.keychain.collect { k -> if (k == null && was != null) keychainOpened(); was = k }
        }
        checkForgotten()
    }

    /** Ends every connection (the app closing). What is on disk stays. */
    suspend fun close() {
        val all = synchronized(lock) { servers.values.toList() }
        for (s in all) { s.connection.stop(); s.scope.coroutineContext[Job]?.cancelAndJoin() }
        synchronized(lock) { forgetting.values.toList() }.forEach { it.stop() }
    }

    /**
     * Tells every connection to end, without waiting ([close] waits): each server is told at once and what must
     * last is written. What is on disk stays.
     */
    fun stopAll() {
        val all = synchronized(lock) { servers.values.toList() }
        for (s in all) { s.connection.stopNow(); s.scope.coroutineContext[Job]?.cancel() }
        synchronized(lock) { forgetting.values.toList() }.forEach { it.stopNow() }
    }

    fun server(key: ServerKey): Server? = synchronized(lock) { servers[key] }

    fun view(key: ServerKey): StateFlow<ServerView>? = server(key)?.view

    /**
     * A request bound to the server it was shown for (CS-61): a key not in the list (forgotten) drops it and returns null;
     * nothing is sent anywhere (C-23).
     */
    suspend fun <T> request(key: ServerKey, request: Request<T>): Outcome<T>? = server(key)?.request(request)

    /**
     * The same, telling "nothing left" apart: null for a key not in the list, [Sent.NotSent] when not
     * connected (nothing was sent anywhere), else the outcome.
     */
    suspend fun <T> trySend(key: ServerKey, request: Request<T>): Sent<T>? = server(key)?.trySend(request)

    /** Whether a server may be offered for an answer, a switch or a new session now (CS-62). */
    fun canAct(key: ServerKey): Boolean = server(key)?.view?.value?.live == true

    // ---- what the platform and the person hand in

    /** The app was opened: ends every wait, and asks each live connection whether it is still there. A server the person disconnected stays so. */
    fun appOpened() { nudgeAll(Nudge.AppOpened); pairing.keychainOpened(); checkForgotten() }
    /** Home or a chat was opened: a server on its paired address may be nearer by now. */
    fun pageOpened() = nudgeAll(Nudge.PageOpened)
    fun screenLit() = nudgeAll(Nudge.ScreenOn)
    /** Try now, on one server or all: ends a wait. A server the person disconnected stays so (that is [connectAgain]). */
    fun retryNow(key: ServerKey? = null) = if (key == null) nudgeAll(Nudge.RetryPressed) else server(key)?.connection?.nudge(Nudge.RetryPressed) ?: Unit
    /**
     * The keychain may be open now (the platform said so, or the device was unlocked): a pairing that couldn't be
     * kept, and every server waiting for the keychain, go on by themselves.
     */
    fun keychainOpened() {
        pairing.keychainOpened()
        synchronized(lock) { servers.values.toList() }.filter { it.view.value.reachability == Reachability.WaitingForKeychain }
            .forEach { it.connection.nudge(Nudge.KeychainRetry) }
    }

    /** The person unlocked the keychain and pressed try again. */
    fun retryKeychain() = nudgeAll(Nudge.KeychainRetry)
    /**
     * The person disconnects (the standing notification's button): every server stays quiet, through restarts of the
     * device and updates of the app, until they connect it again ([connectAgain]) or pair with it anew.
     */
    fun disconnectByPerson() {
        val now = clock.now()
        for (s in synchronized(lock) { servers.values.toList() }) {
            Book().update(s.key) { r -> if (r.unpairedAt != null || r.disconnectedAt != null) r else r.copy(disconnectedAt = now) }
            s.connection.nudge(Nudge.Disconnected)
        }
    }

    /** The person connects [key] again, whatever kept it from being tried. */
    fun connectAgain(key: ServerKey) {
        Book().update(key) { it.copy(disconnectedAt = null) }
        retryNow(key)
    }

    /** The app has been away for a while and isn't to stay connected: quiet until it is opened again. Nothing is kept of it. */
    fun leave() = nudgeAll(Nudge.Left)

    private fun nudgeAll(n: Nudge) = synchronized(lock) { servers.values.toList() }.forEach { it.connection.nudge(n) }

    // ---- forgetting

    /**
     * Forgets a server (PROTOCOL.md §6.1). If it can be reached it is told (`server.forget_me`) and this
     * device leaves its list. Either way everything kept for it goes: its certificate, waiting messages, picture, chats, log
     * lines. When it couldn't be told, its id, pin and certificate are kept 30 days only to tell it later.
     */
    suspend fun forget(key: ServerKey): ForgetResult? = mutex.withLock {
        val s = server(key) ?: return null
        val rec = synchronized(lock) { records[key] } ?: return null
        var told = rec.unpairedAt != null
        val channel = s.connection.live.value
        if (!told && channel != null) {
            told = when (val sent = s.connection.requests.trySend(ForgetMe(RequestIds.next()))) {
                Sent.NotSent -> false
                is Sent.Answered -> when (val o = sent.outcome) {
                    is Outcome.Succeeded -> true
                    is Outcome.Refused -> o.refusal.cause == Refusal.Cause.DeviceUnknown
                    // Closed as removed before the answer was read: the server has done it.
                    is Outcome.NotKnown -> channel.closedWith == CloseCodes.Removed
                }
            }
        }
        synchronized(lock) { servers.remove(key); records.remove(key); lastWorked.remove(key) }
        s.connection.stop()
        s.outbox.clear()
        s.chats.clear()
        s.scope.coroutineContext[Job]?.cancelAndJoin()
        PictureCache(env.files, key).delete()
        log.forget(key)
        if (!told) synchronized(lock) {
            forgotten.add(ForgottenServer(key, rec.serverId, rec.lastName ?: rec.pairedName, rec.pins, rec.directAddresses, rec.pairedAddress,
                rec.deviceId, rec.certificate, clock.now()))
        }
        save()
        dropKeyIfLast()
        // Among the forgotten servers before it leaves the list: never in neither.
        publishForgotten(); publish()
        if (told) ForgetResult.ToldServer else ForgetResult.ServerStillListsThisDevice
    }

    /**
     * The installation's key serves every pairing and goes when the last one does: after the list without it is
     * written, never before. The other way round, a full disk or a crash in between would leave a pairing in the list that nothing opens.
     */
    private val keyTurn = Mutex()
    private suspend fun dropKeyIfLast() {
        keyTurn.withLock {
            // An attempt under way needs it; one that failed may be tried again, and the computer knows this device by it.
            val wanted = pairing.attempt.value.let { it != null && it.stage !is PairingAttempt.Stage.Paired }
            val none = synchronized(lock) { records.isEmpty() && forgotten.isEmpty() }
            if (none && !behind && !wanted) Keychain.tryTo(clock, env.timings) { env.keys.delete(env.app.keyAlias) }
        }
    }

    /** Tries to tell each forgotten server, once per network change or app opening; drops those older than 30 days. */
    private fun checkForgotten() {
        scope.launch {
            val now = clock.now()
            val expired = synchronized(lock) { forgotten.filter { now - it.forgottenAt > ForgottenServer.KeepMillis } }
            synchronized(lock) { forgotten.removeAll(expired) }
            if (expired.isNotEmpty() || behind) { save(); dropKeyIfLast() }
            val todo = synchronized(lock) { forgotten.filter { it.key !in forgetting } }
            for (f in todo) tellForgotten(f)
            publishForgotten()
        }
    }

    private fun tellForgotten(f: ForgottenServer) {
        val book = object : RecordBook {
            @Volatile var rec = f.asRecord()
            override fun record(key: ServerKey) = rec
            override fun update(key: ServerKey, change: (ServerRecord) -> ServerRecord): ServerRecord { rec = change(rec); return rec }
            override fun lastWorked(key: ServerKey): Address? = null
            override fun worked(key: ServerKey, address: Address) {}
        }
        val conn = ServerConnection(f.key, env, book, log, scope, forgetMode = true, onForgetDone = { done ->
            scope.launch {
                synchronized(lock) { forgetting.remove(f.key) }
                if (done != null) {
                    synchronized(lock) { forgotten.removeAll { it.key == f.key } }
                    save(); dropKeyIfLast(); publishForgotten()
                }
            }
        })
        synchronized(lock) { forgetting[f.key] = conn }
        conn.start()
    }

    // ---- the servers

    private fun startServer(key: ServerKey) {
        val serverScope = CoroutineScope(scope.coroutineContext + SupervisorJob(scope.coroutineContext[Job]))
        val book = Book()
        val conn = ServerConnection(key, env, book, log, serverScope, onView = { publish() })
        val chats = Chats(key, conn, serverScope)
        val outbox = Outbox(key, env.files, localFiles, clock, LinkImpl(conn, env.timings), serverScope)
        val s = Server(key, conn, outbox, chats, serverScope, ChangesHub(conn, serverScope))
        // Replacing a server paired again: the old entry is swapped for this one in one step.
        synchronized(lock) { servers[key] = s }
        serverScope.launch { chats.messageIdsSeen.collect { outbox.seenInChat(it) } }
        // Listening before the connection can start (news isn't kept for those who come later).
        serverScope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            conn.news.collect { n ->
                when (n) {
                    is News.Replaced -> outbox.queuesChanged(fresh = true)
                    is News.Event -> when (val e = n.event) {
                        is ServerEvent.MessageReturned -> outbox.returnedByServer(e.sessionId, e.messageId, e.text, e.attachments, e.says)
                        is ServerEvent.SessionChanged, is ServerEvent.SessionGone -> outbox.queuesChanged()
                        else -> Unit
                    }
                }
            }
        }
        conn.start()
    }

    private inner class Book : RecordBook {
        override fun record(key: ServerKey): ServerRecord? = synchronized(lock) { records[key] }
        override fun update(key: ServerKey, change: (ServerRecord) -> ServerRecord): ServerRecord? {
            val r = synchronized(lock) {
                val old = records[key] ?: return null
                val n = change(old)
                if (n == old) return old
                records[key] = n
                n
            }
            save()
            server(key)?.connection?.recordChanged()
            publish()
            return r
        }
        override fun lastWorked(key: ServerKey): Address? = synchronized(lock) { lastWorked[key] }
        override fun worked(key: ServerKey, address: Address) {
            val changed = synchronized(lock) { lastWorked.put(key, address) != address }
            if (changed || behind) save()
        }
    }

    private companion object {
        /** Before no entry in particular: the chat's newest page (the largest whole number JSON carries exactly). */
        const val Newest = 9_007_199_254_740_991L
    }

    private class LinkImpl(private val conn: ServerConnection, private val timings: Timings) : OutboxLink {
        override val requests: Requests get() = conn.requests
        override val live: StateFlow<LiveChannel?> get() = conn.live
        override suspend fun <T> http(block: suspend (UploadHttp) -> T): T? = conn.http { h, address ->
            block(object : UploadHttp {
                override suspend fun received(uploadId: UploadId) = h.uploadReceived(address, uploadId.value, conn.clock.now() + timings.httpMillis)
                override suspend fun put(uploadId: UploadId, contentType: String, name: String, total: Long, from: Long, read: (Long, Int) -> ByteArray) =
                    h.upload(address, uploadId.value, contentType, name, total, from, read, conn.clock.now() + timings.uploadMillis)
            })
        }
        override fun sessionQueue(sessionId: SessionId): Pair<Set<MessageId>, String>? =
            conn.view.value.picture?.sessions?.get(sessionId)?.let { s -> s.queue.map { it.messageId }.toSet() to s.projectFolder }
        override suspend fun inChat(sessionId: SessionId, messageId: MessageId): Boolean? =
            when (val o = conn.requests.sendUntilKnown(ChatPage(RequestIds.next(), ConversationRef(sessionId, null), Newest, nebrio.model.common.Limits.CHAT_PAGE))) {
                is Outcome.Succeeded -> o.value.entries.any { it is nebrio.model.chat.ChatEntry.Person && it.messageId == messageId }
                is Outcome.Refused -> false
                is Outcome.NotKnown -> null
            }
    }

    /** What is known couldn't be written: the next save, the next network or the app's next opening writes all of it. */
    @Volatile private var behind = false
    /** What is known is read and written in one step, so that of two at once the newer is the one that stays. */
    private val saving = Any()

    /** Written whole. A full disk holds nobody up: a pairing, a connection and a forgetting go on with what is in memory. */
    private fun save() = synchronized(saving) {
        val (r, l, f) = synchronized(lock) { Triple(records.values.toList(), lastWorked.toMap(), forgotten.toList()) }
        behind = try { store.save(r, l, f); false } catch (_: java.io.IOException) { true }
    }

    /** The list, made and written in one step, so it is never behind a server's own view. */
    private fun publish() = synchronized(lock) {
        serversFlow.value = servers.values.map { it.view.value }.sortedBy { it.record.ordinal }
    }

    private fun publishForgotten() = synchronized(lock) { forgottenFlow.value = forgotten.toList() }

    private inner class PairingHostImpl : PairingHost {
        override val env: Environment get() = this@Connections.env

        override suspend fun key(): nebrio.platform.DeviceKey = keyTurn.withLock { Keychain.ask(clock, env.timings) { env.keys.keyPair(env.app.keyAlias) } }
        override fun noAttempt() { scope.launch { mutex.withLock { dropKeyIfLast() } } }

        override suspend fun commitPairing(done: PairingDone): Pair<ServerKey, Boolean> = mutex.withLock {
            val fp = done.link.fingerprint
            // Replacement only with proof: the link's pin equals one already pinned, and the handshake proved it (CS-17).
            val existing = synchronized(lock) { records.values.firstOrNull { r -> r.pins.any { it.fingerprint.equals(fp, true) } } }
            val key = existing?.key ?: ServerKey("s-" + random.hex(8))
            val old = existing?.let { server(it.key) }
            if (old != null) {
                // The old one stays in the list (stopped, not live) until the new one takes its place in one step
                // (a server paired again never leaves the list, and Paired comes when the list has it).
                old.connection.stop()
                if (existing.unpairedAt != null) {
                    // Pairing again after removal clears out what was kept for the dead pairing.
                    old.outbox.clear(); old.chats.clear(); PictureCache(env.files, key).delete()
                }
                old.scope.coroutineContext[Job]?.cancelAndJoin()
            }
            val pins = (existing?.pins ?: emptyList()).filter { !it.fingerprint.equals(fp, true) } +
                ServerRecord.Pin(fp, null, done.serverCertificateNotAfter)
            val ordinal = existing?.ordinal ?: ((synchronized(lock) { records.values.maxOfOrNull { it.ordinal } } ?: 0) + 1)
            val record = ServerRecord(
                key = key, serverId = done.pair.serverId, pairedName = PairingLinks.cleanClaim(done.pair.name, PairingLinks.MaxName).ifEmpty { done.link.claimedName },
                lastName = null, machine = done.hello.machine, pins = pins, directAddresses = done.link.addresses, pairedAddress = done.link.pairedAddress,
                deviceId = done.pair.deviceId,
                certificate = done.certificate,
                pairedAt = clock.now(), ordinal = ordinal, unpairedAt = null, disconnectedAt = null,
            )
            synchronized(lock) {
                records[key] = record
                lastWorked[key] = done.address
                forgotten.removeAll { f -> f.pins.any { it.fingerprint.equals(fp, true) } }
            }
            save()
            startServer(key)
            publish(); publishForgotten()
            key to (existing != null)
        }
    }
}

