package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.manage.testing.cards
import nebrio.manage.testing.putAway
import nebrio.manage.testing.agent
import nebrio.manage.testing.agentIn
import nebrio.manage.testing.fine
import nebrio.manage.testing.installedBefore
import nebrio.model.common.AgentKind
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.model.wire.JsonArray
import nebrio.platform.InMemoryDevice
import nebrio.platform.VirtualClock
import nebrio.testing.Base
import nebrio.testing.a
import nebrio.testing.bool
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import nebrio.testing.World
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

class SetupReportTest : Base() {
    // ---- activity report

    @Test fun `A-42 a year on two servers with Marlow off shows Fennel's numbers and says Marlow isn't counted`() {
        val b = Bed("Fennel").closing()
        val (m2, _) = b.another("Marlow")
        b.until("both") { b.link.servers.value.count { it.live } == 2 }
        m2.gates.forEach { it.refuse(); it.dropAll() }
        b.until("Marlow off") { b.link.servers.value.count { it.live } == 1 }
        val r = b.m.report().closing()
        r.choose("year")
        b.until("drawn") { r.picture.value.headline != null && !r.picture.value.loading && b.requestsOf("activity.report").any { it.s("period") == "year" } }
        assertEquals(WordsCommon.workTime(158_880) + " of agent work", r.picture.value.headline!!.first())
        assertTrue(r.picture.value.notes.toString(), r.picture.value.notes.contains(WordsSetup.missing(listOf("Marlow"), WordsSetup.missingOffline)))
    }

    private fun Bed.report() = m.report(key).closing().also { r -> until("drawn") { r.picture.value.headline != null && !r.picture.value.loading } }
    private fun ReportPicture.part(title: String) = parts.single { it.title == title }

    @Test fun `A-43 the last two weeks open it, a bar for each day as the server counted it, and each can be read`() {
        val b = Bed().closing()
        val p = b.report().picture.value
        assertEquals("fortnight", b.requestsOf("activity.report").first().s("period"))
        assertEquals(listOf("2 weeks" to true, "A year" to false), p.periods.map { it.label to it.chosen })
        assertEquals(14, p.bars.size)
        assertEquals("12 December: " + WordsCommon.workTime(28_440) + ".", p.bars.maxBy { it.fill }.spoken)
        assertEquals(1.0, p.bars.maxOf { it.fill }, 0.0001)
        assertEquals("3 December: nothing.", p.bars[2].spoken)
        assertEquals(listOf(WordsCommon.workTime(158_880) + " of agent work", "43 sessions started"), p.headline!!.take(2))
    }

    @Test fun `a day of another year than the app's own has its year, by the app's clock and zone and by no other`() {
        // Half past midnight on New Year's Day in Berlin, and still the old year in London.
        val newYear = Instant.parse("2026-12-31T23:30:00Z").toEpochMilli()
        for ((zone, says) in listOf("Europe/Berlin" to "1 December 2026", "Europe/London" to "1 December")) {
            val b = Bed(world = World(app = installedBefore(), clock = VirtualClock(newYear), device = InMemoryDevice(zone = ZoneId.of(zone)))).closing()
            assertEquals(zone, says, b.report().picture.value.bars.first().label)
        }
    }

    @Test fun `each question has its answer - the projects with the rest in one line, the steps, who did it and what stopped it, the tokens, and what was asked of the person`() {
        val b = Bed().closing()
        val p = b.report().picture.value
        assertEquals(listOf("choirbook" to 88_200L, "jamlabels" to 47_100L, WordsSetup.otherProjects to 23_580L).map { (n, s) -> n to WordsCommon.workTime(s) }, p.part(WordsFiles.projectsFolder).figures)
        p.part(WordsSetup.kindsTitle).let { k -> assertEquals("Read something" to "1,893", k.figures.first()); assertEquals(listOf("Sub-agents took 804 of these 3,048."), k.says) }
        p.part(WordsSetup.agentsTitle).let { a -> assertEquals(listOf("Claude Code", "Codex"), a.figures.map { it.first }); assertEquals(listOf(WordsSetup.ranOut(AgentKind.ClaudeCode, 2, 9_720)), a.says) }
        assertEquals(listOf(WordsCommon.tokens(1_834_500_000), WordsCommon.tokens(6_120_000)), p.parts.single { "Input" in it.figures.map { f -> f.first } }.figures.map { it.second })
        p.part("Your part").let { y -> assertEquals(listOf("118", "37"), y.figures.map { it.second }); assertEquals(listOf("They waited ${WordsCommon.workTime(14_280)} in all."), y.says) }
        assertTrue(p.parts.all { part -> part.title in p.spoken && part.figures.all { it.first in p.spoken } })
    }

