package nebrio.home

import nebrio.manage.AppDebugLog
import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.testing.Base
import nebrio.testing.never
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import nebrio.platform.Clock
import nebrio.platform.InMemoryBlobs
import nebrio.platform.InMemoryFileStore
import nebrio.platform.VirtualClock
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The app's one debug log ([AppDebugLog], shown on the settings page): Home's alerts and arrivals write their events into it.
 */
class DebugLogTest : Base() {
    @Test fun `C-43 the debug log goes off by itself a day after it was switched on, though the phone restarted in between`() {
        val b = Bed().closing()
        b.m.debugLog.switchOn()
        assertTrue(b.m.debugLog.now.value.on)
        b.w.clock.advanceBy(10 * 3_600_000L)
        b.restart()
        assertTrue("still on after a restart", b.m.debugLog.now.value.on)
        b.w.clock.advanceBy(14 * 3_600_000L + 1_000)
        b.until("off a day after it went on") { !b.m.debugLog.now.value.on }
        // Off also when the app is next started after the end.
        b.restart()
        assertFalse(b.m.debugLog.now.value.on)
    }

    @Test fun `C-44 CS-57 the sent log holds no project name, no typed sentence, no command, the phone shows where it went`() {
        val b = Bed().closing()
        b.m.debugLog.switchOn()
        b.restart()
        b.until("alerts made") { b.home.alerts.notifications.value.isNotEmpty() }
        b.app.arrive("not-ours")
        b.m.debugLog.event(AppDebugLog.Kind.Alert, "typed \"use the staging database instead\" in /home/priya/code/choirbook", "length" to 31L)
        val s = b.m.appSettings().closing()
        b.until("can send") { s.picture.value.canSend }
        s.sendLog(b.key)
        b.until("sent") { s.picture.value.press is Press.Done }
        val text = String(b.s.appLogs.single().bytes)
        for (secret in listOf("choirbook", "ferry", "staging", "npm run", "Print the alto parts", "importer", "/home/priya", "priya")) assertFalse(secret, text.contains(secret))
        assertTrue(text, text.contains("alert ask"))
        assertTrue(text, text.contains("arrival ignored"))
        assertTrue(text, text.contains("alert other length=31"))
        assertTrue(s.picture.value.sent!!.contains("/home/priya/.local/state/nebrio-host/app-logs/"))
        assertTrue(s.copyLogPlace())
        assertEquals(s.picture.value.sentPlace, b.p.clipboard.copied.last())
    }

    @Test fun `CS-62 the log goes only to a connected server, only on a press, with several the person picks`() {
        val b = Bed().closing()
        val s = b.m.appSettings().closing()
        s.logOn()
        val (other, otherKey) = b.another("vestry-mac")
        b.m.debugLog.event(AppDebugLog.Kind.Screen, "x", "length" to 1L)
        b.until("both offered") { s.picture.value.servers.size == 2 }
        b.g.refuse(); b.live.drop()
        b.until("attic not offered") { s.picture.value.servers.none { it.first == b.key } }
        s.sendLog(b.key)
        b.until("said why") { s.picture.value.press is Press.CantNow }
        never("a log at either") { b.s.appLogs.isNotEmpty() || other.appLogs.isNotEmpty() }
        assertEquals(listOf(otherKey), s.picture.value.servers.map { it.first })
    }

