package nebrio.connection

import kotlinx.coroutines.Deferred
import kotlinx.coroutines.channels.ReceiveChannel
import nebrio.model.common.AttemptId
import nebrio.model.common.SessionId
import nebrio.model.common.Limits
import nebrio.model.common.Refusal
import nebrio.model.connection.Address
import nebrio.model.connection.TryResult
import nebrio.model.speech.SpeechFrame
import nebrio.model.wire.AppLogAnswer
import nebrio.model.wire.TerminalFrame
import nebrio.model.wire.Interpreter
import nebrio.platform.Clock
import okhttp3.HttpUrl
import okhttp3.Request
import okio.ByteString.Companion.toByteString
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

// =====================================================================================================================
// What other pieces see. Small interfaces, so that others can stand in for them; nothing here shows a
// pin or an address.

/** What is here already of a file whose fetching broke off: so many [bytes] from its beginning, of the version that [version] (its `etag`) names. */
data class KeptPart(val bytes: Long, val version: String)

/** What a route came to. */
sealed interface RouteResult<out T> {
    data class Ok<T>(val value: T) : RouteResult<T>
    /** Nothing was sent: the server isn't connected now, or it was forgotten and its routes ended. */
    data object NotConnected : RouteResult<Nothing>
    /** The server refused it (`http.refusal`): [refusal] typed, null when the body wasn't one. */
    data class TurnedDown(val status: Int, val refusal: Refusal?, val retryAfterSeconds: Int?) : RouteResult<Nothing>
    /** More than this route takes ([limit]): nothing was read. */
    data class PastLimit(val size: Long, val limit: Long) : RouteResult<Nothing>
    /** 416: the part asked for isn't in the file as it is now; fetch it whole. [total] is its size when said. */
    data class RangeNotSatisfiable(val total: Long?) : RouteResult<Nothing>
    /** A redirect, or an answer that isn't Nebrio's (CS-4). */
    data class NotNebrio(val status: Int) : RouteResult<Nothing>
    /** It didn't get through (timed out, refused, another certificate, …). */
    data class Failed(val result: TryResult, val detail: String) : RouteResult<Nothing>
}

/** A transfer ended before its last byte. */
class TransferCut(val why: Why) : IOException("transfer cut: $why") {
    enum class Why {
        /** [ByteStream.stop] was called. */
        Stopped,
        /** The connection was lost (or the server stopped mid-way). */
        Lost,
        /** Nothing came for [Timings.transferIdleMillis]. */
        TimedOut,
        /** More came than was announced or allowed. */
        TooLong,
        /** The server was forgotten (its routes end with it). */
        Ended,
    }
}

/** A piece of a file on its way: small enough to stop at once, large enough not to be felt. */
internal const val Piece = 64 * 1024

/** Bytes coming from the server, a piece at a time. Reading never blocks a thread the caller owns. */
interface ByteStream {
    /** The next bytes, at most [max]; null once every announced byte has come. Throws [TransferCut]. */
    suspend fun read(max: Int = Piece): ByteArray?
    /** Bytes read so far on this stream. */
    val received: Long
    /** Ends it at once (the connection is closed); a read then throws [TransferCut] with [TransferCut.Why.Stopped]. */
    fun stop()
}

/** A download under way (PROTOCOL.md §2.4). */
class Download(
    /**
     * These bytes are the file from its first byte: throw away any part held before. True for every fresh download, and
     * for a resume whose file changed since (`If-Range` didn't match: never a half-and-half file).
     */
    val whole: Boolean,
    /** Where in the file these bytes start (0 when [whole]). */
    val from: Long,
    /** How many bytes this stream will bring; null when the server didn't say. */
    val length: Long?,
    /** The file's whole size, when said. */
    val total: Long?,
    /** The tag to resume with ([KeptPart.version]); null when the server gave none (then it can't be resumed). */
    val etag: String?,
    val contentType: String?,
    /** The name the server gives it (`content-disposition`), cleaned: one line, no path; null when none. */
    val fileName: String?,
    val bytes: ByteStream,
)

/** A file's bytes, a private picture by its ticket, and the app file. */
interface FileRoutes {
    /** `GET /v1/files/content?path=…`, from [resume] if given (`Range` + `If-Range`). At most [Limits.DOWNLOAD_BYTES]. */
    suspend fun file(path: String, resume: KeptPart? = null): RouteResult<Download>
    /** `GET /v1/view/<ticket>`: the picture behind a `files.view_private` ticket (once, a minute, no ranges). */
    suspend fun privateView(ticket: String): RouteResult<Download>
    /** `GET /v1/view/<ticket>` for a `sealed.patch.open` ticket: at most [Limits.PATCH_BYTES], once, no ranges. */
    suspend fun patch(ticket: String): RouteResult<Download> = RouteResult.NotConnected
    /** `GET /v1/app.apk`, from [resume] if given (C-33). */
    suspend fun appFile(resume: KeptPart? = null): RouteResult<Download>
}

