package nebrio.sending

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import nebrio.connection.ClockTimeoutException
import nebrio.connection.deadline
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import nebrio.platform.Clock
import nebrio.platform.FileStore
import nebrio.connection.Persist
import nebrio.connection.Persist.bool
import nebrio.connection.Persist.boolOrNull
import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.obj
import nebrio.connection.Persist.objOrNull
import nebrio.connection.Persist.objects
import nebrio.connection.Persist.str
import nebrio.connection.Persist.strOrNull
import nebrio.connection.Persist.strings
import nebrio.platform.delayFor
import nebrio.model.common.LocalAt
import nebrio.model.common.MessageId
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId
import nebrio.model.sending.OutboxMessage
import nebrio.model.sessions.AttachmentRef
import nebrio.model.sessions.Later
import nebrio.model.wire.JsonObject
import nebrio.model.wire.SendMessage
import java.security.SecureRandom

/** Words that came back for a session's box (`message_returned`, or a kept message the server lost). */
data class ReturnedWords(
    val sessionId: SessionId,
    val messageId: MessageId,
    val text: String,
    val attachments: List<AttachmentRef>,
    /** The server's sentence, as it came; null when the app itself noticed the message was lost. */
    val says: String?,
    val why: Why,
) {
    enum class Why { ReturnedByServer, LostByServer }
}

/** What the outbox needs from its server's connection. */
interface OutboxLink {
    val requests: Requests
    /** The live connection when its snapshot has arrived, else null. */
    val live: StateFlow<LiveChannel?>
    /** Uploads go over HTTP on the same pinned connection; null when not connected. */
    suspend fun <T> http(block: suspend (UploadHttp) -> T): T?
    /** The session's queue (message ids kept on the server) and folder; null when the session isn't on the list. */
    fun sessionQueue(sessionId: SessionId): Pair<Set<MessageId>, String>?
    /** Whether a person's entry with [messageId] is among the latest entries of the session's chat (`chat.page`). */
    suspend fun inChat(sessionId: SessionId, messageId: MessageId): Boolean?
}

/** The two upload calls, bound to the connected address and the device secret. */
interface UploadHttp {
    suspend fun received(uploadId: UploadId): nebrio.connection.HttpResult<Long>
    suspend fun put(uploadId: UploadId, contentType: String, name: String, total: Long, from: Long, read: (Long, Int) -> ByteArray): nebrio.connection.HttpResult<nebrio.model.wire.UploadAnswer>
}

/** One attachment being uploaded, or uploaded (PROTOCOL.md §2.4). */
data class UploadState(
    val id: UploadId,
    val localRef: String,
    val name: String,
    val contentType: String,
    val size: Long,
    /** Bytes the server is known to have. */
    val sent: Long,
    /** At least one PUT was begun: a restart asks the server how much it has (HEAD) before going on. */
    val begun: Boolean,
    val done: nebrio.model.wire.UploadAnswer?,
    val refusal: Refusal?,
)

/** Everything the outbox holds, as one value: published in one step, so its parts always agree. */
data class OutboxContents(
    val messages: List<OutboxMessage>,
    val uploads: List<UploadState>,
    val returned: List<ReturnedWords>,
    val results: Map<MessageId, SendMessage.Result>,
)

sealed interface AttachResult {
    data class Added(val id: UploadId) : AttachResult
    data object Empty : AttachResult
    data class PastLimit(val limit: Long, val size: Long) : AttachResult
    data object Unreadable : AttachResult
}

/**
 * One server's outbox (STORAGE.md §4.1, VS-26): every message the person sent is written to disk **before** it is sent,
 * goes oldest first per session with one requestId reused on every repeat, and stays until the server has answered it, or,
 * when kept by the server, until it is in the chat or comes back. Its uploads resume. A stop between any two steps leaves
 * the file whole (each write replaces it atomically); a damaged file is set aside and [damaged] says words may be missing.
 */
