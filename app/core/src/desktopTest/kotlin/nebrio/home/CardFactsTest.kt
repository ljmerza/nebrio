package nebrio.home

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import nebrio.model.accounts.Caution
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.a
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import nebrio.testing.set

/** What a card and the pages beside Home say, worded in the core. */
class CardFactsTest : Base() {
    private fun Kit.cards() = app.home.picture.value.groups.flatMap { it.cards }
    private fun Kit.card(suffix: String) = cards().firstOrNull { it.sessionId.value.endsWith(suffix) }
    private fun Kit.phone() = app.alerts.notifications.value
    private fun askId(p: Paired, ask: String) = "ask|${p.key.value}|$ask"

    // ---- a card's model, effort, last moment and way of working

    @Test fun `a card says the model, the effort, how long ago and how freely, short, null where not known, and speaks them`() {
        val k = Kit().closing()
        k.pair()
        k.eventually("cards") { k.cards().size == 7 }
        val choirbook = k.card("choirbook")!!
        assertEquals("Opus 5.5", choirbook.model)
        assertEquals("high", choirbook.effort)
        assertEquals("1 min", choirbook.lastActive)            // 12 seconds before the server's now
        assertEquals("Manual", choirbook.freedom)
        assertEquals(Caution.Ask, choirbook.freedomMark)
        val ferry = k.card("ferry")!!
        assertEquals("GPT-5.3 Codex", ferry.model); assertEquals("medium", ferry.effort); assertEquals("5 min", ferry.lastActive)
        val tariffs = k.card("tariffs")!!
        assertEquals(WordsHome.defaultEffort, tariffs.effort)
        assertEquals("3 hrs", tariffs.lastActive)
        assertEquals(Caution.PlanFirst, tariffs.freedomMark)
        assertEquals(WordsHome.caution(Caution.PlanFirst), tariffs.freedom)
        val docs = k.card("docs")!!
        assertNull("model unknown", docs.model); assertNull(docs.effort)
        assertEquals("6 hrs", docs.lastActive)
        assertEquals(Caution.AcceptEdits, docs.freedomMark)
        // Spoken: all of it, in words a screen reader says well.
        assertTrue(choirbook.spoken, choirbook.spoken.contains(", "))
        assertTrue(choirbook.spoken, choirbook.spoken.contains("Manual"))
        assertTrue(choirbook.spoken, choirbook.spoken.contains("last heard from just now"))
        assertTrue(ferry.spoken, ferry.spoken.contains("last heard from 5 minutes ago"))
        assertFalse(ferry.spoken, Regex("5 min\\b").containsMatchIn(ferry.spoken))
    }

