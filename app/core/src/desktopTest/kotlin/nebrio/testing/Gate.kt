package nebrio.testing

import nebrio.model.connection.Address
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * One "address" of a server in tests: a TCP port on loopback in front of a real listener. It can be open (bytes pass),
 * silent (connections accepted, nothing ever answers: a computer asleep), refusing (the port closed: Nebrio not
 * running), pointed at another listener (another machine at that address), frozen (an existing connection goes quiet
 * without a word) or cut (existing connections dropped).
 */
class Gate(@Volatile var targetPort: Int) : Closeable {
    enum class Mode { Open, Silent }

    @Volatile var mode = Mode.Open
    @Volatile var frozen = false
    private var server: ServerSocket = bind(0)
    val port: Int = server.localPort
    val address: Address get() = Address("127.0.0.1", port)
    /** TCP connections accepted, in all. */
    val accepted = AtomicInteger()
    /** Bytes the app sent through this gate, in all. */
    val bytesFromApp = AtomicLong()
    private val sockets = CopyOnWriteArrayList<Socket>()
    @Volatile private var closed = false
    /** Called with each connection let in, before it is noted down: a test can hold it there. */
    @Volatile var letIn: () -> Unit = {}
    @Volatile private var refusing = false

    @Volatile private var acceptor: Thread? = null

    init { acceptLoop(server) }

    private fun bind(p: Int): ServerSocket = ServerSocket().apply {
        reuseAddress = true
        bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), p), 50)
    }

    private fun acceptLoop(ss: ServerSocket) {
        acceptor = Thread {
            while (!closed && !ss.isClosed) {
                val s = try { ss.accept() } catch (_: IOException) { break }
                accepted.incrementAndGet()
                letIn()
                sockets.add(s)
                if (mode == Mode.Silent) continue
                val up = try { Socket("127.0.0.1", targetPort) } catch (_: IOException) { s.close(); continue }
                sockets.add(up)
                // All four before either side is read: a connection that ends at once closes both sockets, and asking a closed
                // one for its stream would end this thread and with it every later connection.
                val ways = try { listOf(s.getInputStream() to up.getOutputStream(), up.getInputStream() to s.getOutputStream()) } catch (_: IOException) { s.close(); up.close(); continue }
                pump(ways[0].first, ways[0].second, s, up, fromApp = true)
                pump(ways[1].first, ways[1].second, s, up, fromApp = false)
            }
        }.apply { isDaemon = true; name = "gate-$port"; start() }
    }

    private fun pump(input: InputStream, output: OutputStream, a: Socket, b: Socket, fromApp: Boolean) {
        Thread {
            val buf = ByteArray(16 * 1024)
            try {
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    while (frozen && !closed && !a.isClosed) Thread.sleep(2)
                    if (fromApp) bytesFromApp.addAndGet(n.toLong())
                    output.write(buf, 0, n); output.flush()
                }
            } catch (_: Exception) {
            } finally {
                try { a.close() } catch (_: IOException) { }
                try { b.close() } catch (_: IOException) { }
            }
        }.apply { isDaemon = true }.start()
    }

    /**
     * Closes the port: new connections are refused (RST). Returns once the accepting thread has stopped, so that a
     * connection accepted just before is in [sockets] and a [dropAll] after this drops it too (one accepted a moment
     * before the port closed could be missed by a drop and carry a reconnection, now and then).
     */
    fun refuse() {
        if (refusing) return
        refusing = true
        server.close()
        acceptor?.join(5_000)
    }

    /** Opens the same port again. */
    fun reopen() {
        if (!refusing) return
        server = bind(port)
        refusing = false
        acceptLoop(server)
    }

    /** Drops every connection through this gate. */
    fun dropAll() { for (s in sockets) { try { s.close() } catch (_: IOException) { }; sockets.remove(s) } }

    override fun close() {
        closed = true
        try { server.close() } catch (_: IOException) { }
        // As in [refuse]: one accepted just before is dropped too.
        if (Thread.currentThread() !== acceptor) acceptor?.join(5_000)
        dropAll()
    }
}
