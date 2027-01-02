package nebrio.connection

import nebrio.model.connection.KeychainTrouble
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Reachability
import nebrio.platform.KeychainException
import nebrio.platform.KeychainLockedException
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.World
import nebrio.testing.eventually
import nebrio.testing.never
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * On a computer and on a phone: a keychain or protected store that can't make or give the key (locked, missing, refusing, hung,
 * giving back something else) never leaves a pairing waiting for ever and
 * never ends a server's loop. The person is told what happened and what to do, may try the same link again, and the app
 * goes on by itself once the keychain is open. Nothing is ever kept in the clear instead.
 */
class KeychainTest : Base() {

    private class Pairing(val w: World, val s: FakeServer) {
        val g = s.gate()
        val link: String get() = s.link(listOf(g.address))
        val attempt: PairingAttempt? get() = w.connections.pairing.attempt.value
        val stage: PairingAttempt.Stage? get() = attempt?.stage
        fun start() { w.start(); w.connections.pairing.offer(link, PairingLink.From.Pasted) }
        fun ended(): PairingAttempt.Stage { eventually("pairing ended") { stage.let { it is PairingAttempt.Stage.Paired || it is PairingAttempt.Stage.Failed } }; return stage!! }
        fun failure(): PairingFailure = (ended() as? PairingAttempt.Stage.Failed)?.failure ?: throw AssertionError("not failed: $stage")
    }

    private fun pairing(): Pairing {
        val w = World().closing()
        val s = FakeServer(name = "attic-box", now = w.clock::now).closing()
        return Pairing(w, s).also { it.g.closing(); s.reportedAddresses = listOf(it.g.address) }
    }

    /** The key comes first: without it the code wasn't sent, the computer has no new device, and nothing is kept here. */
    private fun nothingBegun(p: Pairing) {
        assertTrue("the code isn't spent", p.s.seen.none { it.path == "/v1/join" })
        assertTrue(p.s.devices.isEmpty())
        assertTrue("no server kept", p.w.connections.views.value.isEmpty())
    }

