package nebrio.talk

import kotlinx.coroutines.launch
import nebrio.testing.FakeTerminal
import nebrio.testing.n
import nebrio.testing.never
import nebrio.testing.Fixtures
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import nebrio.testing.set

/**
 * The terminal over the connection's own route (PROTOCOL.md §8): the made-up server's `/v1/terminal` on the same pinned,
 * mutual TLS connection. The terminal goes the connection's own way, so no stand-in opener is needed.
 */
class TerminalTest : TalkBase() {
    private fun T.openTerminal(id: String = Choirbook, after: Int = 0): Pair<ViewedSession, FakeTerminal> {
        val sc = screen(id)
        eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.terminal.open()
        val ft = s.awaitTerminal(after = after)
        eventually("screen") { sc.terminal.picture.value is TerminalPicture.Open }
        return sc to ft
    }

    @Test fun `the screen arrives whole, output flows, keys go as input`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        val open = sc.terminal.picture.value as TerminalPicture.Open
        assertEquals(120, open.cols)
        assertEquals("$ npm test", open.lines.first())
        assertEquals(Words.sizeFrom("computer"), open.sizeFrom)
        assertEquals(1, t.s.terminals.size)
        sc.terminal.type("ls")
        sc.terminal.key(TerminalPage.Keys.Enter)
        t.eventually("typed") { ft.frames.size == 2 }
        assertEquals(listOf("terminal.input", "terminal.input"), ft.frames.map { it.s("type") })
        assertEquals("\r", ft.frames[1].s("data"))
        assertEquals(listOf("ls", "\r"), ft.typed)
    }

    @Test fun `the size goes only when the person types or takes it - watching never sends it`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        sc.terminal.resize(60, 30)
        never("size sent while watching") { ft.frames.isNotEmpty() }
        sc.terminal.type("x")
        t.eventually("two frames") { ft.frames.size == 2 }
        assertEquals("terminal.resize", ft.frames[0].s("type"))
        assertEquals("terminal.input", ft.frames[1].s("type"))
        sc.terminal.type("y")
        t.eventually("three") { ft.frames.size == 3 }
        sc.terminal.resize(70, 30); sc.terminal.takeSize()
        t.eventually("four") { ft.frames.size == 4 }
        assertEquals("terminal.resize", ft.frames[3].s("type"))
    }

    @Test fun `PROTOCOL 8 a view smaller or larger than a terminal may be asks for the nearest size there is`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        fun sent(cols: Int, rows: Int, asked: Int) { t.eventually("$cols by $rows") { ft.frames.size == asked }; val f = ft.frames.last(); assertEquals(cols.toLong() to rows.toLong(), f.n("cols") to f.n("rows")) }
        sc.terminal.resize(15, 5); sc.terminal.takeSize(); sent(26, 7, 1)
        sc.terminal.resize(900, 700); sc.terminal.takeSize(); sent(400, 200, 2)
        sc.terminal.resize(0, 0); sc.terminal.takeSize()
        never("a view with no size yet") { ft.frames.size > 2 }
    }

    @Test fun `what the program wrote last is drawn in its order, and before the end is said`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        val got = CopyOnWriteArrayList<String>()
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { sc.terminal.output.collect { got += it } }
        (1..200).forEach { ft.output("line $it;") }
        ft.close(1000)
        t.eventually("ended") { sc.terminal.picture.value is TerminalPicture.Ended }
        t.eventually("all drawn") { got.size == 200 }
        assertEquals((1..200).map { "line $it;" }, got.toList())
        job.cancel()
    }

    @Test fun `what is shown and typed belongs to the new session once it becomes another`() {
        // As in "clearing on the phone follows the new conversation": the new conversation isn't in the picture yet, the
        // screen asks where it is, and the made-up server's usual answer ("moved to choirbook2") led it away now and then
        // before the test looked. The server answers as a real one would, and the test waits for that answer.
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.lookup") Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = r.members["sessionId"] } else t.s.defaultOk(r) }
        val (sc, ft) = t.openTerminal()
        ft.moved("f00dfeed-cleared")
        t.eventually("looked up") { t.s.done.any { it.s("type") == "session.lookup" && it.s("sessionId") == "f00dfeed-cleared" } }
        t.eventually("followed") { sc.sessionId.value.value == "f00dfeed-cleared" }
    }

    @Test fun `VS-31 ended - why is said, unwatched ones can be picked up`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        ft.ended("closed_unwatched")
        t.eventually("ended") { sc.terminal.picture.value is TerminalPicture.Ended }
        val e = sc.terminal.picture.value as TerminalPicture.Ended
        assertTrue(e.canPickUp)
        t.eventually("closed on the server too") { !ft.open }
        val (_, ft2) = t.openTerminal(after = 1)
        assertEquals(2, t.s.terminals.size)
        // A device removed closes it at once (4330).
        ft2.close(4330)
        t.eventually("removed") { (sc.terminal.picture.value as? TerminalPicture.Ended)?.says == Words.terminalEnded("device_removed") }
    }

    @Test fun `output from the terminal reaches the drawer as it came`() {
        val t = T()
        val (sc, ft) = t.openTerminal()
        val got = CopyOnWriteArrayList<String>()
        // The drawer listens before the first output comes (was a real 200 ms for the listener to start).
        val job = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { sc.terminal.output.collect { got += it } }
        ft.output("hello from the terminal")
        t.eventually("output") { got.contains("hello from the terminal") }
        job.cancel()
    }

    @Test fun `CS-62 no terminal without a connection or the server's feature`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        t.disconnect()
        sc.terminal.open()
        assertTrue(sc.terminal.picture.value is TerminalPicture.Failed)
        assertTrue(t.s.terminals.isEmpty())
        val t2 = T(edit = { snap -> snap.features().items.removeIf { (it as nebrio.model.wire.JsonString).value == "terminal" } })
        val sc2 = t2.screen(Choirbook)
        t2.eventually("shown") { sc2.picture.value.header.name.text.isNotEmpty() }
        sc2.terminal.open()
        assertEquals(TerminalPicture.Failed(Words.notOnThisServer()), sc2.terminal.picture.value)
        assertTrue(t2.s.terminals.isEmpty())
    }

    @Test fun `CS-26 the terminal goes to the live connection's address with the device's certificate, and nothing secret in it`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.terminal.open()
        t.eventually("reached the server", 8) { t.s.seen.any { it.path.startsWith("/v1/terminal") } }
        val seen = t.s.seen.first { it.path.startsWith("/v1/terminal") }
        assertEquals("/v1/terminal?session=$Choirbook&earlier=${nebrio.model.common.Limits.TERMINAL_EARLIER}", seen.path)
        assertNull(seen.headers["Authorization"])
        assertEquals(t.s.devices.single().certificatePin, seen.clientCertificate)
        t.eventually("open") { sc.terminal.picture.value is TerminalPicture.Open }
        assertEquals(1, t.s.terminals.count { it.open })
    }

    @Test fun `closed while its channel is still opening - it stays closed, and what opened there is closed`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        // The server says yes only once the person has closed the terminal.
        val asked = java.util.concurrent.CountDownLatch(1); val go = java.util.concurrent.CountDownLatch(1)
        t.s.beforeTerminal = { asked.countDown(); go.await(10, java.util.concurrent.TimeUnit.SECONDS) }
        sc.terminal.open()
        assertTrue(asked.await(10, java.util.concurrent.TimeUnit.SECONDS))
        sc.terminal.close()
        assertEquals(TerminalPicture.Closed, sc.terminal.picture.value)
        go.countDown()
        t.eventually("closed again") { t.s.terminals.singleOrNull()?.let { it.ws != null && !it.open } == true }
        never("shown after it was closed") { sc.terminal.picture.value != TerminalPicture.Closed }
    }
}
