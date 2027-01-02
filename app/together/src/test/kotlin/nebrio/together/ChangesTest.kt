package nebrio.together

import kotlinx.coroutines.launch
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.EntryId
import nebrio.model.common.ServerKey
import nebrio.model.sessions.Place
import nebrio.model.wire.MoveAgent
import nebrio.talk.WordsFreedom
import nebrio.talk.ChangePart.Change
import nebrio.talk.ChatRow
import nebrio.talk.Press
import nebrio.talk.ViewedSession
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What a person does to a session. */
class ChangesTest : Bed() {
    /** Presses, says yes to whatever is asked, and waits until that very press has its end. */
    private fun ViewedSession.does(c: Change, what: ViewedSession.() -> Unit) {
        val before = now.changes.presses[c]
        what()
        eventually("$c done", 60, { "${now.changes.presses} ${now.changes.confirmation}" }) {
            now.changes.confirmation?.let { changes.confirm() }
            now.changes.trust?.let { changes.trust(true) }
            now.changes.presses[c].let { it !== before && (it is Press.Done || it is Press.Failed || it is Press.NotKnown) }
        }
        now.changes.presses[c].let { if (it !is Press.Done) throw AssertionError("$c: $it") }
    }
    /** As the owner's yes at the computer leaves it: Claude Code asks about this folder no more. */
    private fun trusted(h: Host, folder: File) {
        val file = File(h.home, ".claude.json")
        val all = if (file.exists()) org.json.JSONObject(file.readText()) else obj()
        file.writeText(all.put("projects", obj(folder.path to obj("hasTrustDialogAccepted" to true))).toString())
    }
    private fun begun(play: org.json.JSONObject, codex: Boolean = false, words: String = "hello"): Triple<Host, Phone, Pair<ServerKey, ViewedSession>> {
        val h = host(Computer(codex = codex)) { h -> h.project("shop", "a.txt" to "one\n"); h.play("claude", play); if (codex) h.play("codex", obj("trust" to "trust_this", "turns" to arr(turn(null, say("Codex here."))))) }
        val p = phone(); val key = p.pair(h)
        return Triple(h, p, key to p.begin(key, "${h.projects}/shop", words))
    }

    @Test fun `model, effort, freedom and name are changed`() {
        val (h, p, ks) = begun(play(turn(null, say("Hello.")), turn(null, say("Still here."))))
        val (key, s) = ks
        s.shows("rest") { says("Hello.") && all<ChatRow.AfterTurn>().size == 1 }
        s.changes.loadModels()
        s.shows("the models") { (now.changes.models?.models?.size ?: 0) > 1 }
        val other = s.now.changes.models!!.models.first { it.id.contains("sonnet") || it.label.contains("Sonnet") }
        s.does(Change.Model) { changes.setModel(other.id) }
        s.shows("the command in the chat") { all<ChatRow.Command>().any { it.line.startsWith("/model") } }
        s.does(Change.Model) { changes.setEffort("high") }
        s.does(Change.Caution) { changes.setCaution(Caution.AcceptEdits) }
        s.shows("the freedom above") { now.header.caution == WordsFreedom.name(Caution.AcceptEdits) }
        s.does(Change.Rename) { changes.rename("The shop") }
        s.shows("the name") { now.header.name.text == "The shop" }
        eventually("the name in the list") { p.card(s.sessionId.value)?.title?.text == "The shop" }
        s.write("and now?")
        s.shows("it goes on") { says("Still here.") }
        // The model above is the one that really answered last (`SessionSummary.model`).
        s.shows("the model above") { now.header.model?.contains("Sonnet") == true && now.header.effort?.contains("high", ignoreCase = true) == true }
        assertTrue(h.screens().any { it.contains("Still here.") })
    }

