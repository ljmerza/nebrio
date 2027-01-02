package nebrio.testing

import nebrio.platform.*
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.platform.Clock
import nebrio.connection.HttpResult
import nebrio.model.common.MessageId
import nebrio.model.common.SessionId
import nebrio.model.wire.Decoded
import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import nebrio.model.wire.LiveFrame
import nebrio.model.wire.UploadAnswer
import nebrio.model.wire.Interpreter
import nebrio.sending.LiveChannel
import nebrio.sending.OutboxLink
import nebrio.sending.Requests
import nebrio.sending.UploadHttp
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong

/**
 * A server in the same process for the outbox's own tests (many runs, e.g. a stop at every disk step): it keeps
 * requestIds and messageIds like PROTOCOL.md §4.2 and answers at once, or holds, or drops, as told. The end-to-end tests
 * use [FakeServer] over TLS instead.
 */
class StubLink(clock: Clock) : OutboxLink {
    private val liveFlow = MutableStateFlow<LiveChannel?>(null)
    override val live: StateFlow<LiveChannel?> get() = liveFlow
    override val requests = Requests(clock, liveFlow)

    /** Every frame sent, on any connection. */
    val frames = CopyOnWriteArrayList<JsonObject>()
    /** Requests carried out, first times only. */
    val done = CopyOnWriteArrayList<JsonObject>()
    private val remembered = HashMap<String, JsonObject>()
    private val byMessage = HashMap<String, JsonObject>()
    @Volatile var policy: (JsonObject) -> FakeServer.Policy = { FakeServer.Policy.Answer }
    @Volatile var ok: (JsonObject) -> JsonObject = { req -> jobj("delivered" to jstr("typed"), "sessionId" to req.members["sessionId"], "missing" to jarr()) }
    /** Held requests, answered later with [release]. */
    val held = CopyOnWriteArrayList<JsonObject>()
    @Volatile var queues: Map<SessionId, Set<MessageId>> = emptyMap()
    @Volatile var chat: Set<MessageId>? = emptySet()
    private val ids = AtomicLong()

    inner class Channel : LiveChannel {
        override val id = ids.incrementAndGet()
        override val ended = CompletableDeferred<Unit>()
        override fun send(text: String): Boolean {
            if (ended.isCompleted) return false
            val req = Json.parse(text) as JsonObject
            frames += req
            handle(this, req)
            return true
        }
    }

    fun connect(): Channel = Channel().also { liveFlow.value = it }
    fun drop() { val c = liveFlow.value; liveFlow.value = null; c?.ended?.complete(Unit) }

    private fun handle(c: Channel, req: JsonObject) {
        synchronized(this) {
            val id = req.s("requestId")!!
            remembered[id]?.let { return answer(req, it, true) }
            when (val p = policy(req)) {
                FakeServer.Policy.Hold -> { held += req; return }
                FakeServer.Policy.DropBeforeDoing -> { drop(); return }
                is FakeServer.Policy.Refuse -> {
                    val o = jobj("refused" to p.refusal)
                    if (p.refusal.s("cause") !in setOf("busy", "server_broke")) remembered[id] = o
                    return answer(req, o, false)
                }
                else -> {
                    val mid = req.s("messageId")
                    val o = mid?.let { byMessage[it] } ?: jobj("ok" to ok(req)).also { done += req; if (mid != null) byMessage[mid] = it }
                    remembered[id] = o
                    if (p == FakeServer.Policy.DropAfterDoing) { drop(); return }
                    answer(req, o, false)
                }
            }
        }
    }

    /** Answers every held request (doing it now). */
    fun release() {
        val hs = held.toList(); held.clear()
        val keep = policy; policy = { FakeServer.Policy.Answer }
        try { hs.forEach { (live.value as? Channel)?.let { c -> synchronized(this) { remembered.remove(it.s("requestId")) }; handle(c, it) } } } finally { policy = keep }
    }

    private fun answer(req: JsonObject, outcome: JsonObject, repeat: Boolean) {
        val a = jobj("type" to jstr("answer"), "requestId" to req.members["requestId"], "to" to req.members["type"], "seq" to jnum(1), "repeat" to jbool(repeat))
        outcome.members.forEach { (k, v) -> a[k] = v }
        val f = (Interpreter.readLive(Json.write(a)) as Decoded.Ok).value as LiveFrame.Answer
        requests.answer(f)
    }

    override suspend fun <T> http(block: suspend (UploadHttp) -> T): T? {
        if (live.value == null) return null
        return block(object : UploadHttp {
            override suspend fun received(uploadId: nebrio.model.common.UploadId): HttpResult<Long> = HttpResult.Ok(0)
            override suspend fun put(uploadId: nebrio.model.common.UploadId, contentType: String, name: String, total: Long, from: Long, read: (Long, Int) -> ByteArray): HttpResult<UploadAnswer> =
                HttpResult.Ok(UploadAnswer(uploadId, name, total, 0, false))
        })
    }

    override fun sessionQueue(sessionId: SessionId): Pair<Set<MessageId>, String>? = queues[sessionId]?.let { it to "/home/priya/code/choirbook" }
    override suspend fun inChat(sessionId: SessionId, messageId: MessageId): Boolean? = chat?.contains(messageId)

    fun sent(type: String = "message.send") = frames.filter { it.s("type") == type }
}