    @Test fun `more or less than usual is said beside the middle one of the weeks before, and only from four weeks on`() {
        val b = Bed().closing()
        val last = listOf(11_160L, 0, 20_160, 8_640, 28_440, 26_700, 12_900).sum()
        assertTrue(WordsSetup.besideUsual(last, 55_140) in b.report().picture.value.headline!!)
        fun weeks(vararg w: Long) = b.answer("activity.report") { b.ok("activity.report.answer").also { o -> o["weeksBefore"] = jarr(*w.map { jnum(it) }.toTypedArray()) } }
        weeks(3_600, 90_000, 7_200, 10_800)
        assertTrue("between the middle two", WordsSetup.besideUsual(last, 9_000) in b.report().picture.value.headline!!)
        weeks(3_600, 90_000, 7_200)
        assertEquals("three weeks are no usual", 2, b.report().picture.value.headline!!.size)
    }

    @Test fun `of two servers the sums are said, and a usual week only out of the weeks both have counted`() {
        val b = Bed("Fennel").closing()
        val (m2, _) = b.another("Marlow")
        b.until("both") { b.link.servers.value.count { it.live } == 2 }
        m2.answerOk = { r -> if (r.s("type") == "activity.report") b.ok("activity.report.answer").also { o -> o["weeksBefore"] = jarr(jnum(3_600), jnum(3_600), jnum(3_600)); o["countedFrom"] = jstr("2026-12-05"); o["when"] = jarr(*o.a("when").items.drop(4).toTypedArray()) } else m2.defaultOk(r) }
        val r = b.m.report().closing()
        b.until("both added") { r.picture.value.headline?.first() == WordsCommon.workTime(2 * 158_880) + " of agent work" }
        val p = r.picture.value
        assertEquals(2, p.headline!!.size)
        assertEquals(14, p.bars.size)
        // The first days are Fennel's alone, the last ones both of theirs.
        assertEquals("1 December: " + WordsCommon.workTime(9_240) + ".", p.bars.first().spoken); assertEquals("14 December: " + WordsCommon.workTime(2 * 12_900) + ".", p.bars.last().spoken)
        assertTrue(WordsSetup.summed(2) in p.notes && WordsSetup.countedFrom("2026-12-05", true, LocalDate.of(2026, 12, 14)) in p.notes)
    }

    @Test fun `of a year the first week is left out of the usual one where the counting began in the middle of it`() {
        fun year(vararg w: Pair<String, Long>) = (nebrio.model.wire.Interpreter.readAnswer(nebrio.model.wire.Json.write(nebrio.testing.Fixtures.obj("activity.report.answer").also { a -> a.o("ok").let { o ->
            o["period"] = jstr("year"); o["weeksBefore"] = jarr(); o["when"] = jarr(*w.map { (d, s) -> jobj("from" to jstr(d), "seconds" to jnum(s)) }.toTypedArray()) } }),
            nebrio.model.wire.Report(nebrio.model.common.RequestId("r-1r6"), "year")) as nebrio.model.wire.Decoded.Ok).value.ok as nebrio.model.accounts.ActivityReport
        val weeks = arrayOf("2026-11-10" to 100L, "2026-11-17" to 300L, "2026-11-24" to 500L, "2026-12-01" to 900L, "2026-12-08" to 40L)
        assertEquals(40L to 400L, ActivityReportScreen.besideUsual("year", listOf(year(*weeks))))
        assertEquals(40L to 400L, ActivityReportScreen.besideUsual("year", listOf(year("2026-11-08" to 7L, *weeks))))
        assertNull(ActivityReportScreen.besideUsual("year", listOf(year("2026-11-15" to 7L, *weeks.drop(1).toTypedArray()))))
    }

    @Test fun `a period reaching back before anything was counted says since when it is`() {
        val b = Bed().closing()
        b.answer("activity.report") { b.ok("activity.report.answer~counted-from-today") }
        val r = b.m.report(b.key).closing()
        b.until("note") { r.picture.value.notes == listOf(WordsSetup.countedFrom("2026-12-14", false, LocalDate.of(2026, 12, 14))) }
    }

