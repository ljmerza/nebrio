package nebrio.desktop

import nebrio.window.WordsDesktop
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/** A link of `web.open` (PROTOCOL.md §6.9): the server's second port and a path that begins with its token. */
class DoorAddress private constructor(val host: String, val port: Int, /** `/w/<token>`, without what follows. */ val path: String, /** What follows it. */ val rest: String) {
    /** As the server knows itself in a request. */
    val authority: String get() = "$host:$port"
    /** The token opens the page: it is in no log. */
    override fun toString() = "OpenedPage($host:$port)"

    companion object {
        private val shape = Regex("(/w/[A-Za-z0-9_-]{8,200})(/.*)?")

        fun of(url: String): DoorAddress? {
            val u = try { URI(url) } catch (_: Exception) { return null }
            if (u.scheme?.lowercase() != "https" || u.host.isNullOrEmpty() || u.rawUserInfo != null) return null
            val m = shape.matchEntire(u.rawPath.orEmpty()) ?: return null
            return DoorAddress(u.host, if (u.port == -1) 443 else u.port, m.groupValues[1], m.groupValues[2] + (u.rawQuery?.let { "?$it" } ?: ""))
        }
    }
}

/**
 * The door for one web page (DESIGN.md §10.9, SAFETY.md TS-146). A browser can't present the app's certificate, so it asks
 * here, on loopback, on a port the system gave, and the door hands each request on over the app's own pinned connection
 * ([connect]) and the answer back.
 *
 * Every program of this computer can reach the port, and every page the browser shows can ask it. So a request is looked at
 * in this order: the token in its path before anything else; then that its `Host` is the door's own; then that it doesn't
 * come from another page's origin. Whatever is missing, the answer is the same few bytes. One request goes through each
 * connection, exactly as long as it says it is, so nothing can follow behind it unlooked at. Of what the browser says about
 * the person (cookies, sign-ins) nothing is handed on, and no cookie comes back: loopback's are one jar for all ports.
 */
