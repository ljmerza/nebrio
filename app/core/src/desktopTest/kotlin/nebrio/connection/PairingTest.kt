package nebrio.connection

import nebrio.platform.*
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Reachability
import nebrio.model.connection.Route
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.set
import nebrio.testing.o
import nebrio.testing.never
import mockwebserver3.MockResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest : Base() {
    private fun failure(w: World): PairingFailure? {
        eventually("pairing finished") { w.connections.pairing.attempt.value?.stage.let { it is PairingAttempt.Stage.Failed || it is PairingAttempt.Stage.Paired } }
        return (w.connections.pairing.attempt.value!!.stage as? PairingAttempt.Stage.Failed)?.failure
    }

    @Test fun `C-1 pairing by link, hello to every address at once, the key, the code, then connected`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val dead = s.gate().apply { mode = nebrio.testing.Gate.Mode.Silent }
        val good = s.gate()
        s.reportedAddresses = listOf(dead.address, good.address)
        val key = w.pair(s, listOf(dead.address, good.address))
        // Hello went to every address; the code went only to the one that answered, in the body.
        assertTrue(dead.accepted.get() >= 1)
        val pair = s.seen.single { it.path == "/v1/join" }
        assertTrue(String(pair.body).contains(s.code))
        assertTrue(s.seen.none { it.path.contains(s.code) })
        // No code and no key on hello; the question showed the key, by a certificate nobody but the device made.
        s.seen.filter { it.path == "/v1/hello" }.forEach { assertNull(it.clientCertificate) }
        assertEquals(s.devices.single().key, pair.key)
        assertTrue(s.devices.single().certificatePin != pair.clientCertificate)
        assertTrue("one question, one answer", s.seen.none { it.path == "/v1/certificate" })
        assertTrue("nothing in a header proves anything", s.seen.all { it.headers["Authorization"] == null })
        assertEquals(1, w.keys.made)
        val rec = w.view(key).record
        assertEquals("attic-box", rec.pairedName)
        assertEquals(s.fingerprint, rec.pins.single().fingerprint)
        assertNotNull(rec.certificate)
        eventually("connected") { w.view(key).live }
        val r = w.reach(key) as Reachability.Connected
        assertEquals(Route.Direct, r.route)
        assertEquals(good.address, r.address)
        // On /v1/live the certificate the server gave was presented.
        val live = s.seen.last { it.path == "/v1/live" }
        assertEquals(s.devices.single().certificatePin, live.clientCertificate)
        assertEquals("attic-box", w.view(key).picture!!.facts.name)
    }

    @Test fun `C-10 versions apart is said before the code is spent`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        s.speaks = listOf(4, 5)
        val g = s.gate()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Scanned)
        assertEquals(PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App), failure(w))
        assertTrue(s.seen.none { it.path == "/v1/join" })
        // A newer app on offer there is told of with its version; one no newer than this isn't.
        s.helloOverride = { MockResponse(body = nebrio.model.wire.Json.write(s.hello().also { h ->
            h["appOffer"] = Fixtures.obj("http.hello.answer").o("appOffer").also { it["version"] = nebrio.testing.jstr("4.1.0"); it["versionCode"] = nebrio.testing.jnum(4_010_000) } })) }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Scanned)
        assertEquals(PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App, "4.1.0"), failure(w))
        s.helloOverride = { MockResponse(body = nebrio.model.wire.Json.write(s.hello().also { h ->
            h["appOffer"] = Fixtures.obj("http.hello.answer").o("appOffer").also { it["versionCode"] = nebrio.testing.jnum(1_000_000) } })) }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Scanned)
        assertEquals(PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App), failure(w))
        // The build to try is another app to Android: it can't bring this one up to date, however new it is.
        s.helloOverride = { MockResponse(body = nebrio.model.wire.Json.write(s.hello().also { h ->
            h["appOffer"] = Fixtures.obj("http.hello.answer").o("appOffer").also { it["versionCode"] = nebrio.testing.jnum(4_010_000); it["trial"] = nebrio.testing.jbool(true) } })) }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Scanned)
        assertEquals(PairingFailure.VersionsApart(PairingFailure.VersionsApart.Side.App), failure(w))
        // Something that answers without knowing hello is trouble there, not another version.
        s.helloOverride = { MockResponse(code = 404) }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Scanned)
        assertEquals(OfflineReason.SERVER_TROUBLE, notReached(w))
        assertTrue(s.seen.none { it.path == "/v1/join" })
    }

    @Test fun `C-2 C-3 a spent code says show a new one and offers no retry`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        val link = s.link(listOf(g.address))
        w.pair(s, listOf(g.address), link = link)
        s.codeShowing = true
        val w2 = World().start().closing()
        w2.connections.pairing.offer(link, PairingLink.From.Pasted)
        val f = failure(w2)
        assertEquals(PairingFailure.CodeSpent, f)
        assertFalse(f!!.canRetrySameLink)
        assertFalse(w2.connections.pairing.retry())
    }

    @Test fun `C-9 CS-14 too many wrong codes says how long as the server says it, in whole minutes, and then lets in by the next code`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        repeat(FakeServer.WrongCodes) {
            w.connections.pairing.offer(s.link(listOf(g.address), code = "3ME32-FNEUS-KD4E4-S4TGR-MIWUJ"), PairingLink.From.Pasted)
            assertEquals(PairingFailure.CodeWrong, failure(w))
        }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertEquals(PairingFailure.TooManyCodes(12), failure(w))
        // The sample's own words and time: 401 seconds are seven minutes.
        s.pairRefusals.add(429 to Fixtures.obj("http.refusal"))
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        val f = failure(w)
        assertEquals(PairingFailure.TooManyCodes(7), f); assertFalse(f!!.canRetrySameLink)
        assertTrue(nebrio.home.WordsPairing.failure(f, "attic-box").headline.contains("7 minutes"))
        s.code = FakeServer.newCode()   // another on display: the count begins again
        w.pair(s, listOf(g.address))
    }

    @Test fun `no code showing asks to run the command again and may be retried`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        s.codeShowing = false
        val g = s.gate()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertEquals(PairingFailure.NoCodeShowing, failure(w))
        s.codeShowing = true
        assertTrue(w.connections.pairing.retry())
        eventually { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
    }

    @Test fun `pairing refusals each say what to do (server broke, unknown cause)`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.pairRefusals.add(500 to FakeServer.cause("server_broke", "It broke.", "now"))
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        val f = failure(w)
        assertTrue(f is PairingFailure.ServerSaid)
        val unknown = Fixtures.obj("http.refusal~unknown-cause")
        s.code = FakeServer.newCode(); s.codeShowing = true
        s.pairRefusals.add(400 to unknown)
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertTrue(failure(w) is PairingFailure.ServerSaid)
        // Not paired: no device there, and nothing was saved.
        assertTrue(s.devices.isEmpty() && w.connections.views.value.isEmpty())
    }

    @Test fun `a closed port, a redirect, and a different certificate each fail as themselves`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        // A closed port: the computer is there, Nebrio isn't running.
        g.refuse()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertEquals(OfflineReason.NOT_RUNNING, notReached(w))
        g.reopen()
        s.helloOverride = { MockResponse(code = 302, headers = okhttp3.Headers.headersOf("Location", "https://example.test/")) }
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertEquals(OfflineReason.NOT_RUNNING, notReached(w))
        s.helloOverride = null
        w.connections.pairing.offer(s.link(listOf(g.address), f = "ab".repeat(32)), PairingLink.From.Pasted)
        assertEquals(OfflineReason.OTHER_IDENTITY, notReached(w))
    }

    private fun notReached(w: World) = (failure(w) as PairingFailure.NotReached).reason

    @Test fun `silent addresses fail as nothing answered after four seconds`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate().apply { mode = nebrio.testing.Gate.Mode.Silent }
        val endsAt = w.clock.now() + 4_000
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually("the hello working") { w.clock.waitingAt(endsAt) > 0 }
        w.clock.advanceBy(3_900)
        never("given up early", 200) { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Failed }
        w.until("failed", 200, 100) { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Failed }
        assertEquals(OfflineReason.NO_ANSWER, notReached(w))
    }

    @Test fun `C-11 a pairing given up after the code was sent takes no answer, keeps no key and never comes in`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        // Freeze the address the moment the code is on its way, so its answer comes only after the cancel.
        eventually("sending the code") {
            val st = w.connections.pairing.attempt.value?.stage
            if (st is PairingAttempt.Stage.SendingCode) { g.frozen = true; true } else false
        }
        w.connections.pairing.cancel()
        g.frozen = false
        never("coming in", 700) { s.seen.any { it.path == "/v1/live" || it.path == "/v1/certificate" } }
        assertNull(w.connections.pairing.attempt.value)
        assertTrue(w.connections.views.value.isEmpty())
        eventually("the key is gone, for nothing knows it") { !w.keys.has(w.app.keyAlias) }
    }

    @Test fun `an answer lost on the way is asked for again, and the same yes comes back`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        // The server says yes and writes the device down; the line breaks before the answer is through.
        s.loseAnswerOf = "/v1/join"
        val key = w.pairAndConnect(s, listOf(g.address))
        assertEquals("asked twice, by the same key", 1, s.seen.filter { it.path == "/v1/join" }.also { assertEquals(2, it.size) }.map { it.key }.toSet().size)
        assertEquals("one device for it", 1, s.devices.size)
        assertEquals(s.devices.single().deviceId, w.view(key).record.deviceId.value)
        assertEquals("another with that code hears it is spent", PairingFailure.CodeSpent, World().start().closing().let { other ->
            s.codeShowing = true
            other.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted); failure(other) })
    }

    @Test fun `a server that says yes to another key than this device's isn't believed`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.answersForKey = java.security.KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair().public
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        assertTrue(failure(w) is PairingFailure.ServerSaid)
        assertTrue(w.connections.views.value.isEmpty())
    }

    @Test fun `C-46 pairing again with the same computer keeps the entry, the key and one row`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        val device = s.devices.single().deviceId
        val lines = s.lives.size
        s.code = FakeServer.newCode(); s.codeShowing = true
        w.connections.pairing.offer(s.link(listOf(g.address)), PairingLink.From.Pasted)
        eventually { w.connections.pairing.attempt.value?.stage is PairingAttempt.Stage.Paired }
        val st = w.connections.pairing.attempt.value!!.stage as PairingAttempt.Stage.Paired
        assertEquals(key, st.server)
        assertTrue(st.replacedExisting)
        assertEquals(1, w.connections.views.value.size)
        assertEquals("known by its key", device, s.devices.single().deviceId)
        eventually("back on the line") { w.view(key).live && s.openLives().isNotEmpty() && s.lives.size > lines }
        assertEquals(1, w.keys.made)
    }

    @Test fun `an app that lost its key comes as a new device in the place of the old one`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        w.pairAndConnect(s, listOf(g.address))
        val before = s.devices.single()
        // Installed anew, with nothing of before but what the app is called by.
        val w2 = World().start().closing()
        s.code = FakeServer.newCode(); s.codeShowing = true
        w2.pairAndConnect(s, listOf(g.address))
        val now = s.devices.single()
        assertTrue(now.key != before.key && now.deviceId != before.deviceId)
        eventually("the old one is out") { w.connections.views.value.single().reachability == Reachability.Unpaired }
    }

    @Test fun `C-8 CS-17 a link with another certificate never replaces a paired server`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        val g = s.gate()
        s.reportedAddresses = listOf(g.address)
        val key = w.pairAndConnect(s, listOf(g.address))
        // Another machine that has taken over the address and says it has the same name and id.
        val other = FakeServer(name = "attic-box", now = w.clock::now).closing()
        g.targetPort = other.port
        g.dropAll()
        val key2 = w.pair(other, listOf(g.address))
        assertEquals(w.view(key).record.directAddresses, w.view(key2).record.directAddresses)
        assertTrue(key != key2)
        assertEquals(2, w.connections.views.value.size)
        assertEquals(s.fingerprint, w.view(key).record.pins.single().fingerprint)
    }

    @Test fun `a name claim is cleaned before it is shown`() {
        val w = World().start().closing()
        val s = FakeServer(name = "attic\u202Ebox\nevil", now = w.clock::now).closing()
        val g = s.gate()
        val key = w.pair(s, listOf(g.address))
        val name = w.view(key).record.pairedName
        assertFalse(name.contains('\u202E')); assertFalse(name.contains('\n'))
    }

    @Test fun `phone offline fails pairing at once`() {
        val w = World().start().closing()
        val s = FakeServer(now = w.clock::now).closing()
        w.network.set(NetworkState(nebrio.model.connection.NetworkSeen.Kind.None))
        w.connections.pairing.offer(s.link(listOf(s.gate().address)), PairingLink.From.Pasted)
        assertEquals(PairingFailure.NotReached(OfflineReason.PHONE_NO_NETWORK, emptyMap()), failure(w))
    }
}