    @Test fun `an empty period says nothing ran, and a failed refresh keeps the last numbers with their time`() {
        val b = Bed().closing()
        val r = b.report()
        b.refuse("activity.report") { jobj("cause" to jstr("server_broke"), "says" to jstr("x"), "retry" to jstr("now")) }
        r.refresh()
        b.until("kept") { r.picture.value.notes.any { it.contains("Newer data couldn't be loaded") } }
        assertEquals(WordsCommon.workTime(158_880) + " of agent work", r.picture.value.headline!!.first())
        b.s.policy = { nebrio.testing.FakeServer.Policy.Answer }
        b.answer("activity.report") { b.ok("activity.report.answer~counted-from-today") }
        r.choose("year")
        b.until("empty") { r.picture.value.empty }
        assertEquals(listOf(WordsSetup.nothingRan), r.picture.value.headline)
        assertTrue(r.picture.value.bars.isEmpty() && r.picture.value.parts.isEmpty())
    }

    // ---- setup

    private fun Bed.setup(): AgentSetupScreen = m.setup(key, AgentKind.ClaudeCode, "/home/priya/code/choirbook").closing().also { s -> until("read") { s.picture.value.rows.isNotEmpty() && !s.picture.value.press.busy } }

    @Test fun `A-44 a change while someone saves the file in an editor is refused, nothing is lost, and the page reads again`() {
        val b = Bed().closing()
        val s = b.setup()
        b.refuse("setup.change") { b.refused("setup.change.answer~stale") }
        s.setEveryday("default_model", "sonnet")
        b.until("stale") { s.picture.value.press == Press.Refused(WordsSetup.stale(), false) }
        assertEquals("sha-91ab", b.requestsOf("setup.change").single().s("basedOn"))
        b.until("read again") { b.requestsOf("setup.read").size >= 2 }
    }

    @Test fun `A-45 undoing a change that replaced a never-asks level is refused and the stricter level stays`() {
        val b = Bed().closing()
        val s = b.setup()
        assertEquals("Undo: the default model", s.picture.value.undo)
        b.refuse("setup.undo") { b.refused("setup.undo.answer~forbidden") }
        s.undo()
        b.until("refused") { (s.picture.value.press as? Press.Refused)?.says == "Undo would bring back a mode that never asks; the stricter setting stays." }
    }

