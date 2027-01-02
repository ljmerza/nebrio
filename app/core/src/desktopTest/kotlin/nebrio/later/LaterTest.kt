package nebrio.later

import nebrio.changes.*
import nebrio.later.*
import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.accounts.Caution
import nebrio.model.common.*
import nebrio.model.schedules.*
import nebrio.model.wire.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test
import java.time.*

/** What waits to go, and the form that sets something for later. */
class LaterTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun arr(vararg v: JsonValue) = JsonArray(arrayListOf(*v))
    private fun Bed.schedules(vararg s: JsonObject) = live.event(jobj("type" to jstr("schedules_changed"), "schedules" to arr(*s)))
    private fun Bed.sched(n: Int = 0, edit: (JsonObject) -> Unit = {}) = (s.snapshot("d").a("schedules").items[n] as JsonObject).also(edit)
    private fun Bed.sendLater(text: String = "Check the page breaks"): ScheduleForm { app.sendLater(key, choirbook, text); return app.scheduleForm.value!! }

    @Test fun `one page has every server's, what waits for the person first and the rest in the order they go, with where and how often`() {
        val b = bed(); val now = b.w.clock.now()
        val x = b.app.waiting().closing()
        b.schedules(
            b.sched { it["id"] = jstr("sch-stopped"); it["state"] = jobj("kind" to jstr("stopped"), "why" to jstr("failures"), "at" to jnum(now), "says" to jstr("It failed 3 times.")); it.members.remove("nextAt") },
            b.sched { it["id"] = jstr("sch-paused1"); it["paused"] = jbool(true) },
            b.sched(1) { it["id"] = jstr("sch-later01"); it["nextAt"] = jnum(now + 7_200_000) },
            b.sched { it["id"] = jstr("sch-sooner1"); it["nextAt"] = jnum(now + 3_600_000) },
            b.sched { it["id"] = jstr("sch-due0001"); it["state"] = jobj("kind" to jstr("due"), "since" to jnum(now), "waitingFor" to jstr("ask_open")); it.members.remove("nextAt") })
        b.until("five") { x.picture.value.lines.count { it.key.startsWith("s|") } == 5 }
        val l = x.picture.value.lines.filter { it.key.startsWith("s|") }
        assertEquals(setOf("sch-due0001", "sch-stopped"), l.take(2).map { it.key.substringAfterLast('|') }.toSet()); assertEquals(listOf("sch-sooner1", "sch-later01", "sch-paused1"), l.drop(2).map { it.key.substringAfterLast('|') })
        fun of(id: String) = l.first { it.key.endsWith(id) }
        assertEquals("To “Print the alto parts”", of("sooner1").where); assertEquals("Daily at 06:20", of("sooner1").often)
        assertEquals(WordsLater.start, of("later01").what); assertEquals("Mondays, Wednesdays and Fridays at 02:15", of("later01").often)
        assertEquals("Due; sent after you have answered in the session", of("due0001").state)
        assertFalse(of("stopped").pause.can); assertTrue(of("stopped").startAgain.can); assertTrue(of("stopped").state!!.contains("It failed 3 times."))
        assertTrue(x.picture.value.lines.any { it.key.startsWith("q|") }, "a session's own waiting message is there too")
        val (_, other) = b.another("den", everything())
        b.until("both") { x.picture.value.lines.map { it.server }.toSet() == setOf(b.key, other) }
        assertTrue(x.picture.value.lines.all { it.computer != null })
    }

    @Test fun `paused, run and taken away from there, a removal asked first, and busy said`() {
        val b = bed(); val x = b.app.waiting(b.key).closing()
        b.until("there") { x.picture.value.lines.size >= 2 }
        val key = x.picture.value.lines.first { it.key.endsWith("sch-backup-1") }.key
        fun line() = x.picture.value.lines.first { it.key == key }
        x.pause(key); b.until("paused") { line().press is Press.Done }
        assertEquals(true, (b.requestsOf("schedule.pause").single().members["paused"] as JsonBool).value)
        b.refuse("schedule.run_now") { b.refused("schedule.run_now.answer~busy") }
        x.runNow(key); b.until("busy") { line().press is Press.Refused }
        assertTrue((line().press as Press.Refused).says.contains("nothing was sent twice"))
        x.remove(key); b.until("asked") { x.picture.value.question != null }
        assertEquals(0, b.requestsOf("schedule.remove").size)
        x.no(); b.until("put away") { x.picture.value.question == null }; never("removed") { b.requestsOf("schedule.remove").isNotEmpty() }
        x.remove(key); b.until("asked") { x.picture.value.question != null }; x.yes()
        b.until("removed") { b.requestsOf("schedule.remove").size == 1 }
    }

    @Test fun `NS-15 one whose setter was removed says why, and starting it again asks the yes of an isolated start anew`() {
        val b = bed(); val x = b.app.waiting(b.key).closing(); val now = b.w.clock.now()
        b.schedules(b.sched(1) { it["state"] = jobj("kind" to jstr("stopped"), "why" to jstr("setter_removed"), "at" to jnum(now), "says" to jstr("The device that set it was removed.")); it.members.remove("nextAt") })
        fun line() = x.picture.value.lines.first { it.key.startsWith("s|") }
        b.until("why") { line().state?.contains("The device that set it was removed.") == true }; assertTrue(line().startAgain.can); assertFalse(line().pause.can)
        b.refuse("schedule.pause") { r -> if ((r.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) b.refused("schedule.pause.answer~needs-confirmation") else null }
        x.startAgain(line().key); b.until("asked") { x.picture.value.question != null }
        val c = b.refused("schedule.pause.answer~needs-confirmation").o("confirmation"); assertEquals(c.s("says"), x.picture.value.question!!.says)
        x.no(); never("without the yes") { b.requestsOf("schedule.pause").size > 1 }
        x.startAgain(line().key); b.until("asked anew") { x.picture.value.question != null }; x.yes(); b.until("goes again") { line().press is Press.Done }
        val r = b.requestsOf("schedule.pause").last(); assertEquals(false, (r.members["paused"] as JsonBool).value); assertEquals(listOf(c.s("id")), r.a("confirmed").items.map { it.text().trim('"') })
    }

    @Test fun `starting again that is refused says it in the server's words, leads on where something helps, and isn't offered where it never can`() {
        for (n in listOf("busy", "folder-gone", "forbidden", "feature-off", "gone", "machine-cannot", "would-ask")) {
            val b = bed(); val x = b.app.waiting(b.key).closing(); b.schedules(b.sched(1) { it["paused"] = jbool(true) })
            fun line() = x.picture.value.lines.first { it.key.startsWith("s|") }
            b.until("paused") { x.picture.value.lines.any { it.key.startsWith("s|") && it.startAgain.can } }; val r = b.refused("schedule.pause.answer~$n"); b.refuse("schedule.pause") { r }
            x.startAgain(line().key); b.until(n) { (line().press as? Press.Refused)?.says == r.s("says") }
            assertEquals(null, line().wayOut, n); b.until("offered or not, $n") { line().startAgain.can == (n != "machine-cannot") }
            if (n == "machine-cannot") { b.schedules(b.sched(1) { it["paused"] = jbool(true); it["revision"] = jstr("rv-new") }); b.until("changed since") { line().startAgain.can } }
        }
    }

    @Test fun `a form refused for later says it in the server's words, marks the place, and opens what helps`() {
        val ways = mapOf("own-questions" to WayOut.OwnQuestions, "provider-not-set-up" to WayOut.Providers, "less-with-provider" to null, "never-asks" to null, "too-many" to null, "machine-cannot" to null)
        for ((n, way) in ways) {
            val b = bed(); val s = b.app.connections.view(b.key)!!.value.picture!!.schedules!!.first { it.what is ScheduleWhat.Start }
            b.app.changeSchedule(b.key, s); b.until("open") { b.app.talk.sheet.picture.value?.changesScheduled == true }; b.app.talk.sheet.removeKept(0); b.app.talk.sheet.type("Update them all."); b.until("can") { b.app.talk.sheet.picture.value!!.later.can }; b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }
            val f = b.app.scheduleForm.value!!; b.until("can be set") { f.picture.value.save.can }; val r = b.refused("schedule.put.answer~$n"); b.refuse("schedule.put") { r }; f.save()
            // How many there may be is the server's number, said in the sentence.
            b.until(n) { (f.picture.value.press as? Press.Refused)?.says.let { it == r.s("says") || n == "too-many" && "keeps 30 things" in it.orEmpty() } }; assertEquals(way, f.picture.value.wayOut, n)
            assertEquals(nebrio.isolated.FormField.of(r.s("field")), f.picture.value.wrongAt, n); assertEquals(n != "machine-cannot", f.picture.value.save.can, n)
            if (n == "own-questions") { f.wayOut(); b.until("they are asked") { b.app.askingOwn.value != null }; b.app.closeOwn(); b.until("closed") { b.app.askingOwn.value == null } }
            f.kind(Occasion.LimitLifts); b.until("gone with a change, $n") { f.picture.value.wrongAt == null && f.picture.value.wayOut == null && f.picture.value.press == Press.Ready }
        }
    }

    @Test fun `one of a kind only a newer server knows has two buttons, one to pause it and one to take it away`() {
        val b = bed(); val x = b.app.waiting(b.key).closing()
        b.schedules(b.sched { it["when"] = jobj("kind" to jstr("first_blossom")) })
        b.until("one") { x.picture.value.lines.count { it.key.startsWith("s|") } == 1 }
        val l = x.picture.value.lines.first { it.key.startsWith("s|") }
        assertEquals(WordsLater.unknownKind, l.change.why); assertFalse(l.runNow.can); assertTrue(l.pause.can); assertTrue(l.remove.can)
    }

    @Test fun `the server's time zone through summer time, and the phone's beside`() {
        val z = ZoneId.of("Europe/London")
        fun at(d: String, t: String) = LocalDate.parse(d).atTime(LocalTime.parse(t)).atZone(z).toInstant().toEpochMilli()
        // 28 March 2027: 01:00 becomes 02:00. 31 October 2027: 02:00 becomes 01:00.
        assertEquals(Instant.parse("2027-03-28T01:00:00Z").toEpochMilli(), ServerTimes.next(ScheduleWhen.Daily("01:30"), at("2027-03-28", "00:10"), z))
        assertEquals(Instant.parse("2027-10-31T00:30:00Z").toEpochMilli(), ServerTimes.next(ScheduleWhen.Daily("01:30"), at("2027-10-31", "00:10"), z))
        assertEquals(Instant.parse("2027-11-01T01:30:00Z").toEpochMilli(), ServerTimes.next(ScheduleWhen.Daily("01:30"), Instant.parse("2027-10-31T00:30:00Z").toEpochMilli(), z), "not the second 01:30")
        assertEquals(at("2027-05-10", "09:00"), ServerTimes.next(ScheduleWhen.Weekdays("09:00"), at("2027-05-07", "09:00"), z))
        val (s, p) = ServerTimes.words(at("2027-05-10", "09:00"), at("2027-05-10", "08:00"), z, "Europe/London", ZoneId.of("Asia/Tokyo"))
        assertEquals("09:00, London time", s); assertEquals("17:00 your time", p)
        assertNull(ServerTimes.words(at("2027-01-10", "09:00"), at("2027-01-10", "08:00"), z, "Europe/London", ZoneId.of("Africa/Abidjan")).second, "the same clock now")
        assertNull(ServerTimes.timeOfDay("31:05")); assertNull(ServerTimes.timeOfDay("17:60")); assertNull(ServerTimes.timeOfDay("noon")); assertEquals("07:20", ServerTimes.timeOfDay("7:20 ")); assertEquals("23:59", ServerTimes.timeOfDay("23:59"))
    }

    @Test fun `what costs is asked once, when it is set, in the server's words, and nothing is set without the yes`() {
        val b = bed(); val f = b.sendLater(); f.kind(Occasion.Daily); f.time("09:00"); b.until("can") { f.picture.value.save.can }
        val paid = b.refused("schedule.put.answer~paid"); val asks = paid.o("confirmation")
        b.refuse("schedule.put") { r -> if ((r.members["confirmed"] as? JsonArray)?.items.orEmpty().isEmpty()) paid else null }
        b.answer("schedule.put") { b.ok("schedule.put.answer") }
        f.save(); b.until("asked") { f.picture.value.question?.says == asks.s("says") }; assertFalse(f.picture.value.saved); assertEquals(1, b.requestsOf("schedule.put").size)
        f.yes(); b.until("set") { f.picture.value.saved }
        assertEquals(listOf(asks.s("id")), b.requestsOf("schedule.put").last().a("confirmed").items.map { it.text().trim('"') })
    }

    @Test fun `NS-16 the yeses come one after the other, each sent with the earlier ones, for one id, and a change asks again`() {
        val b = bed(); val f = b.sendLater()
        assertEquals(WordsLater.noDate, f.picture.value.save.why)
        f.kind(Occasion.ChosenDays); f.day(3, true); f.day(1, true); f.time("2:15")
        b.until("can") { f.picture.value.save.can }
        b.refuse("schedule.put") { r ->
            val yes = (r.members["confirmed"] as? JsonArray)?.items.orEmpty().map { it.text().trim('"') }
            fun ask(id: String) = b.refused("schedule.put.answer~needs-confirmation").also { it.o("confirmation")["id"] = jstr(id); it.o("confirmation")["says"] = jstr("Question $id.") }
            if ("cf-1" !in yes) ask("cf-1") else if ("cf-2" !in yes) ask("cf-2") else null
        }
        b.answer("schedule.put") { b.ok("schedule.put.answer") }
        f.save(); b.until("first") { f.picture.value.question != null }
        f.time("03:15")
        b.until("withdrawn") { f.picture.value.question == null }
        f.save(); b.until("first again") { f.picture.value.question != null }; f.yes()
        // The second question itself. The picture follows a step behind, so just any question could still be the first one's .
        b.until("second") { b.requestsOf("schedule.put").size == 3 && f.picture.value.question?.says == "Question cf-2." }; f.yes()
        b.until("set") { f.picture.value.saved }
        val r = b.requestsOf("schedule.put")
        assertEquals(1, r.map { it.s("scheduleId") }.toSet().size); assertTrue(r[0].s("scheduleId")!!.length in 8..64)
        assertEquals(listOf(emptyList(), emptyList(), listOf("cf-1"), listOf("cf-1", "cf-2")), r.map { q -> (q.members["confirmed"] as? JsonArray)?.items.orEmpty().map { it.text().trim('"') } })
        assertEquals("""{"kind":"days","days":[1,3],"time":"03:15"}""", Json.write(r[3].members["when"]!!))
    }

    @Test fun `an answer that never came is asked again as the same one`() {
        val b = bed(); val f = b.sendLater(); f.kind(Occasion.Daily); f.time("09:00"); b.until("can") { f.picture.value.save.can }
        b.answer("schedule.put") { b.ok("schedule.put.answer") }
        val held = b.s.holdBack { it.s("type") == "schedule.put" }
        f.save(); b.until("held") { held.count == 1 }
        b.live.drop()
        b.w.until("asked again", 60_000) { b.requestsOf("schedule.put").size >= 2 }
        held.let()
        b.w.until("set", 60_000) { f.picture.value.saved }
        assertEquals(1, b.requestsOf("schedule.put").map { it.s("scheduleId") }.toSet().size)
    }

    @Test fun `NS-17 what would ask at night is said when it is set, a past time isn't sent, changed elsewhere is read again`() {
        val b = bed(); val f = b.sendLater()
        val phone = b.p.platform.device.zone; val today = Instant.ofEpochMilli(b.w.clock.now()).atZone(phone)
        f.date(today.toLocalDate().minusDays(1)); f.time("10:00")
        b.until("past") { f.picture.value.save.why == WordsLater.past }
        f.save(); never("sent") { b.requestsOf("schedule.put").isNotEmpty() }
        f.kind(Occasion.LimitLifts); b.until("can") { f.picture.value.save.can }
        b.refuse("schedule.put") { b.refused("schedule.put.answer~would-ask") }
        f.save(); b.until("said") { (f.picture.value.press as? Press.Refused)?.says?.let { it == b.refused("schedule.put.answer~would-ask").s("says") } == true }
        // One that is there already, changed on another device meanwhile.
        val s = b.app.connections.view(b.key)!!.value.picture!!.schedules!!.first { it.what is ScheduleWhat.Message }
        b.app.changeSchedule(b.key, s); val g = b.app.scheduleForm.value!!
        b.refuse("schedule.put") { b.refused("schedule.put.answer~stale") }
        assertEquals("06:20", g.picture.value.time); g.time("09:45"); b.until("can") { g.picture.value.save.can }; g.save()
        b.until("stale") { g.picture.value.takeNew != null }
        assertEquals("sr-1", b.requestsOf("schedule.put").last().s("basedOn")); assertFalse(g.picture.value.save.can)
        b.schedules(b.sched { it["revision"] = jstr("rv-9"); it["when"] = jobj("kind" to jstr("daily"), "time" to jstr("07:00")) })
        b.until("newer") { b.app.connections.view(b.key)!!.value.picture!!.schedules!![0].revision == "rv-9" }
        g.takeNew(); b.until("taken") { g.picture.value.time == "07:00" && g.picture.value.save.can }
        g.save(); b.until("based on the new") { b.requestsOf("schedule.put").last().s("basedOn") == "rv-9" }
    }

    @Test fun `nothing of a new session gets lost by starting it later, nor by opening it again before`() {
        val b = bed(); val sh = b.app.talk.sheet
        val s = b.app.connections.view(b.key)!!.value.picture!!.schedules!!.first { it.what is ScheduleWhat.Start }
        b.app.changeSchedule(b.key, s)
        b.until("open") { sh.picture.value?.changesScheduled == true }
        val p = sh.picture.value!!
        assertEquals("/home/priya/code/choirbook", p.folder); assertEquals(Caution.AcceptEdits, p.caution); assertEquals(listOf("/home/priya/code/shared-fonts"), p.writeFolders); assertEquals(listOf("printing.md"), p.keptFiles)
        assertFalse(p.start.can, "changing one doesn't start one"); sh.start(); never("started") { b.requestsOf("session.start").isNotEmpty() }
        sh.removeKept(0); sh.type("Update them all."); b.until("can") { sh.picture.value!!.later.can }
        b.answer("schedule.put") { b.ok("schedule.put.answer") }
        b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }
        val f = b.app.scheduleForm.value!!
        b.until("can") { f.picture.value.save.can }; f.save()
        b.until("set") { b.requestsOf("schedule.put").size == 1 }
        val r = b.requestsOf("schedule.put").single()
        assertEquals(s.id, r.s("scheduleId")); assertEquals("sr-4", r.s("basedOn")); assertEquals("Update them all.", r.o("what").o("firstMessage").s("text"))
        assertEquals("days", r.o("when").s("kind"))
        b.until("the sheet closed") { sh.picture.value == null }
    }
}
