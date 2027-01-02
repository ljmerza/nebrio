package nebrio.model

import nebrio.model.changes.ChangePlace
import nebrio.model.changes.DiffView
import nebrio.model.common.*
import nebrio.model.common.Outcome
import nebrio.model.device.PasteQuestion
import nebrio.model.schedules.ScheduleState
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.sealed.*
import nebrio.model.sealed.SealedLook
import nebrio.model.sealed.StartedBy
import nebrio.model.setup.SetupChange
import nebrio.model.setup.ToolServerForm
import nebrio.model.speech.*
import nebrio.model.wire.*
import nebrio.sending.RequestIds
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.say.*
import nebrio.testing.set
import nebrio.testing.text
import org.junit.Test

/** What the app makes of kinds and words it doesn't know, of what it isn't told, and of what must never be printed. */
class KindsTest {
    private fun <T> ok(what: String, d: Decoded<T>): Decoded.Ok<T> = d as? Decoded.Ok<T> ?: throw AssertionError("$what: $d")
    private fun request(name: String): Request<*> = ok(name, Interpreter.readRequest(Fixtures.text(name))).value
    private fun event(name: String): ServerEvent = ok(name, Interpreter.readEvent(Fixtures.text(name))).value
    private fun answer(name: String): Any? = request(name.substringBefore(".answer") + ".request").let { r ->
        ok(name, Interpreter.readAnswer(Fixtures.obj(name).also { it["requestId"] = jstr(r.requestId.value) }.text(), r)).value.ok
    }

    // ---- kinds and words nobody knows

    @Test fun `a field or a kind nobody knows never spoils what is beside it`() {
        val s = assertIs<SchedulesChanged>(event("schedules_changed~unknown-words")).schedules.first()
        assertEquals("rehearsal", assertIs<ScheduleWhat.Unrecognised>(s.what).kind)
        assertEquals("apple_harvest", assertIs<ScheduleWhen.Unrecognised>(s.`when`).kind)
        assertEquals("tuning_up", assertIs<ScheduleState.Unrecognised>(s.state).kind)
        val o = Fixtures.obj("changes_changed~incomplete"); (o.o("view").a("places").items[0] as JsonObject)["glow"] = jstr("x")
        assertIs<Decoded.Ok<*>>(Interpreter.readEvent(o.text()))
    }

    @Test fun `a variant nobody knows can't be sent back as something else`() {
        val message = ScheduleWhat.Message(nebrio.model.common.SessionId("s"), "x", emptyList())
        for (r in listOf(
            PutSchedule(nebrio.sending.RequestIds.next(), "sch-aaaaaaaa", ScheduleWhat.Unrecognised("graft_a_tree"), ScheduleWhen.Daily("09:00"), null, null),
            PutSchedule(nebrio.sending.RequestIds.next(), "sch-aaaaaaaa", message, ScheduleWhen.Unrecognised("at_the_first_frost"), null, null),
        )) try { Interpreter.write(r); fail("written: $r") } catch (_: WireWriteException) { }
    }

    @Test fun `startedBy is read as a kind`() {
        val by = listOf("owner-shell", "sealed-found").map { assertIs<ServerEvent.SessionChanged>(event("session_changed~$it")).session.startedBy }
        assertEquals(listOf(StartedBy.Computer, StartedBy.Schedule("sch-backup-1")), by)
    }

    @Test fun `a diff that is closed to the app is never read as an empty one, and a place that couldn't be looked through says so`() {
        assertIs<DiffView.Text>(answer("changes.diff.answer"))
        val closed = Fixtures.dir.list()!!.filter { it.startsWith("changes.diff.answer~") }.map { it.removeSuffix(".json") }
            .filter { n -> (Fixtures.obj(n).members["ok"] as? JsonObject)?.s("kind") == "closed" }
        assertTrue(closed.isNotEmpty()); closed.forEach { assertIs<DiffView.Closed>(answer(it), it) }
        val place = assertIs<ChangesChanged>(event("changes_changed~incomplete")).view.places.single()
        assertNotNull(place.incomplete); assertEquals(ChangePlace.Access.Open, place.access)
        assertIs<SealedLook.Found>(assertIs<ServerEvent.SessionChanged>(event("session_changed~sealed-found")).session.sealed?.look)
    }

    // ---- the rules the types keep themselves