    @Test fun `clearing asks first, the last crash is kept regardless, as names only`() {
        // Home is held back, so that its news of what the server already shows (the asks, the app on offer)
        // is written only after the clear, every time. Home's lines that come
        // after it are new lines, and stay; nothing from before the clear does.
        val d = HomeDispatcher().also { it.hold() }
        val b = Bed(homeDispatcher = d).closing()
        val s = b.m.appSettings().closing()
        s.logOn()
        b.m.debugLog.event(AppDebugLog.Kind.Screen, "thing", "length" to 3L)
        b.until("written") { b.m.debugLog.now.value.sizeBytes > 0 }
        s.clearLog()
        b.until("asked") { s.question.value != null }
        assertTrue(b.m.debugLog.now.value.sizeBytes > 0)
        s.yes()
        b.until("cleared") { b.m.debugLog.now.value.sizeBytes == 0L }
        d.release()
        b.until("Home's news written") { b.home.alerts.notifications.value.isNotEmpty() && b.m.debugLog.now.value.sizeBytes > 0 }
        val after = String(b.w.blobs.read(AppDebugLog.Blob)!!)
        assertFalse(after, after.contains(" screen "))
        assertTrue(after, after.lines().filter { it.isNotBlank() }.all { it.contains(" alert ") })
        b.app.crashed(IllegalStateException("the harbour key hk-61f0-tern doesn't fit in /home/priya/code"))
        val c = b.m.debugLog.crashRecords.value.first()
        assertEquals("IllegalStateException", c.exceptionClass)
        assertTrue(c.frames.none { it.contains("hk-61f0") || it.contains("priya") || it.contains("(") })
        b.restart()
        assertEquals(c, b.m.debugLog.crashRecords.value.first())
        assertNull(b.m.debugLog.now.value.lastSent)
        assertNotNull(b.m.appSettings().closing().picture.value.crash)
    }

    @Test fun `a line on its way when the log is cleared doesn't come back after the clear`() {
        // The line's writer is held at the clock, after it began and before it is written; the clear comes then.
        val clock = HeldClock(VirtualClock(1_797_238_800_000L))
        val blobs = InMemoryBlobs()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val log = AppDebugLog(InMemoryFileStore(), blobs, clock, scope, "0.9.0")
            log.switchOn()
            log.event(AppDebugLog.Kind.Screen, "before", "length" to 1L)
            val writer = Thread { log.event(AppDebugLog.Kind.Alert, "ask", "length" to 2L) }
            clock.holdNext(writer)
            writer.start()
            assertTrue("the writer reached the clock", clock.reached.await(20, TimeUnit.SECONDS))
            log.clear()
            clock.open()
            writer.join(20_000)
            assertEquals(0L, log.now.value.sizeBytes)
            assertEquals("", String(blobs.read(AppDebugLog.Blob) ?: ByteArray(0)))
            // A line begun after the clear is written as ever.
            log.event(AppDebugLog.Kind.Screen, "after", "length" to 3L)
            assertTrue(String(blobs.read(AppDebugLog.Blob)!!).contains("screen after"))
        } finally { scope.cancel() }
    }

    @Test fun `a line written while the log is on its way to a server stays for the next time`() {
        val b = Bed().closing()
        val s = b.m.appSettings().closing()
        s.logOn()
        b.m.debugLog.event(AppDebugLog.Kind.Screen, "before", "length" to 1L)
        // The server holds the log as it arrives; a line is written meanwhile.
        val arrived = CountDownLatch(1)
        val go = CountDownLatch(1)
        b.s.beforeAppLog = { arrived.countDown(); go.await(20, TimeUnit.SECONDS) }
        b.until("can send") { s.picture.value.canSend }
        s.sendLog(b.key)
        assertTrue("the log reached the server", arrived.await(20, TimeUnit.SECONDS))
        b.m.debugLog.event(AppDebugLog.Kind.Screen, "during", "length" to 2L)
        go.countDown()
        b.until("sent") { s.picture.value.press is Press.Done }
        val sent = String(b.s.appLogs.single().bytes)
        assertTrue(sent, sent.contains("screen before"))
        assertFalse(sent, sent.contains("screen during"))
        val left = String(b.w.blobs.read(AppDebugLog.Blob) ?: ByteArray(0))
        assertTrue(left, left.contains("screen during"))
        assertFalse(left, left.contains("screen before"))
        assertTrue(b.m.debugLog.now.value.sizeBytes > 0)
    }
}

/** A clock that holds one chosen thread at its next reading until [open]; everyone else reads it as ever. */
class HeldClock(private val inner: VirtualClock) : Clock {
    @Volatile private var target: Thread? = null
    private val gate = CountDownLatch(1)
    val reached = CountDownLatch(1)
    fun holdNext(t: Thread) { target = t }
    fun open() = gate.countDown()
    override fun now(): Long {
        if (Thread.currentThread() === target) { target = null; reached.countDown(); gate.await(20, TimeUnit.SECONDS) }
        return inner.now()
    }
    override suspend fun delayUntil(at: Long) = inner.delayUntil(at)
}
