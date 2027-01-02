package nebrio.app

import nebrio.later.WordsLater
import nebrio.manage.testing.Bed
import nebrio.model.accounts.Caution
import nebrio.model.asks.MenuPress
import nebrio.model.common.*
import nebrio.model.connection.Feature
import nebrio.model.schedules.*
import nebrio.model.sealed.*
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.*
import nebrio.sending.Announced
import nebrio.sending.RequestIds
import nebrio.sending.Sent
import nebrio.talk.StartSheet
import nebrio.talk.Words
import nebrio.testing.*
import nebrio.testing.say.*
import kotlinx.coroutines.runBlocking
import org.junit.Test
import java.io.File

/** Older servers, a schedule opened for change, the name. */
class OlderServersTest : Base() {
    private val third = listOf("sealed_less", "isolated_choices", "isolated_browser", "after_turn_prompts")
    private fun add(snap: JsonObject, vararg f: String) { for (x in f) snap.o("server").a("features").items.add(jstr(x)) }
    /** A server with every feature but [without]. */
    private fun bed(vararg without: String) = Bed(edit = everything(*without)).closing()
    private val Bed.server get() = app.connections.server(key)!!
    private val sid = SessionId("6b1f0e2a-choirbook")
    private fun id() = RequestIds.next()

    private val no = SealedLess.Clean.No
    private val noInternet = SealedLess(SealedLess.Network.MakerOnly, no)
    private fun start(network: String = "internet_only", onCopy: Boolean = false, less: SealedLess? = null, more: SealedStartMore? = null): Request<*> =
        StartSession(id(), "/home/priya/code/choirbook", AgentKind.ClaudeCode, Caution.Ask, null, null, null, null, null, StartSession.Sealed(network, emptyList(), emptyList(), onCopy, less, more))
    private fun later(network: String = "internet_only", onCopy: Boolean = false, less: SealedLess? = null, more: SealedStartMore? = null): Request<*> =
        PutSchedule(id(), "sch-aaaaaaaa", ScheduleWhat.Start("/a", AgentKind.ClaudeCode, Caution.Ask, null, null, null, "x", emptyList(), ScheduleWhat.Start.Sealed(network, emptyList(), emptyList(), onCopy, less, more)), ScheduleWhen.Daily("09:00"), null, null)

    // ---- the gate

    /** Each field that needs a feature, and the feature without which it stays here. */
    private fun fields(): List<Pair<Request<*>, Feature>> = listOf<(String, Boolean, SealedLess?, SealedStartMore?) -> Request<*>>(::start, ::later).flatMap { of -> listOf(
        of("less", false, noInternet, null) to Feature.SealedLess,
        of("less", false, SealedLess(SealedLess.Network.Places, no, SealedPlaces(listOf("packages"), emptyList())), null) to Feature.IsolatedChoices,
        of("less", false, SealedLess(SealedLess.Network.InternetOnly, no, tools = listOf("t")), null) to Feature.IsolatedChoices,
        of("internet_only", false, null, SealedStartMore(minutes = 30)) to Feature.IsolatedChoices,
        of("internet_only", false, null, SealedStartMore(finish = SealedFinish.Never)) to Feature.IsolatedChoices,
        of("internet_only", false, null, SealedStartMore(presetId = "ps-1")) to Feature.IsolatedChoices,
        of("internet_only", false, null, SealedStartMore(browser = true)) to Feature.IsolatedBrowser,
    ) } + listOf(
        ChangeIsolatedChoices(id(), "rv", ChoicesChange.PutPreset("ps-1", "x", null, PresetWhat("less", emptyList(), less = noInternet), false)) to Feature.SealedLess,
        ChangeIsolatedChoices(id(), "rv", ChoicesChange.PutPreset("ps-1", "x", null, PresetWhat("internet_only", emptyList(), browser = false), false)) to Feature.IsolatedBrowser,
        ChooseInMenu(id(), sid, ShowingId("sh-1"), MenuPress.Allow(nebrio.model.asks.TerminalMenu.AllowBlocked.Choice.entries.first(), "d")) to Feature.AfterTurnPrompts,
        ChangeSetting(id(), "agents_no_internet", false) to Feature.SealedLess,
    )