    @Test fun `a turn is stopped, the conversation cleared, gone back in, ended and picked up`() {
        val (h, p, ks) = begun(play(turn("hello", say("Hello.")), turn("long", obj("streams" to arr("I begin.", "Never said."), "until" to "never")), turn("held", say("Taken up.")), turn("second", say("Second.")), turn("third", say("Third.")), turn(null, say("Anew."))))
        val (key, s) = ks
        s.shows("rest") { says("Hello.") }
        s.write("long"); h.reached("never")
        s.shows("it can be stopped") { now.changes.stop.can }
        // Written behind the turn: the agent holds it, and takes it up once it is stopped. Then it was sent, and is never given back as not sent.
        s.write("held by the agent"); s.shows("in the agent's queue") { now.box.queue.any { it.text == "held by the agent" } }
        eventually("typed there", more = { h.screens().last() }) { h.screens().any { it.contains("held by the agent") } }
        s.does(Change.Stop) { changes.stop() }
        s.shows("taken up next, once") { says("Taken up.") && now.box.queue.isEmpty() && all<ChatRow.Person>().count { it.text == "held by the agent" } == 1 }
        never("given back as not sent", 2500) { s.now.box.returned.isNotEmpty() }
        s.shows("at rest again") { now.header.state?.kind?.name == "Resting" || now.header.state?.kind?.name == "Done" }
        s.box.type("")
        s.write("second"); s.shows("second") { says("Second.") }
        s.write("third"); s.shows("third") { says("Third.") }
        // Back to before the third.
        val third = s.all<ChatRow.Person>().last()
        s.changes.goBackPreview(EntryId(third.id))
        s.shows("what it would undo") { now.changes.goBackPreview?.undoes != null || now.changes.goBackPreview?.press is Press.Failed }
        assertTrue(s.now.changes.goBackPreview!!.undoes!!.contains("Kept: all changes in files"))
        s.does(Change.GoBack) { changes.goBack() }
        s.shows("back there, its words in the box") { all<ChatRow.Person>().none { it.text == "third" } && now.box.text == "third" }
        s.box.type("")
        val before = s.sessionId.value
        // Its terminal is open meanwhile, and follows it.
        val out = StringBuffer(); kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { s.terminal.output.collect { out.append(it) } }
        s.terminal.open(); eventually("the terminal", 20, { "${s.terminal.picture.value}" }) { s.terminal.picture.value is nebrio.talk.TerminalPicture.Open }
        s.does(Change.Clear) { changes.clear() }
        s.shows("a fresh one") { sessionId.value != before && rows.none { it is ChatRow.Person } }
        s.write("anything"); s.shows("anew") { says("Anew.") }
        eventually("its terminal shows the fresh one", 20, { "$out".takeLast(800) }) { "Anew." in out }
        assertTrue(s.terminal.picture.value is nebrio.talk.TerminalPicture.Open)
        s.terminal.close()
        assertTrue("only a job can be ended from here", !s.now.changes.end.can)
        s.write("/exit")
        s.shows("it ended") { now.changes.pickUp.can }
        s.does(Change.PickUp) { changes.pickUp() }
        s.shows("it runs again") { !now.changes.pickUp.can && now.changes.clear.can }
        s.write("once more"); s.shows("goes on, and has ended its turn") { all<ChatRow.Reply>().size >= 2 && rows.last() is ChatRow.AfterTurn }
        // Its last lines are written by then: one that is used again comes back to the list.
        Thread.sleep(1_000)
        // The page has nothing more to show of it once it is off, not even the press.
        s.changes.takeOff()
        eventually("off the list", 30, { "${s.now.changes.presses} ${p.card(s.sessionId.value)}" }) { s.now.changes.confirmation?.let { s.changes.confirm() }; p.card(s.sessionId.value) == null }
    }

    @Test fun `a question is asked aside, and a session moves to the other agent from one of its messages on`() {
        val (h, p, ks) = begun(play(turn("walnut", say("A walnut table it is.")), turn("stool", say("And a stool.")), turn(null, say("Aside or not."))), codex = true, words = "make a walnut table")
        val (key, s) = ks
        s.shows("rest") { says("A walnut table it is.") && all<ChatRow.AfterTurn>().size == 1 }
        s.write("now a stool"); s.shows("rest again") { says("And a stool.") && all<ChatRow.AfterTurn>().size == 2 }
        s.box.askAside("What is this?")
        s.shows("the answer aside") { now.box.side.answer != null || now.box.side.press is Press.Failed }
        s.box.closeAside()
        val from = s.sessionId.value
        // Each message of the person's is offered to begin at, the newest first.
        s.changes.openHandOver(); s.shows("what it could be told") { now.changes.handOver?.from?.size == 2 }
        val sheet = s.now.changes.handOver!!; val free = sheet.cautions.first().caution
        assertTrue("$sheet", "stool" in sheet.from.first().words && "walnut" in sheet.from.last().words)
        // Codex was never asked whether it may work in this folder: nothing is told and nothing ends for a move that can't be, and the way to it is said.
        s.changes.moveAgent(MoveAgent.Tell.From(sheet.from.first().entry), null, free)
        s.shows("refused with the way") { now.changes.presses[Change.MoveAgent].let { it is Press.Failed && it.says.contains("Start a session of Codex there once") } }
        assertTrue(p.session(key, from) != null && s.sessionId.value == from)
        // Codex puts that question in its own window, and it is answered there.
        val c = p.begin(key, "${h.projects}/shop", "hello") { it.pickAgent(AgentKind.Codex) }
        eventually("Codex's question", more = { "${h.screens()}" }) { h.screens().any { "Trust this folder?" in it } }
        c.terminal.open(); eventually("its terminal", more = { "${c.terminal.picture.value}" }) { c.terminal.picture.value is nebrio.talk.TerminalPicture.Open }
        c.terminal.type("\r")
        eventually("trusted", more = { "${h.screens()}" }) { File(h.home, ".codex/config.toml").readText().contains("trust_level = \"trusted\"") }
        c.terminal.close()
        // The server says who gets to read how much before anything is told: all of it is more than from the last message on.
        fun asked(tell: MoveAgent.Tell): Int {
            s.changes.moveAgent(tell, null, free); s.shows("asked first") { now.changes.confirmation != null }
            val q = s.now.changes.confirmation!!.says; assertTrue(q, "Codex" in q)
            s.changes.decline(); s.shows("put away") { now.changes.confirmation == null }
            return Regex("(\\d+) messages?").find(q)!!.groupValues[1].toInt()
        }
        assertTrue(asked(MoveAgent.Tell.All) > asked(MoveAgent.Tell.From(sheet.from.first().entry)))
        assertTrue("a no tells nothing", s.sessionId.value == from)
        s.does(Change.MoveAgent) { changes.moveAgent(MoveAgent.Tell.From(sheet.from.first().entry), null, free) }
        s.shows("it is Codex now") { sessionId.value != from && now.header.agent == "Codex" }
        eventually("only the newest listed, and pointing back", more = { "${p.picture(key).sessions.values}" }) { p.session(key, from) == null && p.session(key, s.sessionId.value)?.cameFrom != null }
        // A message written now is answered by Codex, in the session begun for it.
        s.write("Go on, please."); s.shows("Codex goes on") { says("Codex here.") }
    }

