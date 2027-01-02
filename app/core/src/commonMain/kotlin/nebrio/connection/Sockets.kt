package nebrio.connection

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import nebrio.model.common.LocalAt
import nebrio.model.wire.Decoded
import nebrio.platform.Clock
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.atomic.AtomicBoolean

/*
 * The WebSockets of the contract: the live connection (PROTOCOL.md §3), a terminal (§8) and speech (§11.6). All three open
 * with a GET that is either upgraded or answered with a refusal like any other call (§3.1), then carry frames of text until
 * one side closes. What differs is only who listens.
 */

/** How a WebSocket that was open ended. */
internal sealed interface SocketEnd {
    /** The server closed it. [says]: its own words, as they came. */
    data class Closed(val code: Int, val says: String) : SocketEnd
    data class Lost(val error: Throwable) : SocketEnd
}

/** Hears an open WebSocket: its texts in order, then its end, once. Called on OkHttp's thread, so it must not wait. */
internal interface SocketEars {
    fun text(text: String)
    fun over(how: SocketEnd)
}

/**
 * Opens a WebSocket with [request], heard by [ears] from its first frame on. What doesn't come to an open one by [until], or isn't waited
 * for any more, leaves nothing open behind it.
 */
internal suspend fun TlsClient.openSocket(request: Request, clock: Clock, until: LocalAt, ears: SocketEars): HttpResult<WebSocket> {
    val upgrade = CompletableDeferred<HttpResult<WebSocket>>()
    val socket = http.newWebSocket(request, Listener(upgrade, ears))
    var open = false
    try {
        val r = try { clock.deadline(until) { upgrade.await() } } catch (e: ClockTimeoutException) { Failures.of(e) }
        open = r is HttpResult.Ok
        return r
    } finally { if (!open) socket.cancel() }
}

private class Listener(private val upgrade: CompletableDeferred<HttpResult<WebSocket>>, private val ears: SocketEars) : WebSocketListener() {
    private val over = AtomicBoolean()

    /** OkHttp tells of the server's close twice (it came; it is answered), and a line may still break in between. */
    private fun end(how: SocketEnd) { if (over.compareAndSet(false, true)) ears.over(how) }

    override fun onOpen(webSocket: WebSocket, response: Response) { upgrade.complete(HttpResult.Ok(webSocket)) }
    override fun onMessage(webSocket: WebSocket, text: String) = ears.text(text)
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        end(SocketEnd.Closed(code, reason))
        webSocket.close(ClosedHere, null)
    }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = end(SocketEnd.Closed(code, reason))
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        // An answer that isn't an upgrade is the server's no; with an upgrade, or none at all, the line broke.
        val no = response?.takeIf { it.code != SwitchingProtocols }?.refused()
        if (!upgrade.complete(no ?: Failures.of(t))) end(SocketEnd.Lost(t))
    }
}

/** HTTP's own number for an upgrade that was agreed to (RFC 9110 §15.2.2). */
private const val SwitchingProtocols = 101
/** Nothing went wrong, it is only over (RFC 6455 §7.4.1). */
internal const val ClosedHere = 1000

/**
 * One open WebSocket whose frames are read by [read] and handed on in order; a frame that can't be read is left out. [E] is how the one who
 * uses it calls an end: closed by the server with a code, [lost], or [here].
 */
internal class FrameLine<F, E>(
    private val read: (String) -> Decoded<F>, private val closed: (Int) -> E, private val lost: E, private val here: E,
) : SocketEars {
    val frames = Channel<F>(Channel.UNLIMITED)
    val ended = CompletableDeferred<E>()
    @Volatile private var socket: WebSocket? = null

    /** Opens it. Not to be used again when that comes to nothing. */
    suspend fun open(client: TlsClient, request: Request, clock: Clock, until: LocalAt): HttpResult<Unit> =
        client.openSocket(request, clock, until, this).map { socket = it }

    override fun text(text: String) { (read(text) as? Decoded.Ok)?.let { frames.trySend(it.value) } }
    override fun over(how: SocketEnd) = finish(if (how is SocketEnd.Closed) closed(how.code) else lost)

    private fun finish(e: E) { if (ended.complete(e)) frames.close() }

    /** False when it has ended: nothing was sent. */
    fun send(text: String): Boolean = !ended.isCompleted && socket?.send(text) == true
    fun send(bytes: ByteString): Boolean = !ended.isCompleted && socket?.send(bytes) == true

    fun close() { finish(here); socket?.close(ClosedHere, null) }
}
