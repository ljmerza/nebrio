package nebrio.connection

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import nebrio.model.common.LocalAt
import nebrio.model.connection.Address
import nebrio.model.connection.Route
import nebrio.platform.Clock
import nebrio.sending.LiveChannel
import okhttp3.Request
import okhttp3.WebSocket
import java.util.concurrent.atomic.AtomicLong

/** What the socket hands up, in order. */
internal sealed interface Incoming {
    data class Text(val text: String) : Incoming
    data class Ended(val how: SocketEnd) : Incoming
}

/** One open `/v1/live` WebSocket (PROTOCOL.md §3). Frames come in on [incoming], in order. */
class LiveSession private constructor(
    val route: Route,
    val address: Address,
    private val clock: Clock,
    internal val socket: WebSocket,
    internal val incoming: ReceiveChannel<Incoming>,
) : LiveChannel {
    /** Tells this connection from every other of this run. */
    override val id: Long = ids.incrementAndGet()
    override val ended = CompletableDeferred<Unit>()
    val openedAt: LocalAt = clock.now()
    @Volatile var lastSentAt: LocalAt = openedAt
        private set
    @Volatile var lastSignOfLife: LocalAt = openedAt
    /** The server's close code, set before [ended] completes when the server closed it; null for any other end. */
    @Volatile var closedWith: Int? = null
        internal set

    override fun send(text: String): Boolean {
        val taken = !ended.isCompleted && socket.send(text)
        if (taken) lastSentAt = clock.now()
        return taken
    }

    /** Says goodbye to the server and leaves. */
    fun close() {
        ended.complete(Unit)
        socket.close(ClosedHere, null)
    }

    /** Drops the line without a word: whoever is at its other end no longer answers, or never should have been. */
    fun cancel() {
        ended.complete(Unit)
        socket.cancel()
    }

    internal companion object {
        private val ids = AtomicLong()

        suspend fun open(client: TlsClient, route: Route, address: Address, clock: Clock, until: LocalAt): HttpResult<LiveSession> {
            // The server may speak before this app has hold of the socket: what it says waits here.
            val incoming = Channel<Incoming>(Channel.UNLIMITED)
            val ears = object : SocketEars {
                override fun text(text: String) { incoming.trySend(Incoming.Text(text)) }
                override fun over(how: SocketEnd) { incoming.trySend(Incoming.Ended(how)) }
            }
            val request = Request.Builder().url(ServerHttp.url(address, "/v1/live")).build()
            return client.openSocket(request, clock, until, ears).map { LiveSession(route, address, clock, it, incoming) }
        }
    }
}
