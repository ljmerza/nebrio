package nebrio.connection

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import nebrio.model.common.AgentKind
import nebrio.model.common.WontOpen
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.connection.Reachability
import nebrio.model.connection.TryResult
import nebrio.model.wire.TerminalFrame
import nebrio.model.wire.ViewPrivate
import nebrio.sending.RequestIds
import nebrio.sending.Sent
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Impostor
import nebrio.testing.eventually
import nebrio.testing.jstr
import nebrio.testing.newIdentity
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayOutputStream
import nebrio.testing.set

/** The other routes of a server (PROTOCOL.md §2.4, §8), end to end against the made-up server. */
class OtherRoutesTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val path = "/home/priya/code/choirbook/reports/Q3 tariffs – draft.pdf"
    private fun bytes(n: Int, seed: Int = 1) = ByteArray(n) { (it * 13 + seed).toByte() }

    private fun <T> run(block: suspend () -> T): T = runBlocking { withTimeout(20_000) { block() } }

    /** Reads [d] to its end; the bytes, or the cut with what had come before it. */
    private fun readAll(d: Download, out: ByteArrayOutputStream = ByteArrayOutputStream()): TransferCut? = run {
        try { while (true) { val b = d.bytes.read() ?: break; out.write(b) }; null } catch (e: TransferCut) { e }
    }

    private fun ok(r: RouteResult<Download>): Download = (r as? RouteResult.Ok)?.value ?: throw AssertionError("not Ok: $r")

    @Test fun `a file's bytes come whole with its tag and name, on the pinned mutual TLS, at the address in use`() {
        val t = Setup()
        val content = bytes(250_000)
        t.s.files[path] = content
        val before = t.g.accepted.get()
        val d = ok(run { t.w.server(t.key).routes.file(path) })
        assertTrue(d.whole); assertEquals(0, d.from)
        assertEquals(content.size.toLong(), d.length)
        assertEquals(t.s.etagOf(content), d.etag)
        assertEquals("Q3 tariffs – draft.pdf", d.fileName)
        val out = ByteArrayOutputStream()
        assertNull(readAll(d, out))
        assertArrayEquals(content, out.toByteArray())
        val asked = t.s.seenAt("/v1/files/content").single()
        assertEquals("the path arrives as it was", path, okhttp3.HttpUrl.Builder().scheme("https").host("x").encodedPath("/").encodedQuery(asked.path.substringAfter('?')).build().queryParameter("path"))
        assertNull("the certificate is all that is shown", asked.headers["Authorization"])
        assertEquals("the device certificate", t.s.devices.single().certificatePin, asked.clientCertificate)
        assertTrue("through the address in use", t.g.accepted.get() > before)
    }

    @Test fun `C-33 a cut download resumes with Range and If-Range from where it stopped (a file and the app file)`() {
        val t = Setup()
        val content = bytes(400_000, 3)
        t.s.files[path] = content
        t.s.fault(FakeServer.Way.File, FakeServer.Fault.Cut(150_000))
        val routes = t.w.server(t.key).routes
        val first = ok(run { routes.file(path) })
        val part = ByteArrayOutputStream()
        val cut = readAll(first, part)
        assertEquals(TransferCut.Why.Lost, cut?.why)
        assertEquals(150_000, part.size())
        val rest = ok(run { routes.file(path, KeptPart(part.size().toLong(), first.etag!!)) })
        assertFalse(rest.whole); assertEquals(150_000L, rest.from); assertEquals(250_000L, rest.length); assertEquals(400_000L, rest.total)
        assertNull(readAll(rest, part))
        assertArrayEquals(content, part.toByteArray())
        val resumed = t.s.seenAt("/v1/files/content").last()
        assertEquals("bytes=150000-", resumed.headers["Range"])
        assertEquals(first.etag, resumed.headers["If-Range"])

        // The app file: the same, and no secret where none is needed.
        val apk = t.s.appFile!!
        t.s.fault(FakeServer.Way.AppFile, FakeServer.Fault.Cut(183_000))
        val a = ok(run { routes.appFile() })
        val got = ByteArrayOutputStream()
        assertEquals(TransferCut.Why.Lost, readAll(a, got)?.why)
        val b = ok(run { routes.appFile(KeptPart(got.size().toLong(), a.etag!!)) })
        assertNull(readAll(b, got))
        assertArrayEquals(apk, got.toByteArray())
        assertTrue(t.s.seenAt("/v1/app.apk").all { it.headers["Authorization"] == null })
    }

    @Test fun `a file changed half-way comes again whole - never half and half`() {
        val t = Setup()
        val v1 = bytes(300_000, 5); val v2 = bytes(280_000, 9)
        t.s.files[path] = v1
        t.s.fault(FakeServer.Way.File, FakeServer.Fault.ChangeHalfway(120_000, v2))
        val routes = t.w.server(t.key).routes
        val first = ok(run { routes.file(path) })
        val part = ByteArrayOutputStream()
        assertEquals(TransferCut.Why.Lost, readAll(first, part)?.why)
        val again = ok(run { routes.file(path, KeptPart(part.size().toLong(), first.etag!!)) })
        assertTrue("the part held is thrown away", again.whole)
        assertEquals(t.s.etagOf(v2), again.etag)
        val whole = ByteArrayOutputStream()
        assertNull(readAll(again, whole))
        assertArrayEquals(v2, whole.toByteArray())
    }

    @Test fun `a stalled download is cut on the piece's clock, and stop ends one at any point`() {
        val t = Setup()
        t.s.files[path] = bytes(200_000)
        t.s.fault(FakeServer.Way.File, FakeServer.Fault.Stall(10_000))
        val routes = t.w.server(t.key).routes
        val d = ok(run { routes.file(path) })
        val reading = kotlinx.coroutines.GlobalScope.async(Dispatchers.Default) { readAll(d) }
        t.w.until("cut for silence", 120_000, 1_000) { reading.isCompleted }
        assertEquals(TransferCut.Why.TimedOut, run { reading.await() }?.why)
        assertTrue(d.bytes.received in 1..10_000)

        // Stopped by the person half-way.
        val e = ok(run { routes.file(path) })
        assertTrue(run { e.bytes.read(1000) }!!.isNotEmpty())
        e.bytes.stop()
        try { run { e.bytes.read() }; fail("read after stop") } catch (x: TransferCut) { assertEquals(TransferCut.Why.Stopped, x.why) }
        assertTrue("the live connection is untouched", t.view.live)
    }

    @Test fun `refusals come back typed - file refused, too large, a range not in the file, server broke`() {
        val t = Setup()
        val routes = t.w.server(t.key).routes
        t.s.refusedPaths["/home/priya/.ssh/id_ed25519"] = "kept_shut"
        val r1 = run { routes.file("/home/priya/.ssh/id_ed25519") } as RouteResult.TurnedDown
        assertEquals(403, r1.status)
        assertEquals(Refusal.Cause.FileRefused, r1.refusal!!.cause)
        assertEquals(WontOpen.Why.KeptShut, r1.refusal!!.file!!.why)

        t.s.files[path] = bytes(1000)
        t.s.fault(FakeServer.Way.File, FakeServer.Fault.Refuse(413, nebrio.testing.Fixtures.obj("http.refusal~too-large")))
        val r2 = run { routes.file(path) } as RouteResult.TurnedDown
        assertEquals(Refusal.Cause.TooLarge, r2.refusal!!.cause)
        assertEquals(26214400L, r2.refusal!!.limit)

        val r3 = run { routes.file(path, KeptPart(5000, t.s.etagOf(bytes(1000)))) }
        assertEquals(RouteResult.RangeNotSatisfiable(1000), r3)

        t.s.fault(FakeServer.Way.File, FakeServer.Fault.Refuse(503, FakeServer.cause("server_broke", retry = "later"), retryAfter = 30))
        val r4 = run { routes.file(path) } as RouteResult.TurnedDown
        assertEquals(Refusal.Cause.ServerBroke, r4.refusal!!.cause)
        assertEquals(30, r4.retryAfterSeconds)

        t.s.fault(FakeServer.Way.AppLog, FakeServer.Fault.Refuse(429, FakeServer.cause("wait_first", retry = "later"), retryAfter = 600))
        val r5 = run { routes.sendAppLog("x".toByteArray()) } as RouteResult.TurnedDown
        assertEquals(Refusal.Cause.WaitFirst, r5.refusal!!.cause)
    }

    @Test fun `a private picture by its ticket - once, for this device`() {
        val t = Setup()
        val picture = bytes(5000, 11)
        t.s.pictures["Screenshot 2026-12-14.png"] = picture
        val sent = run { t.w.server(t.key).trySend(ViewPrivate(RequestIds.next(), "picture", AgentKind.ClaudeCode, "Screenshot 2026-12-14.png", choirbook)) }
        val ticket = (((sent as Sent.Answered).outcome as Outcome.Succeeded).value.ticket)!!
        val routes = t.w.server(t.key).routes
        val d = ok(run { routes.privateView(ticket) })
        val out = ByteArrayOutputStream()
        assertNull(readAll(d, out))
        assertArrayEquals(picture, out.toByteArray())
        assertEquals("image/png", d.contentType)
        val again = run { routes.privateView(ticket) } as RouteResult.TurnedDown
        assertEquals(Refusal.Cause.Gone, again.refusal!!.cause)
        assertTrue(t.s.seenAt("/v1/view/").all { it.headers["Range"] == null })
    }

    @Test fun `CS-59 the app's log is sent as it came`() {
        val t = Setup()
        val log = "\u001b[31m<b>08:59 tried 172.26.3.20</b>\u001b[0m\n".repeat(200).toByteArray()
        val r = run { t.w.server(t.key).routes.sendAppLog(log) } as RouteResult.Ok
        assertEquals(log.size.toLong(), r.value.size)
        assertTrue(r.value.savedAt.contains(t.s.devices.single().deviceId))
        assertArrayEquals("stored byte for byte", log, t.s.appLogs.single().bytes)
        assertTrue(t.s.seenAt("/v1/app-logs").single().headers["content-type"]!!.startsWith("text/plain"))
    }

    @Test fun `an answer that stops in the middle is given up on the piece's clock`() {
        val t = Setup()
        t.s.fault(FakeServer.Way.AppLog, FakeServer.Fault.Stall(5))
        val routes = t.w.server(t.key).routes
        val r = kotlinx.coroutines.GlobalScope.async(Dispatchers.Default) { routes.sendAppLog("x".toByteArray()) }
        eventually("sent") { t.s.appLogs.size == 1 }
        t.w.until("given up", 60_000, 1_000) { r.isCompleted }
        assertEquals(TryResult.NoAnswer, (run { r.await() } as RouteResult.Failed).result)
    }

    @Test fun `CS-26 a terminal - the screen first, keys typed and echoed, resize, another session, ended`() {
        val t = Setup()
        val server = t.w.server(t.key)
        val term = (run { server.routes.openTerminal(TerminalOf.Session(choirbook)) } as RouteResult.Ok).value
        val fake = t.s.awaitTerminal()
        assertEquals(choirbook.value, fake.sessionId)
        val screen = run { term.frames.receive() } as TerminalFrame.Screen
        assertEquals(120, screen.cols)
        assertTrue(term.input("git status\r"))
        assertEquals(TerminalFrame.Output("git status\r"), run { term.frames.receive() })
        assertTrue(term.resize(60, 30))
        val resized = run { term.frames.receive() } as TerminalFrame.Screen
        assertEquals(60 to 30, resized.cols to resized.rows)
        fake.moved("f00dfeed-cleared")
        assertEquals(TerminalFrame.Session(SessionId("f00dfeed-cleared")), run { term.frames.receive() })
        fake.ended("session_ended")
        assertEquals(TerminalFrame.Ended("session_ended"), run { term.frames.receive() })
        assertEquals(TerminalEnd.Closed(1000), run { term.ended.await() })
        assertFalse("nothing typed once ended", term.input("x"))
        assertEquals(listOf("git status\r"), fake.typed.toList())
        // It came in as everything does, by the device's certificate, and says in its address which one it is.
        val asked = t.s.seenAt("/v1/terminal").single()
        assertEquals("/v1/terminal?session=${choirbook.value}", asked.path)
        assertEquals(t.s.devices.single().certificatePin, asked.clientCertificate)
        // A sign-in's own, and lines of before; one that isn't there is refused before anything opens.
        (run { server.routes.openTerminal(TerminalOf.SignIn(nebrio.model.common.AttemptId("as-1"))) } as RouteResult.Ok).value.close()
        (run { server.routes.openTerminal(TerminalOf.Session(choirbook, 200)) } as RouteResult.Ok).value.close()
        assertEquals(listOf("/v1/terminal?signin=as-1", "/v1/terminal?session=${choirbook.value}&earlier=200"), t.s.seenAt("/v1/terminal").drop(1).map { it.path })
        t.s.fault(FakeServer.Way.Terminal, FakeServer.Fault.Refuse(404, FakeServer.cause("gone")))
        val gone = run { server.routes.openTerminal(TerminalOf.Session(choirbook)) } as RouteResult.TurnedDown
        assertEquals(Refusal.Cause.Gone, gone.refusal!!.cause)
    }

    @Test fun `a terminal nobody waits for any more doesn't open behind their back`() {
        val t = Setup()
        val server = t.w.server(t.key)
        val asked = java.util.concurrent.CountDownLatch(1); val go = java.util.concurrent.CountDownLatch(1)
        t.s.beforeTerminal = { asked.countDown(); go.await(10, java.util.concurrent.TimeUnit.SECONDS) }
        val opening = kotlinx.coroutines.GlobalScope.async(Dispatchers.Default) { server.routes.openTerminal(TerminalOf.Session(choirbook)) }
        assertTrue("the server was asked", asked.await(10, java.util.concurrent.TimeUnit.SECONDS))
        // The person closed the page before the server answered.
        opening.cancel()
        go.countDown()
        val there = t.s.awaitTerminalAsked()
        never("a terminal that stays open", 500) { there.typed.isNotEmpty() }
        eventually("its connection is over") { !there.open && there.over }
    }

    @Test fun `C-20 VS-31 a device removed on the server - its terminal closes with 4330 and the pairing ends`() {
        val t = Setup()
        val server = t.w.server(t.key)
        val term = (run { server.routes.openTerminal(TerminalOf.Session(choirbook)) } as RouteResult.Ok).value
        t.s.awaitTerminal()
        t.s.removeDevice(t.s.devices.single().deviceId)
        assertEquals(TerminalEnd.Closed(4330), run { term.ended.await() })
        eventually("unpaired") { t.reach == Reachability.Unpaired }
    }

    @Test fun `not connected - a route sends nothing, and a forgotten server's transfers and terminals end with it`() {
        val t = Setup()
        t.s.files[path] = bytes(200_000)
        val server = t.w.server(t.key)
        val routes = server.routes
        val term = (run { routes.openTerminal(TerminalOf.Session(choirbook)) } as RouteResult.Ok).value
        t.s.fault(FakeServer.Way.File, FakeServer.Fault.Stall(1000))
        val d = ok(run { routes.file(path) })
        // Down: nothing goes.
        t.g.refuse(); t.live.close(4110)
        eventually("down") { !t.view.live }
        val n = t.s.seen.size
        assertEquals(RouteResult.NotConnected, run { routes.file(path) })
        assertEquals(RouteResult.NotConnected, run { routes.sendAppLog(ByteArray(10)) })
        never("anything sent", 200) { t.s.seen.size > n }
        // Forgotten: what was open ends, and nothing more is sent.
        run { t.w.connections.forget(t.key) }
        assertEquals(TerminalEnd.ClosedHere, run { term.ended.await() })
        try { run { while (d.bytes.read() != null) Unit }; fail("still reading") } catch (e: TransferCut) { assertEquals(TransferCut.Why.Ended, e.why) }
        assertEquals(RouteResult.NotConnected, run { routes.openTerminal(TerminalOf.Session(choirbook)) })
        never("anything sent", 200) { t.s.seen.size > n }
    }

    @Test fun `CS-1 CS-3 another machine at the address - a route sends nothing after its certificate, not even ours`() {
        val t = Setup()
        t.s.files[path] = bytes(1000)
        val impostor = Impostor(newIdentity("attic-box")).closing()
        t.g.targetPort = impostor.address.port
        val r = run { t.w.server(t.key).routes.file(path) }
        assertEquals(TryResult.OtherCertificate, (r as RouteResult.Failed).result)
        eventually("impostor done") { impostor.connections.get() > 0 && impostor.seen.size == impostor.connections.get() }
        for (s in impostor.seen) {
            assertEquals("no client certificate offered", 0, s.clientCertificates)
            assertEquals("nothing sent after the handshake", 0, s.bytesAfterHandshake)
        }
        assertTrue(t.s.seenAt("/v1/files/content").isEmpty())
    }

    @Test fun `the made-up server sends a changed picture with the next seq, and later snapshots hold it`() {
        val t = Setup()
        val live = t.live
        t.s.change("session_changed") { e -> e.o("session").o("name").o("text")["text"] = jstr("Winter tariffs 2") }
        val id = choirbook
        eventually("applied") { t.view.picture?.sessions?.get(id)?.name?.text == "Winter tariffs 2" }
        assertEquals(2L, t.view.picture!!.seq)
        val ferry = SessionId("c91d4b77-ferry")
        t.s.change("session_gone") { e -> e["sessionId"] = jstr(ferry.value); e["why"] = jstr("ended"); e.members.remove("moved") }
        eventually("gone") { t.view.picture?.sessions?.containsKey(ferry) == false }
        assertEquals(3L, t.view.picture!!.seq)
        // A new connection: its snapshot already has both changes.
        live.close(4130)
        t.reconnected(1)
        eventually("fresh") { t.view.picture?.seq == 1L }
        assertEquals("Winter tariffs 2", t.view.picture!!.sessions[id]?.name?.text)
        assertFalse(t.view.picture!!.sessions.containsKey(ferry))
        // And what the server was asked is recorded.
        assertTrue(t.s.seenAt("/v1/live").size >= 2)
    }
}