    @Test fun `a new field goes only to a server that says it knows it, and nothing goes in its place`() = runBlocking {
        val older = bed(*third.toTypedArray())
        for ((r, f) in fields()) {
            assertTrue(f in Announced.needsAll(r), "$f: $r")
            val o = assertIs<Outcome.Refused>(assertIs<Sent.Answered<*>>(older.server.trySend(r)).outcome, "$f")
            assertEquals(Refusal.Cause.ServerTooOld, o.refusal.cause)
        }
        // One feature missing among all is enough to hold it back.
        for (gone in third) {
            val b = bed(gone); val before = b.s.requests.size
            val held = fields().filter { it.second.wire == gone }
            assertTrue(held.isNotEmpty(), gone)
            for ((r, _) in held) assertIs<Outcome.Refused>(assertIs<Sent.Answered<*>>(b.server.trySend(r)).outcome, "$gone: $r")
            assertEquals(0, b.s.requests.drop(before).size, gone)
        }
        assertEquals(emptyList<Any>(), older.requestsOf("session.start") + older.requestsOf("schedule.put"))
    }

    @Test fun `an ordinary start still goes to a server without the feature, and one with less reach whole to one that has it`() = runBlocking {
        val older = bed(*third.toTypedArray()); older.server.trySend(start())
        assertEquals(1, older.requestsOf("session.start").size)
        val newer = bed(); newer.server.trySend(start("less", true, noInternet))
        val sealed = newer.requestsOf("session.start").single().o("sealed")
        assertEquals("less", sealed.s("network")); assertEquals("maker_only", sealed.o("less").s("network"))
    }

    // ---- a schedule that reaches less, opened to be changed

    private val lessThree = """{"network":"less","readFolders":[],"onCopy":true,"less":{"network":"places","clean":"own_left_out","places":{"lists":["packages"],"names":["docs.python.org"]},"tools":["linear"]},"minutes":30,"finish":{"kind":"after","minutes":10},"browser":true,"presetId":"ps-1"}"""
    private fun Bed.scheduled(sealed: String): Schedule {
        val list = fx("schedules_changed~start-no-internet").a("schedules")
        val one = list.items.map { it as JsonObject }.first { it.o("what").s("kind") == "start" }
        one.o("what")["sealed"] = Json.parse(sealed); one.o("what").o("firstMessage")["attachments"] = jarr()
        live.event(jobj("type" to jstr("schedules_changed"), "schedules" to jarr(one)))
        fun now() = app.connections.view(key)!!.value.picture!!.schedules!!
        until("the schedule") { now().singleOrNull()?.id == one.s("id") }
        return now().single()
    }
    private fun Bed.opened(sealed: String): Pair<Schedule, StartSheet> {
        val s = scheduled(sealed); app.changeSchedule(key, s)
        val sh = app.talk.sheet; until("open") { sh.picture.value?.changesScheduled == true && sh.picture.value!!.later.can }
        return s to sh
    }
    private fun Bed.saved(): JsonObject {
        answer("schedule.put") { ok("schedule.put.answer") }
        app.startLater(); until("form") { app.scheduleForm.value != null }
        val f = app.scheduleForm.value!!; until("can save") { f.picture.value.save.can }; f.save()
        until("set") { requestsOf("schedule.put").size == 1 }
        return requestsOf("schedule.put").single().o("what").o("sealed")
    }

    @Test fun `a schedule that reaches less, changed in the sheet, reaches no more than it did`() {
        val b = bed(); val (_, sh) = b.opened(lessThree)
        val p = sh.picture.value!!
        assertEquals("It can reach less than the default. That stays so.", p.staysAsSet)
        assertFalse(p.homeNetwork.can); assertEquals(Words.reachStays(), p.homeNetwork.why); assertFalse(p.writeOffer.can); assertEquals(Words.copyChangesNoOther(), p.writeOffer.why)
        // Pressed all the same: nothing widens.
        sh.homeNetwork(true); sh.addWriteFolder("/home/priya/else"); sh.type("Other words.")
        val sent = b.saved(); val was = Json.parse(lessThree) as JsonObject
        assertEquals(Json.write(was.o("less")), Json.write(sent.o("less")))
        assertEquals(was.members.keys, sent.members.keys)
        for (k in listOf("network", "onCopy", "minutes", "finish", "browser", "presetId")) assertEquals(Json.write(was.members[k]!!), Json.write(sent.members[k]!!), k)
    }

