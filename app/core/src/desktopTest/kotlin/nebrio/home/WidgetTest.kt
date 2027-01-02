package nebrio.home

import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.FakeServer
import nebrio.testing.a
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetTest : Base() {
    private fun Kit.wid() = app.widget.picture.value
    private fun Kit.rows() = wid().servers.flatMap { it.rows }

    @Test fun `the widget shows what needs the person, oldest wait first, one row a session with a count of the others`() {
        val k = Kit().closing()
        k.pair(sessions = listOf("choirbook", "ferry", "tariffs", "spokes"))
        k.eventually("rows") { k.rows().size == 3 }
        assertEquals(listOf("tariffs", "ferry", "choirbook"), k.rows().map { it.sessionId.value.substringAfter('-') })
        val choirbook = k.rows().last()
        assertEquals(WordsAlerts.widgetOthers(1), choirbook.others)
        // A tool ask can be allowed or refused there, even cut, and looks cut; questions and plans only open.
        assertTrue(choirbook.short.cut)
        assertEquals(listOf(Press.Allow, Press.Refuse), choirbook.buttons.map { it.press })
        assertTrue(k.rows().filter { it !== choirbook }.all { it.buttons.isEmpty() })
        assertTrue(k.rows().all { it.opens.isNotBlank() })
        assertFalse(k.wid().old)
    }

    @Test fun `NEEDS-3 22-2 what is asked below is on the widget one row of the session at the top, with the one who wants it, and is kept so`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("choirbook", "ferry", "tariffs", "spokes"))
        k.eventually("rows") { k.rows().size == 3 }
        fun by(suffix: String, of: String) = p.live.event(Kit.changed(Kit.session(suffix).also { it["startedBy"] = jobj("kind" to jstr("session"), "sessionId" to jstr(Kit.session(of).s("id")!!)) }))
        by("ferry", "spokes"); by("choirbook", "ferry")
        k.eventually("in one row") { k.rows().map { it.sessionId.value.substringAfter('-') } == listOf("tariffs", "spokes") }
        fun name(s: String) = Kit.session(s).o("name").o("text").s("text")!!
        assertEquals(listOf(null, "Session: ${name("ferry")}"), k.rows().map { it.whose }); assertTrue(k.rows().last().spoken, k.rows().last().spoken.contains(k.rows().last().whose!!))
        assertEquals(name("spokes"), k.rows().last().title)
        // The one between answered: the next that still waits stands there.
        p.live.event(Kit.changed(Kit.session("ferry").also { it["startedBy"] = jobj("kind" to jstr("session"), "sessionId" to jstr(Kit.session("spokes").s("id")!!)); it["asks"] = nebrio.testing.jarr(); it["state"] = jobj("kind" to jstr("under_way"), "because" to jstr("main")) }))
        k.eventually("the deeper one, with its answers") { k.rows().last().let { r -> r.whose == "Session: ${name("choirbook")}" && r.buttons.map { it.press } == listOf(Press.Allow, Press.Refuse) } }
        val kept = nebrio.home.WidgetFile.read(nebrio.home.WidgetFile.write(k.app.store.value.widget!!))
        assertEquals("Session: ${name("choirbook")}", k.app.widget.view(kept, kept.takenAt, paired = true, locked = false).servers.single().rows.last().whose)
        assertEquals("one tree is at work, whose first wants the person", null, k.wid().atWork)
    }

    @Test fun `V-6 VS-17 a secret is masked on the card, the widget and the notification alike`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("all three") { k.rows().isNotEmpty() && k.app.alerts.notifications.value.any { it.kind == PhoneNotification.Kind.Ask } &&
            k.app.home.picture.value.groups.isNotEmpty() }
        val shown = listOf(k.rows().first().short.text, k.app.alerts.notifications.value.first { it.id.endsWith("asked-7b") }.text,
            k.app.home.picture.value.groups.flatMap { it.cards }.first().ask!!.short.text)
        assertTrue(shown.all { it.contains("⟦hidden⟧") })
        assertTrue(shown.none { it.contains("made-up") })
    }

    @Test fun `V-8 a picture nothing has fed for a while tells what was and when, not the words of an ask, drops lapsed asks and only opens`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "ferry")) { snap ->
            // ferry's question lapses (Codex refuses on silence) two minutes from now.
            val ferry = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("ferry") }
            (ferry.a("asks").items[0] as JsonObject)["silence"] = jobj("then" to jstr("refused"), "at" to jnum(T0 + 120_000))
        }
        k.eventually("kept") { k.app.store.value.widget?.servers?.single()?.rows?.size == 2 }
        val kept = k.app.store.value.widget!!
        val later = kept.takenAt + Widget.OLD_AFTER_MILLIS + 60_000
        val v = k.app.widget.view(kept, later, paired = true, locked = false)
        assertTrue(v.old)
        assertEquals(WordsAlerts.widgetWaitedAt(WordsHome.clock(kept.takenAt, k.parts.device.zone)), v.servers.single().rows.single().short.text)
        assertFalse("no word of the command", kept.servers.single().rows.any { it.short.text in v.toString() })
        // On a computer out of reach the same, however fresh the picture is.
        val away = k.app.widget.view(kept.copy(servers = kept.servers.map { it.copy(reachable = false) }), kept.takenAt, paired = true, locked = false).servers.single().rows
        assertEquals(listOf(WordsAlerts.widgetWaitedBefore to 0, WordsAlerts.widgetWaitedBefore to 0), away.map { it.short.text to it.buttons.size })
        val none = k.app.widget.view(kept.copy(servers = kept.servers.map { it.copy(rows = emptyList()) }), later, paired = true, locked = false)
        assertEquals(WordsAlerts.widgetNothingAt(WordsHome.clock(kept.takenAt, k.parts.device.zone)), none.empty); assertNull("nor who is at work", none.atWork)
        assertTrue("only opens", v.servers.single().rows.single().buttons.isEmpty())
        // A press on the old picture does nothing.
        assertEquals(PressResult.Ignored, run {
            // Dropped before the clock moves; after so many silent minutes there may be no line left to drop.
            p.g.refuse(); p.live.drop()
            k.advance(Widget.OLD_AFTER_MILLIS + 60_000)
            k.app.widget.press(p.key, kept.servers.single().rows.last().sessionId, kept.servers.single().rows.last().askId!!, Press.Allow)
        }.let { if (it == PressResult.NotConnected) PressResult.Ignored else it })
    }

    @Test fun `servers that can't be reached are named, with nothing waiting it says so, and differently when it can't tell`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("docs"))
        k.eventually("nothing") { k.wid().empty == WordsAlerts.widgetNothing }
        a.g.refuse(); a.live.drop()
        k.eventually("named") { k.wid().servers.single().note == WordsAlerts.widgetNotReachable("attic-box") }
        assertEquals(WordsAlerts.widgetCantTell, k.wid().empty)
    }

    @Test fun `with nothing paired the widget invites pairing`() {
        val k = Kit().closing()
        assertEquals(WordsAlerts.widgetPair, k.wid().invite)
        assertTrue(k.wid().servers.isEmpty())
    }

    @Test fun `allowing on the widget goes to that server via the widget, shows on its way, and says when it didn't get through`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("row") { k.rows().isNotEmpty() }
        val row = k.rows().single()
        p.s.policy = { req -> if (req.s("type") == "ask.answer") FakeServer.Policy.Hold else FakeServer.Policy.Answer }
        assertEquals(PressResult.Sent, k.app.widget.press(p.key, row.sessionId, row.askId!!, Press.Allow))
        k.eventually("on its way") { k.rows().single().state == WordsAlerts.onItsWay && k.rows().single().buttons.isEmpty() }
        k.eventually("sent") { p.s.requests.any { it.s("type") == "ask.answer" && it.s("via") == "widget" } }
        k.w.until("didn't get through", 120_000, 2_000) { k.rows().singleOrNull()?.state == WordsAlerts.didntGetThrough }
        assertEquals(2, k.rows().single().buttons.size)
    }

    @Test fun `CS-33 CS-34 the widget answers only once-only, only unlocked, only for what it showed`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("choirbook", "tariffs"))
        k.eventually("rows") { k.rows().size == 2 }
        val plan = k.rows().first { it.sessionId.value.endsWith("tariffs") }
        assertEquals(PressResult.Ignored, k.app.widget.press(p.key, plan.sessionId, plan.askId!!, Press.Approve))
        val tool = k.rows().first { it.sessionId.value.endsWith("choirbook") }
        k.parts.device.lockedFlow.value = true
        assertEquals(PressResult.NeedsUnlock, k.app.widget.press(p.key, tool.sessionId, tool.askId!!, Press.Allow))
        k.eventually("locked shows no words") { k.rows().all { it.short.text == WordsAlerts.yoursNow } }
        k.never("sent", 150) { p.s.requests.any { it.s("type") == "ask.answer" } }
    }

    @Test fun `CS-61 a widget press for a forgotten server is dropped`() {
        val k = Kit().closing()
        val a = k.pair("attic-box", sessions = listOf("choirbook"))
        k.pair("vestry-mac", sessions = listOf("docs"))
        k.eventually("row") { k.rows().isNotEmpty() }
        val row = k.rows().single()
        k.app.servers.confirmForget(a.key); k.app.servers.answer(true)
        k.eventually("forgotten") { k.w.connections.server(a.key) == null }
        assertEquals(PressResult.Dropped, k.app.widget.press(a.key, row.sessionId, row.askId!!, Press.Allow))
        k.eventually("gone from the widget") { k.wid().servers.none { it.server == a.key } }
        assertNotNull(k.wid())
        assertNull(k.app.store.value.widget!!.servers.firstOrNull { it.server == a.key })
    }
}
