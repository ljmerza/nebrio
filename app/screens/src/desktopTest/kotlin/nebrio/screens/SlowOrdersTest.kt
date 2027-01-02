package nebrio.screens

import java.util.concurrent.LinkedBlockingQueue
import kotlin.concurrent.thread
import kotlin.coroutines.CoroutineContext
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineDispatcher
import nebrio.home.Press
import nebrio.home.PressResult
import nebrio.model.common.SessionId
import nebrio.model.device.Arrival
import nebrio.model.device.LastScreen
import nebrio.testing.eventually
import nebrio.testing.never
import nebrio.testing.s

/**
 * What a slow computer does: something is asked before the app has come so far. Each order is made to happen every time.
 */
class SlowOrdersTest {
    // ---- OwnChoicesTest "kept prompts …"

    /** A kept prompt sent while "half typed" stands in the box, the session's picture not drawn again meanwhile; what the box then showed. */
    private fun sentBeforeTheRedraw(kit: Kit, after: (nebrio.talk.ViewedSession) -> Unit = {}): String {
        val p = kit.pair()
        val sc = kit.app.session(p.key, Kit.sid("choirbook"))
        sc.box.type("List every song in the book without a second verse."); sc.box.savePrompt("Verses"); sc.box.type("")
        eventually("a kept one") { sc.picture.value.box.prompts.isNotEmpty() && sc.picture.value.box.promptSend.can }
        val prompt = sc.picture.value.box.prompts.first()
        // The picture is made under the screen's own monitor: held, a redraw is only late, as a busy computer makes it.
        val shown = synchronized(sc) {
            sc.box.type("half typed")
            sc.box.sendPrompt(prompt.id)
            eventually("sent") { p.s.requests.any { it.s("type") == "message.send" && it.s("text") == prompt.text } }
            sc.picture.value.box.text
        }
        after(sc)
        return shown
    }

    @Test fun `3 the app keeps what was typed in that order too`() = Kit().use { kit ->
        sentBeforeTheRedraw(kit) { sc ->
            eventually("the words are in the box") { sc.picture.value.box.text == "half typed" }
            never("the words went") { sc.picture.value.box.text != "half typed" }
        }
        Unit
    }

    // ---- WidgetTest "V-36 a picture nothing has fed for a while …"

    /** Three minutes pass and the way to the server closes before the app, its line silent, has connected again. */
    private fun closedBeforeConnectedAgain(kit: Kit): Pair<Paired, nebrio.model.device.WidgetPicture.WidgetRow> {
        val p = kit.pair(sessions = listOf("choirbook", "ferry"))
        eventually("kept") { kit.app.home.store.value.widget?.servers?.single()?.rows?.any { it.askId != null } == true }
        val row = kit.app.home.store.value.widget!!.servers.single().rows.first { it.askId != null }
        p.g.refuse()
        kit.advance(3 * 60_000)
        eventually("its line given up") { p.s.openLives().isEmpty() }
        return p to row
    }

    @Test fun `4 a press on the old picture does nothing in that order too`() = Kit().use { kit ->
        val (p, row) = closedBeforeConnectedAgain(kit)
        val done = kit.app.home.widget.press(p.key, row.sessionId, row.askId!!, Press.Allow)
        assertTrue(done == PressResult.Ignored || done == PressResult.NotConnected, "$done")
        never("an answer sent") { p.s.requests.any { it.s("type") == "ask.answer" } }
    }

    // ---- ArrivalsTest "V-19 a notification for a session that moved on …"

    /** Home's minds on one thread, first come first done, held back when a test says so. */
    private class Held : CoroutineDispatcher(), AutoCloseable {
        private val waiting = LinkedBlockingQueue<Runnable>()
        private val gate = java.util.concurrent.Semaphore(1)
        private val worker = thread(isDaemon = true) {
            try { while (true) { val r = waiting.take(); gate.acquire(); try { r.run() } finally { gate.release() } } } catch (_: InterruptedException) { }
        }
        override fun dispatch(context: CoroutineContext, block: Runnable) { waiting += block }
        fun hold() = gate.acquire()
        fun release() = gate.release()
        override fun close() { worker.interrupt(); worker.join() }
    }

    /** The notification pressed when the connection knows ferry is gone and Home, busy, doesn't yet. */
    private fun pressedBeforeHomeKnew(block: (Kit, Paired, SessionId) -> Unit) = Held().use { home -> Kit(home = home).use { kit ->
        kit.w.parts.device.onScreenFlow.value = false   // a notification is posted only while the app isn't in front
        val p = kit.pair(sessions = listOf("ferry", "choirbook"))
        eventually("posted") { kit.app.home.alerts.notifications.value.any { it.id.endsWith("ask-7d0") } }
        val opens = kit.app.home.alerts.notifications.value.first { it.id.endsWith("ask-7d0") }.opens
        val ferry = Kit.sid("ferry")
        p.s.snapshotEdit = { Kit.keep(it, listOf("choirbook")) }
        home.hold()
        try {
            p.resnap()
            eventually("ferry gone from the connection's picture") { kit.app.connections.view(p.key)?.value?.picture?.sessions?.containsKey(ferry) == false }
            assertTrue(kit.app.home.inputs.value.view(p.key)!!.picture!!.sessions.containsKey(ferry), "Home doesn't know yet")
            kit.app.home.arrivals.arrive(opens)
        } finally { home.release() }
        block(kit, p, ferry)
    } }

    @Test fun `5 the core's question in the order that breaks it`() = pressedBeforeHomeKnew { kit, _, _ ->
        eventually("finding the session") { kit.app.home.arrivals.picture.value?.stage == Arrival.Stage.WaitingForSession }
    }

    @Test fun `5 the person comes to the new conversation in that order too`() = pressedBeforeHomeKnew { kit, p, ferry ->
        val moved = SessionId("f00dfeed-choirbook2")
        // The core waits ten seconds of the app's clock for the session, then asks where it is and goes there.
        kit.w.until("at the session, or on to the new one", 15_000, 1_000) { kit.app.home.nav.now.value is LastScreen.Screen.Session }
        if (kit.app.home.nav.now.value == LastScreen.Screen.Session(p.key, ferry)) kit.app.session(p.key, ferry)
        eventually("in the new one") { kit.app.home.nav.now.value == LastScreen.Screen.Session(p.key, moved) }
    }
}
