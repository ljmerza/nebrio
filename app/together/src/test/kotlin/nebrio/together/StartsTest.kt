package nebrio.together

import nebrio.later.WaitingLine
import nebrio.later.Occasion
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.AtStake
import nebrio.model.device.LastScreen
import nebrio.talk.ChatRow
import nebrio.talk.LocalFileRef
import nebrio.talk.StartSheet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalTime

/** Starting: every choice of the sheet, a new project, and everything that is set to go later. */
class StartsTest : Bed() {
    @Test fun `a session starts with all that was chosen, a file and the mode that never asks`() {
        val h = host { h -> h.project("shop", "a.txt" to "1"); h.play("claude", obj("trust" to "trust_this", "turns" to arr(turn("look", say("Seen."), obj("tool" to "Bash", "input" to obj("command" to "touch x"), "output" to "", "ask" to obj()), say("Done without a question.")), turn(null, say("Yes."))))) }
        val p = phone(); val key = p.pair(h)
        p.localFiles.put("plan", "Two shelves.".toByteArray())
        var asked = ""
        val s = p.begin(key, "${h.projects}/shop", "look at this") { sh: StartSheet ->
            eventually("the models", more = { "${sh.picture.value?.models}" }) { (sh.picture.value?.models?.models?.size ?: 0) > 1 }
            sh.takeModel(sh.picture.value!!.models!!.models.first { it.id.contains("sonnet") }.id); sh.pickEffort("high"); sh.pickCaution(Caution.SkipAsking)
            sh.attach(LocalFileRef("plan", "plan.txt", "text/plain", LocalFileRef.Kind.File))
            sh.start()
            eventually("the server's question", 30, { "${sh.picture.value}" }) { sh.picture.value?.confirmation != null }
            asked = sh.picture.value!!.confirmation!!.says
            // Before an agent that never asks: what it would have in its hands here, a line each.
            sh.picture.value!!.confirmation!!.let { c -> assertTrue("$c", c.stakesTitle != null && c.stakes.isNotEmpty()) }
            sh.decline(); eventually("back in the sheet") { sh.picture.value?.confirmation == null }
        }
        assertTrue(asked, Regex("(won't|will not) ask").containsMatchIn(asked))
        s.shows("it went through unasked", 40) { says("Done without a question.") }
        val told = s.all<ChatRow.Person>().single(); assertEquals("look at this", told.text); assertEquals(listOf("plan.txt"), told.attachments)
        val card = p.session(key, s.sessionId.value)!!
        assertEquals(Caution.SkipAsking, card.caution); eventually("its effort", 15, { "${p.session(key, s.sessionId.value)}\n${h.screens()}" }) { p.session(key, s.sessionId.value)!!.effort == "high" }; eventually("its model", 10, { "${p.session(key, s.sessionId.value)}" }) { p.session(key, s.sessionId.value)!!.model.toString().contains("sonnet") }
        assertTrue("trust was written down", File(h.home, ".claude.json").readText().contains("hasTrustDialogAccepted"))
    }

    @Test fun `before an agent stops asking it is said what is at stake in this folder, and the same work can go isolated on a copy instead`() {
        val h = host(Computer(docker = true)); val dir = h.repo("choirbook", "Begin" to mapOf("cut.py" to "x = 0\n".toByteArray()))
        File(dir, ".git/config").appendText("[remote \"origin\"]\n\turl = https://github.com/priya/choirbook.git\n[user]\n\tname = Priya Example\n\temail = priya@example.org\n")
        File(dir, "cut.py").writeText("x = 1\n"); File(dir, "notes.txt").writeText("not committed\n")
        val p = phone(); val key = p.pair(h); h.turnIsolationOn(p, key)
        val s = p.begin(key, dir.path, "Cut the songs") { sh ->
            sh.pickCaution(Caution.SkipAsking); eventually("can be pressed", more = { "${sh.picture.value}" }) { sh.picture.value!!.start.can }; sh.start()
            eventually("the server's question", 30, { "${sh.picture.value}" }) { sh.picture.value?.confirmation != null }
            val c = sh.picture.value!!.confirmation!!
            assertTrue("$c", c.stakes.any { "2 changed files aren't committed" in it } && c.stakes.any { "exist" in it && "on this computer only" in it } && c.stakes.any { "github.com" in it } && c.stakes.any { "whole network" in it })
            assertEquals("$c", setOf(AtStake.Safer.Copy, AtStake.Safer.Isolated), c.safer.map { it.way }.toSet())
            assertTrue("nothing has started by it", p.picture(key).sessions.isEmpty())
            sh.saferInstead(AtStake.Safer.Copy)
            eventually("an isolated start on a copy", more = { "${sh.picture.value}" }) { sh.picture.value!!.let { it.confirmation == null && it.sealed && it.isolated?.onCopy?.on == true && it.start.can } }
        }
        s.shows("its answer", 60) { says("Seen to: ") }
        assertEquals(dir.path, p.session(key, s.sessionId.value)!!.sealed!!.copy!!.real)
        assertEquals("x = 1\n", File(dir, "cut.py").readText())
        // The same before a session that runs is let off asking.
        val t = p.begin(key, h.project("shop", "a.txt" to "1").path, "hello"); t.shows("its answer", 30) { all<ChatRow.AfterTurn>().size == 1 }
        // In its first moments the server hasn't looked yet at what it set going, and would ask about that first.
        eventually("what it set going is known", 60) { p.session(key, t.sessionId.value)?.awaited != null }
        t.changes.setCaution(Caution.SkipAsking)
        t.shows("asked, with what is at stake", 30) { now.changes.confirmation?.let { c -> c.stakesTitle != null && c.stakes.any { "isn't a git repository" in it } } == true }
        t.changes.decline(); t.shows("as it was") { now.changes.confirmation == null }
        assertEquals(Caution.Ask, p.session(key, t.sessionId.value)!!.caution)
    }