    @Test fun `A-46 a setting nobody at Nebrio has seen appears by its name and asks first, showing the change whole`() {
        val b = Bed().closing()
        val s = b.setup()
        val q = s.picture.value.rows.single { it.key == "quantumMode" }
        assertEquals(WordsSetup.unknownSetting(), q.note)
        assertTrue(q.asks)
        b.refuse("setup.change") { req -> if ((req.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) b.refused("setup.change.answer~needs-confirmation") else null }
        s.change(Level.User, SetupChange.SetSetting("quantumMode", "false"))
        b.until("asked") { s.question.value != null }
        assertEquals("\"hooks\": {\"UserPromptSubmit\": [{\"command\": \"~/bin/log-prompt.sh\"}]}", s.question.value!!.command)
        s.yes()
        b.until("changed") { s.picture.value.press is Press.Done }
        assertEquals("cf-su-1", (b.requestsOf("setup.change").last().members["confirmed"] as JsonArray).items.single().let { (it as nebrio.model.wire.JsonString).value })
    }

    @Test fun `A-47 AS-8 a variable holding a token shows its name and not the token`() {
        val b = Bed().closing()
        val s = b.setup()
        val tok = s.picture.value.rows.single { it.key == "ANTHROPIC_AUTH_TOKEN" }
        assertEquals(WordsSetup.hidden, tok.value)
        assertFalse(s.picture.value.toString().contains("hidden:1"))
    }

    @Test fun `AS-13 never-ask choices are never offered and are refused here, and a linked file isn't written`() {
        val b = Bed().closing()
        b.answer("setup.read") { b.ok("setup.read.answer").also { o -> (o.members["everyday"] as JsonArray).items.add(jobj("key" to jstr("permission_mode"), "value" to jstr("default"),
            "choices" to jarr(jstr("default"), jstr("acceptEdits"), jstr("plan"), jstr("bypassPermissions")), "level" to jstr("user"), "counts" to jstr("new_sessions"))) } }
        val s = b.setup()
        val row = s.picture.value.rows.single { it.key == "permission_mode" }
        assertEquals(listOf("default", "acceptEdits", "plan"), row.choices)
        s.setEveryday("permission_mode", "bypassPermissions")
        b.until("refused") { s.picture.value.press == Press.Refused(WordsSetup.neverOn(), false) }
        s.change(Level.Project, SetupChange.AddRule("allow", "Bash(ls)", false))
        b.until("link") { (s.picture.value.press as? Press.Refused)?.says?.contains("points to another file") == true }
        never("anything sent") { b.requestsOf("setup.change").isNotEmpty() }
    }

    @Test fun `the page reads again when the files behind it change`() {
        val b = Bed().closing()
        val s = b.setup()
        val n = b.requestsOf("setup.read").size
        b.live.event(b.fx("setup_files_changed"))
        b.until("read again") { b.requestsOf("setup.read").size > n }
        b.until("said") { s.picture.value.note == WordsSetup.reread() }
    }

    @Test fun `the file as text, and plugins found by name`() {
        val b = Bed().closing()
        val s = b.setup()
        s.showText(Level.User)
        b.until("text") { s.picture.value.text != null }
        assertTrue(s.picture.value.text!!.canChange)
        s.findPlugins("lint")
        b.until("found") { s.picture.value.found.isNotEmpty() }
        assertEquals("Lint sub-agent: Runs your linter after edits", s.picture.value.found.single())
    }

    // ---- health

    @Test fun `A-51 a broken skill file is one problem on Home, put away, and back the next day when a second breaks`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        fun health() = b.cards(TroubleCard.Kind.Health)
        b.until("one problem") { health().singleOrNull()?.title == "Claude Code on attic-box reports a problem" }
        assertTrue(b.putAway(health().single()))
        b.until("away") { health().isEmpty() }
        b.agent { a -> a.o("health")["problems"] = jnum(2) }
        b.until("back") { health().singleOrNull()?.title == "Claude Code on attic-box reports 2 problems" }
        val h = b.m.health(b.key).closing()
        b.until("read") { h.picture.value.problems.isNotEmpty() }
        assertEquals("Invalid frontmatter: missing name", h.picture.value.problems.single().says)
        assertTrue(h.copyPath(h.picture.value.problems.single()))
        assertEquals("/home/priya/.claude/skills/pdf/SKILL.md", b.p.clipboard.copied.last())
    }

    @Test fun `health says no problems only when that version can report them, and keeps the last reading when one fails`() {
        val b = Bed().closing()
        b.answer("health.read") { b.ok("health.read.answer").also { it["canReport"] = nebrio.testing.jbool(false); it["problems"] = jarr() } }
        val h = b.m.health(b.key).closing()
        b.until("read") { h.picture.value.summary != null }
        assertEquals(WordsSetup.cantReport("2.1.340"), h.picture.value.summary)
        b.refuse("health.read") { jobj("cause" to jstr("server_broke"), "says" to jstr("x"), "retry" to jstr("now")) }
        h.read()
        b.until("kept") { h.picture.value.note?.let { n -> n == WordsSetup.healthKept(b.w.clock.now(), b.w.clock.now()) } == true }
        assertEquals(WordsSetup.cantReport("2.1.340"), h.picture.value.summary)
    }

    @Test fun `opening the page of health takes the last report, and only the tap reads anew`() {
        val b = Bed().closing()
        val h = b.m.health(b.key).closing()
        b.until("read") { h.picture.value.summary != null && !h.picture.value.reading }
        assertFalse(b.requestsOf("health.read").single().bool("refresh"))
        h.read()
        b.until("again") { b.requestsOf("health.read").size == 2 }
        assertTrue(b.requestsOf("health.read").last().bool("refresh"))
    }

    @Test fun `an older reading that comes back last doesn't replace a newer one`() {
        val b = Bed().closing()
        // The screen's first reading is held; the person refreshes; the first comes back after the second.
        var work = 3600L
        b.answer("activity.report") { b.ok("activity.report.answer").also { o -> o.o("worked")["seconds"] = jnum(work) } }
        var first = true
        val held = b.s.holdBack { r -> r.s("type") == "activity.report" && first.also { first = false } }
        val r = b.m.report(b.key).closing()
        b.until("asked") { held.count == 1 }
        r.refresh()
        b.until("the newer drawn") { r.picture.value.headline?.first() == WordsCommon.workTime(3600) + " of agent work" && !r.picture.value.loading }
        work = 7200L
        held.let()
        never("the older shown") { r.picture.value.headline?.first() != WordsCommon.workTime(3600) + " of agent work" }
    }
}
