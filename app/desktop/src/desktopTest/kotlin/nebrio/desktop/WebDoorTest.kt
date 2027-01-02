package nebrio.desktop

import nebrio.window.WordsDesktop
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ConnectException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** One door by itself (SAFETY.md TS-146), over a made-up server that writes down every byte it is sent. */
class WebDoorTest {
    /** Takes one connection after the other, reads what comes until [until] says it is whole, and answers with [answer]. */
    private class Server(val answer: (String) -> ByteArray, val until: (String) -> Boolean = { "\r\n\r\n" in it }, val then: (Socket) -> Unit = {}) : AutoCloseable {
        private val s = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val got = CopyOnWriteArrayList<String>()
        val port get() = s.localPort
        init {
            thread(isDaemon = true) {
                while (true) {
                    val c = try { s.accept() } catch (_: Exception) { break }
                    thread(isDaemon = true) {
                        try {
                            val b = StringBuilder()
                            while (!until(b.toString())) { val n = c.getInputStream().read(); if (n < 0) break; b.append(n.toChar()) }
                            got += b.toString()
                            c.getOutputStream().run { write(answer(b.toString())); flush() }
                            then(c); c.close()
                        } catch (_: Exception) { }
                    }
                }
            }
        }
        override fun close() = s.close()
    }

    private val shut = mutableListOf<AutoCloseable>()
    @After fun end() { shut.reversed().forEach { it.close() } }
    private fun page(text: String, vararg fields: String) = ("HTTP/1.1 200 OK\r\nContent-Length: ${text.length}\r\n" + fields.joinToString("") { "$it\r\n" } + "\r\n$text").toByteArray(Charsets.ISO_8859_1)
    private fun server(until: (String) -> Boolean = { "\r\n\r\n" in it }, then: (Socket) -> Unit = {}, answer: (String) -> ByteArray = { page("hello") }) = Server(answer, until, then).also { shut += it }
    private val path = "/w/wl_7Hk2Pq9Xz"
    private fun door(s: Server, at: String = path) = WebDoor(DoorAddress.of("https://172.26.3.20:7431$at/")!!) { Socket(InetAddress.getLoopbackAddress(), s.port) }.also { shut += it }

    /** Everything the door answers to these bytes. */
    private fun ask(d: WebDoor, bytes: String): String = Socket("127.0.0.1", d.port).use { c ->
        c.soTimeout = 10_000
        c.getOutputStream().run { write(bytes.toByteArray(Charsets.ISO_8859_1)); flush() }
        String(c.getInputStream().readAllBytes(), Charsets.ISO_8859_1)
    }
    private fun get(d: WebDoor, target: String = "$path/", host: String = "127.0.0.1:${d.port}", vararg fields: String) =
        ask(d, "GET $target HTTP/1.1\r\nHost: $host\r\n" + fields.joinToString("") { "$it\r\n" } + "\r\n")
    private val refusal = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"

    @Test fun `only a link of a server's web pages is one`() {
        val l = DoorAddress.of("https://172.26.3.20:7431/w/wl_7Hk2Pq9Xz/a/b.html?q=1")!!
        assertEquals(listOf("172.26.3.20", "7431", "/w/wl_7Hk2Pq9Xz", "/a/b.html?q=1"), listOf(l.host, "${l.port}", l.path, l.rest))
        assertFalse("the token is in no log", "wl_7" in "$l")
        for (no in listOf("http://172.26.3.20:7431/w/wl_7Hk2Pq9Xz/", "https://x@172.26.3.20:7431/w/wl_7Hk2Pq9Xz/", "https://172.26.3.20:7431/w/", "https://172.26.3.20:7431/other", "https://172.26.3.20/w/a b", "nonsense"))
            assertNull(no, DoorAddress.of(no))
    }

    @Test(timeout = 60_000) fun `TS-146 the page comes through, and of the person nothing goes to the server and nothing stays in the browser`() {
        val s = server { page("the page", "Content-Type: text/html", "Set-Cookie: a=b", "Content-Security-Policy: default-src 'self'", "Strict-Transport-Security: max-age=9", "X-Frame-Options: DENY") }
        val d = door(s)
        assertEquals("http://127.0.0.1:${d.port}$path/", d.url)
        val own = "http://127.0.0.1:${d.port}"
        val back = get(d, "$path/a.html?q=1", fields = arrayOf("Cookie: theirs=1", "Authorization: Basic x", "Origin: $own", "Referer: $own$path/", "Sec-Fetch-Site: same-origin", "Accept: text/html", "X-Forwarded-For: 1.2.3.4", "Connection: keep-alive, X-Hop", "X-Hop: 1"))
        assertTrue(back, back.startsWith("HTTP/1.1 200 OK\r\n") && back.endsWith("\r\n\r\nthe page"))
        for (kept in listOf("Content-Security-Policy: default-src 'self'", "X-Frame-Options: DENY", "Connection: close", "Referrer-Policy: same-origin")) assertTrue("$kept in $back", kept in back)
        for (gone in listOf("Set-Cookie", "Strict-Transport")) assertFalse(gone, gone in back)
        assertEquals("GET $path/a.html?q=1 HTTP/1.1\r\nHost: 172.26.3.20:7431\r\nOrigin: https://172.26.3.20:7431\r\nReferer: https://172.26.3.20:7431$path/\r\nSec-Fetch-Site: same-origin\r\nAccept: text/html\r\nConnection: close\r\n\r\n", s.got.single())
    }

