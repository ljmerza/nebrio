package nebrio.manage

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import nebrio.connection.Connections
import nebrio.connection.News
import nebrio.connection.ServerRoutes
import nebrio.model.common.Outcome
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.wire.Request

/**
 * Everything this piece needs of the connection (`nebrio.connection`), and nothing more: the servers and their pictures,
 * requests bound to a server (CS-61), the events after a snapshot, and the server's other routes (PROTOCOL.md §2.4).
 * Screens never see it; tests use the real one over the made-up server.
 */
interface ServerLink {
    /** Every paired server, in the order they were paired. */
    val servers: StateFlow<List<ServerView>>

    fun view(key: ServerKey): StateFlow<ServerView>?

    /**
     * Sent once on the live connection. Null = the server was forgotten: nothing is sent anywhere (CS-61). Not connected =
     * [Outcome.NotKnown] without sending (callers check [canAct] first and say so instead).
     */
    suspend fun <T> request(key: ServerKey, request: Request<T>): Outcome<T>?

    /** The same, repeated with the very same frame after a drop for the kinds PROTOCOL.md §4.3 says are safe to repeat. */
    suspend fun <T> requestUntilKnown(key: ServerKey, request: Request<T>): Outcome<T>?

    /** Whether the server may be offered for a change now (CS-62). */
    fun canAct(key: ServerKey): Boolean = view(key)?.value?.live == true

    /** What changes on the server from now on, already in its picture: each event, and each fresh picture after a gap. Nothing when it was forgotten. */
    fun news(key: ServerKey): Flow<News>

    /**
     * The server's other routes (PROTOCOL.md §2.4): files, private pictures, the app file, the app's log; over its pinned,
     * mutual TLS, bound to it and ended with it. Null = forgotten.
     */
    fun routes(key: ServerKey): ServerRoutes?
}

/** The real [ServerLink] over [Connections]. */
class ConnectionsLink(private val connections: Connections) : ServerLink {
    override val servers: StateFlow<List<ServerView>> get() = connections.views

    override fun view(key: ServerKey): StateFlow<ServerView>? = connections.view(key)

    override suspend fun <T> request(key: ServerKey, request: Request<T>): Outcome<T>? = connections.request(key, request)

    override suspend fun <T> requestUntilKnown(key: ServerKey, request: Request<T>): Outcome<T>? =
        connections.server(key)?.requests?.sendUntilKnown(request)

    override fun news(key: ServerKey): Flow<News> = connections.server(key)?.connection?.news ?: emptyFlow()

    override fun routes(key: ServerKey): ServerRoutes? = connections.server(key)?.routes
}

/** A [StateFlow] that never changes. */
fun <T> fixed(value: T): StateFlow<T> = MutableStateFlow(value)