/** The app's own log, sent to the server (`POST /v1/app-logs`, at most 5 MB). */
interface AppLogRoute {
    suspend fun sendAppLog(log: ByteArray): RouteResult<AppLogAnswer>
}

/** How a terminal channel ended. */
sealed interface TerminalEnd {
    /** The server closed it with [code]: see [CloseCodes]. */
    data class Closed(val code: Int) : TerminalEnd
    /** The connection was lost. */
    data object Lost : TerminalEnd
    /** Closed here ([TerminalChannel.close], or the server forgotten). */
    data object ClosedHere : TerminalEnd
}

/** One open terminal (PROTOCOL.md §8). */
interface TerminalChannel {
    /** What the terminal sends, in order (unreadable frames left out); closed when it ends. */
    val frames: ReceiveChannel<TerminalFrame>
    /** Completes with how it ended. */
    val ended: Deferred<TerminalEnd>
    /** Keys typed. False when it has already ended (nothing sent). */
    fun input(data: String): Boolean
    /** The size the person took. False when it has already ended. */
    fun resize(cols: Int, rows: Int): Boolean
    fun close()
}

/** Which terminal: a session's, or the one an agent's sign-in runs in. */
sealed interface TerminalOf {
    /** [earlier]: how many lines that have scrolled away come first. */
    data class Session(val id: SessionId, val earlier: Int = 0) : TerminalOf
    data class SignIn(val attempt: AttemptId) : TerminalOf
}

/** `GET /v1/terminal` as a WebSocket: which one, and how much of what was, stand in its address (PROTOCOL.md §8). */
interface TerminalRoute {
    suspend fun openTerminal(of: TerminalOf): RouteResult<TerminalChannel>
}

/**
 * Every route of one server beside the live connection, bound to it: over its pinned, mutual TLS, at the address its live connection uses now, and ended with it (a forgotten server's transfers and terminals
 * close, and its routes say [RouteResult.NotConnected]).
 */
interface ServerRoutes : FileRoutes, AppLogRoute, TerminalRoute, SpokenRoute

/** How a speech channel ended. */
sealed interface SpeechEnd {
    /** The server closed it with [code]: 1000 after the last word, else see [CloseCodes]. */
    data class Closed(val code: Int) : SpeechEnd
    data object Lost : SpeechEnd
    data object ClosedHere : SpeechEnd
}

/** One take on its way to a server (PROTOCOL.md §11.6). Nothing of it is written or logged. */
interface SpeechChannel {
    /** What the server says, in order (unreadable frames left out); closed when it ends. */
    val frames: ReceiveChannel<SpeechFrame>
    val ended: Deferred<SpeechEnd>
    fun start(takeId: String, language: String?): Boolean
    /** 16-bit little-endian samples, one channel, 16,000 a second; cut into pieces the contract takes. False when it has ended. */
    fun sound(samples: ByteArray): Boolean
    fun stop(takeId: String, keep: Boolean): Boolean
    fun close()
}

/** `GET /v1/take?pass=…` as a WebSocket, with a pass from `speech.pass`. */
interface SpokenRoute {
    suspend fun openSpeech(pass: String): RouteResult<SpeechChannel> = RouteResult.NotConnected
}

// =====================================================================================================================
// The piece's own

/** How the routes reach their server. Each block begins without a connection kept from before ([TlsClient.fresh]). */
internal interface RouteWay {
    val clock: Clock
    val timings: Timings
    /** Runs [block] with the server's client and the live connection's address; null when not connected. */
    suspend fun <T> way(block: suspend (TlsClient, Address) -> T): T?
    /** Runs [block] with the server's client and the live address, or the address that answered last; null when none. */
    suspend fun <T> wayOffline(block: suspend (TlsClient, Address) -> T): T?
}

/** What of a server's routes is open now, and whether it may still have any. */
internal class OpenRoutes {
    private val closers = ConcurrentHashMap.newKeySet<() -> Unit>()
    @Volatile var ended = false
        private set

    /** [close] is called when all of it ends, at once if it has already; not after [drop]. */
    fun hold(close: () -> Unit) { closers += close; if (ended) close() }
    fun drop(close: () -> Unit) { closers -= close }

    fun endAll() {
        ended = true
        closers.toList().forEach { closers -= it; it() }
    }
}

internal class RoutesImpl(private val w: RouteWay) : ServerRoutes {
    private val open = OpenRoutes()

    /** The server is forgotten (or the app is closing): every transfer and terminal ends; later calls send nothing. */
    fun endAll() = open.endAll()

    override suspend fun file(path: String, resume: KeptPart?): RouteResult<Download> =
        fetch(resume, Limits.DOWNLOAD_BYTES) { ServerHttp.url(it, "/v1/files/content").newBuilder().addQueryParameter("path", path).build() }

    override suspend fun privateView(ticket: String): RouteResult<Download> = view(ticket, Limits.VIEW_BYTES)
    override suspend fun patch(ticket: String): RouteResult<Download> = view(ticket, Limits.PATCH_BYTES)

