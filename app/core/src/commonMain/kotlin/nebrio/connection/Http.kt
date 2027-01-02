package nebrio.connection

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.suspendCancellableCoroutine
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.connection.Address
import nebrio.model.connection.TryResult
import nebrio.model.wire.AppLogAnswer
import nebrio.model.wire.CertificateAnswer
import nebrio.model.wire.Decoded
import nebrio.model.wire.HelloAnswer
import nebrio.model.wire.PairAnswer
import nebrio.model.wire.PairRequest
import nebrio.model.wire.UploadAnswer
import nebrio.model.wire.Interpreter
import nebrio.platform.Clock
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import java.io.IOException
import java.io.InterruptedIOException
import java.net.URLEncoder
import kotlin.coroutines.resumeWithException

/** A wait on this piece's clock ran out. Classified as [TryResult.NoAnswer]. */
class ClockTimeoutException : InterruptedIOException("timed out")

/** Runs [block] until [at] on [this] clock; past it, [block] is cancelled and [ClockTimeoutException] thrown. */
suspend fun <T> Clock.deadline(at: LocalAt, block: suspend () -> T): T = coroutineScope {
    // Caught, so that what the block throws reaches the caller as it is, and not as the end of this scope.
    val work = async { runCatching { block() } }
    val timer = async { delayUntil(at) }
    val done: Result<T>? = select {
        work.onAwait { it }
        timer.onAwait { null }
    }
    work.cancel(); timer.cancel()
    (done ?: throw ClockTimeoutException()).getOrThrow()
}

/** Sends the call and waits for the head of its answer, which is the caller's to close; cancelling the wait cancels the call. */
internal suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = cont.resume(response) { _, late, _ -> late.close() }
        override fun onFailure(call: Call, e: IOException) = cont.resumeWithException(e)
    })
}

/**
 * Sends the call and has [read] take in the whole answer, on OkHttp's own thread. Cancelling the wait cancels the call in the middle of the
 * answer too: a server that stops talking half-way holds nobody longer than one that never answers.
 */
private suspend fun <T> Call.answer(read: (Response) -> T): T = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = cont.resumeWith(runCatching { response.use(read) })
        override fun onFailure(call: Call, e: IOException) = cont.resumeWithException(e)
    })
}

/** What an HTTP call came to. */
sealed interface HttpResult<out T> {
    data class Ok<T>(val value: T) : HttpResult<T>
    /** A non-2xx answer. [refusal] null = its body wasn't a refusal (a 404 of something else at that address). */
    data class TurnedDown(val status: Int, val refusal: Refusal?, val retryAfterSeconds: Int?) : HttpResult<Nothing>
    /** A redirect, or something that isn't Nebrio's JSON: treated as "not Nebrio" (CS-4). */
    data class NotNebrio(val status: Int) : HttpResult<Nothing>
    /** Nothing usable came back: the try's result for the connection log and the reason. */
    data class Failed(val result: TryResult, val detail: String) : HttpResult<Nothing>
}

/** The same with what a yes brought made into something else. */
internal inline fun <T, R> HttpResult<T>.map(ok: (T) -> R): HttpResult<R> = when (this) {
    is HttpResult.Ok -> HttpResult.Ok(ok(value))
    is HttpResult.TurnedDown -> this
    is HttpResult.NotNebrio -> this
    is HttpResult.Failed -> this
}

/** The answer's text; null when it is longer than any answer of the contract ([ServerHttp.MaxBody]). */
private fun Response.words(): String? {
    val source = body.source()
    // Asked for one byte more than allowed: only an answer that is too long has it.
    return if (source.request(ServerHttp.MaxBody + 1L)) null else source.buffer.readUtf8()
}

/** What an answer that isn't a yes says (PROTOCOL.md §2.2). Its reason is only an extra: when it can't be read, the status still counts. */
internal fun Response.refused(): HttpResult<Nothing> {
    if (code in 300..399) return HttpResult.NotNebrio(code)
    val refusal = try { words()?.let { Interpreter.readRefusal(it).valueOrNull() } } catch (_: IOException) { null }
    return HttpResult.TurnedDown(code, refusal, header("retry-after")?.toIntOrNull())
}

/**
 * The HTTP calls before and beside the live connection (PROTOCOL.md §2) that are answered with JSON or nothing, each over [client]'s pinned
 * TLS. Waits are on [clock]. Nothing here retries by itself.
 */