    @Test fun `one on a copy with the internet keeps its copy, its time and its choice of network`() {
        val b = bed(); val (_, sh) = b.opened("""{"network":"internet_only","readFolders":["/a"],"onCopy":true,"minutes":20}""")
        assertEquals(Words.restStays(), sh.picture.value!!.staysAsSet); sh.homeNetwork(true); sh.addReadFolder("/b")
        val sent = b.saved()
        assertEquals("""{"network":"home_network","onCopy":true,"minutes":20,"readFolders":["/a","/b"]}""".let { Json.parse(it) as JsonObject }.members.mapValues { it.value.text() }, sent.members.mapValues { it.value.text() })
    }

    @Test fun `a server that stops knowing less between opening and saving is sent nothing`() {
        val b = bed(); val (_, sh) = b.opened(lessThree)
        val older = b.s.snapshot("d").o("server").also { sv -> sv.a("features").items.removeIf { it.text() == "\"sealed_less\"" } }
        b.s.change(jobj("type" to jstr("server_changed"), "server" to older))
        b.until("announced no more") { Feature.SealedLess !in b.server.view.value.picture!!.facts.features }
        b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }
        val f = b.app.scheduleForm.value!!; b.until("can save") { f.picture.value.save.can }; f.save()
        b.until("refused") { f.picture.value.press is nebrio.manage.Press.Refused }
        assertEquals(0, b.requestsOf("schedule.put").size)
    }

    @Test fun `one with a limit only a newer server knows isn't changed here, from the list or in the form`() {
        val b = bed(); val x = b.app.waiting(b.key).closing()
        val s = b.scheduled("""{"network":"less","readFolders":[],"less":{"network":"maker_only","clean":"no","hours":"day"}}""")
        fun line() = x.picture.value.lines.firstOrNull { it.key == "s|${b.key.value}|${s.id}" }
        b.until("the line says it") { line()?.change?.why == WordsLater.unknownKind }
        assertTrue(line()!!.pause.can && line()!!.remove.can)
        // The list said yes a moment before: the form holds it as well.
        b.app.changeSchedule(b.key, s); b.until("open") { b.app.talk.sheet.picture.value?.later?.can == true }
        b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }
        val f = b.app.scheduleForm.value!!
        b.until("why") { f.picture.value.save.why == WordsLater.unknownKind }; f.save()
        never("sent") { b.requestsOf("schedule.put").isNotEmpty() }
    }

    @Test fun `a session that reaches less, or as far as this app can't tell, never says it has the internet`() {
        assertEquals(listOf("limited network"), nebrio.isolated.WordsIsolated.reach(SessionSummary.Sealed.Network.Less, null))
        assertTrue(nebrio.isolated.WordsIsolated.reach(SessionSummary.Sealed.Network.Unknown, null).let { r -> r.isNotEmpty() && r.none { "internet" in it } })
    }

    @Test fun `a card on home says a session reaches less, and claims nothing where this app can't tell`() {
        val b = bed(); val h = b.app.home.home
        fun show(fixture: String, network: String? = null) = b.live.event(b.fx(fixture).also { e -> e["seq"] = null; e.o("session")["id"] = jstr(sid.value); network?.let { e.o("session").o("sealed")["network"] = jstr(it) } })
        fun line() = h.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == sid }?.isolated?.mark
        show("session_changed~no-internet"); b.until("less") { line()?.startsWith("Isolated, no internet") == true }
        show("session_changed~no-internet", "one_newer_still"); b.until("not known") { line()?.startsWith("Isolated, network access a newer app can show") == true }
    }

    // ---- the name

    @Test fun `the app is called Nebrio on the phone and on its first page, and the command it names is nebrio`() {
        val manifest = File("../phone/src/main/AndroidManifest.xml").readText()
        assertEquals(setOf("Nebrio"), Regex("android:label=\"([^\"@]*)\"").findAll(manifest).map { it.groupValues[1] }.toSet())
        assertEquals("Nebrio", nebrio.home.WordsPairing.title)
        assertTrue(nebrio.home.HomeConfig().pairCommand == "nebrio pair")
    }
}