    @Test fun `a locked keychain fails the pairing with what to do before the code is sent, and the same link goes on`() {
        val p = pairing()
        p.w.keys.failing = KeychainLockedException()
        p.start()
        val f = p.failure()
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Locked), f)
        assertTrue(f.canRetrySameLink)
        nothingBegun(p)
        p.w.keys.failing = null
        assertTrue(p.w.connections.pairing.retry())
        assertTrue("paired: ${p.ended()}", p.ended() is PairingAttempt.Stage.Paired)
        assertEquals("one device made by the one code", 1, p.s.devices.size)
        eventually("connected") { p.w.connections.views.value.singleOrNull()?.live == true }
    }

    @Test fun `a keychain that refuses to keep the key fails the pairing, and it goes on by itself once it is open`() {
        val p = pairing()
        p.w.keys.failing = KeychainException(KeychainTrouble.Refused)
        p.w.keys.keychainFlow.value = KeychainTrouble.Locked
        p.start()
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Refused), p.failure())
        nothingBegun(p)
        p.w.keys.failing = null
        p.w.keys.keychainFlow.value = null
        eventually("paired by itself") { p.stage is PairingAttempt.Stage.Paired }
        assertEquals(1, p.s.devices.size)
    }

    @Test fun `any other no from the keychain is a refusal, never an end without a word`() {
        val p = pairing()
        p.w.keys.failing = IllegalStateException("org.freedesktop.Secret.Error.IsLocked")
        p.start()
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Refused), p.failure())
        nothingBegun(p)
    }

    @Test fun `a missing keychain says so`() {
        val p = pairing()
        p.w.keys.failing = KeychainException(KeychainTrouble.Missing)
        p.start()
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Missing), p.failure())
    }

    @Test fun `a keychain that never answers ends the pairing as hung once its time is up`() {
        val p = pairing()
        p.w.keys.hanging = true
        try { hungPairing(p) } finally { p.w.keys.hanging = false }
    }

    private fun hungPairing(p: Pairing) {
        p.start()
        eventually("the keychain asked") { p.w.keys.hung.get() == 1 }
        // The wait for it is on the app's clock; the clock moves only once that wait is there.
        val t0 = p.w.clock.now()
        eventually("the keychain's wait on the clock") { p.w.clock.waitsAt(t0 + p.w.timings.keychainMillis) }
        assertTrue(p.stage is PairingAttempt.Stage.Looking)
        p.w.clock.advanceBy(p.w.timings.keychainMillis)
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Silent), p.failure())
        p.w.keys.hanging = false
        assertTrue(p.w.connections.pairing.retry())
        assertTrue(p.ended() is PairingAttempt.Stage.Paired)
    }

    @Test fun `pairing again with a known server keeps the old pairing whole when the keychain says no`() {
        val p = pairing()
        p.start()
        assertTrue(p.ended() is PairingAttempt.Stage.Paired)
        val key = (p.stage as PairingAttempt.Stage.Paired).server
        eventually("connected") { p.w.view(key).live }
        p.w.connections.pairing.dismiss()
        val before = p.w.view(key).record
        p.s.code = FakeServer.newCode(); p.s.codeShowing = true
        p.w.keys.failing = KeychainLockedException()
        p.w.connections.pairing.offer(p.link, PairingLink.From.Pasted)
        assertEquals(PairingFailure.Keychain(KeychainTrouble.Locked), p.failure())
        // The old pairing is as it was, and still connected.
        assertEquals(before, p.w.view(key).record)
        assertTrue(p.w.keys.has(p.w.app.keyAlias) && p.w.view(key).live)
        p.w.keys.failing = null
        assertTrue(p.w.connections.pairing.retry())
        assertTrue(p.ended() is PairingAttempt.Stage.Paired)
        eventually("connected on the new pairing") { p.w.view(key).live }
    }

    // ---- connecting

    @Test fun `the key locked - waiting for the keychain, and on by itself once open`() {
        val t = Setup()
        t.w.keys.failing = KeychainLockedException()
        t.w.keys.keychainFlow.value = KeychainTrouble.Locked
        t.live.close(4220)
        t.eventually("waiting for the keychain") { t.reach == Reachability.WaitingForKeychain }
        assertEquals(KeychainTrouble.Locked, t.conn.keychain.value)
        t.w.keys.failing = null
        t.w.keys.keychainFlow.value = null
        t.eventually("connected by itself") { t.view.live }
        assertEquals(null, t.conn.keychain.value)
    }

    @Test fun `a refusing keychain while the key is read keeps the loop and says so`() {
        val t = Setup()
        t.w.keys.failing = RuntimeException("dbus said no")
        t.live.close(1011)
        t.eventually("waiting for the keychain") { t.reach == Reachability.WaitingForKeychain }
        assertEquals(KeychainTrouble.Refused, t.conn.keychain.value)
        val n = t.s.lives.size
        never("a try without the key", 300) { t.s.lives.size > n }
        t.w.keys.failing = null
        t.w.connections.retryKeychain()
        t.eventually("connected") { t.view.live }
    }

    @Test fun `a hung keychain while connecting is said, and tried again when the app is opened`() {
        val t = Setup()
        t.w.keys.hanging = true
        try { hungConnecting(t) } finally { t.w.keys.hanging = false }
    }

    private fun hungConnecting(t: Setup) {
        t.live.close(1011)
        eventually("the keychain asked") { t.w.keys.hung.get() == 1 }
        val t0 = t.w.clock.now()
        eventually("the keychain's wait on the clock") { t.w.clock.waitsAt(t0 + t.w.timings.keychainMillis) }
        t.w.clock.advanceBy(t.w.timings.keychainMillis)
        t.eventually("waiting for the keychain") { t.reach == Reachability.WaitingForKeychain }
        assertEquals(KeychainTrouble.Silent, t.conn.keychain.value)
        t.w.keys.hanging = false
        t.w.connections.appOpened()
        t.eventually("connected") { t.view.live }
    }

    @Test fun `a keychain that gives back another key is not used, and nothing is removed`() {
        val t = Setup()
        val record = t.view.record
        t.w.keys.givesAnother = true
        t.live.close(1011)
        t.eventually("waiting for the keychain") { t.reach == Reachability.WaitingForKeychain }
        assertEquals(KeychainTrouble.Lying, t.conn.keychain.value)
        assertEquals(record, t.view.record)
        assertTrue(t.w.keys.has(t.w.app.keyAlias))
        t.w.keys.givesAnother = false
        t.w.connections.retryKeychain()
        t.eventually("connected") { t.view.live }
    }

    @Test fun `the other routes say not connected when the keychain says no, and never throw`() {
        val t = Setup()
        // The TLS client asks for the key each time it is made.
        t.w.keys.failing = KeychainLockedException()
        val r = kotlinx.coroutines.runBlocking { t.w.server(t.key).routes.sendAppLog("x".toByteArray()) }
        assertEquals(RouteResult.NotConnected, r)
        val f = kotlinx.coroutines.runBlocking { t.w.server(t.key).routes.privateView("t-1") }
        assertNotNull(f)
        assertEquals(RouteResult.NotConnected, f)
    }
}
