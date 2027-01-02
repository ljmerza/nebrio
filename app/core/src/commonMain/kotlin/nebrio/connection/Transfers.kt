package nebrio.connection

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import nebrio.platform.Clock
import okhttp3.Call
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference

/** Bytes asked of a server (PROTOCOL.md §2.4): the head of the answer within the time any call has, then a [ByteStream] read at the caller's pace. */
internal class Transfers(private val client: TlsClient, private val clock: Clock, private val timings: Timings, private val open: OpenRoutes) {

    /** The answer to [request], or the rest of it when [resume] says where to go on. It stops at [max] bytes, counted over all parts. */
    suspend fun start(request: Request.Builder, resume: KeptPart?, max: Long): RouteResult<Download> {
        // As it lies there: `content-length` and the ranges count the file's own bytes.
        request.header("Accept-Encoding", "identity")
        if (resume != null && resume.bytes > 0) request.header("Range", "bytes=${resume.bytes}-").header("If-Range", resume.version)
        val call = client.http.newCall(request.build())
        val answer = try { clock.deadline(clock.now() + timings.httpMillis) { call.await() } } catch (e: IOException) { return Failures.of(e).forRoute { it } }
        val found = when (answer.code) {
            200 -> whole(answer, call, max)
            206 -> part(answer, call, resume, max)
            416 -> RouteResult.RangeNotSatisfiable(sizeAfterSlash(answer))
            in 201..299 -> RouteResult.NotNebrio(answer.code)
            else -> answer.refused().forRoute { it }
        }
        if (found !is RouteResult.Ok) answer.close()
        return found
    }

    private fun whole(r: Response, call: Call, max: Long): RouteResult<Download> {
        val length = r.header("content-length")?.toLongOrNull()
        return if (length != null && length > max) RouteResult.PastLimit(length, max) else RouteResult.Ok(download(r, call, resumedAt = null, length, total = length, max))
    }

    /** What comes is written behind the bytes already on disk. Did it begin at another place than they end, the file would be full length in the end and wrong inside. */
    private fun part(r: Response, call: Call, resume: KeptPart?, max: Long): RouteResult<Download> {
        val (first, last) = PartOf.find(r.header("content-range").orEmpty())?.destructured?.let { (a, z) -> a.toLongOrNull() to z.toLongOrNull() } ?: (null to null)
        val length = if (first == null || last == null) 0 else last - first + 1
        val announced = r.header("content-length")?.toLongOrNull() ?: length
        if (first == null || last == null || first != resume?.bytes || length <= 0 || announced != length) return RouteResult.NotNebrio(r.code)
        if (last >= max) return RouteResult.PastLimit(last + 1, max)
        return RouteResult.Ok(download(r, call, first, length, sizeAfterSlash(r), max - first))
    }

    private fun download(r: Response, call: Call, resumedAt: Long?, length: Long?, total: Long?, max: Long) = Download(
        whole = resumedAt == null, from = resumedAt ?: 0, length = length, total = total,
        etag = r.header("etag"), contentType = r.header("content-type"), fileName = nameOf(r), bytes = Stream(r, call, length, max),
    )

    /** `content-range: bytes 5-9/10` or, with a star for the part, none of it: how large the whole file is, when said. */
    private fun sizeAfterSlash(r: Response): Long? = r.header("content-range")?.substringAfter('/')?.trim()?.toLongOrNull()

    /** The last part of `content-disposition: attachment; filename*=UTF-8''<percent-encoded>` (PROTOCOL.md §2.4), without any path before it. */
    private fun nameOf(r: Response): String? {
        val said = NameIn.find(r.header("content-disposition").orEmpty())?.groupValues?.get(1)?.trim() ?: return null
        val name = PairingLinks.percentDecode(said)?.substringAfterLast('/')?.substringAfterLast('\\') ?: return null
        return PairingLinks.cleanClaim(name, LongestName).takeUnless { it.isEmpty() || it == "." || it == ".." }
    }

    /** The answer's bytes: [length] of them when that was said, never more than [most]. */
    private inner class Stream(private val answer: Response, private val call: Call, private val length: Long?, private val most: Long) : ByteStream {
        private val source = answer.body.byteStream()
        /** Why nothing more is read: the first cause of it counts. */
        private val why = AtomicReference<TransferCut.Why?>()
        private var atEnd = false
        @Volatile override var received = 0L
            private set
        private val onServerGone = { cut(TransferCut.Why.Ended) }

        init { open.hold(onServerGone) }

        private fun cut(cause: TransferCut.Why) { why.compareAndSet(null, cause); leave() }

        /** Closes the connection too: bytes still on their way are for nobody. A read under way ends by that, and only then is the answer put away. */
        private fun leave() {
            open.drop(onServerGone)
            call.cancel()
            blockingPool.execute { synchronized(source) { answer.close() } }
        }

        override fun stop() = cut(TransferCut.Why.Stopped)

        override suspend fun read(max: Int): ByteArray? {
            why.get()?.let { throw TransferCut(it) }
            val left = length?.let { it - received }
            if (left == 0L && !atEnd) { atEnd = true; leave() }
            if (atEnd) return null
            val room = ByteArray(minOf(max.coerceAtLeast(1).toLong(), left ?: Long.MAX_VALUE).toInt())
            val n = try { withinIdle { synchronized(source) { source.read(room) } } } catch (_: IOException) { fail(TransferCut.Why.Lost) }
            if (n < 0) {
                if (left != null) fail(TransferCut.Why.Lost)
                atEnd = true; leave()
                return null
            }
            received += n
            if (received > most) fail(TransferCut.Why.TooLong)
            return if (n == room.size) room else room.copyOf(n)
        }

        private fun fail(cause: TransferCut.Why): Nothing { cut(cause); throw TransferCut(why.get()!!) }

        /** A blocking read away from the caller's thread, cut when nothing comes for too long on the piece's clock, or when the caller is cancelled. */
        private suspend fun withinIdle(read: () -> Int): Int = coroutineScope {
            val timer = launch { clock.delayUntil(clock.now() + timings.transferIdleMillis); cut(TransferCut.Why.TimedOut) }
            try {
                suspendCancellableCoroutine { cont ->
                    cont.invokeOnCancellation { call.cancel() }
                    blockingPool.execute { cont.resumeWith(runCatching(read)) }
                }
            } finally { timer.cancel() }
        }
    }

    private companion object {
        val blockingPool = Dispatchers.IO.asExecutor()
        val PartOf = Regex("""^bytes (\d+)-(\d+)/(?:\d+|\*)$""")
        val NameIn = Regex("""filename\*=UTF-8''([^;]+)""", RegexOption.IGNORE_CASE)
        /** Characters of a file's name that every system here can keep. */
        const val LongestName = 255
    }
}
