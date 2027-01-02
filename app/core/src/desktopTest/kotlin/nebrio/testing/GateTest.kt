package nebrio.testing

import org.junit.Assert.assertEquals
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.CountDownLatch

/** The tests' own door goes on after a connection that ends the moment it is made; else a later one waits for ever. */
class GateTest : Base() {
    @Test(timeout = 30_000) fun `a listener that hangs up at once doesn't close the door for those after it`() {
        val listener = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).closing()
        Thread { try { while (true) { listener.accept().close() } } catch (_: java.io.IOException) { } }.apply { isDaemon = true; start() }
        val gate = Gate(listener.localPort).closing()
        // One after the other: more at once than the system keeps in line would wait for the system, not for the door.
        repeat(500) { i -> Socket("127.0.0.1", gate.port).close(); eventually("number ${i + 1} let in", 5) { gate.accepted.get() == i + 1 } }
    }

    /** Order forced: the gate is closed after it let somebody in and before it noted them down. */
    @Test(timeout = 30_000) fun `a gate that is closed lets nobody on who came at that moment`() {
        val listener = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).closing()
        val gate = Gate(listener.localPort)
        val came = CountDownLatch(1); val closing = CountDownLatch(1)
        gate.letIn = { came.countDown(); closing.await(); Thread.sleep(200) }
        Socket("127.0.0.1", gate.port).use { s ->
            came.await(); closing.countDown(); gate.close()
            s.soTimeout = 2_000
            val end = try { s.getInputStream().read() } catch (_: SocketTimeoutException) { -2 } catch (_: java.io.IOException) { -1 }
            assertEquals("the connection is over", -1, end)
        }
    }
}
