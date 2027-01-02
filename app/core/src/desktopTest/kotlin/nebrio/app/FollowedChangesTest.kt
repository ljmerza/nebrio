package nebrio.app

import kotlinx.coroutines.runBlocking
import nebrio.connection.ChangesCopy
import nebrio.connection.ChangesHub
import nebrio.manage.testing.Bed
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.AskReply
import nebrio.model.changes.ChangesTarget
import nebrio.model.common.*
import nebrio.model.connection.Feature
import nebrio.model.wire.*
import nebrio.sending.RequestIds
import nebrio.sending.Sent
import nebrio.testing.*
import nebrio.testing.say.*
import nebrio.sending.Announced
import org.junit.Test

/** What isn't announced isn't asked, the new events, follows of changes, a notification's reply kept. */
class FollowedChangesTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val Bed.server get() = app.connections.server(key)!!
    private val Bed.changes get() = server.changes
    private val target = ChangesTarget.Session(choirbook)
    private fun folder(n: Int) = ChangesTarget.Folder("/home/priya/code/p$n")

    private fun Bed.answersFollows() = answer("changes.follow") { req -> ok("changes.follow.answer").also { it["target"] = req.members["target"] } }

    // ---- the gate

    @Test fun `nothing a server didn't announce leaves this app, whoever sends it`() = runBlocking {
        val b = Bed(edit = { it.o("server")["features"] = jarr() }).closing()
        val all = Fixtures.dir.listFiles()!!.filter { Regex("""\.request(~.*)?\.json$""").containsMatchIn(it.name) }
            .mapNotNull { (Interpreter.readRequest(it.readText()) as? Decoded.Ok)?.value }.filter { Announced.needsAll(it).isNotEmpty() } +
            listOf(ChangeSetting(RequestIds.next(), "isolated_internet", true), ChangeSetting(RequestIds.next(), "agents_no_internet", false))
        val before = b.s.requests.size
        for (r in all) {
            val o = assertIs<Outcome.Refused>(assertIs<Sent.Answered<*>>(b.server.trySend(r)).outcome, r.type)
            assertEquals(Refusal.Cause.ServerTooOld, o.refusal.cause)
        }
        assertEquals(setOf("agent.update.check", "agent.update.own", "agent.update.switch", "isolated_choices.change", "sealed.kept.read", "sealed.kept.discard", "sealed.more_time", "sealed.work.proposal", "sealed.work.push",
            "session.start", "schedule.put", "settings.change", "menu.choose", "isolated_note.set").filter { t -> all.none { it.type == t } }, emptyList<String>())
        // What every server takes still goes.
        b.server.trySend(AnswerAsk(RequestIds.next(), choirbook, AskId("a"), "d", AskReply.Refuse(null), AnsweredVia.Notification))
        assertEquals(listOf("ask.answer"), b.s.requests.drop(before).map { it.s("type") })
    }

    @Test fun `a server that stops announcing is asked no more from that moment`() = runBlocking {
        val b = bed()
        assertIs<Outcome.Succeeded<*>>(assertIs<Sent.Answered<*>>(b.server.trySend(nebrio.model.wire.ReadKeptRoom(RequestIds.next()))).outcome)
        val less = b.s.snapshot("d").o("server").also { sv -> sv.a("features").items.removeIf { it.text() == "\"isolated_kept\"" } }
        b.s.change(jobj("type" to jstr("server_changed"), "server" to less))
        b.until("announced no more") { Feature.IsolatedKept !in b.server.view.value.picture!!.facts.features }
        assertIs<Outcome.Refused>(assertIs<Sent.Answered<*>>(b.server.trySend(nebrio.model.wire.ReadKeptRoom(RequestIds.next()))).outcome)
        assertEquals(1, b.requestsOf("sealed.kept.read").size)
    }

    // ---- the picture

    @Test fun `schedules, the sealed status and an MCP server's sign-in are in the picture, kept over a restart`() {
        val b = bed()
        val p = { b.server.view.value.picture!! }
        assertEquals(2, p().schedules!!.size)
        assertNull(p().toolServerSignIn)
        b.live.event("schedules_changed"); b.live.event("sealed_status_changed"); b.live.event("toolserver_signin_changed")
        b.until("signing in") { p().toolServerSignIn != null }
        assertEquals("building", p().sealedStatus!!.images.first().image.state.wire)
        val now = p().schedules!!.map { it.id }
        // Started again with its computer away: what is shown is what was kept.
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !b.server.view.value.live }
        b.restart(connected = false)
        b.until("kept") { b.server.view.value.picture != null }
        assertEquals(now, p().schedules!!.map { it.id })
        assertEquals("building", p().sealedStatus!!.images.first().image.state.wire)
    }

    @Test fun `what a server doesn't tell of is not known in the picture, never none`() {
        val b = Bed().closing()
        val p = b.server.view.value.picture!!
        assertNull(p.schedules); assertNull(p.sealedStatus); assertNull(p.toolServerSignIn)
        assertNull(p.settings.sealed); assertNull(p.settings.isolatedNote); assertNull(p.facts.timeZone)
    }

    // ---- follows

    @Test fun `changes are followed, each new view replaces the last, and a new connection follows again`() {
        val b = bed(); b.answersFollows()
        val f = b.changes.follow(target)
        b.until("read") { f.value.state == ChangesCopy.State.Ready && f.value.live }
        b.live.event(b.fx("changes_changed") { it["target"] = jobj("kind" to jstr("session"), "sessionId" to jstr(choirbook.value)); it.o("view")["readAt"] = jnum(5); it.o("view")["places"] = jarr() })
        b.until("the new view") { f.value.view!!.places.isEmpty() }
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !f.value.live }
        assertNotNull(f.value.view)      // still readable, marked not live
        b.s.gates.forEach { it.reopen() }
        b.w.until("followed again", 600_000) { f.value.live && f.value.view!!.places.isNotEmpty() }
        assertEquals(2, b.requestsOf("changes.follow").size)
    }

    @Test fun `at most four are followed, the one opened longest ago rests, and comes back when asked`() {
        val b = bed(); b.answersFollows()
        val f = (1..5).map { b.changes.follow(folder(it)).also { f -> b.until("read $it") { f.value.state == ChangesCopy.State.Ready } } }
        b.until("the first rests") { f[0].value.state == ChangesCopy.State.Resting && !f[0].value.live }
        // The first was let go of before the fifth was asked for: the server never held five.
        val kinds = b.s.requests.map { it.s("type") }.filter { it!!.startsWith("changes.") }
        assertEquals(List(4) { "changes.follow" } + listOf("changes.unfollow", "changes.follow"), kinds)
        b.changes.tryAgain(folder(1))
        b.until("back") { f[0].value.live }
        assertEquals(ChangesHub.MaxFollowed, f.count { it.value.live })
        assertEquals(ChangesCopy.State.Resting, f[1].value.state)
    }

    @Test fun `a page closed and opened again at once ends followed, never let go of`() {
        val b = bed(); b.answersFollows()
        val f = b.changes.follow(target); b.until("read") { f.value.live }
        val hold = b.s.holdBack { it.s("type") == "changes.unfollow" }
        b.changes.unfollow(target)
        b.until("letting go is on its way") { b.requestsOf("changes.unfollow").size == 1 }
        b.changes.follow(target)
        never("asked again before letting go was answered") { b.requestsOf("changes.follow").size > 1 }
        hold.let()
        b.until("followed") { f.value.live && b.requestsOf("changes.follow").size == 2 }
        assertEquals("changes.follow", b.s.requests.last { it.s("type")!!.startsWith("changes.") }.s("type"))
    }

    @Test fun `a view older than the answer that overtook it never takes its place`() {
        val b = bed(); b.answersFollows()
        val hold = b.s.holdBack { it.s("type") == "changes.follow" }
        val f = b.changes.follow(target)
        b.until("asked") { b.requestsOf("changes.follow").size == 1 }
        fun came(at: Long) = b.live.event(b.fx("changes_changed") { it["target"] = jobj("kind" to jstr("session"), "sessionId" to jstr(choirbook.value)); it.o("view")["readAt"] = jnum(at); it.o("view")["places"] = jarr() })
        came(1)
        hold.let()
        b.until("read") { f.value.live }
        assertTrue(f.value.view!!.places.isNotEmpty())
    }

    @Test fun `a refusal is said, and asked again only when the person does`() {
        val b = bed(); b.refuse("changes.follow") { if (b.requestsOf("changes.follow").size == 1) b.refused("changes.follow.answer~gone") else null }; b.answersFollows()
        val f = b.changes.follow(target)
        b.until("refused") { f.value.state == ChangesCopy.State.CouldNot }
        assertEquals(Refusal.Cause.Gone, f.value.refusal!!.cause)
        never("asked by itself") { b.requestsOf("changes.follow").size > 1 }
        b.changes.tryAgain(target)
        b.until("read") { f.value.live }
    }

    // ---- a notification's reply (NS-13)

    @Test fun `NS-13 a reply refused as moved on is in the session's box, its words whole, and never sent again`() = runBlocking {
        val b = bed()
        b.refuse("message.send") { b.refused("message.send.answer~moved-on") }
        b.server.outbox.reply(choirbook, "Continue", 77)
        b.until("given back") { b.server.outbox.returned.value.isNotEmpty() }
        val m = b.requestsOf("message.send").single()
        assertEquals("notification", m.s("via")); assertEquals(77L, m.o("ifStill").n("lastReadableAt"))
        val r = b.server.outbox.returned.value.single()
        assertEquals("Continue", r.text); assertTrue(r.says!!.contains("said more since"))
        assertTrue(b.server.outbox.messages.value.isEmpty())
        val screen = b.app.session(b.key, choirbook)
        b.until("the box offers it") { screen.picture.value.box.returned.any { it.text == "Continue" } }
    }

    @Test fun `NS-13 a reply that can't leave within a minute goes to the box, also when the app was ended meanwhile`() = runBlocking {
        val b = bed()
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !b.server.view.value.live }
        b.server.outbox.reply(choirbook, "Not lost", 5)
        assertTrue(b.server.outbox.returned.value.isEmpty())
        b.restart(connected = false)
        assertEquals("Not lost", b.server.outbox.messages.value.single().text)
        b.w.clock.advanceBy(nebrio.sending.Outbox.ReplyWaitMillis + 1)
        b.until("given back") { b.server.outbox.returned.value.singleOrNull()?.text == "Not lost" }
        b.s.gates.forEach { it.reopen() }
        b.w.until("connected", 600_000) { b.server.view.value.live }
        never("sent late") { b.requestsOf("message.send").isNotEmpty() }
    }

    @Test fun `NS-13 a reply whose answer was lost is repeated as it was, not twice and not given back too`() = runBlocking {
        val b = bed()
        b.answer("message.send") { b.ok("message.send.answer").also { it["delivered"] = jstr("typed") } }
        val hold = b.s.holdBack { it.s("type") == "message.send" }
        b.server.outbox.reply(choirbook, "Once", 5)
        b.until("it left") { b.requestsOf("message.send").size == 1 }
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !b.server.view.value.live }
        b.w.clock.advanceBy(nebrio.sending.Outbox.ReplyWaitMillis + 1)
        never("given back though it may be there") { b.server.outbox.returned.value.isNotEmpty() }
        b.s.gates.forEach { it.reopen() }
        hold.let()
        b.w.until("answered", 600_000) { b.server.outbox.messages.value.isEmpty() }
        assertEquals(1, b.requestsOf("message.send").map { it.s("requestId") }.toSet().size)
        assertTrue(b.server.outbox.returned.value.isEmpty())
    }

    @Test fun `NS-13 a reply that left and never arrived is looked for after a week, given back, and not sent so late`() = runBlocking {
        val b = bed()
        b.answer("chat.page") { b.ok("chat.page.answer") }   // the conversation, without the reply in it
        b.s.holdBack { it.s("type") == "message.send" }       // it left; its server never took it in
        b.server.outbox.reply(choirbook, "Too late", 5)
        b.until("it left") { b.requestsOf("message.send").size == 1 }
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop()
        b.until("away") { !b.server.view.value.live }
        b.w.clock.advanceBy(nebrio.sending.RequestPolicies.RepeatWindowMillis + 1)
        assertTrue(b.server.outbox.returned.value.isEmpty(), "not known yet: it may be there")
        b.s.gates.forEach { it.reopen() }
        b.w.until("given back", 600_000) { b.server.outbox.returned.value.singleOrNull()?.text == "Too late" }
        assertTrue(b.server.outbox.messages.value.isEmpty())
        never("sent again") { b.requestsOf("message.send").size > 1 }
    }
}