class WebDoor(private val link: DoorAddress, /** A TLS connection to the link's server whose certificate was checked. */ private val connect: () -> Socket) : AutoCloseable {
    private val listener = ServerSocket(0, 50, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
    private val open = ConcurrentHashMap.newKeySet<Socket>()
    @Volatile var closed = false; private set
    val port: Int get() = listener.localPort
    private val authority = "127.0.0.1:$port"
    private val origin = "http://$authority"
    private val token = link.path.toByteArray()

    /** What the browser is given. */
    val url: String get() = origin + link.path + link.rest

    private val listening =
        thread("web-door") {
            while (!closed) {
                val c = try { listener.accept() } catch (_: IOException) { break }
                // A page asks for a handful of things at once; more than this many is somebody holding the door.
                if (open.size >= MostAtOnce) { shut(c); continue }
                open += c
                thread("web-door-request") { try { serve(c) } catch (_: Exception) { } finally { shut(c) } }
            }
        }

    override fun close() {
        closed = true
        try { listener.close() } catch (_: IOException) { }
        // The system lets go of the port only when nobody waits on it any more; from here on nobody answers.
        listening.join(1_000)
        open.toList().forEach(::shut)
    }

    override fun toString() = "WebDoor($port)"

    private fun shut(s: Socket) { open -= s; try { s.close() } catch (_: IOException) { } }
    private fun thread(name: String, run: () -> Unit) = Thread(run, name).apply { isDaemon = true; start() }

    private fun serve(browser: Socket) {
        browser.soTimeout = HeadMillis
        val from = BufferedInputStream(browser.getInputStream()); val back = browser.getOutputStream()
        val asked = try { Head.read(from, System.nanoTime() + HeadMillis * 1_000_000L) } catch (_: IOException) { null }
        val request = asked?.let(::judged)
        if (request == null) { back.write(Refusal); back.flush(); browser.shutdownOutput(); return }
        browser.soTimeout = 0

        val server = try { connect() } catch (_: IOException) { back.write(cantReach()); back.flush(); return }
        open += server
        try {
            // Closed while the connection was being made: it isn't among those [close] ended.
            if (closed) return
            handOn(request, from, back, browser, server)
        } finally { shut(server) }
    }

    /** What is asked of the server, or null: the same bare refusal, whatever was wrong. */
    private fun judged(h: Head): Request? {
        val parts = h.first.split(' ')
        val target = parts.getOrNull(1) ?: return null
        // The token first, compared as a whole so that the time taken tells nothing of it.
        val at = target.toByteArray(Charsets.ISO_8859_1)
        if (!MessageDigest.isEqual(at.copyOf(token.size), token)) return null
        if (at.size > token.size && target[link.path.length] !in "/?") return null
        if (h.all("host").let { it.size != 1 || it[0] != authority }) return null
        if (h.all("origin").any { it != origin }) return null
        // An image or a script tag of another page sends no origin, but the browser says where it stands.
        if (h.all("sec-fetch-site").any { it != "none" && it != "same-origin" }) return null
        if (parts.size != 3 || !parts[0].matches(Regex("[A-Z]{1,20}")) || parts[0] == "CONNECT" || !parts[2].matches(Regex("HTTP/1\\.[01]"))) return null
        if (leavesItsPlace(target)) return null
        val body = Body.of(h) ?: return null
        val upgrade = h.one("upgrade")?.takeIf { it.equals("websocket", true) && "upgrade" in h.words("connection") }
        return Request(parts[0], target, body, upgrade, h)
    }

    private class Request(val method: String, val target: String, val body: Body, val upgrade: String?, val head: Head)

    private fun handOn(r: Request, from: InputStream, back: OutputStream, browser: Socket, server: Socket) {
        val to = server.getOutputStream(); val answers = BufferedInputStream(server.getInputStream())
        val out = StringBuilder("${r.method} ${r.target} HTTP/1.1\r\nHost: ${link.authority}\r\n")
        val dropped = r.head.words("connection") + NotHandedOn
        for ((name, value) in r.head.fields) when (val n = name.lowercase()) {
            in dropped, "host" -> Unit
            "origin" -> out.append("$name: https://${link.authority}\r\n")
            "referer" -> if (value.startsWith("$origin/")) out.append("$name: https://${link.authority}${value.removePrefix(origin)}\r\n")
            else -> if (!n.startsWith("x-forwarded-")) out.append("$name: $value\r\n")
        }
        out.append(if (r.upgrade != null) "Connection: Upgrade\r\nUpgrade: ${r.upgrade}\r\n\r\n" else "Connection: close\r\n\r\n")
        to.write(out.toString().toByteArray(Charsets.ISO_8859_1)); to.flush()
        // Beside the answer: a server may answer before it has read everything.
        if (r.body != Body.None) thread("web-door-body") { try { r.body.copy(from, to) } catch (_: IOException) { } }

        var answer: Head
        do answer = Head.read(answers, Long.MAX_VALUE) ?: throw EOFException() while (answer.status in 100..199 && answer.status != 101)
        val switched = answer.status == 101 && r.upgrade != null
        back.write(answered(answer, switched)); back.flush()
        if (switched) {
            // A development site's own live connection: both ways until either side ends it.
            thread("web-door-live") { try { Body.UntilEnd.copy(from, to) } catch (_: IOException) { } finally { shut(server) } }
            Body.UntilEnd.copy(answers, back)
        } else if (r.method != "HEAD" && answer.status != 204 && answer.status != 304) (Body.of(answer, answer = true) ?: return).copy(answers, back)
        browser.shutdownOutput()
    }

    private fun answered(h: Head, switched: Boolean): ByteArray {
        val out = StringBuilder(h.first).append("\r\n")
        val dropped = h.words("connection") + NotHandedBack - (if (switched) setOf("upgrade") else emptySet())
        for ((name, value) in h.fields) when (name.lowercase()) {
            in dropped -> Unit
            "location" -> out.append("$name: ${value.removePrefix("https://${link.authority}").let { if (it != value && it.startsWith("/")) origin + it else value }}\r\n")
            else -> out.append("$name: $value\r\n")
        }
        // The token is in the address: no other site is told it.
        if (h.one("referrer-policy") == null) out.append("Referrer-Policy: same-origin\r\n")
        return out.append(if (switched) "Connection: Upgrade\r\n\r\n" else "Connection: close\r\n\r\n").toString().toByteArray(Charsets.ISO_8859_1)
    }

    private fun cantReach(): ByteArray {
        val words = WordsDesktop.pageCantReach.toByteArray()
        return ("HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${words.size}\r\nConnection: close\r\n\r\n").toByteArray() + words
    }

    /** The first line and the fields of a request or an answer, as they came. */
    private class Head(val first: String, val fields: List<Pair<String, String>>) {
        val status: Int get() = first.split(' ').getOrNull(1)?.toIntOrNull() ?: 0
        fun all(name: String) = fields.filter { it.first.equals(name, true) }.map { it.second }
        fun one(name: String) = all(name).singleOrNull()
        fun words(name: String) = all(name).flatMap { it.split(',') }.map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()

        companion object {
            /** Reads to the empty line; null for what isn't a head, or is a larger one than any browser sends. */
            fun read(from: InputStream, until: Long): Head? {
                val lines = ArrayList<String>()
                var left = MostHead
                while (true) {
                    val line = StringBuilder()
                    while (true) {
                        if (--left < 0 || System.nanoTime() > until) return null
                        val c = from.read()
                        if (c < 0) return null
                        if (c == '\n'.code) break
                        line.append(c.toChar())
                    }
                    if (!line.endsWith("\r")) return null
                    line.setLength(line.length - 1)
                    if (line.any { it < ' ' && it != '\t' }) return null
                    if (line.isEmpty()) break
                    lines += line.toString()
                }
                val first = lines.firstOrNull() ?: return null
                return Head(first, lines.drop(1).map { l ->
                    val at = l.indexOf(':')
                    // A name with a space, or a line that carries on the one before, is read differently by different programs.
                    if (at <= 0 || !l.substring(0, at).all { it in '!'..'~' }) return null
                    l.substring(0, at) to l.substring(at + 1).trim()
                })
            }
        }
    }

    /** How long what follows a head is, and the copying of exactly that. */
    private sealed interface Body {
        fun copy(from: InputStream, to: OutputStream)

        object None : Body { override fun copy(from: InputStream, to: OutputStream) = Unit }
        class Counted(val length: Long) : Body { override fun copy(from: InputStream, to: OutputStream) { some(from, to, length); to.flush() } }
        object UntilEnd : Body {
            override fun copy(from: InputStream, to: OutputStream) {
                val b = ByteArray(16 * 1024)
                while (true) { val n = from.read(b); if (n < 0) return; to.write(b, 0, n); to.flush() }
            }
        }
        /** Pieces, each with its length before it, to the one of none. */
        object Pieces : Body {
            override fun copy(from: InputStream, to: OutputStream) {
                while (true) {
                    val size = line(from)
                    val n = size.substringBefore(';').trim().takeIf { it.length in 1..15 && it.all { c -> c in "0123456789abcdefABCDEF" } }?.toLong(16) ?: throw IOException("not a piece")
                    to.write("${n.toString(16)}\r\n".toByteArray())
                    if (n == 0L) break
                    some(from, to, n)
                    if (line(from).isNotEmpty()) throw IOException("not a piece")
                    to.write("\r\n".toByteArray()); to.flush()
                }
                // What may follow the last piece is left out.
                while (line(from).isNotEmpty()) { }
                to.write("\r\n".toByteArray()); to.flush()
            }
            private fun line(from: InputStream): String {
                val s = StringBuilder()
                while (true) { val c = from.read(); if (c < 0 || s.length > 4096) throw EOFException(); if (c == '\n'.code) return s.removeSuffix("\r").toString(); s.append(c.toChar()) }
            }
        }

        companion object {
            /** null: it says its length twice or in no known way, which two programs could read differently. */
            fun of(h: Head, answer: Boolean = false): Body? {
                val length = h.all("content-length"); val coding = h.all("transfer-encoding")
                return when {
                    coding.isNotEmpty() -> if (length.isEmpty() && coding.size == 1 && coding[0].equals("chunked", true)) Pieces else null
                    length.isEmpty() -> if (answer) UntilEnd else None
                    length.size > 1 || length[0].length !in 1..15 || !length[0].all { it in '0'..'9' } -> null
                    else -> length[0].toLong().let { if (it == 0L) None else Counted(it) }
                }
            }

            private fun some(from: InputStream, to: OutputStream, length: Long) {
                val b = ByteArray(16 * 1024); var left = length
                while (left > 0) { val n = from.read(b, 0, minOf(left, b.size.toLong()).toInt()); if (n < 0) throw EOFException(); to.write(b, 0, n); to.flush(); left -= n }
            }
        }
    }

    companion object {
        /** As long as the server keeps the link good (PROTOCOL.md §6.7, `web.open`). */
        const val OpenMillis = 3 * 3_600_000L
        /** A browser opens six connections to one address; ten tabs of them, and some over. */
        private const val MostAtOnce = 64
        /** Several times what browsers send, cookies included; more is no browser. */
        private const val MostHead = 64 * 1024
        /**
         * The browser is on this very computer: a head is here within milliseconds, unless the computer is waking or busy to the brim, which a few seconds ride
         * over. A line a browser opened ahead and says nothing on is given up sooner than it is used: it opens another, and its place is free meanwhile.
         */
        private const val HeadMillis = 4_000

        /** Without a word on what is here or what was wrong. */
        private val Refusal = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray()

        private val Hops = setOf("connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "upgrade")
        private val NotHandedOn = Hops + setOf("cookie", "authorization", "expect", "forwarded", "via")
        private val NotHandedBack = Hops + setOf("set-cookie", "set-cookie2", "alt-svc", "strict-transport-security")

        /** A path with a step up in it, however written, could leave the link on the server's side. */
        private fun leavesItsPlace(target: String): Boolean {
            val path = target.substringBefore('?')
            if (target.any { it <= ' ' || it > '~' || it == '#' } || '\\' in path) return true
            val plain = path.replace("%2e", ".", true).replace("%2f", "/", true).replace("%5c", "/", true)
            return plain.split('/').any { it == "." || it == ".." || it.startsWith("..;") }
        }
    }
}