    @Test fun `how long ago moves on with the clock, and a permission mode not known has the sign for that and no name`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook")) { snap ->
            (snap.a("sessions").items.first() as JsonObject)["caution"] = nebrio.testing.jstr("a_new_way")
        }
        k.eventually("card") { k.card("choirbook") != null }
        assertEquals("1 min", k.card("choirbook")!!.lastActive)
        assertNull(k.card("choirbook")!!.freedom)
        assertEquals(Caution.Unknown, k.card("choirbook")!!.freedomMark)
        k.advance(3 * 60_000L)
        k.eventually("three minutes on") { k.card("choirbook")!!.lastActive == "3 min" }
    }

    // ---- the state, as the session's bar has it

    @Test fun `a card's state is the one line the session's bar shows, out of reach when its computer is`() {
        val k = Kit().closing()
        val p = k.pair()
        k.eventually("cards") { k.cards().size == 7 }
        val view = k.w.view(p.key)
        for (c in k.cards()) {
            val s = view.picture!!.sessions[c.sessionId]
            assertEquals(c.sessionId.value, SessionStates.of(s, true, view.name), c.state)
        }
        assertEquals(SessionStateLine.Kind.YoursNow, k.card("choirbook")!!.state!!.kind)
        val spokes = k.card("spokes")!!.state!!
        assertEquals(SessionStateLine.Kind.Working, spokes.kind)
        assertEquals("Working", spokes.words); assertEquals("Humming", spokes.word)
        // At rest, held at its limit until it goes on by itself: waiting for something.
        assertEquals(SessionStateLine.Kind.HeldBack, k.card("reports")!!.state!!.kind)
        assertEquals(SessionStateLine.Kind.Stopped, k.card("garden")!!.state!!.kind)
        p.g.refuse(); p.live.drop()
        k.eventually("faded") { k.card("choirbook")?.faded == true }
        assertTrue(k.cards().all { it.state!!.kind == SessionStateLine.Kind.OutOfReach })
    }

    // ---- a notification offers only what may be answered from outside

    @Test fun `CS-33 a plan's or a question's notification offers nothing the rule for answers from outside refuses`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("ferry", "tariffs"))
        k.eventually("two asks") { k.phone().count { it.kind == PhoneNotification.Kind.Ask } >= 2 }
        val question = k.phone().first { it.id == askId(p, "ask-7d0") }
        val plan = k.phone().first { it.id == askId(p, "ask-8e2") }
        val view = k.w.view(p.key)
        for (n in listOf(question, plan)) {
            val ask = view.picture!!.sessions[n.sessionId]!!.asks.first { askId(p, it.id.value) == n.id }
            for (b in n.buttons) {
                val reply = k.app.alerts.reply(ask, b.press)
                assertNotNull(reply)
                assertNull("${b.label} is refused outside", nebrio.talk.OutsideAnswers.refusal(ask, reply!!, nebrio.model.asks.AnsweredVia.Notification))
            }
        }
        assertEquals(2, plan.buttons.size); assertEquals(2, question.buttons.size)
    }

    // ---- a press on the banner

    @Test fun `a press on the banner takes it away as it opens what it is about, before that screen shows`() {
        val k = Kit().closing()
        k.parts.device.onScreenFlow.value = true
        val p = k.pair(sessions = listOf("ferry"))
        k.eventually("banner") { k.app.alerts.banner.value?.notification?.kind == PhoneNotification.Kind.Ask }
        // What the banner was when the session's screen came: recorded at that very moment.
        val bannerWhenOpened = CopyOnWriteArrayList<Any?>()
        val watch = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            watch.launch { k.app.nav.now.collect { if (it is LastScreen.Screen.Session) bannerWhenOpened += (k.app.alerts.banner.value ?: "none") } }
            k.app.alerts.openBanner()
            k.eventually("the session opened") { bannerWhenOpened.isNotEmpty() }
            assertEquals(listOf<Any?>("none"), bannerWhenOpened.toList())
            assertEquals(LastScreen.Screen.Session(p.key, Kit.sid("ferry")), k.app.nav.now.value)
            assertNull(k.app.alerts.banner.value)
        } finally { watch.cancel() }
    }

    // ---- the server's page and the desktop's first page

    @Test fun `the server's page names its connection log`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.app.servers.openPage(p.key)
        k.eventually("page") { k.app.servers.picture.value.page != null }
        assertEquals(WordsServers.connectionLog, k.app.servers.picture.value.page!!.connectionLog)
    }

    @Test fun `the desktop's first page with nothing paired has its way to the settings, like the phone's`() {
        val k = Kit(desktop = true).closing()
        k.eventually("first page") { k.app.welcome.picture.value.showing is WelcomePicture.Showing.PasteBox }
        val box = k.app.welcome.picture.value.showing as WelcomePicture.Showing.PasteBox
        assertEquals(WayIn(WordsPairing.settings, WayIn.Does.Settings), box.settings)
        val phone = Kit().closing()
        phone.eventually("phone's first page") { phone.app.welcome.picture.value.showing is WelcomePicture.Showing.FirstMeeting }
        assertEquals((phone.app.welcome.picture.value.showing as WelcomePicture.Showing.FirstMeeting).settings, box.settings)
    }

    // ---- no wire word on a card

    @Test fun `a pull request's reason is worded, never shown as the wire has it`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("docs"))
        k.eventually("card") { k.card("docs") != null }
        val docs = k.card("docs")!!
        assertTrue(docs.notes.toString(), docs.notes.any { it.contains("a check failed") })
        assertFalse(docs.toString(), docs.toString().contains("failing_check"))
    }

    // ---- the frame's words

    @Test fun `Home's frame words are here, by plain names`() {
        assertEquals("Usage", WordsHomeFrame.whatIsLeft)
        assertEquals("This app", WordsHomeFrame.thisApp)
        listOf(WordsHomeFrame.orderTitle, WordsHomeFrame.markUnread).forEach { assertTrue(it.isNotBlank()) }
        SessionStateLine.Kind.entries.forEach { assertTrue(WordsHomeFrame.markState(it).isNotBlank()) }
    }
}