    @Test fun `a job begun at the computer is seen, answers, is ended, picked up and taken off`() {
        val h = host { h -> h.play("claude", play(turn("make", say("Made.")), turn("more", say("More.")))) }
        val dir = h.project("shop", "a.txt" to "one\n")
        val p = phone(); val key = p.pair(h)
        trusted(h, dir)
        val said = h.agent(dir, "--bg", "--name", "maker", "--", "make it")
        eventually("the job in the list", 30, { "$said\n${p.picture(key).sessions.values}" }) { p.picture(key).sessions.values.any { it.place == Place.BackgroundJob } }
        val id = p.picture(key).sessions.values.first { it.place == Place.BackgroundJob }.id
        val s = p.app.session(key, id)
        s.shows("what it said") { says("Made.") }
        s.does(Change.End) { changes.end() }
        s.shows("it ended") { now.changes.pickUp.can }
        s.does(Change.PickUp) { changes.pickUp() }
        s.shows("it runs in a terminal of the server's") { !now.changes.pickUp.can }
        s.write("more"); s.shows("goes on") { says("More.") }
    }

    @Test fun `jobs of an older version than the one installed are begun again after a yes`() {
        val turns = arr(turn("make", say("Made.")), turn(null, say("More.")))
        val h = host { h -> h.play("claude", obj("version" to "2.1.340", "update" to obj("to" to "2.1.342"), "turns" to turns)) }
        val dir = h.project("shop", "a.txt" to "one\n"); val p = phone(); val key = p.pair(h)
        trusted(h, dir)
        h.agent(dir, "--bg", "--name", "maker", "--", "make it")
        eventually("the job in the list", 30, { "${p.picture(key).sessions.values}" }) { p.picture(key).sessions.values.any { it.place == Place.BackgroundJob } }
        val s = p.app.session(key, p.picture(key).sessions.values.first { it.place == Place.BackgroundJob }.id); s.shows("what it said") { says("Made.") }
        // Claude Code is brought up to date from here meanwhile; the job runs on with the old one.
        val u = p.app.manage.agentUpdate(key, nebrio.model.accounts.KeptCurrent.ClaudeCode); h.order("newest", "newest" to obj("claude_code" to "2.1.342")); h.later(11 * 60_000L)
        eventually("a newer one", 60, { "${u.picture.value}" }) { if (u.picture.value.canLook && u.picture.value.press !is nebrio.manage.Press.OnItsWay && u.picture.value.newer == null) { u.check(); Thread.sleep(500) }; u.picture.value.newer != null && u.picture.value.canUpdate }
        u.start(); eventually("updated", 40, { "${u.picture.value}" }) { u.picture.value.question?.let { u.yes() }; h.later(1_000); Thread.sleep(250); u.picture.value.installed.contains("2.1.342") }; u.close()
        fun card() = p.app.home.home.picture.value.notices.firstOrNull { it.kind == nebrio.home.NoticeCard.Kind.JobsBehind }
        eventually("the first page says so", 60, { "${p.picture(key).agents}\n${p.session(key, s.sessionId.value)}\n${h.log().takeLast(1000)}" }) { card() != null }
        val c = card()!!; p.app.home.home.act(c, c.actions.single())
        eventually("asked first") { p.app.home.home.picture.value.confirming != null }; p.app.home.home.confirm(true)
        eventually("begun again", 60, { "${p.app.home.home.picture.value.confirming} ${p.session(key, s.sessionId.value)}\n${h.log().takeLast(1500)}" }) { p.app.home.home.picture.value.confirming?.let { p.app.home.home.confirm(true) }; card() == null }
        eventually("still a job, of the new version", 20, { "${p.session(key, s.sessionId.value)}" }) { p.session(key, s.sessionId.value)!!.let { it.place == Place.BackgroundJob && !it.agentBehind } }
    }
}