class ServerHttp(private val client: TlsClient, private val clock: Clock) {
    companion object {
        /** The longest answer read here, in bytes. The largest there is, a certificate, has a few thousand. */
        const val MaxBody = 256 * 1024
        private val json = "application/json; charset=utf-8".toMediaType()
        private val plainText = "text/plain; charset=utf-8".toMediaType()
        /** What bytes of no known kind are called (RFC 2046 §4.5.1). */
        private val bytesOnly = "application/octet-stream".toMediaType()

        fun url(address: Address, path: String): HttpUrl =
            HttpUrl.Builder().scheme("https").host(address.host).port(address.port).encodedPath(path).build()

        private fun to(address: Address, path: String) = Request.Builder().url(url(address, path))
    }

    suspend fun hello(address: Address, deadline: LocalAt): HttpResult<HelloAnswer> =
        call(to(address, "/v1/hello"), deadline, Interpreter::readHelloAnswer)

    suspend fun pair(address: Address, request: PairRequest, deadline: LocalAt): HttpResult<PairAnswer> {
        // The one-time code is in it: wiped as soon as it is sent.
        val body = Interpreter.write(request).toByteArray()
        return try { call(to(address, "/v1/join").post(body.toRequestBody(json)), deadline, Interpreter::readPairAnswer) } finally { body.fill(0) }
    }

    /** The next certificate for the key this client's own certificate has; nothing is said beside that (PROTOCOL.md §2.2). */
    suspend fun certificate(address: Address, deadline: LocalAt): HttpResult<CertificateAnswer> =
        call(to(address, "/v1/certificate").post(RequestBody.EMPTY), deadline, Interpreter::readCertificateAnswer)

    /** `POST /v1/app-logs`: this app's own log, as it is. */
    suspend fun appLog(address: Address, log: ByteArray, deadline: LocalAt): HttpResult<AppLogAnswer> =
        call(to(address, "/v1/app-logs").post(log.toRequestBody(plainText)), deadline, Interpreter::readAppLogAnswer)

    /** `HEAD /v1/uploads/<id>`: how many bytes of it the server has (`x-received`); 0 when it knows of none. */
    suspend fun uploadReceived(address: Address, uploadId: String, deadline: LocalAt): HttpResult<Long> =
        exchange(to(address, "/v1/uploads/$uploadId").head(), deadline) { r ->
            if (r.isSuccessful || r.code == 404) HttpResult.Ok(r.header("x-received")?.toLongOrNull() ?: 0L) else r.refused()
        }

    /** `PUT /v1/uploads/<id>` of bytes [from] to the end, resuming with `content-range` when [from] > 0 (PROTOCOL.md §2.4). */
    suspend fun upload(
        address: Address, uploadId: String, contentType: String, name: String,
        total: Long, from: Long, read: (offset: Long, max: Int) -> ByteArray, deadline: LocalAt,
    ): HttpResult<UploadAnswer> {
        val request = to(address, "/v1/uploads/$uploadId").put(FileBody(contentType.toMediaTypeOrNull() ?: bytesOnly, from, total, read))
            // Percent-encoded; Java's encoder is a web form's, whose only other sign is the "+" for a space.
            .header("x-file-name", URLEncoder.encode(name, "UTF-8").replace("+", "%20"))
        if (from > 0) request.header("content-range", "bytes $from-${total - 1}/$total")
        val r = call(request, deadline, Interpreter::readUploadAnswer)
        // The server has another number of bytes than was thought (PROTOCOL.md §2.4): cut on the way, not refused. What
        // sends the file asks how many there are and goes on from there.
        if (r is HttpResult.TurnedDown && r.status == 409 && r.refusal?.field == "content-range") return HttpResult.Failed(TryResult.ServerTrouble, "another beginning")
        return r
    }

    /** The bytes [from] to [total] of a file on this device, a [Piece] at a time. */
    private class FileBody(private val type: MediaType, private val from: Long, private val total: Long, private val read: (Long, Int) -> ByteArray) : RequestBody() {
        override fun contentType() = type
        override fun contentLength() = total - from
        override fun writeTo(sink: BufferedSink) {
            var at = from
            while (at < total) {
                val piece = read(at, minOf(Piece.toLong(), total - at).toInt())
                if (piece.isEmpty()) throw IOException("local file shorter than expected")
                sink.write(piece)
                at += piece.size
            }
        }
    }

    /** One call answered in JSON: read by [read], or refused. */
    private suspend fun <T> call(request: Request.Builder, deadline: LocalAt, read: (String) -> Decoded<T>): HttpResult<T> = exchange(request, deadline) { r ->
        if (!r.isSuccessful) r.refused()
        else (r.words()?.let(read) as? Decoded.Ok)?.let { HttpResult.Ok(it.value) } ?: HttpResult.NotNebrio(r.code)
    }

    private suspend fun <T> exchange(request: Request.Builder, deadline: LocalAt, read: (Response) -> HttpResult<T>): HttpResult<T> = try {
        clock.deadline(deadline) { client.http.newCall(request.build()).answer(read) }
    } catch (e: IOException) { Failures.of(e) }
}
