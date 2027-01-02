package nebrio.testing

import nebrio.model.wire.Json
import nebrio.model.wire.JsonObject
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.CopyOnWriteArrayList

/**
 * A small made-up terminal on `/v1/terminal` (PROTOCOL.md §8), from the server's side: it sends the whole screen first
 * (`terminal.screen`), echoes what is typed as `terminal.output`, answers a resize with the screen at the new size, and
 * can be told to write, move to another session, end, close with a code or drop. [frames] is everything the app sent.
 */
class FakeTerminal(val server: FakeServer, val device: FakeServer.Device, val sessionId: String, /** Lines of before that were asked for. */ val earlier: Int = 0) : WebSocketListener() {
    @Volatile var ws: WebSocket? = null
    @Volatile var open = false
    /** The connection is over, however it ended. */
    @Volatile var over = false
    @Volatile var closedWith: Int? = null
    @Volatile var cols = 120
    @Volatile var rows = 40
    /** Every frame the app sent, in order. */
    val frames = CopyOnWriteArrayList<JsonObject>()
    /** What was typed, in order. */
    val typed = CopyOnWriteArrayList<String>()

    override fun onOpen(webSocket: WebSocket, response: Response) {
        ws = webSocket; open = true
        send(Fixtures.obj("terminal.screen"))
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
        val f = try { Json.parse(text) as JsonObject } catch (_: Exception) { return }
        frames += f
        when (f.s("type")) {
            "terminal.input" -> { val d = f.s("data") ?: ""; typed += d; output(d) }
            "terminal.resize" -> {
                cols = f.n("cols")?.toInt() ?: cols; rows = f.n("rows")?.toInt() ?: rows
                send(Fixtures.obj("terminal.screen").also { it["cols"] = jnum(cols.toLong()); it["rows"] = jnum(rows.toLong()); it["sizeFrom"] = jstr("phone") })
            }
        }
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { open = false; webSocket.close(1000, null) }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { open = false; over = true }
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { open = false; over = true }

    fun send(o: JsonObject) { ws?.send(Json.write(o)) }
    fun output(data: String) = send(jobj("type" to jstr("terminal.output"), "data" to jstr(data)))
    fun moved(to: String) = send(jobj("type" to jstr("terminal.session"), "sessionId" to jstr(to)))
    /** `terminal.ended` with [why], then the channel closes normally. */
    fun ended(why: String) { send(jobj("type" to jstr("terminal.ended"), "why" to jstr(why))); close(1000) }
    fun close(code: Int) { closedWith = code; open = false; ws?.close(code, "closed $code") }
    /** The connection drops without a word (cut at the gates). */
    fun drop() { open = false; server.gates.forEach { it.dropAll() } }
}
