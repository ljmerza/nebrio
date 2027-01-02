package nebrio.connection

import nebrio.platform.*
import nebrio.model.common.SessionId
import nebrio.model.connection.EndReason
import nebrio.model.connection.NetworkSeen
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.TryResult
import nebrio.model.connection.What
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.Gate
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionTest : Base() {

    private fun Setup.ends(): List<What.Ended> = w.connections.log.entries.value.map { it.what }.filterIsInstance<What.Ended>()
    private fun Setup.tries(): List<What.Tried> = w.connections.log.entries.value.map { it.what }.filterIsInstance<What.Tried>()

    @Test fun `C-1 the live connection says hello and gets the snapshot as its picture`() {
        val t = Setup()
        val hello = t.live.frames.first()
        assertEquals("hello", hello.members["type"].let { (it as nebrio.model.wire.JsonString).value })
        val p = t.view.picture!!
        assertEquals(7, p.sessions.size)
        assertTrue(t.view.live)
        assertTrue(t.reach is Reachability.Connected)
    }

    @Test fun `C-13 asleep - reconnecting, then offline may-be-asleep with a countdown, then connected on waking`() {
        val t = Setup()
        val seen = record(t.w.server(t.key).connection.reachability)
        t.g.mode = Gate.Mode.Silent; t.g.frozen = true
        // Silence: a tick goes out after 40 s without sending; after 90 s without a word the connection is given up.
        t.w.clock.advanceBy(40_000)
        t.eventually("a tick") { t.s.lives.last().frames.size >= 1 }
        t.w.clock.advanceBy(50_001)
        t.eventually("given up for silence") { t.ends().any { it.why == EndReason.SilenceTimeout } }
        // The end is written to the log first and then published, so whoever sees it not live finds why in the log.
        t.eventually("shown not live") { !t.view.live }
        // The picture is kept, marked old.
        assertNotNull(t.view.picture); assertTrue("not live", !t.view.live)
        assertEquals(true, t.view.picture!!.facts.can.maySleep)
        val lost = t.w.clock.now()
        // Tried at once, and then at its moments counted from the drop, each up to 2 s late.
        for ((n, moment) in listOf(6_000L, 12_000L).withIndex()) {
            t.w.until("failure ${n + 1}", 8_000, 500) { (t.reach as? Reachability.Reconnecting)?.failures == n + 1 }
            val r = t.reach as Reachability.Reconnecting
            assertTrue("next try ${r.nextTryAt - lost} ms after the drop", r.nextTryAt - lost in moment..moment + 2_000)
            t.w.clock.advanceTo(r.nextTryAt)
        }
        // Offline at 30 s, not before and not later, whatever is being tried at that moment.
        t.w.clock.advanceTo(lost + 29_999)
        never("offline too early") { t.reach is Reachability.Offline }
        t.w.clock.advanceTo(lost + 30_000)
        t.eventually("offline") { t.reach is Reachability.Offline }
        val off = t.reach as Reachability.Offline
        assertEquals(OfflineReason.NO_ANSWER, off.reason); assertEquals(lost, off.since)
        assertNotNull(off.nextTryAt)
        // Wakes.
        t.g.mode = Gate.Mode.Open; t.g.frozen = false
        t.w.until("back on the line", 60_000, 1_000) { t.view.live }
        t.eventually("the whole story seen") { seen.any { it is Reachability.Reconnecting } && seen.any { it is Reachability.Offline } && seen.last() is Reachability.Connected }
    }

    @Test fun `C-15 server stopped, computer on - not running`() {
        val t = Setup()
        t.g.refuse(); t.g.dropAll()
        eventually("first failure") { (t.reach as? Reachability.Reconnecting)?.failures == 1 }
        t.w.until("offline", 31_000, 1_000) { t.reach is Reachability.Offline }
        val off = t.reach as Reachability.Offline
        assertEquals(OfflineReason.NOT_RUNNING, off.reason)
        assertTrue(t.tries().any { it.result == TryResult.NothingListening })
        t.g.reopen()
        t.w.connections.retryNow(t.key)
        eventually("connected after retry pressed") { t.view.live }
    }

    @Test fun `C-16 no signal - phone offline with no countdown, back at once when the network returns`() {
        val t = Setup()
        t.w.network.set(NetworkState(NetworkSeen.Kind.None))
        eventually("phone offline") { (t.reach as? Reachability.Offline)?.reason == OfflineReason.PHONE_NO_NETWORK }
        assertNull((t.reach as Reachability.Offline).nextTryAt)
        val lives = t.s.lives.size
        val hellos = t.s.seen.count { it.path == "/v1/hello" }
        t.w.clock.advanceBy(120_000)
        never("a try while offline", 300) { t.s.lives.size > lives || t.s.seen.count { it.path == "/v1/hello" } > hellos }
        t.w.network.set(NetworkState(NetworkSeen.Kind.Wifi, ownSubnets = listOf("127.0.0.0/8")))
        t.reconnected(lives)
    }

    @Test fun `C-17 silent death - a tick each 40 s, 90 s of silence reconnects and the snapshot brings the asks`() {
        val t = Setup()
        t.s.answerTicks = false
        val first = t.live
        t.w.clock.advanceBy(40_000)
        eventually("tick 1") { first.requestsOf("tick").size == 1 }
        t.w.clock.advanceBy(40_000)
        eventually("tick 2") { first.requestsOf("tick").size == 2 }
        t.w.clock.advanceBy(10_001)
        t.reconnected(1)
        assertTrue(t.ends().any { it.why == EndReason.SilenceTimeout })
        val s = t.view.picture!!.sessions[SessionId("6b1f0e2a-choirbook")]!!
        assertEquals(2, s.asks.size)
    }

    @Test fun `C-17 the app opened - a tick asks at once, and 10 s without a word starts afresh`() {
        val t = Setup()
        t.s.answerTicks = false
        val first = t.live
        t.w.clock.advanceBy(5_000)
        t.w.connections.appOpened()
        eventually("asked") { first.requestsOf("tick").size == 1 }
        t.w.clock.advanceBy(9_000)
        never("given up early") { t.ends().isNotEmpty() || t.s.lives.size > 1 }
        t.w.clock.advanceBy(1_001)
        t.reconnected(1)
        assertTrue(t.ends().any { it.why == EndReason.SilenceTimeout })
    }

    @Test fun `C-17 the app opened - a connection that answers within a second stays`() {
        val t = Setup()
        t.s.answerTicks = false
        val first = t.live
        t.w.connections.appOpened()
        eventually("asked") { first.requestsOf("tick").size == 1 }
        t.w.clock.advanceBy(1_000)
        val heard = java.util.concurrent.CountDownLatch(1)
        t.conn.heardSeam = { heard.countDown() }
        first.tick()
        assertTrue(heard.await(10, java.util.concurrent.TimeUnit.SECONDS))
        t.w.clock.advanceBy(20_000)
        never("another connection") { t.s.lives.size > 1 }
        assertTrue(t.view.live)
    }

    @Test fun `C-18 an ask settled elsewhere leaves the picture, and a fresh snapshot without it replaces the old`() {
        val t = Setup()
        val sid = SessionId("6b1f0e2a-choirbook")
        t.live.event("ask_settled") { it["askId"] = nebrio.testing.jstr("asked-7b") }
        eventually("ask gone") { t.view.picture!!.sessions[sid]!!.asks.none { it.id.value == "asked-7b" } }
        assertEquals(1, t.view.picture!!.sessions[sid]!!.asks.size)
        t.s.snapshotEdit = { s -> s.a("sessions").items.forEach { (it as nebrio.model.wire.JsonObject)["asks"] = nebrio.testing.jarr() } }
        t.live.close(4130)
        t.reconnected(1)
        assertTrue(t.view.picture!!.sessions.values.all { it.asks.isEmpty() })
    }

    @Test fun `C-20 CS-38 removed on the server - 4330 ends the pairing and nothing more is tried`() {
        val t = Setup()
        t.s.removeDevice(t.s.devices.single().deviceId)
        eventually("unpaired") { t.reach == Reachability.Unpaired }
        assertNotNull(t.view.record.unpairedAt)
        assertTrue(t.ends().any { it.why == EndReason.Removed && it.closeCode == 4330 })
        val hellos = t.s.seen.size
        t.w.clock.advanceBy(600_000)
        never("another try", 400) { t.s.seen.size > hellos }
        // It stays unpaired across a restart.
        val w2 = t.w.restart().closing()
        eventually("unpaired after restart") { w2.reach(t.key) == Reachability.Unpaired }
        never("a try after restart", 300) { t.s.seen.size > hellos }
    }

    @Test fun `C-21 disconnected by the person - stays so through opening the app and a restart, until they connect it again`() {
        val t = Setup()
        t.w.connections.disconnectByPerson()
        eventually("disconnected") { t.reach == Reachability.DisconnectedByPerson }
        assertTrue(t.ends().any { it.why == EndReason.PersonDisconnected })
        val n = t.s.lives.size
        t.w.clock.advanceBy(3_600_000)
        t.w.network.update { it.copy() }
        t.w.connections.screenLit()
        never("a reconnect", 400) { t.s.lives.size > n }
        assertEquals(Reachability.DisconnectedByPerson, t.reach)
        t.w.connections.appOpened()
        t.w.connections.retryNow()
        never("a reconnect on opening the app", 400) { t.s.lives.size > n }
        val w2 = t.w.restart().closing()
        eventually("disconnected after a restart") { w2.reach(t.key) == Reachability.DisconnectedByPerson }
        w2.connections.appOpened()
        never("a reconnect after a restart", 400) { t.s.lives.size > n }
        w2.connections.connectAgain(t.key)
        eventually("back on the line") { w2.view(t.key).live }
        assertNull(w2.view(t.key).record.disconnectedAt)
    }

    @Test fun `leaving with stay connected off ends the connections, and opening the app connects again`() {
        val t = Setup()
        t.w.connections.leave()
        eventually("ended") { !t.view.live && t.s.openLives().isEmpty() }
        assertNull("not the person's own disconnecting", t.view.record.disconnectedAt)
        t.w.clock.advanceBy(3_600_000)
        never("a reconnect", 300) { t.s.lives.size > 1 }
        t.w.connections.appOpened()
        t.reconnected(1)
    }

    @Test fun `C-45 keychain locked at start - waiting for the keychain, nothing about pairing`() {
        val t = Setup()
        t.w.keys.locked = true
        val w2 = t.w.restart().closing()
        eventually("waiting") { w2.reach(t.key) == Reachability.WaitingForKeychain }
        val n = t.s.lives.size
        never("a try", 300) { t.s.lives.size > n }
        w2.keys.locked = false
        w2.connections.retryKeychain()
        eventually("connected") { w2.view(t.key).live }
    }

    // ---- close codes (PROTOCOL.md §3.6)

    @Test fun `close 4210 credential replaced reconnects at once and is never removed`() {
        val t = Setup(); t.live.close(4210); t.reconnected(1)
        assertTrue(t.ends().any { it.why == EndReason.CredentialReplaced && it.closeCode == 4210 })
        assertNull(t.view.record.unpairedAt)
    }

    @Test fun `close 4320 versions shows the notice and tries again later`() {
        val t = Setup(); t.live.close(4320)
        eventually("versions apart") { t.reach is Reachability.VersionsApart }
        assertEquals(PairingFailure.VersionsApart.Side.App, (t.reach as Reachability.VersionsApart).update)
        never("an early try", 200) { t.s.lives.size > 1 }
        // In case an update is under way: the first moment, up to 2 s late.
        t.w.clock.advanceBy(5_000)
        t.reconnected(1)
    }

    @Test fun `close 4220 gets a fresh certificate silently and reconnects`() {
        val t = Setup(); val before = t.s.certificatesIssued.get()
        t.live.close(4220); t.reconnected(1)
        assertEquals(before + 1, t.s.certificatesIssued.get())
        assertTrue(t.w.connections.log.entries.value.any { it.what == What.CertificateRenewed })
    }

    @Test fun `close 4110 restarting reconnects after 1 to 3 s`() {
        val t = Setup(); t.live.close(4110)
        eventually { t.conn.note.value == ConnectionNote.ServerRestarting && t.reach is Reachability.Reconnecting }
        val wait = (t.reach as Reachability.Reconnecting).nextTryAt - t.w.clock.now()
        assertTrue("$wait", wait in 1_000..3_000)
        never("an early try", 200) { t.s.lives.size > 1 }
        t.w.clock.advanceBy(3_000)
        t.reconnected(1)
        assertNull(t.conn.note.value)
    }

    @Test fun `close 4230 too many connections waits a minute`() {
        val t = Setup(); t.live.close(4230)
        eventually { t.conn.note.value == ConnectionNote.TooManyConnections && t.reach is Reachability.Reconnecting }
        assertEquals(60_000, (t.reach as Reachability.Reconnecting).nextTryAt - t.w.clock.now())
        t.w.clock.advanceBy(59_000)
        never("an early try", 200) { t.s.lives.size > 1 }
        t.w.clock.advanceBy(1_000)
        t.reconnected(1)
    }

    @Test fun `close 4130 and 4120 reconnect for a fresh snapshot`() {
        val t = Setup()
        t.live.close(4130); t.reconnected(1)
        t.s.lives.last().close(4120); t.reconnectedAfterGap(2)
        assertEquals(listOf(4120, 4130), t.ends().mapNotNull { it.closeCode }) // newest first
    }

    @Test fun `close 4310 way in turned off shows offline with its note`() {
        val t = Setup(); t.live.close(4310)
        eventually { t.reach is Reachability.Offline }
        val off = t.reach as Reachability.Offline
        assertEquals(OfflineReason.WAY_IN_OFF, off.reason)
        assertNotNull(off.nextTryAt)
        assertEquals(ConnectionNote.WayInTurnedOff, t.conn.note.value)
        t.w.clock.advanceTo(off.nextTryAt!!)
        t.reconnected(1)
    }

    @Test fun `close 1011 something broke reconnects with the normal back-off`() {
        val t = Setup(); t.live.close(1011); t.reconnected(1)
        assertTrue(t.ends().any { it.closeCode == 1011 && it.why == EndReason.ClosedByServer })
        assertNull(t.view.record.unpairedAt)
    }

    @Test fun `a server that lets the app in and breaks again each time is met with longer and longer gaps`() {
        val t = Setup()
        val first = t.w.clock.now()
        t.live.close(1011); t.reconnected(1)
        for ((n, moment) in listOf(3_000L, 6_000L, 12_000L, 24_000L).withIndex()) {
            t.s.lives.last().close(1011)
            t.eventually("a gap up to $moment ms") { (t.reach as? Reachability.Reconnecting)?.let { it.nextTryAt - first in moment..moment + 2_000 } == true }
            t.w.clock.advanceTo((t.reach as Reachability.Reconnecting).nextTryAt)
            t.reconnected(n + 2)
        }
        // One that held for two minutes counts as mended: at once again.
        val good = t.s.lives.last()
        repeat(4) { n -> t.w.clock.advanceBy(40_000); t.eventually("tick ${n + 1}") { good.requestsOf("tick").size > n } }
        good.close(1011); t.reconnected(6)
    }

    /** Order forced: the watch over the connection is about to send its tick when the socket takes nothing any more. */
    @Test fun `a connection that closes just as a tick is due is seen to end, and another is made`() {
        val t = Setup()
        val live = t.live; val session = t.conn.live.value as LiveSession
        val shut = java.util.concurrent.CountDownLatch(1)
        t.conn.watchdogSeam = { _ ->
            t.conn.watchdogSeam = null
            live.close(1011)
            // Without suspending: what is suspended would be called off and never come to the tick.
            if (nebrio.testing.waitReal(5_000) { !session.socket.send("{}") }) shut.countDown()
        }
        t.w.clock.advanceTo(session.lastSentAt + Timings().tickMillis)
        assertTrue("closed before the tick", shut.await(10, java.util.concurrent.TimeUnit.SECONDS))
        t.reconnected(1)
    }

    @Test fun `close 1009 a frame too large - connects again, says so, and never sends it again`() {
        val t = Setup()
        val held = t.s.holdBack { it.s("type") == "message.send" }
        val box = t.w.server(t.key).outbox
        val long = "a".repeat(90_000)
        kotlinx.coroutines.runBlocking { box.send(SessionId("6b1f0e2a-choirbook"), long) }
        t.eventually("sent") { t.live.requestsOf("message.send").size == 1 }
        t.live.close(1009, "too large"); t.reconnected(1)
        t.eventually("said") { (box.messages.value.singleOrNull()?.state as? nebrio.model.sending.OutboxMessage.State.Refused)?.refusal?.cause == nebrio.model.common.Refusal.Cause.TooLarge }
        assertEquals("the words are kept", long, box.messages.value.single().text)
        never("sent again") { t.s.lives.drop(1).any { it.requestsOf("message.send").isNotEmpty() } }
        held.let()
    }

    @Test fun `an unknown close code is taken by its hundred - 41 at once, 42 after a minute, 43 in the server's own words`() {
        val a = Setup()
        a.live.close(4199); a.reconnected(1)
        val b = Setup()
        b.live.close(4299)
        b.eventually("waiting") { (b.reach as? Reachability.Reconnecting)?.nextTryAt == b.w.clock.now() + 60_000 }
        b.w.clock.advanceBy(60_000); b.reconnected(1)
        val c = Setup()
        c.live.close(4399, "Come back\u202E when\u0007 the organ is tuned.")
        c.eventually("offline with its words") { (c.reach as? Reachability.Offline)?.reason == OfflineReason.SERVER_TROUBLE && c.conn.note.value == ConnectionNote.ServerSaid }
        assertEquals("Come back when the organ is tuned.", c.conn.said.value)
        assertNull(c.view.record.unpairedAt)
    }

    @Test fun `CS-8 no close code but 4330 ends the pairing`() {
        for (code in listOf(1000, 1001, 1009, 1011, 4110, 4120, 4130, 4210, 4220, 4230, 4310, 4320, 4000, 4199, 4299, 4399, 4999)) {
            val t = Setup()
            t.live.close(code)
            // At once, or after the wait it shows (none is shown while the versions don't fit: the first gap, then).
            if (!nebrio.testing.waitReal(500) { t.s.lives.size > 1 && t.view.live }) {
                val at = when (val r = t.reach) { is Reachability.Reconnecting -> r.nextTryAt; is Reachability.Offline -> r.nextTryAt!!; else -> t.w.clock.now() + 5_000 }
                t.w.clock.advanceTo(maxOf(at, t.w.clock.now()))
                t.reconnected(1)
            }
            assertNull("$code", t.view.record.unpairedAt)
        }
    }

    @Test fun `close 4330 ends the pairing`() {
        val t = Setup(); t.live.close(4330)
        eventually { t.reach == Reachability.Unpaired }
    }

    // ---- snapshots and gaps

    @Test fun `a gap in seq reconnects for a fresh snapshot`() {
        val t = Setup()
        t.live.event(Fixtures.obj("ask_settled").also { it["askId"] = nebrio.testing.jstr("asked-7b") })
        t.live.event(Fixtures.obj("session_gone"), seqOverride = 9)
        t.reconnected(1)
        assertEquals("the log says what it was", listOf(EndReason.Gap), t.ends().map { it.why })
    }

    @Test fun `a first frame that isn't the snapshot, or a snapshot that can't be read, reconnects`() {
        val t = Setup()
        t.s.autoSnapshot = false
        t.live.close(4130)
        eventually("second live") { t.s.lives.size == 2 && t.s.lives[1].greeted }
        t.s.lives[1].event(Fixtures.obj("ask_settled").also { it["askId"] = nebrio.testing.jstr("asked-7b") })
        t.w.until("third live", 10_000) { t.s.lives.size == 3 && t.s.lives[2].greeted }
        t.s.lives[2].send(nebrio.testing.jobj("type" to jstr("snapshot"), "seq" to nebrio.testing.jnum(1)))
        t.w.until("fourth live", 30_000) { t.s.lives.size == 4 && t.s.lives[3].greeted }
        t.s.autoSnapshot = true
        t.s.lives[3].sendSnapshot()
        eventually { t.view.live }
        assertEquals("the log says what it was", 2, t.ends().count { it.why == EndReason.Unreadable })
    }

    @Test fun `events after the snapshot update the picture and an unknown event still counts for seq`() {
        val t = Setup()
        t.live.event(nebrio.testing.jobj("type" to jstr("tide_turned"), "height" to jstr("low")))
        t.live.event("server_changed") { it.o("server")["name"] = jstr("attic-box-2"); it.o("server").o("identity")["fingerprint"] = jstr(t.s.fingerprint); it.o("server")["addresses"] = nebrio.testing.jarr(nebrio.testing.jobj("host" to jstr(t.g.address.host), "port" to nebrio.testing.jnum(t.g.address.port.toLong()))) }
        eventually("renamed") { t.view.picture!!.facts.name == "attic-box-2" && t.view.record.lastName == "attic-box-2" }
        assertEquals(1, t.s.lives.size)
    }

    // ---- refusals at /v1/live (PROTOCOL.md §1.3)

    @Test fun `CS-8 certificate_needed renews silently then connects`() {
        val t = Setup()
        t.s.liveRefusals.add(401 to Fixtures.obj("http.refusal~certificate"))
        val before = t.s.certificatesIssued.get()
        t.live.close(4130)
        t.reconnected(1)
        assertEquals(before + 1, t.s.certificatesIssued.get())
    }

    @Test fun `CS-8 a certificate the server won't take is renewed once a go, then it is said, and the pairing stays`() {
        val t = Setup()
        repeat(2) { t.s.liveRefusals.add(401 to Fixtures.obj("http.refusal~certificate")) }
        t.live.close(4130)
        t.w.until("secure connection failed", 10_000) { (t.reach as? Reachability.Offline)?.reason == OfflineReason.SERVER_TROUBLE }
        assertEquals(ConnectionNote.CertificateNotTaken, t.conn.note.value)
        assertNull(t.view.record.unpairedAt)
    }

    @Test fun `CS-8 device_unknown at the door ends the pairing`() {
        val t = Setup()
        t.s.liveRefusals.add(401 to Fixtures.obj("http.refusal~device-unknown"))
        t.live.close(4130)
        eventually { t.reach == Reachability.Unpaired }
    }

    @Test fun `version_mismatch at the door says update the server`() {
        val t = Setup()
        t.s.liveRefusals.add(426 to Fixtures.obj("http.refusal~version"))
        t.live.close(4130)
        eventually { t.reach is Reachability.VersionsApart }
        assertEquals(PairingFailure.VersionsApart.Side.Server, (t.reach as Reachability.VersionsApart).update)
    }

    @Test fun `server trouble at the door counts as a failed try`() {
        val t = Setup()
        t.s.liveRefusals.add(503 to FakeServer.cause("server_broke", retry = "later"))
        t.live.close(4130)
        eventually { (t.reach as? Reachability.Reconnecting)?.failures == 1 }
        t.w.clock.advanceTo((t.reach as Reachability.Reconnecting).nextTryAt)
        t.reconnected(1)
    }

    @Test fun `C-19 CS-8 the certificate is renewed from 60 days before its end, without a word`() {
        val t = Setup()
        t.s.certificateDays = 61; t.s.renewDaysBefore = 60
        // A fresh certificate with a short life (the server's choice) …
        t.live.close(4220); t.reconnected(1)
        val issued = t.s.certificatesIssued.get()
        val renewFrom = t.view.record.certificate!!.renewFrom
        // … is renewed once its renewal date has passed, on the next connection.
        t.w.clock.advanceTo(renewFrom + 1)
        // Its new date is waited for, not the next connection: one made on the way there, before
        // the renewal's date, is rightly not renewed.
        t.eventually("renewed") { t.view.record.certificate!!.renewFrom > renewFrom && t.view.live }
        assertEquals(issued + 1, t.s.certificatesIssued.get())
        assertTrue(t.view.record.certificate!!.renewFrom > renewFrom)
    }

    @Test fun `the key gone from protected storage asks to pair again`() {
        val t = Setup()
        kotlinx.coroutines.runBlocking { t.w.keys.delete(t.w.app.keyAlias) }
        t.live.close(4130)
        eventually { t.conn.note.value == ConnectionNote.KeyGone }
        assertEquals(OfflineReason.SERVER_TROUBLE, (t.reach as Reachability.Offline).reason)
    }

    @Test fun `a restart reconnects with what was kept`() {
        val t = Setup()
        val w2 = t.w.restart().closing()
        eventually("connected after restart") { w2.view(t.key).live }
        assertEquals(t.s.devices.single().certificatePin, t.s.seen.last { it.path == "/v1/live" }.clientCertificate)
        assertEquals(1, t.s.certificatesIssued.get())
    }
}