    @Test fun `TS-11 a marked file starts left out, also by a mark only a newer server knows, and nothing is brought from half a look`() {
        val o = Fixtures.obj("sealed.work.read.answer"); val file = o.o("ok").a("files").items.map { it as JsonObject }.first { it.a("marks").items.isEmpty() }
        file.a("marks").items.add(jobj("kind" to jstr("haunted"), "says" to jstr("Something new.")))
        val r = request("sealed.work.read.request") as ReadSealedWork; o["requestId"] = jstr(r.requestId.value)
        val w = assertIs<Outcome.Succeeded<SealedWork>>(Interpreter.outcome(o.text(), r)).value
        assertTrue(w.files.single { it.path == file.s("path") }.startsLeftOut)
        assertTrue(w.files.any { !it.startsLeftOut }); assertTrue(w.canLayOnTop && w.canBranch)
        val cut = w.copy(incomplete = incomplete()); assertFalse(cut.canLayOnTop || cut.canBranch)
        // Only because there were too many to list: the whole of it can still come as a branch.
        val many = w.copy(incomplete = incomplete().copy(why = nebrio.model.changes.Incomplete.Why.TooManyFiles)); assertTrue(!many.canLayOnTop && many.canBranch)
        assertFalse(w.copy(real = w.real.copy(state = RealFolderNow.State.Unknown)).real.canLayOnTop)
    }
    private fun incomplete(): nebrio.model.changes.Incomplete = assertNotNull(assertIs<ChangesChanged>(event("changes_changed~incomplete")).view.places.single().incomplete)

    @Test fun `TS-81 only a copy whose work is surely back may go with others`() {
        fun c(w: CopyWork) = KeptCopy(SessionId("s"), nebrio.model.common.ShortText("s", false, false, false), "/a", 1, null, w).mayGoTogether
        assertTrue(c(CopyWork.NothingChanged)); assertTrue(c(CopyWork.Back(CopyWork.Back.How.Committed)))
        for (w in listOf(CopyWork.Running, CopyWork.Back(CopyWork.Back.How.Unknown), CopyWork.NotBack(1, 0, pushed = true), CopyWork.CannotTell("x"), CopyWork.Unrecognised("y"))) assertFalse(c(w), "$w")
    }

    @Test fun `what a server doesn't tell of is not known, never taken for no`() {
        val d = ok("snapshot", Interpreter.readEvent(Fixtures.text("snapshot"))); val s = assertIs<ServerEvent.Snapshot>(d.value)
        assertTrue(d.notes.clean)
        for (x in listOf(s.settings.sealedLimit, s.settings.isolatedNote, s.settings.newestModel, s.settings.agentsNoInternet, s.schedules, s.sealedStatus, s.sealedLine, s.accounts, s.speech, s.isolatedChoices)) assertNull(x)
        val n = assertIs<ServerEvent.SettingsChanged>(event("settings_changed~agents-no-internet"))
        assertNotNull(n.settings.sealedLimit)
    }

    // ---- what stands in no printed form

    @Test fun `TS-21 what was said, pasted or is to be pushed stands in no printed form`() {
        val x = "SECRET-1"
        val push = (request("sealed.work.push.request") as PushSealedWork).copy(title = x, text = x)
        val all = listOf<Any>(SpeechFrame.Words("t", 1, x, x), SpeechFrame.Done("t", x), Take("t", SpeechChoice.SessionServer, null, x, 3, x, x, x, Take.State.Listening),
            PasteQuestion(2, x, null), PatchTicket(x, x, 1, "0"), push, SpeechPass.Result(x, 1))
        for (a in all) assertTrue(x !in a.toString(), a.javaClass.simpleName)
        assertTrue(PasteQuestion(2, x, null).asks && !PasteQuestion(2, x, true).asks && !PasteQuestion(1, x, null).asks)
    }

    @Test fun `NS-24 what is typed in an MCP server's form or a sign-in address stands in no printed form`() {
        val all = listOf<Any>(
            SetupChange.ToolServerAdd("x", "user", ToolServerForm.Command("cmd", listOf("--token", "SECRET-1"), listOf("K" to "SECRET-1"))),
            SetupChange.ToolServerAdd("x", "user", ToolServerForm.Address("https://x.example/?k=SECRET-1", "http", listOf("Authorization" to "SECRET-1"))),
            FinishToolServerSignIn(nebrio.sending.RequestIds.next(), "a", "http://localhost:1/callback?code=SECRET-1"),
        )
        for (x in all) assertTrue("SECRET-1" !in x.toString(), x.toString().replace("SECRET-1", "…"))
    }

    @Test fun `NS-24 nothing the sample of an MCP server's sign-in is given stands in its printed form`() {
        val name = "toolserver.signin.finish.request"
        val given = Fixtures.obj(name).members.filterKeys { it !in setOf("type", "requestId", "attemptId", "confirmed") }.values.filterIsInstance<JsonString>().map { it.value }
        assertTrue(given.isNotEmpty(), "the sample gives something")
        for (g in given) assertFalse(g in request(name).toString())
    }
}