    @Test(timeout = 60_000) fun `TS-146 without the token every question gets the same bare refusal, and the server hears of none`() {
        val s = server(); val d = door(s); val other = door(s, "/w/wl_another0")
        val own = "Host: 127.0.0.1:${d.port}\r\n"
        val asked = listOf(
            "GET / HTTP/1.1\r\n$own\r\n", "GET /w/ HTTP/1.1\r\n$own\r\n", "GET /w/wl_7Hk2Pq9XZ/ HTTP/1.1\r\n$own\r\n", "GET ${path}a/ HTTP/1.1\r\n$own\r\n", "GET /favicon.ico HTTP/1.1\r\n$own\r\n",
            "GET ${path.dropLast(1)} HTTP/1.1\r\n$own\r\n", "GET http://127.0.0.1:${d.port}$path/ HTTP/1.1\r\n$own\r\n", "nonsense\r\n\r\n", "\r\n\r\n",
            "GET /w/wl_another0/ HTTP/1.1\r\n$own\r\n",
            // With the token: a foreign or missing host, two of them, another page's origin, one that says nothing of itself.
            "GET $path/ HTTP/1.1\r\n\r\n", "GET $path/ HTTP/1.1\r\nHost: attacker.test\r\n\r\n", "GET $path/ HTTP/1.1\r\nHost: localhost:${d.port}\r\n\r\n", "GET $path/ HTTP/1.1\r\n${own}Host: attacker.test\r\n\r\n",
            "GET $path/ HTTP/1.1\r\n${own}Origin: https://attacker.test\r\n\r\n", "GET $path/ HTTP/1.1\r\n${own}Origin: null\r\n\r\n", "GET $path/ HTTP/1.1\r\n${own}Origin: http://127.0.0.1:${other.port}\r\n\r\n",
            "GET $path/ HTTP/1.1\r\n${own}Sec-Fetch-Site: cross-site\r\n\r\n", "GET $path/ HTTP/1.1\r\n${own}Sec-Fetch-Site: same-site\r\n\r\n",
            // Ways out of the link on the server's side, and a request two programs could read differently.
            "GET $path/../wl_another0/ HTTP/1.1\r\n$own\r\n", "GET $path/%2e%2E/x HTTP/1.1\r\n$own\r\n", "GET $path/..%2fx HTTP/1.1\r\n$own\r\n", "GET $path/..\\x HTTP/1.1\r\n$own\r\n",
            "CONNECT $path/ HTTP/1.1\r\n$own\r\n", "GET $path/ HTTP/1.1\r\n${own}X : y\r\n\r\n", "GET $path/ HTTP/1.1\r\n$own folded\r\n\r\n", "GET $path/ HTTP/1.1\n\n",
            "POST $path/ HTTP/1.1\r\n${own}Content-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n", "POST $path/ HTTP/1.1\r\n${own}Content-Length: 1\r\nContent-Length: 2\r\n\r\n",
        )
        for (a in asked) assertEquals(a, refusal, ask(d, a))
        assertEquals("the one's link at the other", refusal, get(other, host = "127.0.0.1:${other.port}"))
        assertTrue("the server heard ${s.got}", s.got.isEmpty())
        assertTrue(get(d).endsWith("hello"))
    }

    @Test(timeout = 60_000) fun `TS-146 it listens on loopback alone, on a port of its own for each link, and closed nobody answers`() {
        val s = server(); val a = door(s); val b = door(s)
        assertNotEquals(a.port, b.port)
        val others = java.net.NetworkInterface.getNetworkInterfaces().toList().flatMap { it.inetAddresses.toList() }.filter { !it.isLoopbackAddress && it is java.net.Inet4Address }
        for (at in others) try { Socket(at, a.port).close(); throw AssertionError("answers at $at") } catch (_: ConnectException) { }
        // Closing ends what is still going, too.
        val slow = server(then = { Thread.sleep(60_000) }) { "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nhalf".toByteArray() }
        val c = door(slow)
        val page = Socket("127.0.0.1", c.port).apply { soTimeout = 10_000 }
        page.getOutputStream().write("GET $path/ HTTP/1.1\r\nHost: 127.0.0.1:${c.port}\r\n\r\n".toByteArray())
        var seen = ""; while (!seen.endsWith("half")) seen += page.getInputStream().read().toChar()
        c.close(); a.close()
        assertTrue("ended", try { page.getInputStream().read() < 0 } catch (_: java.net.SocketException) { true })
        for (d in listOf(a, c)) try { Socket("127.0.0.1", d.port).close(); throw AssertionError("still answers") } catch (_: ConnectException) { }
        assertTrue("the other stays", get(b).endsWith("hello"))
    }