    @Test fun `a folder beside the projects is found by its name, and a session begins in it without a yes`() {
        val h = host { h -> h.project("shop", "a.txt" to "1"); File(h.home, "music/hymnal").mkdirs(); File(h.home, "music/.ssh/hymnal-key").mkdirs(); h.play("claude", play(turn(null, say("Found it.")))) }
        val p = phone(); val q = phone("Second phone"); val key = p.pair(h); val other = q.pair(h)
        fun Phone.sheet(k: nebrio.model.common.ServerKey): StartSheet { app.talk.newSessions.begin(k, null, "sing", emptyList()); return app.talk.sheet.also { sh -> eventually("the sheet") { sh.picture.value?.server == k } } }
        fun StartSheet.found(words: String): List<String> { suggest(words); Thread.sleep(50); eventually("an answer", more = { "${picture.value}" }) { picture.value!!.folderPress == nebrio.talk.Press.Idle }; return picture.value!!.folders.map { it.path } }
        val sh = p.sheet(key)
        val at = File(h.home, "music/hymnal").path
        assertEquals("the closed place beside it is never named", listOf(at), sh.found("hymnal"))
        assertEquals("another phone finds it, too", listOf(at), q.sheet(other).found("hymn"))
        val s = p.begin(key, at, "sing"); s.shows("it works there", 30) { says("Found it.") }
        assertEquals(at, p.session(key, s.sessionId.value)!!.projectFolder)
    }

    @Test fun `a new project is made and Codex starts in it`() {
        val h = host(Computer(codex = true)) { h -> h.play("codex", play(turn(null, say("Codex here.")))) }
        val p = phone(); val key = p.pair(h); val sh = p.app.talk.sheet
        p.app.talk.newSessions.begin(key, null, "start it", emptyList())
        eventually("the sheet") { sh.picture.value?.server == key }
        sh.createProject("orchard")
        eventually("its folder chosen", 20, { "${sh.picture.value}" }) { sh.picture.value?.folder?.endsWith("/orchard") == true }
        assertTrue(File(h.projects, "orchard").isDirectory)
        sh.pickAgent(AgentKind.Codex)
        eventually("a start", more = { "${sh.picture.value}" }) { sh.picture.value?.start?.can == true && sh.picture.value?.agent == AgentKind.Codex }
        sh.start()
        eventually("on it", 40, { "${sh.picture.value}" }) { sh.picture.value?.trust?.let { sh.trust(true) }; sh.picture.value?.confirmation?.let { sh.confirm() }; p.app.screen.value is LastScreen.Screen.Session }
        val at = p.app.screen.value as LastScreen.Screen.Session
        val c = p.app.session(at.server, at.sessionId)
        eventually("Codex", 30, { "$at ${p.picture(key).sessions.keys} ${c.rows}\n${h.screens()}\n${h.root.walk().filter { it.name == "heard.jsonl" || it.name == "server.log" }.map { it.readText().take(2500) }.toList()}" }) { c.says("Codex here.") }
    }

