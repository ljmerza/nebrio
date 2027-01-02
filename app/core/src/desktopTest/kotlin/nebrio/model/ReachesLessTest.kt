package nebrio.model

import nebrio.model.common.*
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.sealed.*
import nebrio.model.sessions.SessionSummary
import nebrio.model.speech.*
import nebrio.model.wire.*
import nebrio.sending.RequestIds
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.say.*
import nebrio.testing.set
import nebrio.testing.text
import org.junit.Test

/** Isolated starts that reach less than the usual (PROTOCOL §10): what is said in two ways, or not wholly known here, is never sent and never read as an ordinary start. */
class ReachesLessTest {
    private fun <T> ok(what: String, d: Decoded<T>): Decoded.Ok<T> = d as? Decoded.Ok<T> ?: throw AssertionError("$what: $d")
    private fun request(name: String): Request<*> = ok(name, Interpreter.readRequest(Fixtures.text(name))).value
    private fun event(name: String): ServerEvent = ok(name, Interpreter.readEvent(Fixtures.text(name))).value
    private fun summary(name: String): SessionSummary = assertIs<ServerEvent.SessionChanged>(event(name), name).session

    private fun start(sealed: StartSession.Sealed?) = StartSession(RequestIds.next(), "/a", AgentKind.ClaudeCode, nebrio.model.accounts.Caution.Ask, null, null, null, null, null, sealed)
    private fun starting(network: String, less: SealedLess?, more: SealedStartMore? = null) = start(StartSession.Sealed(network, emptyList(), less = less, more = more))
    private fun preset(network: String, less: SealedLess?) =
        ChangeIsolatedChoices(RequestIds.next(), "rv", ChoicesChange.PutPreset("ps-1", "x", null, PresetWhat(network, emptyList(), less = less), false))
    private fun refused(r: Request<*>) { try { Interpreter.write(r) } catch (_: WireWriteException) { return }; fail("written: ${Interpreter.write(r)}") }

    @Test fun `a start with less that takes nothing away, or is said in two ways, isn't written`() {
        val net = SealedLess.Network.InternetOnly; val no = SealedLess.Clean.No
        val nothing = SealedLess(net, no)
        assertFalse(nothing.takesSomethingAway)
        val bad = listOf(
            "less" to nothing, "less" to SealedLess(SealedLess.Network.HomeNetwork, no), "less" to null,
            "internet_only" to SealedLess(SealedLess.Network.MakerOnly, no), "home_network" to SealedLess(net, SealedLess.Clean.OwnLeftOut),
            "less" to SealedLess(SealedLess.Network.Unknown, SealedLess.Clean.OwnLeftOut), "less" to SealedLess(SealedLess.Network.MakerOnly, SealedLess.Clean.Unknown),
            "less" to SealedLess(SealedLess.Network.Places, no), "less" to SealedLess(SealedLess.Network.MakerOnly, no, SealedPlaces(listOf("packages"), emptyList())),
            "less" to SealedLess(SealedLess.Network.Places, no, SealedPlaces(emptyList(), emptyList())),
        )
        for ((n, l) in bad) { refused(starting(n, l)); refused(preset(n, l)) }
        // An empty list of tools takes all of them away: that is something.
        for (l in listOf(SealedLess(net, no, tools = emptyList()), SealedLess(net, SealedLess.Clean.OwnLeftOut), SealedLess(SealedLess.Network.MakerOnly, no))) Interpreter.write(starting("less", l))
    }