class Outbox internal constructor(
    private val server: ServerKey,
    private val files: FileStore,
    private val local: LocalFiles,
    private val clock: Clock,
    private val link: OutboxLink,
    private val scope: CoroutineScope,
) {
    companion object {
        const val MaxAttachments = nebrio.model.common.Limits.ATTACHMENTS
        const val MaxUploadBytes = nebrio.model.common.Limits.ATTACHMENT_BYTES
        /** The server is busy or broke: the same frame again after so long, and an upload cut on a standing connection, doubled each time. */
        const val BusyRetryMillis = 5_000L
        /** No answer on a connection that stands: as [Requests.SlowRepeatMillis]. */
        const val NotKnownRetryMillis = Requests.SlowRepeatMillis
        /** The doubling stops here: whoever looks at the phone again finds it tried within the last minute. */
        const val UploadRetryMaxMillis = 60_000L
        fun fileOf(key: ServerKey) = "outbox-${key.value}.json"
        /**
         * Words that waited longer than this for a connection don't go by themselves any more: the person is asked. A
         * working day in a cellar or a night in the air is shorter, and there somebody still knows what they wrote; by the
         * next day they may have said it at the computer, or done it themselves, and an agent would act on it unwatched.
         */
        const val GoesUnaskedMillis = 12 * 3_600_000L
        /** How long a notification's reply waits for its computer. */
        const val ReplyWaitMillis = 60_000L
        /** Above the words that stood in the terminal before the person's message took their place. */
        const val Displaced = "This stood unsent in the terminal. Your message took its place."
        const val FileNotHere = "A file of this message is no longer on the device. Remove it or choose it again, then send."
        /** What the box says above a reply that never left. */
        const val ReplyNotSent = "You wrote this in a notification, and it never left. Send it from here, or change it first."
    }

    /** The extras kept with a message beside the model's fields. */
    private data class Entry(val m: OutboxMessage, val firstSentAt: LocalAt?, val replaceDigest: String?, val allowCopy: Boolean, val reply: Reply? = null,
        /** The words in the terminal whose place it takes: they come to this session's box when it has. */ val displaced: String? = null)

    /**
     * A reply written in a notification (PROTOCOL.md §10.5): it goes only if the agent has said nothing since
     * [ifStill], and if it hasn't left this device by [until] it goes to the session's box instead, never later by itself.
     */
    private data class Reply(val ifStill: nebrio.model.common.At, val until: LocalAt)

    private val mutex = Mutex()
    private var entries = ArrayList<Entry>()
    private var uploadList = ArrayList<UploadState>()
    private var returnedList = ArrayList<ReturnedWords>()
    private var nextOrdinal = 1L
    /** The file as read at start and its messages by id, so fields this version doesn't know are written back (STORAGE.md §1). */
    private var readRoot: JsonObject? = null
    private var readMessages: Map<String, JsonObject> = emptyMap()
    private val random = SecureRandom()

    private val messagesFlow = MutableStateFlow<List<OutboxMessage>>(emptyList())
    private val uploadsFlow = MutableStateFlow<List<UploadState>>(emptyList())
    private val returnedFlow = MutableStateFlow<List<ReturnedWords>>(emptyList())
    private val damagedFlow = MutableStateFlow(false)
    private val sentFlow = MutableStateFlow<Map<MessageId, SendMessage.Result>>(emptyMap())
    private val contentsFlow = MutableStateFlow(OutboxContents(emptyList(), emptyList(), emptyList(), emptyMap()))

    /** Messages not yet confirmed, in order per session. */
    val messages: StateFlow<List<OutboxMessage>> get() = messagesFlow
    val uploads: StateFlow<List<UploadState>> get() = uploadsFlow
    /** Words waiting to go back into their session's box. */
    val returned: StateFlow<List<ReturnedWords>> get() = returnedFlow
    /** The outbox file was damaged and set aside: tell the person words may be missing. */
    val damaged: StateFlow<Boolean> get() = damagedFlow
    /** The latest results of messages that went (e.g. `missing` files, `copied`), by message id. */
    val results: StateFlow<Map<MessageId, SendMessage.Result>> get() = sentFlow
    /**
     * All of the above as one value, changed in one step. The separate flows are published in an order that
     * never loses anything: words reach [returned] and results reach [results] before their message leaves [messages].
     */
    val contents: StateFlow<OutboxContents> get() = contentsFlow

    /**
     * The jobs sending each session's messages and each upload. A job leaves its entry under [mutex] in the same step as
     * it decides it has nothing more to do; a [kick] that finds a job still registered leaves a wake-up it must look at
     * before leaving (a wake-up is never lost in the moment a job is ending).
     */
    private val sessionJobs = java.util.concurrent.ConcurrentHashMap<SessionId, Job>()
    private val uploadJobs = java.util.concurrent.ConcurrentHashMap<UploadId, Job>()
    private val sessionWakeups = HashSet<SessionId>()
    private val uploadWakeups = HashSet<UploadId>()

    init {
        load()
        entries.forEach { e -> e.reply?.let { watchReply(e.m.messageId, it.until) } }
        scope.launch { link.live.collect { if (it != null) kick() } }
    }

    // =================================================================================================================
    // What the screens call

    /** Puts a message in the outbox (written to disk before this returns) and sends it when it may go. */
    suspend fun send(sessionId: SessionId, text: String, uploads: List<UploadId> = emptyList(), serverFiles: List<String> = emptyList(), dictated: Boolean = false, later: Later? = null): OutboxMessage {
        require(uploads.size + serverFiles.size <= MaxAttachments) { "at most $MaxAttachments attachments" }
        val m = mutex.withLock {
            val m = OutboxMessage(server, sessionId, MessageId("m-" + random.hex(12)), RequestIds.next(), text, uploads, serverFiles, dictated, later,
                clock.now(), nextOrdinal++, OutboxMessage.State.Waiting)
            entries.add(Entry(m, null, null, false))
            saveLocked()
            m
        }
        kick()
        return m
    }

    /**
     * The words of a notification's Reply, as a message ([SendMessage.via] `notification`): written to disk
     * first; [ifStill] is the `lastReadableAt` the notification showed. Refused for any reason, or not gone by [waitMillis],
     * its words are in [returned] for the session's box (NS-13): never lost, and never sent to what the person didn't see.
     */
    suspend fun reply(sessionId: SessionId, text: String, ifStill: nebrio.model.common.At, waitMillis: Long = ReplyWaitMillis): MessageId {
        val m = mutex.withLock {
            val now = clock.now()
            val m = OutboxMessage(server, sessionId, MessageId("m-" + random.hex(12)), RequestIds.next(), text, emptyList(), emptyList(), false, null,
                now, nextOrdinal++, OutboxMessage.State.Waiting)
            entries.add(Entry(m, null, null, false, Reply(ifStill, now + waitMillis)))
            saveLocked()
            m
        }
        watchReply(m.messageId, clock.now() + waitMillis)
        kick()
        return m.messageId
    }

    private fun watchReply(id: MessageId, until: LocalAt) { scope.launch { clock.delayUntil(until); mutex.withLock { giveBackLocked(id, null, onlyIfNeverLeft = true) } } }

    /** Under [mutex]. A reply's words to its session's box; false when it isn't a reply, or may have left. */
    private fun giveBackLocked(id: MessageId, says: String?, onlyIfNeverLeft: Boolean = false): Boolean {
        val i = entries.indexOfFirst { it.m.messageId == id && it.reply != null }
        if (i < 0) return false
        val e = entries[i]
        // Never left: waiting and never sent. One that left is known only by its answer (or by looking).
        if (onlyIfNeverLeft && (e.m.state != OutboxMessage.State.Waiting || e.firstSentAt != null)) return false
        entries.removeAt(i)
        if (returnedList.none { it.messageId == id })
            returnedList.add(ReturnedWords(e.m.sessionId, id, e.m.text, attachmentsOf(e.m), says?.ifBlank { null } ?: ReplyNotSent, ReturnedWords.Why.ReturnedByServer))
        saveLocked()
        return true
    }

    /** Begins uploading an attachment at once. Empty, over [MaxUploadBytes], or unreadable files are refused here. */
    suspend fun attach(localRef: String, name: String, contentType: String): AttachResult {
        val size = local.length(localRef) ?: return AttachResult.Unreadable
        if (size == 0L) return AttachResult.Empty
        if (size > MaxUploadBytes) return AttachResult.PastLimit(MaxUploadBytes, size)
        val id = UploadId("up-" + random.hex(12))
        mutex.withLock {
            uploadList.add(UploadState(id, localRef, name, contentType, size, 0, false, null, null))
            saveLocked()
        }
        kick()
        return AttachResult.Added(id)
    }

    /** Takes an attachment off before sending. */
    suspend fun detach(id: UploadId) = mutex.withLock {
        if (entries.any { id in it.m.uploads }) return@withLock false
        uploadJobs.remove(id)?.cancel()
        uploadList.removeAll { it.id == id }
        saveLocked(); true
    }

    /** Throws a message away. Not while it may be on its way or kept by the server (it may already be there). */
    suspend fun discard(messageId: MessageId): Boolean = change(messageId, removable = true) { null }

    /** Takes back a message that hasn't gone: it goes, and its files stay as they are for the box it returns to. */
    suspend fun recall(messageId: MessageId): Boolean = change(messageId, removable = true, keepsFiles = true) { null }

    /** New words for a message that hasn't gone; the messageId stays, the requestId is new (its fields differ). */
    suspend fun edit(messageId: MessageId, text: String): Boolean = change(messageId) { e -> e.copy(m = e.m.copy(text = text)) }

    /** A message refused `moved`: send it to the new conversation instead (PROTOCOL.md §5). */
    suspend fun redirect(messageId: MessageId, to: SessionId): Boolean = change(messageId) { e -> e.copy(m = e.m.copy(sessionId = to)) }

    /** The person chose to replace the words left in the terminal (`terminal_has_words`). Those are somebody's: once this message has their place, they lie by the session's box. */
    suspend fun replaceTerminalWords(messageId: MessageId): Boolean = change(messageId) { e ->
        val s = e.m.state as? OutboxMessage.State.TerminalHasWords ?: return@change e
        e.copy(replaceDigest = s.digest, displaced = s.words)
    }

    /** For a session the server can only watch: go on in a copy (`allowCopy`). */
    suspend fun sendAsCopy(messageId: MessageId): Boolean = change(messageId) { e -> e.copy(allowCopy = true) }

    /** Try a refused message again (a new requestId: the refusal was an outcome the server remembers), or let one go that [OutboxMessage.State.Overslept]. */
    suspend fun retry(messageId: MessageId): Boolean = change(messageId) { e -> e }

    /** Under [mutex]. A message that is in the chat, or thrown away: it goes, and with it the files no other message needs. One in a box belongs to no message yet, and stays. */
    private fun dropLocked(i: Int): Entry {
        val e = entries.removeAt(i)
        uploadList.removeAll { u -> u.id in e.m.uploads && entries.none { u.id in it.m.uploads } }
        return e
    }

    /** Hands the returned words of [sessionId] to its box, once. */
    suspend fun takeReturned(sessionId: SessionId): List<ReturnedWords> = mutex.withLock {
        val (mine, rest) = returnedList.partition { it.sessionId == sessionId }
        if (mine.isNotEmpty()) { returnedList = ArrayList(rest); saveLocked() }
        mine
    }

    private suspend fun change(messageId: MessageId, removable: Boolean = false, keepsFiles: Boolean = false, how: (Entry) -> Entry?): Boolean {
        val ok = mutex.withLock {
            val i = entries.indexOfFirst { it.m.messageId == messageId }
            if (i < 0) return@withLock false
            val e = entries[i]
            when (e.m.state) {
                OutboxMessage.State.Sending, OutboxMessage.State.NotKnown, OutboxMessage.State.KeptByServer -> return@withLock false
                else -> Unit
            }
            val n = how(e)
            if (n == null) {
                if (!removable) return@withLock false
                if (keepsFiles) entries.removeAt(i) else dropLocked(i)
            } else {
                val moved = n.m.sessionId != e.m.sessionId
                entries[i] = n.copy(m = n.m.copy(requestId = RequestIds.next(), state = OutboxMessage.State.Waiting,
                    // The person has just looked at it and wants it sent: from here its waiting counts anew.
                    writtenAt = clock.now(), ordinal = if (moved) nextOrdinal++ else n.m.ordinal), firstSentAt = null)
            }
            saveLocked(); true
        }
        if (ok) kick()
        return ok
    }

    // =================================================================================================================
    // What the connection tells it

    /** `message_returned`: the words go back to the box (STORAGE.md §4.1 keeps them until then). */
    internal suspend fun returnedByServer(sessionId: SessionId, messageId: MessageId, text: String, attachments: List<AttachmentRef>, says: String) {
        mutex.withLock {
            entries.removeAll { it.m.messageId == messageId }
            if (returnedList.none { it.messageId == messageId }) returnedList.add(ReturnedWords(sessionId, messageId, text, attachments, says, ReturnedWords.Why.ReturnedByServer))
            saveLocked()
        }
        kick()
    }

    /** A person's entry with [messageId] arrived in a chat: a kept message is there now. */
    internal suspend fun seenInChat(messageId: MessageId) {
        mutex.withLock {
            val i = entries.indexOfFirst { it.m.messageId == messageId && it.m.state == OutboxMessage.State.KeptByServer }
            if (i >= 0) { dropLocked(i); saveLocked() }
        }
    }

    /** Kept messages seen in their session's queue since this start (a later absence then means it left the queue). */
    private val seenQueued = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<MessageId, Boolean>())

    /** Kept messages the person takes back now: that they leave the queue is no loss. */
    private val takingBack = java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap<MessageId, Boolean>())

    /** Takes a kept message out of the server's queue by [ask]; once that is done it is on its way no more, and hasn't been lost either, however the queue's change and the answer come. */
    suspend fun takeOutOfQueue(messageId: MessageId, ask: suspend () -> Boolean) {
        takingBack.add(messageId)
        try {
            if (ask()) mutex.withLock { if (entries.removeAll { it.m.messageId == messageId && it.m.state == OutboxMessage.State.KeptByServer }) saveLocked() }
        } finally { takingBack.remove(messageId) }
        queuesChanged()
    }

    /** Files that came back with their words: the server has them still, so they go again without being sent anew. */
    suspend fun adopt(files: List<AttachmentRef>) = mutex.withLock {
        val new = files.filterIsInstance<AttachmentRef.Upload>().filter { f -> uploadList.none { it.id == f.uploadId } }
        new.forEach { uploadList.add(UploadState(it.uploadId, "", it.name, "application/octet-stream", it.size, it.size, true, nebrio.model.wire.UploadAnswer(it.uploadId, it.name, it.size, 0, it.picture), null)) }
        if (new.isNotEmpty()) saveLocked()
    }

    /**
     * The picture changed: a kept message no longer in its session's queue either went into the chat or was lost by the
     * server. The chat says which; a lost one goes back to the box with a note (STORAGE.md §2.6). Absence counts only in a
     * [fresh] snapshot or after the message was seen queued: the queue change a "kept" answer made may come in a later
     * event than the answer (PROTOCOL.md §4.1).
     */
    internal fun queuesChanged(fresh: Boolean = false) {
        scope.launch {
            val kept = mutex.withLock { entries.filter { it.m.state == OutboxMessage.State.KeptByServer }.map { it.m } }
            for (m in kept) {
                if (m.messageId in takingBack) continue
                val q = link.sessionQueue(m.sessionId)
                if (q != null && m.messageId in q.first) { seenQueued.add(m.messageId); continue }
                if (!fresh && m.messageId !in seenQueued) continue
                val there = link.inChat(m.sessionId, m.messageId) ?: continue
                mutex.withLock {
                    val i = entries.indexOfFirst { it.m.messageId == m.messageId && it.m.state == OutboxMessage.State.KeptByServer }
                    if (i < 0) return@withLock
                    val e = entries[i]
                    seenQueued.remove(e.m.messageId)
                    if (!there) returnedList.add(ReturnedWords(e.m.sessionId, e.m.messageId, e.m.text, attachmentsOf(e.m), null, ReturnedWords.Why.LostByServer))
                    dropLocked(i)
                    saveLocked()
                }
            }
        }
    }

    /** Forgetting the server: everything kept for it goes. */
    internal suspend fun clear() {
        mutex.withLock {
            sessionJobs.values.forEach { it.cancel() }; uploadJobs.values.forEach { it.cancel() }
            sessionJobs.clear(); uploadJobs.clear(); sessionWakeups.clear(); uploadWakeups.clear()
            entries.clear(); uploadList.clear(); returnedList.clear()
            publish()
            try { files.delete(fileOf(server)) } catch (_: Exception) { }
        }
    }

    // =================================================================================================================
    // Sending

    /** Starts whatever may go now: each session's oldest message, and every unfinished upload. */
    fun kick() {
        if (link.live.value == null) return
        scope.launch {
            mutex.withLock {
                for (u in uploadList) if (u.done == null && u.refusal == null) {
                    if (uploadJobs[u.id]?.isActive == true) uploadWakeups += u.id
                    else uploadJobs[u.id] = scope.launch { uploadJob(u.id) }.also { j -> j.invokeOnCompletion { uploadJobs.remove(u.id, j) } }
                }
                val sessions = entries.map { it.m.sessionId }.distinct()
                for (s in sessions) if (head(s)?.let(::sendable) == true) {
                    if (sessionJobs[s]?.isActive == true) sessionWakeups += s
                    else sessionJobs[s] = scope.launch { sendSession(s) }.also { j -> j.invokeOnCompletion { sessionJobs.remove(s, j) } }
                }
            }
        }
    }

    /** The first message of a session that isn't kept by the server: the one that goes next, or blocks the rest. */
    private fun head(s: SessionId): Entry? =
        entries.filter { it.m.sessionId == s && it.m.state != OutboxMessage.State.KeptByServer }.minByOrNull { it.m.ordinal }

    private fun sendable(e: Entry) = e.m.state == OutboxMessage.State.Waiting || e.m.state == OutboxMessage.State.NotKnown || e.m.state == OutboxMessage.State.Sending

    private suspend fun sendSession(s: SessionId) {
        while (true) {
            val e = mutex.withLock {
                sessionWakeups.remove(s)
                head(s)?.takeIf(::sendable) ?: run { sessionJobs.remove(s); null }
            } ?: return
            if (!sendOne(e)) {
                // Stopping for now (not connected, or blocked): unless woken meanwhile with a connection to send on.
                val again = mutex.withLock {
                    if (sessionWakeups.remove(s) && link.live.value != null) true else { sessionJobs.remove(s); false }
                }
                if (!again) return
            }
        }
    }

    /** Since when it waits: from its writing, or from the moment it was meant for. */
    private fun waitsSince(m: OutboxMessage): LocalAt = maxOf(m.writtenAt, (m.later as? Later.AtTime)?.at ?: 0L)

    /** The computer keeps a file for a time only. One whose time there is over is sent there again from this device; false when this device has it no more. */
    private suspend fun fileAgain(u: UploadState): Boolean {
        if (u.localRef.isEmpty() || local.length(u.localRef) != u.size) return false
        mutex.withLock {
            val i = uploadList.indexOfFirst { it.id == u.id }
            if (i >= 0) { uploadList[i] = uploadList[i].copy(done = null, sent = 0, begun = false); saveLocked() }
        }
        kick()
        return true
    }

    /** Sends one message. False: stop this session for now (not connected, blocked, or waiting for uploads). */
    private suspend fun sendOne(e0: Entry): Boolean {
        // Only what never left: one that may have arrived is asked after below, however old it is.
        if (e0.m.state == OutboxMessage.State.Waiting && e0.firstSentAt == null && clock.now() - waitsSince(e0.m) > GoesUnaskedMillis) {
            if (link.live.value == null) return false
            setState(e0, OutboxMessage.State.Overslept); return false
        }
        // Its uploads first: a message never goes before all its files have arrived.
        for (id in e0.m.uploads) {
            val u = uploadsFlow.value.firstOrNull { it.id == id }
            if (u == null) { setState(e0, OutboxMessage.State.Refused(localRefusal(FileNotHere))); return false }
            if (u.refusal != null) { setState(e0, OutboxMessage.State.Refused(u.refusal)); return false }
            val until = u.done?.keptUntil ?: 0
            if (e0.firstSentAt == null && until in 1..clock.now()) {
                if (!fileAgain(u)) { setState(e0, OutboxMessage.State.Refused(localRefusal(FileNotHere))); return false }
                return true
            }
            if (u.done == null) {
                val done = uploadsFlow.first { list -> list.firstOrNull { it.id == id }.let { it == null || it.done != null || it.refusal != null } }
                if (done.firstOrNull { it.id == id }?.done == null) return true
            }
        }
        val channel = link.live.value ?: return false
        // Not known, and too long ago for the server to remember it: look before sending, so it never
        // arrives twice. In the queue → kept; in the chat → there; in neither → it never arrived: send it as new.
        if (e0.m.state == OutboxMessage.State.NotKnown && e0.firstSentAt != null && clock.now() - e0.firstSentAt >= RequestPolicies.RepeatWindowMillis) {
            val queued = link.sessionQueue(e0.m.sessionId)?.first?.contains(e0.m.messageId) == true
            val there = if (queued) true else (link.inChat(e0.m.sessionId, e0.m.messageId) ?: return false)
            mutex.withLock {
                val i = entries.indexOfFirst { it.m.messageId == e0.m.messageId }
                if (i < 0) return true
                when {
                    queued -> entries[i] = entries[i].copy(m = entries[i].m.copy(state = OutboxMessage.State.KeptByServer))
                    there -> dropLocked(i)
                    // A reply that never arrived isn't sent now, so long after: its words go to the box.
                    entries[i].reply != null -> { giveBackLocked(e0.m.messageId, null); return true }
                    else -> entries[i] = entries[i].copy(m = entries[i].m.copy(requestId = RequestIds.next(), state = OutboxMessage.State.Waiting), firstSentAt = null)
                }
                saveLocked()
            }
            if (queued) queuesChanged()
            return true
        }
        var before: Entry? = null
        val e = mutex.withLock {
            val i = entries.indexOfFirst { it.m.messageId == e0.m.messageId }
            if (i < 0) return true
            val cur = entries[i]
            before = cur
            val n = cur.copy(m = cur.m.copy(state = OutboxMessage.State.Sending), firstSentAt = cur.firstSentAt ?: clock.now())
            entries[i] = n
            saveLocked()   // written before it goes: a stop now resends the same requestId at the next start
            n
        }
        val request = SendMessage(e.m.requestId, e.m.sessionId, e.m.messageId, e.m.text, attachmentsOf(e.m), e.m.dictated.takeIf { it },
            e.m.later, e.replaceDigest, e.allowCopy.takeIf { it }, via = e.reply?.let { "notification" }, ifStillLastReadableAt = e.reply?.ifStill)
        val sent = link.requests.trySend(request)
        if (sent !is Sent.Answered) {
            // Nothing left this app: it is as it was before (never "not known" for that), and goes when it can.
            val was = before!!
            mutex.withLock {
                val i = entries.indexOfFirst { it.m.messageId == e.m.messageId }
                if (i >= 0) {
                    val state = if (was.m.state == OutboxMessage.State.Sending) OutboxMessage.State.NotKnown else was.m.state
                    entries[i] = entries[i].copy(m = entries[i].m.copy(state = state), firstSentAt = was.firstSentAt)
                    saveLocked()
                    // Its moment to go passed while this try was under way.
                    entries[i].reply?.let { if (clock.now() >= it.until) giveBackLocked(e.m.messageId, null, onlyIfNeverLeft = true) }
                }
            }
            return false
        }
        when (val o = sent.outcome) {
            is Outcome.Succeeded -> {
                val kept = o.value.delivered == "kept" || e.m.later != null
                mutex.withLock {
                    val i = entries.indexOfFirst { it.m.messageId == e.m.messageId }
                    if (i >= 0) {
                        if (kept) entries[i] = entries[i].copy(m = entries[i].m.copy(state = OutboxMessage.State.KeptByServer))
                        else dropLocked(i)
                    }
                    if (e.displaced != null) returnedList.add(ReturnedWords(o.value.sessionId, MessageId("m-" + random.hex(12)), e.displaced, emptyList(), Displaced, ReturnedWords.Why.ReturnedByServer))
                    sentFlow.value = sentFlow.value + (e.m.messageId to o.value)
                    saveLocked()
                }
                if (kept) queuesChanged()
                return true
            }
            is Outcome.Refused -> {
                val r = o.refusal
                // A notification has no place where the person could mend what was refused, so the words move to where there is one.
                if (e.reply != null && !((r.cause == Refusal.Cause.Busy || r.cause == Refusal.Cause.ServerBroke) && r.retry != Refusal.Retry.No && clock.now() < e.reply.until)) {
                    mutex.withLock { giveBackLocked(e.m.messageId, r.says) }
                    return true
                }
                val state: OutboxMessage.State? = when (r.cause) {
                    Refusal.Cause.Moved -> r.moved?.let { OutboxMessage.State.Moved(it.to) } ?: OutboxMessage.State.Refused(r)
                    Refusal.Cause.Gone -> OutboxMessage.State.SessionGone(link.sessionQueue(e.m.sessionId)?.second)
                    Refusal.Cause.TerminalHasWords -> r.terminalWords?.let { OutboxMessage.State.TerminalHasWords(it.text, it.digest) } ?: OutboxMessage.State.Refused(r)
                    // Not outcomes: the very same frame may be sent again (PROTOCOL.md §4.2).
                    Refusal.Cause.Busy, Refusal.Cause.ServerBroke -> if (r.retry == Refusal.Retry.No) OutboxMessage.State.Refused(r) else null
                    else -> OutboxMessage.State.Refused(r)
                }
                if (state == null) {
                    setState(e, OutboxMessage.State.Waiting)
                    clock.delayFor(BusyRetryMillis)
                    return link.live.value != null
                }
                setState(e, state)
                return false
            }
            is Outcome.NotKnown -> {
                // Resent with the same requestId when the connection returns; the server answers a repeat with what it did.
                setState(e, OutboxMessage.State.NotKnown)
                if (o.why != Outcome.NotKnown.Why.TookTooLong) return false
                // Still connected but no answer: wait a while (or for the connection to end), then the same frame again.
                try { clock.deadline(clock.now() + NotKnownRetryMillis) { channel.ended.await() } } catch (_: ClockTimeoutException) { }
                return link.live.value === channel
            }
        }
    }

    private suspend fun setState(e: Entry, s: OutboxMessage.State) = mutex.withLock {
        val i = entries.indexOfFirst { it.m.messageId == e.m.messageId }
        if (i >= 0) { entries[i] = entries[i].copy(m = entries[i].m.copy(state = s)); saveLocked() }
    }

    private fun attachmentsOf(m: OutboxMessage): List<AttachmentRef> =
        m.uploads.mapNotNull { id -> uploadList.firstOrNull { it.id == id }?.done?.let { AttachmentRef.Upload(id, it.name, it.size, it.picture) } } +
            m.serverFiles.map { AttachmentRef.ServerFile(it, it.trimEnd('/').substringAfterLast('/')) }

    private fun localRefusal(says: String) = Refusal(Refusal.Cause.Unknown, "", says, Refusal.Retry.No, null, null, null, null, null, null, null, null, null, null, null, null, null)

    // =================================================================================================================
    // Uploads that resume

    /** One upload's job: [upload], again if woken while it was ending (see [sessionJobs]). */
    private suspend fun uploadJob(id: UploadId) {
        while (true) {
            upload(id)
            val again = mutex.withLock {
                val u = uploadList.firstOrNull { it.id == id }
                if (uploadWakeups.remove(id) && u != null && u.done == null && u.refusal == null && link.live.value != null) true
                else { uploadJobs.remove(id); uploadWakeups.remove(id); false }
            }
            if (!again) return
        }
    }

    /** Before the try after the [n]th that failed: doubled each time, up to [UploadRetryMaxMillis]. */
    private fun pause(n: Int) = minOf(UploadRetryMaxMillis, BusyRetryMillis shl minOf(n - 1, 4))

    private suspend fun upload(id: UploadId) {
        var cuts = 0
        while (true) {
            val u = mutex.withLock { uploadList.firstOrNull { it.id == id } } ?: return
            if (u.done != null || u.refusal != null) return
            val result = link.http { h ->
                var from = 0L
                if (u.begun) {
                    when (val r = h.received(id)) {
                        is nebrio.connection.HttpResult.Ok -> from = r.value.coerceIn(0, u.size)
                        else -> return@http null
                    }
                }
                mutex.withLock {
                    val i = uploadList.indexOfFirst { it.id == id }
                    if (i >= 0) { uploadList[i] = uploadList[i].copy(begun = true, sent = from); saveLocked() }
                }
                if (from >= u.size) from = 0  // the server has it all but no answer was kept: send again (repeating is safe)
                h.put(id, u.contentType, u.name, u.size, from) { off, max -> local.read(u.localRef, off, max) }
            } ?: nebrio.connection.HttpResult.Failed(nebrio.model.connection.TryResult.NoAnswer, "not connected")
            when (result) {
                is nebrio.connection.HttpResult.Ok -> {
                    mutex.withLock {
                        val i = uploadList.indexOfFirst { it.id == id }
                        if (i >= 0) { uploadList[i] = uploadList[i].copy(done = result.value, sent = u.size); saveLocked() }
                    }
                    kick(); return
                }
                is nebrio.connection.HttpResult.TurnedDown -> {
                    val r = result.refusal
                    if (r != null && (r.cause == Refusal.Cause.WaitFirst || r.cause == Refusal.Cause.ServerBroke || r.cause == Refusal.Cause.Busy)) {
                        // As long as the server says; where it doesn't, longer each time.
                        clock.delayFor((r.retryAfterSeconds ?: result.retryAfterSeconds)?.let { it * 1000L } ?: pause(++cuts))
                        continue
                    }
                    mutex.withLock {
                        val i = uploadList.indexOfFirst { it.id == id }
                        if (i >= 0) { uploadList[i] = uploadList[i].copy(refusal = r ?: localRefusal("Attach it once more, or another: the computer turned this file down.")); saveLocked() }
                    }
                    kick(); return
                }
                else -> {
                    // Cut on the way. Gone with the connection: resumed when it returns (kick). Still connected: resume
                    // at once (HEAD says where), then wait longer each time, up to a minute.
                    if (link.live.value == null) return
                    if (cuts > 0) clock.delayFor(pause(cuts))
                    cuts++
                    continue
                }
            }
        }
    }

    // =================================================================================================================
    // Disk

    /** Under [mutex] (or while loading). The whole first, then the parts, words and uploads before messages. */
    private fun publish() {
        val c = OutboxContents(
            entries.sortedWith(compareBy({ it.m.sessionId.value }, { it.m.ordinal })).map { it.m },
            uploadList.toList(), returnedList.toList(), sentFlow.value,
        )
        contentsFlow.value = c
        returnedFlow.value = c.returned
        uploadsFlow.value = c.uploads
        messagesFlow.value = c.messages
    }

    private fun saveLocked() {
        files.write(fileOf(server), Persist.fileKeeping(readRoot,
            "nextOrdinal" to nextOrdinal,
            "messages" to entries.map { Persist.keeping(encode(it), readMessages[it.m.messageId.value]) },
            "uploads" to uploadList.map(::encode),
            "returned" to returnedList.map(::encode),
        ))
        publish()
    }

    private fun load() {
        val bytes = files.read(fileOf(server)) ?: return
        val root = Persist.read(bytes)
        try {
            if (root == null) throw Persist.Broken("root")
            nextOrdinal = root.long("nextOrdinal")
            entries = ArrayList(root.objects("messages").map(::entry).map { e ->
                // A message that was going when the app stopped: not known whether it got there; it is resent as it was.
                if (e.m.state == OutboxMessage.State.Sending) e.copy(m = e.m.copy(state = OutboxMessage.State.NotKnown)) else e
            })
            uploadList = ArrayList(root.objects("uploads").map(::upload))
            returnedList = ArrayList(root.objects("returned").map(::returned))
            readRoot = root
            readMessages = root.objects("messages").associateBy { it.str("messageId") }
        } catch (_: Persist.Broken) {
            files.setAside(fileOf(server), clock.now())
            entries = ArrayList(); uploadList = ArrayList(); returnedList = ArrayList()
            damagedFlow.value = true
        }
        publish()
    }

    private fun encode(e: Entry): JsonObject = Persist.obj(
        "sessionId" to e.m.sessionId.value, "messageId" to e.m.messageId.value, "requestId" to e.m.requestId.value, "text" to e.m.text,
        "uploads" to e.m.uploads.map { it.value }, "serverFiles" to e.m.serverFiles, "dictated" to e.m.dictated,
        "later" to e.m.later?.let(::encodeLater), "writtenAt" to e.m.writtenAt, "ordinal" to e.m.ordinal, "state" to encodeState(e.m.state),
        "firstSentAt" to e.firstSentAt, "replaceDigest" to e.replaceDigest, "displaced" to e.displaced, "allowCopy" to e.allowCopy,
        "replyIfStill" to e.reply?.ifStill, "replyUntil" to e.reply?.until,
    )

    private fun entry(o: JsonObject) = Entry(
        OutboxMessage(server, SessionId(o.str("sessionId")), MessageId(o.str("messageId")), RequestId(o.str("requestId")), o.str("text"),
            o.strings("uploads").map(::UploadId), o.strings("serverFiles"), o.bool("dictated"), o.objOrNull("later")?.let(::later),
            o.long("writtenAt"), o.long("ordinal"), state(o.obj("state"))),
        o.longOrNull("firstSentAt"), o.strOrNull("replaceDigest"), o.boolOrNull("allowCopy") ?: false,
        o.longOrNull("replyIfStill")?.let { still -> o.longOrNull("replyUntil")?.let { Reply(still, it) } },
        o.strOrNull("displaced"),
    )

    private fun encodeLater(l: Later): JsonObject = when (l) {
        Later.NextRest -> Persist.obj("kind" to "next_rest")
        Later.LimitLifts -> Persist.obj("kind" to "limit_lifts")
        is Later.AtTime -> Persist.obj("kind" to "at", "at" to l.at)
        is Later.Unrecognised -> Persist.obj("kind" to "?", "raw" to l.kind)
    }

    private fun later(o: JsonObject): Later = when (o.str("kind")) {
        "next_rest" -> Later.NextRest
        "limit_lifts" -> Later.LimitLifts
        "at" -> Later.AtTime(o.long("at"))
        else -> Later.Unrecognised(o.strOrNull("raw") ?: "")
    }

    private fun encodeState(s: OutboxMessage.State): JsonObject = when (s) {
        OutboxMessage.State.Waiting -> Persist.obj("kind" to "waiting")
        OutboxMessage.State.Overslept -> Persist.obj("kind" to "overslept")
        OutboxMessage.State.Sending -> Persist.obj("kind" to "sending")
        OutboxMessage.State.NotKnown -> Persist.obj("kind" to "not_known")
        OutboxMessage.State.KeptByServer -> Persist.obj("kind" to "kept")
        is OutboxMessage.State.Refused -> Persist.obj("kind" to "refused", "refusal" to encodeRefusal(s.refusal))
        is OutboxMessage.State.SessionGone -> Persist.obj("kind" to "gone", "folder" to s.folder)
        is OutboxMessage.State.Moved -> Persist.obj("kind" to "moved", "to" to s.to.value)
        is OutboxMessage.State.TerminalHasWords -> Persist.obj("kind" to "terminal_words", "words" to s.words, "digest" to s.digest)
    }

    private fun state(o: JsonObject): OutboxMessage.State = when (o.str("kind")) {
        "waiting" -> OutboxMessage.State.Waiting
        "overslept" -> OutboxMessage.State.Overslept
        "sending" -> OutboxMessage.State.Sending
        "not_known" -> OutboxMessage.State.NotKnown
        "kept" -> OutboxMessage.State.KeptByServer
        "refused" -> OutboxMessage.State.Refused(refusal(o.obj("refusal")))
        "gone" -> OutboxMessage.State.SessionGone(o.strOrNull("folder"))
        "moved" -> OutboxMessage.State.Moved(SessionId(o.str("to")))
        "terminal_words" -> OutboxMessage.State.TerminalHasWords(o.str("words"), o.str("digest"))
        else -> throw Persist.Broken("state")
    }

    /** A refusal as kept on disk: its cause, sentence and numbers (the nested details are for the moment it came). */
    private fun encodeRefusal(r: Refusal) = Persist.obj(
        "cause" to r.causeRaw, "says" to r.says, "retry" to r.retry.wire, "retryAfterSeconds" to r.retryAfterSeconds, "limit" to r.limit,
        "limitUnit" to r.limitUnit, "size" to r.size, "field" to r.field, "howAtTerminal" to r.howAtTerminal,
    )

    private fun refusal(o: JsonObject): Refusal {
        val raw = o.str("cause")
        return Refusal(
            Refusal.Cause.entries.firstOrNull { it.wire == raw && it != Refusal.Cause.Unknown } ?: Refusal.Cause.Unknown, raw, o.str("says"),
            Refusal.Retry.entries.firstOrNull { it.wire == o.str("retry") } ?: Refusal.Retry.Unknown, o.longOrNull("retryAfterSeconds")?.toInt(),
            o.longOrNull("limit"), o.strOrNull("limitUnit"), o.longOrNull("size"), null, null, null, null, null, null, o.strOrNull("howAtTerminal"), null, o.strOrNull("field"),
        )
    }

    private fun encode(u: UploadState) = Persist.obj(
        "id" to u.id.value, "localRef" to u.localRef, "name" to u.name, "contentType" to u.contentType, "size" to u.size, "sent" to u.sent,
        "begun" to u.begun, "refusal" to u.refusal?.let(::encodeRefusal),
        "done" to u.done?.let { Persist.obj("uploadId" to it.uploadId.value, "name" to it.name, "size" to it.size, "keptUntil" to it.keptUntil, "picture" to it.picture) },
    )

    private fun upload(o: JsonObject) = UploadState(
        UploadId(o.str("id")), o.str("localRef"), o.str("name"), o.str("contentType"), o.long("size"), o.long("sent"), o.bool("begun"),
        o.objOrNull("done")?.let { nebrio.model.wire.UploadAnswer(UploadId(it.str("uploadId")), it.str("name"), it.long("size"), it.long("keptUntil"), it.bool("picture")) },
        o.objOrNull("refusal")?.let(::refusal),
    )

    private fun encode(r: ReturnedWords) = Persist.obj(
        "sessionId" to r.sessionId.value, "messageId" to r.messageId.value, "text" to r.text, "says" to r.says, "why" to r.why.name,
        "attachments" to r.attachments.mapNotNull { a ->
            when (a) {
                is AttachmentRef.Upload -> Persist.obj("kind" to "upload", "uploadId" to a.uploadId.value, "name" to a.name, "size" to a.size, "picture" to a.picture)
                is AttachmentRef.ServerFile -> Persist.obj("kind" to "server_file", "path" to a.path, "name" to a.name)
                is AttachmentRef.Unrecognised -> null
            }
        },
    )

    private fun returned(o: JsonObject) = ReturnedWords(
        SessionId(o.str("sessionId")), MessageId(o.str("messageId")), o.str("text"),
        o.objects("attachments").map { a ->
            when (a.str("kind")) {
                "upload" -> AttachmentRef.Upload(UploadId(a.str("uploadId")), a.str("name"), a.long("size"), a.bool("picture"))
                else -> AttachmentRef.ServerFile(a.str("path"), a.str("name"))
            }
        },
        o.strOrNull("says"), ReturnedWords.Why.entries.firstOrNull { it.name == o.str("why") } ?: throw Persist.Broken("why"),
    )
}