    @Test fun `a message goes at its time, again and again, paused, at once, changed and taken away`() {
        val h = host { h -> h.project("shop", "a.txt" to "1"); h.play("claude", play(turn("water", say("Watered.")), turn("weed", say("Weeded.")), turn(null, say("Hello.")))) }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("rest") { says("Hello.") }
        val id = s.sessionId.value; val list = p.app.waiting(key)
        fun lines() = list.picture.value.lines
        fun set(words: String, kind: Occasion, more: (nebrio.later.ScheduleForm) -> Unit = {}) {
            p.app.sendLater(key, id, words); val f = p.app.scheduleForm.value!!
            f.kind(kind); more(f)
            eventually("can be set", more = { "${f.picture.value}" }) { f.picture.value.save.can }
            f.save(); eventually("set", 20, { "${f.picture.value}" }) { f.picture.value.question?.let { f.yes() }; f.picture.value.saved }
            p.app.closeSchedule()
        }
        val inTwo = LocalTime.now().plusMinutes(2)
        set("water the plants", Occasion.Once) { f -> f.date(if (inTwo.isBefore(LocalTime.now())) LocalDate.now().plusDays(1) else LocalDate.now()); f.time("%02d:%02d".format(inTwo.hour, inTwo.minute)) }
        eventually("it waits", more = { "${list.picture.value}" }) { lines().singleOrNull()?.mark == WaitingLine.Mark.Waiting }
        h.later(3 * 60_000L); p.clock.putOn(3 * 60_000L)
        s.shows("it went", 40) { says("Watered.") && all<ChatRow.Person>().any { it.text == "water the plants" } }
        eventually("and is over", 20, { "${lines()}" }) { lines().none { it.mark == WaitingLine.Mark.Waiting } }
        set("weed the beds", Occasion.Daily) { f -> f.time("06:00") }
        eventually("tomorrow") { lines().any { it.words.contains("weed") && it.next != null } }
        val k = lines().first { it.words.contains("weed") }.key
        fun line() = lines().first { it.key == k }
        list.pause(k); eventually("paused", 20, { "${line()}" }) { line().mark == WaitingLine.Mark.Paused }
        eventually("can go on") { line().startAgain.can }; list.startAgain(k); eventually("goes on", 20, { "${line()}" }) { line().mark == WaitingLine.Mark.Waiting }
        eventually("now") { line().runNow.can }; list.runNow(k)
        s.shows("it went at once", 40) { says("Weeded.") }
        eventually("can be changed", 20, { "${line()}" }) { line().change.can }; list.change(k)
        val f = p.app.scheduleForm.value!!; f.type("weed the other beds"); f.kind(Occasion.ChosenDays); f.day(1, true); f.day(3, true); f.time("07:30")
        eventually("can be saved", more = { "${f.picture.value}" }) { f.picture.value.save.can }; f.save(); eventually("changed", 20, { "${f.picture.value}" }) { f.picture.value.question?.let { f.yes() }; f.picture.value.saved }; p.app.closeSchedule()
        eventually("as changed", 20, { "${line()}" }) { line().words.contains("other beds") }
        eventually("can go") { line().remove.can }; list.remove(k)
        eventually("gone", 20, { "${list.picture.value}" }) { list.picture.value.question?.let { list.yes() }; lines().none { it.key == k } }
        list.close()
    }

    @Test fun `a session is set to start later, changed in the sheet, and starts at its time`() {
        val h = host { h -> h.project("shop", "a.txt" to "1"); h.play("claude", obj("trust" to "trust_this", "turns" to arr(turn(null, say("Good morning."))))) }
        val p = phone(); val key = p.pair(h); val sh = p.app.talk.sheet
        // Where the agent was never trusted nothing can start with nobody there: a session was in it once.
        val first = p.begin(key, "${h.projects}/shop", "hello"); first.shows("a first one") { says("Good morning.") }
        first.write("/exit"); first.shows("over", 30) { now.changes.pickUp.can }; first.changes.takeOff(); eventually("off the list", 20) { p.picture(key).sessions.isEmpty() }
        p.localFiles.put("list", "Milk.".toByteArray())
        p.app.talk.newSessions.begin(key, "${h.projects}/shop", "make the list", listOf(LocalFileRef("list", "list.txt", "text/plain", LocalFileRef.Kind.File)))
        eventually("can be set for later", more = { "${sh.picture.value}" }) { sh.picture.value?.later?.can == true }
        p.app.startLater(); eventually("the form", 20, { "${sh.picture.value}" }) { p.app.scheduleForm.value != null }
        val f = p.app.scheduleForm.value!!; val at = LocalTime.now().plusMinutes(2)
        f.kind(Occasion.Once); f.date(LocalDate.now().plusDays(1)); f.time("%02d:%02d".format(at.hour, at.minute))
        eventually("can be set", more = { "${f.picture.value}" }) { f.picture.value.save.can }
        f.save(); eventually("set", 20, { "${f.picture.value}" }) { f.picture.value.question?.let { f.yes() }; f.picture.value.saved }
        p.app.closeSchedule()
        val list = p.app.waiting(key); eventually("it waits", more = { "${list.picture.value}" }) { list.picture.value.lines.singleOrNull()?.files != null }
        h.later(24 * 3_600_000L + 180_000L); p.clock.putOn(24 * 3_600_000L + 180_000L)
        eventually("it started by itself", 60, { "${list.picture.value.lines}\n${h.log().takeLast(1500)}" }) { p.picture(key).sessions.isNotEmpty() }
        val s = p.app.session(key, p.picture(key).sessions.values.first().id)
        s.shows("with its words and file", 40) { says("Good morning.") && all<ChatRow.Person>().single().let { it.text == "make the list" && it.attachments.size == 1 } }
        list.close()
    }
}