    @Test fun `T-11-3 either choice, both, or neither, each read as what it is`() {
        val both = assertNotNull(assertIs<StartSession>(request("session.start.request~clean-with-home-network")).sealed?.less)
        assertEquals(SealedLess(SealedLess.Network.HomeNetwork, SealedLess.Clean.OwnLeftOut), both); assertFalse(both.noInternet)
        val clean = assertNotNull(summary("session_changed~clean-start").sealed)
        assertEquals(SessionSummary.Sealed.Network.Less, clean.network); assertTrue(assertNotNull(clean.less).noInternet); assertTrue(clean.less!!.clean != SealedLess.Clean.No)
        val none = assertNotNull(summary("session_changed~no-internet").sealed?.less)
        assertTrue(none.noInternet && none.clean == SealedLess.Clean.No)
        val two = assertNotNull(assertIs<StartSession>(request("session.start.request~no-internet-and-clean")).sealed?.less)
        assertTrue(two.noInternet && two.clean != SealedLess.Clean.No)
        assertNull(assertIs<StartSession>(request("session.start.request~sealed")).sealed?.less)
        assertNull(assertNotNull(summary("session_changed~sealed-found").sealed).less)
    }

    @Test fun `what reaches less is never read as an ordinary session, and half a choice is no choice`() {
        var seen = 0
        for (n in Fixtures.dir.list()!!.filter { it.startsWith("session_changed~") }.map { it.removeSuffix(".json") }.sorted()) {
            val raw = (Fixtures.obj(n).o("session").members["sealed"] as? JsonObject) ?: continue
            if (raw.s("network") != "less") continue
            seen++
            val s = assertNotNull(summary(n).sealed, n)
            assertEquals(SessionSummary.Sealed.Network.Less, s.network, n); assertNotNull(s.less, n)
        }
        assertTrue(seen >= 5, "$seen")
        for (gone in listOf("network", "clean")) {
            val o = Fixtures.obj("session.start.request~no-internet"); o.o("sealed").o("less")[gone] = null
            assertIs<Decoded.Failed>(Interpreter.readRequest(o.text()), gone)
        }
        val o = Fixtures.obj("session_changed~no-internet"); o.o("session").o("sealed")["network"] = jstr("one_newer_still")
        assertEquals(SessionSummary.Sealed.Network.Unknown, assertIs<ServerEvent.SessionChanged>(ok("newer", Interpreter.readEvent(o.text())).value).session.sealed?.network)
    }

    @Test fun `a schedule whose limits aren't all known here can't be written back without them`() {
        val name = "schedules_changed~start-no-internet"
        fun read(edit: (JsonObject) -> Unit): ScheduleWhat.Start {
            val o = Fixtures.obj(name); val i = o.a("schedules").items.map { it as JsonObject }.first { (it.o("what").members["sealed"] as? JsonObject)?.s("network") == "less" }
            edit(i.o("what").o("sealed"))
            return assertIs<SchedulesChanged>(ok(name, Interpreter.readEvent(o.text())).value).schedules.map { it.what }.filterIsInstance<ScheduleWhat.Start>().first { it.sealed != null }
        }
        fun put(w: ScheduleWhat.Start) = PutSchedule(RequestIds.next(), "sch-aaaaaaaa", w, nebrio.model.schedules.ScheduleWhen.Daily("09:00"), "rv", null)
        val known = read { }
        assertFalse(known.sealed!!.notAllKnown); Interpreter.write(put(known))
        val edits: List<Pair<String, (JsonObject) -> Unit>> = listOf(
            "a field in less" to { it.o("less")["hours"] = jstr("day") }, "a field beside it" to { it["mostBytes"] = jnum(5) },
            "a network" to { it["network"] = jstr("hedge_only"); it["less"] = null }, "a kind of finish" to { it["finish"] = jobj("kind" to jstr("at_noon")) },
            "a word in less" to { it.o("less")["clean"] = jstr("spotless") },
        )
        for ((what, e) in edits) { val w = read(e); assertTrue(w.sealed!!.notAllKnown, what); refused(put(w)) }
    }

    @Test fun `what only a newer server knows is never sent as something else`() {
        for (r in listOf(
            starting("less", SealedLess(SealedLess.Network.MakerOnly, SealedLess.Clean.No), SealedStartMore(finish = SealedFinish.Unrecognised("noon"))),
            SetSealedLimit(RequestIds.next(), SealedLimit.Unrecognised("some")), SetIsolatedNote(RequestIds.next(), IsolatedNote.Unknown),
        )) refused(r)
    }
}