    @Test(timeout = 60_000) fun `exactly one request goes through each connection, and exactly as long as it says`() {
        val s = server(until = { it.endsWith("abc") || it.endsWith("0\r\n\r\n") }); val d = door(s)
        val own = "Host: 127.0.0.1:${d.port}\r\n"
        val behind = "GET /w/wl_another0/ HTTP/1.1\r\nHost: x\r\n\r\n"
        ask(d, "POST $path/f HTTP/1.1\r\n${own}Content-Length: 3\r\n\r\nabc$behind")
        ask(d, "POST $path/f HTTP/1.1\r\n${own}Transfer-Encoding: chunked\r\n\r\n3;x=y\r\nabd\r\n0\r\nX-Late: 1\r\n\r\n$behind")
        assertTrue(s.got[0].endsWith("\r\n\r\nabc")); assertTrue(s.got[1], s.got[1].endsWith("\r\n\r\n3\r\nabd\r\n0\r\n\r\n"))
        assertTrue(s.got.none { "another" in it })
    }

    @Test(timeout = 60_000) fun `answers in pieces, to the end, without a body, moved within the page, and none at all`() {
        fun with(answer: String, method: String = "GET"): String { val d = door(server { answer.toByteArray() }); return ask(d, "$method $path/ HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\n\r\n").replace("${d.port}", "PORT") }
        assertTrue(with("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n").endsWith("\r\n\r\n5\r\nhello\r\n0\r\n\r\n"))
        assertTrue(with("HTTP/1.1 200 OK\r\n\r\nuntil it ends").endsWith("until it ends"))
        assertTrue(with("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n", "HEAD").endsWith("\r\n\r\n"))
        assertTrue(with("HTTP/1.1 103 Early Hints\r\nLink: x\r\n\r\nHTTP/1.1 304 Not Modified\r\n\r\n").startsWith("HTTP/1.1 304"))
        assertTrue("Location: http://127.0.0.1:PORT$path/b\r\n" in with("HTTP/1.1 302 Found\r\nLocation: https://172.26.3.20:7431$path/b\r\nContent-Length: 0\r\n\r\n"))
        assertTrue("Location: https://172.26.3.20:74311/b\r\n" in with("HTTP/1.1 302 Found\r\nLocation: https://172.26.3.20:74311/b\r\nContent-Length: 0\r\n\r\n"))
        val gone = WebDoor(DoorAddress.of("https://172.26.3.20:7431$path/")!!) { throw ConnectException() }.also { shut += it }
        assertTrue("said in the page's place", get(gone).let { it.startsWith("HTTP/1.1 502") && it.endsWith(WordsDesktop.pageCantReach) })
    }

    @Test(timeout = 60_000) fun `a development site's own live connection goes both ways`() {
        val s = server(then = { c -> val b = ByteArray(4); c.getInputStream().readNBytes(b, 0, 4); c.getOutputStream().run { write(b.reversedArray()); flush() } }) {
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: k\r\n\r\n".toByteArray()
        }
        val d = door(s)
        Socket("127.0.0.1", d.port).use { c ->
            c.soTimeout = 10_000
            c.getOutputStream().write("GET $path/live HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\nOrigin: http://127.0.0.1:${d.port}\r\nConnection: keep-alive, Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: x\r\n\r\n".toByteArray())
            var head = ""; while (!head.endsWith("\r\n\r\n")) head += c.getInputStream().read().toChar()
            assertTrue(head, "Upgrade: websocket" in head && "Connection: Upgrade" in head && "Sec-WebSocket-Accept: k" in head)
            c.getOutputStream().write(byteArrayOf(1, 2, 3, 4))
            assertArrayEquals(byteArrayOf(4, 3, 2, 1), c.getInputStream().readNBytes(4))
        }
        assertTrue("Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n" in s.got.single())
        val foreign = ask(d, "GET $path/live HTTP/1.1\r\nHost: 127.0.0.1:${d.port}\r\nOrigin: http://attacker.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
        assertEquals(refusal, foreign)
    }
}