    private suspend fun view(ticket: String, max: Long): RouteResult<Download> =
        fetch(null, max) { ServerHttp.url(it, "/v1/view").newBuilder().addPathSegment(ticket).build() }

    private suspend fun fetch(resume: KeptPart?, max: Long, url: (Address) -> HttpUrl): RouteResult<Download> = unlessOver {
        w.way { client, address -> transfer(client).start(Request.Builder().url(url(address)), resume, max) }
    }

    /**
     * Served to a device the server doesn't know, too (PROTOCOL.md §1.3), so a server that can't be talked to live (versions too far apart)
     * still gives the app that mends it: at the address that answered last, over the same pinned TLS.
     */
    override suspend fun appFile(resume: KeptPart?): RouteResult<Download> = unlessOver {
        w.wayOffline { client, address -> transfer(client).start(Request.Builder().url(ServerHttp.url(address, "/v1/app.apk")), resume, Limits.DOWNLOAD_BYTES) }
    }

    private fun transfer(client: TlsClient) = Transfers(client, w.clock, w.timings, open)

    override suspend fun sendAppLog(log: ByteArray): RouteResult<AppLogAnswer> = unlessOver {
        w.way { client, address ->
            ServerHttp(client, w.clock).appLog(address, log, w.clock.now() + w.timings.httpMillis + log.size / SlowestUplink).forRoute { it }
        }
    }

    override suspend fun openTerminal(of: TerminalOf): RouteResult<TerminalChannel> =
        openLine("/v1/terminal", when (of) {
            is TerminalOf.Session -> listOfNotNull("session" to of.id.value, ("earlier" to of.earlier.toString()).takeIf { of.earlier > 0 })
            is TerminalOf.SignIn -> listOf("signin" to of.attempt.value)
        }, FrameLine(Interpreter::readTerminal, TerminalEnd::Closed, TerminalEnd.Lost, TerminalEnd.ClosedHere)) { line ->
            object : TerminalChannel {
                override val frames get() = line.frames
                override val ended get() = line.ended
                override fun input(data: String) = line.send(Interpreter.write(TerminalFrame.Input(data)))
                override fun resize(cols: Int, rows: Int) = line.send(Interpreter.write(TerminalFrame.Resize(cols, rows)))
                override fun close() = line.close()
            }
        }

    override suspend fun openSpeech(pass: String): RouteResult<SpeechChannel> =
        openLine("/v1/take", listOf("pass" to pass), FrameLine(Interpreter::readSpeech, SpeechEnd::Closed, SpeechEnd.Lost, SpeechEnd.ClosedHere)) { line ->
            object : SpeechChannel {
                override val frames get() = line.frames
                override val ended get() = line.ended
                override fun start(takeId: String, language: String?) = line.send(Interpreter.write(SpeechFrame.Start(takeId, language)))
                override fun stop(takeId: String, keep: Boolean) = line.send(Interpreter.write(SpeechFrame.Stop(takeId, keep)))
                override fun sound(samples: ByteArray) = !line.ended.isCompleted &&
                    (samples.indices step SpeechFrame.MaxChunkBytes).all { line.send(samples.toByteString(it, minOf(SpeechFrame.MaxChunkBytes, samples.size - it))) }
                override fun close() = line.close()
            }
        }

    /** Opens [line] at [path], asked with [query], as what [channel] makes of it; it ends with the server's routes. */
    private suspend fun <F, E, C> openLine(path: String, query: List<Pair<String, String>>, line: FrameLine<F, E>, channel: (FrameLine<F, E>) -> C): RouteResult<C> = unlessOver {
        w.way { client, address ->
            val url = ServerHttp.url(address, path).newBuilder().apply { query.forEach { (name, value) -> addQueryParameter(name, value) } }.build()
            line.open(client, Request.Builder().url(url).build(), w.clock, w.clock.now() + w.timings.upgradeMillis).forRoute {
                val close = line::close
                open.hold(close)
                line.ended.invokeOnCompletion { open.drop(close) }
                channel(line)
            }
        }
    }

    private suspend fun <T> unlessOver(call: suspend () -> RouteResult<T>?): RouteResult<T> = (if (open.ended) null else call()) ?: RouteResult.NotConnected

    private companion object {
        /** Bytes a millisecond: a phone's poor way up, 400 kbit a second. The log's largest 5 MB then have a minute and three quarters more. */
        const val SlowestUplink = 50
    }
}

/** The same, as a route says it. */
internal inline fun <T, R> HttpResult<T>.forRoute(ok: (T) -> R): RouteResult<R> = when (this) {
    is HttpResult.Ok -> RouteResult.Ok(ok(value))
    is HttpResult.TurnedDown -> RouteResult.TurnedDown(status, refusal, retryAfterSeconds)
    is HttpResult.NotNebrio -> RouteResult.NotNebrio(status)
    is HttpResult.Failed -> RouteResult.Failed(result, detail)
}
