package nebrio.testing

import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.CopyOnWriteArrayList

/** One take on `/v1/take` (PROTOCOL.md §11.6) from the server's side: it says nothing by itself; the test does. */
class FakeSpeech(val server: FakeServer, val device: FakeServer.Device) : WebSocketListener() {
    @Volatile var ws: WebSocket? = null
    @Volatile var open = false
    @Volatile var closedBy: Int? = null
    val frames = CopyOnWriteArrayList<JsonObject>()
    val sound = CopyOnWriteArrayList<ByteArray>()
    val takeId: String get() = frames.first { it.s("type") == "speech.start" }.s("takeId")!!
    val started: Boolean get() = frames.any { it.s("type") == "speech.start" }

    override fun onOpen(webSocket: WebSocket, response: Response) { ws = webSocket; open = true }
    override fun onMessage(webSocket: WebSocket, text: String) { (Json.parse(text) as? JsonObject)?.let { frames += it } }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) { sound += bytes.toByteArray() }
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { open = false; closedBy = code; webSocket.close(1000, null) }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { open = false }

    fun send(o: JsonObject) { ws?.send(Json.write(o)) }
    fun ready() = send(jobj("type" to jstr("speech.ready"), "takeId" to jstr(takeId)))
    fun words(n: Long, heard: String, guess: String, take: String = takeId) =
        send(jobj("type" to jstr("speech.words"), "takeId" to jstr(take), "n" to jnum(n), "heard" to jstr(heard), "guess" to jstr(guess)))
    fun done(text: String) { send(jobj("type" to jstr("speech.done"), "takeId" to jstr(takeId), "text" to jstr(text))); close(1000) }
    fun failed(why: String) { send(Fixtures.obj("speech.failed").also { it["takeId"] = jstr(takeId); it["why"] = jstr(why) }); close(1000) }
    fun close(code: Int) { open = false; ws?.close(code, null) }
    /** The channel is lost without a word (cut at the gates: a server-side socket can't be cancelled). */
    fun drop() { open = false; server.gates.forEach { it.dropAll() } }
}
