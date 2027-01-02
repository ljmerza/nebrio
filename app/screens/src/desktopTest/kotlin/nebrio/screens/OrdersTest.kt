package nebrio.screens

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.launch
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.testing.Base
import nebrio.testing.Fixtures
import nebrio.testing.o
import nebrio.testing.s

/**
 * What the app does when things come in an order that is seldom: an answer that sends it round, a press at the very moment of a question.
 * Each order is made to happen, over the whole app.
 */
@OptIn(ExperimentalTestApi::class)
class OrdersTest {
    /**
     * A session's screen for a session not on the list asks where it is (`session.lookup`). An answer
     * "moved to X" is followed to X; when X is the session itself (or the moves go round), the screen follows, asks again
     * and is told the same, as fast as the server answers, for as long as the screen is open, unless it stops: three times at most.
     */
    @Test fun `a session told it moved to itself is asked after a few times, not without end`() = Kit().use { kit ->
        val p = kit.pair()
        // A session just started, not on the list yet (the made-up server's answer to session.start); the made-up server
        // answers every lookup "moved to f00dfeed-choirbook2", for that session too.
        val loop = SessionId(Fixtures.obj("session.start.answer").o("ok").s("sessionId")!!)
        runSkikoComposeUiTest(Size(1100f, 800f)) {
            setContent { Drawn(kit) }
            kit.app.home.nav.open(LastScreen.Screen.Session(p.key, loop))
            waitForIdle()
            val counts = ArrayList<Int>()
            repeat(10) { kit.advance(1_000); Thread.sleep(200); waitForIdle(); counts += p.s.requests.count { it.s("type") == "session.lookup" } }
            assertTrue(counts.last() <= 3, "asked ${counts} (after each second of the app's clock); screen ${kit.app.screen.value}")
        }
    }

    /** A session that was started by another and has finished is off the list (NEEDS-3 22.2), also when no other is at rest. */
    @Test fun `a finished session started by another is not on Home`() = Kit().use { kit ->
        val reports = "0d9e8f7a-reports"
        kit.pair(edit = { snap -> (snap.members["sessions"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }.first { it.s("id") == reports }
            .members["startedBy"] = nebrio.testing.jobj("kind" to nebrio.testing.jstr("session"), "sessionId" to nebrio.testing.jstr("77aa01c4-spokes")) })
        fun cards() = kit.app.home.home.picture.value.groups.flatMap { it.cards }
        nebrio.testing.eventually("read") { cards().any { it.sessionId.value == "77aa01c4-spokes" } }
        assertTrue(cards().none { it.sessionId.value == reports }, cards().map { it.sessionId.value }.toString())
    }

    /**
     * A yes given at the very moment the server's question is there is sent. Here it is given at that moment every time, by a
     * listener on the question itself that runs where the question is set (reached by reflection: it is the core's own).
     */
    private fun clearsSentWhenTheYesComes(atOnce: Boolean): Int = Kit().use { kit ->
        val p = kit.pair()
        p.s.policy = { r -> if (r.s("type") == "session.clear" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty())
            nebrio.testing.FakeServer.Policy.Refuse(Fixtures.obj("session.restart.answer~other-account-needs-confirmation").o("refused")) else nebrio.testing.FakeServer.Policy.Answer }
        val sc = kit.app.session(p.key, Kit.sid("reports")); val c = sc.changes
        fun sent() = p.s.requests.count { it.s("type") == "session.clear" }
        val yes = java.util.concurrent.atomic.AtomicInteger()
        @Suppress("UNCHECKED_CAST")
        val asks = nebrio.talk.ChangePart::class.java.getDeclaredField("confirmFlow").also { it.isAccessible = true }.get(c) as kotlinx.coroutines.flow.StateFlow<Any?>
        val listener = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined).launch { asks.collect { if (atOnce && it != null) { yes.incrementAndGet(); c.confirm() } } }
        try {
            c.clear()
            if (!atOnce) {
                nebrio.testing.eventually("asked, and the press at rest") { sc.picture.value.changes.let { it.confirmation != null && it.presses[nebrio.talk.ChangePart.Change.Clear] !is nebrio.talk.Press.OnItsWay } }
                yes.incrementAndGet(); c.confirm()
            }
            nebrio.testing.eventually("the yes given") { yes.get() == 1 }
            runCatching { nebrio.testing.eventually("sent again", 5) { sent() == 2 } }
            sent()
        } finally { listener.cancel() }
    }

    @Test fun `a yes given the moment the server asks is sent`() = assertEquals(2, clearsSentWhenTheYesComes(atOnce = true))

    @Test fun `a yes given a moment after the server asked is sent`() = assertEquals(2, clearsSentWhenTheYesComes(atOnce = false))

    /**
     * Whether a session not on the list was asked about already is looked at under the screen's lock: who waited for it while the
     * answer came doesn't ask once more. Here somebody waits there every time (the test holds the lock and brings the answer).
     */
    @Test fun `a session already looked up isn't asked about again by one who waited meanwhile`() = Kit().use { kit ->
        val p = kit.pair(); val sc = kit.app.session(p.key, Kit.sid("reports"))
        nebrio.testing.eventually("shown") { sc.picture.value.changes.clear.can }
        @Suppress("UNCHECKED_CAST")
        fun <T> flow(name: String) = nebrio.talk.ViewedSession::class.java.getDeclaredField(name).also { it.isAccessible = true }.get(sc) as kotlinx.coroutines.flow.MutableStateFlow<T>
        lateinit var waits: Thread
        synchronized(sc) {
            flow<SessionId>("idFlow").value = SessionId("a-1")
            waits = kotlin.concurrent.thread { sc.openFiles() }   // reads what there is, and does nothing for a session it doesn't know
            nebrio.testing.eventually("waits for the lock") { waits.state == Thread.State.BLOCKED }
            flow<Any?>("lookupFlow").value = nebrio.model.sessions.Lookup.Gone
            // As whoever asked leaves it: which connection the answer is of. Without it, news of that connection still on its way would throw the answer away.
            nebrio.talk.ViewedSession::class.java.getDeclaredField("askedOn").also { it.isAccessible = true }.set(sc, kit.app.connections.views.value.first().reachability)
        }
        waits.join(5_000)
        // The news of a new picture on that same connection, which can come this late, is no reason either.
        nebrio.talk.ViewedSession::class.java.declaredMethods.first { it.name.startsWith("news") }.also { it.isAccessible = true }.invoke(sc, nebrio.connection.News.Replaced(kit.app.connections.views.value.first().picture!!))
        nebrio.testing.never("asked though the answer was there", 1_000) { p.s.requests.any { it.s("type") == "session.lookup" } }
    }

    /**
     * A message sent sets the box's press to rest once it is written, but not a later press that was refused meanwhile: its reason
     * stays. Here the next press comes in that gap every time (the note in the log stands right before it); given later, its reason stays.
     */
    private fun whyTheNextPressWasRefused(atOnce: Boolean): nebrio.talk.Press = Kit().use { kit ->
        val p = kit.pair(); val sc = kit.app.session(p.key, Kit.sid("reports"))
        nebrio.testing.eventually("shown") { sc.picture.value.changes.clear.can }
        val sent = java.util.concurrent.atomic.AtomicInteger()
        if (atOnce) nebrio.talk.Talk::class.java.getDeclaredField("log").also { it.isAccessible = true }.set(kit.app.talk,
            nebrio.talk.TalkLog { kind, _ -> if (kind == "box.send" && sent.incrementAndGet() == 1) sc.box.send() })
        sc.box.type("Sort the photos"); sc.box.send()
        nebrio.testing.eventually("sent") { p.s.requests.any { it.s("type") == "message.send" } }
        if (!atOnce) { nebrio.testing.eventually("completed") { sc.picture.value.box.let { it.text.isEmpty() && it.sendPress == nebrio.talk.Press.Idle } }; Thread.sleep(300); sc.box.send() }
        nebrio.testing.eventually("pressed again") { !atOnce || sent.get() == 1 }
        Thread.sleep(500)
        sc.picture.value.box.sendPress
    }

    @Test fun `why a press was refused stays though the message before it is only now written`() =
        assertTrue(whyTheNextPressWasRefused(atOnce = true) is nebrio.talk.Press.Failed)

    @Test fun `why a press was refused stays when it comes after the message before it`() =
        assertTrue(whyTheNextPressWasRefused(atOnce = false) is nebrio.talk.Press.Failed)

    /** Read from the source: the order itself is a matter of threads, and which one is first can't be chosen from here. */
    @Test fun `a session's screen has all that its listeners use before they begin`() {
        val lines = listOf(java.io.File("../core"), java.io.File("core")).first { it.isDirectory }.resolve("src/commonMain/kotlin/nebrio/talk/SessionScreen.kt").readLines()
        val begins = lines.indexOfFirst { it == "    init {" }
        val ends = lines.indexOfFirst { it.startsWith("}") }
        assertTrue(begins in 1 until ends)
        val late = lines.subList(begins, ends).filter { Regex("^    (@Volatile )?(private |internal )*va[lr] \\w+[^=(]*= ").containsMatchIn(it) }
        assertTrue(late.isEmpty(), "made only after the listeners began: " + late.joinToString { it.trim() })
    }
}

/**
 * A certificate renewed though the app connected once more on the way to the renewal's date: it finds its line silent while the
 * clock moves on, and that connection is rightly not renewed. The next one is.
 */
class RenewalOrderTest : Base() {
    /** A day's certificate, and the app connected again early in that day: before the renewal's date, rightly not renewed. */
    private fun connectedAgainOnTheWay(t: Setup): Pair<Int, Long> {
        t.s.certificateDays = 31; t.s.renewDaysBefore = 30
        t.live.close(4220); t.reconnected(1)
        val issued = t.s.certificatesIssued.get(); val renewFrom = t.view.record.certificate!!.renewFrom
        val until = System.nanoTime() + 15_000_000_000
        while (t.s.lives.size < 3) { check(System.nanoTime() < until) { t.dump() }; t.w.clock.advanceBy(120_000); Thread.sleep(200) }   // past the silence allowed, at once
        t.reconnected(2)
        assertTrue(t.w.clock.now() < renewFrom, "still before the renewal's date")
        t.w.clock.advanceTo(renewFrom + 1)
        return issued to renewFrom
    }

    @Test fun `the app itself renews in that order too, once, on the next connection`() {
        val t = Setup(); val (issued, renewFrom) = connectedAgainOnTheWay(t)
        t.eventually("renewed") { t.view.record.certificate!!.renewFrom > renewFrom && t.view.live }
        assertEquals(issued + 1, t.s.certificatesIssued.get())
    }
}
