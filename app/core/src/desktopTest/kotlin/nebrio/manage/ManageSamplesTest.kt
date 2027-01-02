package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.everything
import nebrio.testing.copyDeep
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import nebrio.tools.ToolScope
import nebrio.tools.ToolSignInPicture
import nebrio.tools.WordsTools
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The contract's own answers and events, each through the page that asks for it: what comes of a press is said, never swallowed. */
class ManageSamplesTest : Base() {
    private val folder = "/home/priya/code/choirbook"
    private fun bed(edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything()(it); edit(it) }).closing()
    private fun JsonObject.yeses() = (members["confirmed"] as? JsonArray)?.items.orEmpty()
    /** Answers [type] with the sample [name], whatever it is: an ok, a refusal, or the question for a yes. */
    private fun Bed.plays(type: String, name: String) {
        val f = Fixtures.obj(name)
        if (f.members["refused"] != null) refuse(type) { refused(name) } else { refuse(type) { null }; s.policy = { nebrio.testing.FakeServer.Policy.Answer }; answer(type) { ok(name) } }
    }

    // ---- an agent's accounts

    @Test fun `every answer about accounts ends its press with a sentence of its own`() {
        val b = bed(); b.live.event(b.fx("accounts_changed")); val sc = b.app.agentAccounts(b.key, AgentKind.ClaudeCode).closing()
        b.until("both") { sc.picture.value.accounts.size == 2 && sc.picture.value.accounts.all { it.name != "" } }
        val work = sc.picture.value.accounts.first { WordsAgentAccounts.usual !in it.marks }.accountId
        // None runs with it, so that everything can be pressed.
        b.live.event(b.fx("accounts_changed") { e -> ((e.a("accounts").items[0] as JsonObject).a("accounts").items[1] as JsonObject)["running"] = nebrio.testing.jnum(0) })
        fun line() = sc.picture.value.accounts.first { it.accountId == work }
        b.until("free") { line().remove.can }
        fun press(type: String, sample: String, ownerAsked: Boolean, said: (Press) -> Boolean, f: () -> Unit) {
            // Two presses in a row may end alike: the answer waits until the page shows this one on its way, not the one before.
            b.plays(type, sample); val answer = b.s.holdBack { it.s("type") == type }; f()
            if (ownerAsked) { b.until("$sample: the owner") { b.app.owner.question.value != null }; b.app.owner.yes() }
            b.until("$sample sent") { answer.count == 1 && line().press.busy }; answer.let()
            b.until("$sample said, and not ${line().press}") { !line().press.busy && said(line().press) }
        }
        fun says(sample: String): (Press) -> Boolean = { p -> p is Press.Refused && p.says == Fixtures.obj(sample).o("refused").s("says") }
        val anyWords: (Press) -> Boolean = { p -> p is Press.Refused && p.says.isNotBlank() }
        val done: (Press) -> Boolean = { it is Press.Done && it.says.isNotBlank() }
        val use = "accounts.use"; val remove = "accounts.remove"; val rename = "accounts.rename"; val main = "accounts.set_main"
        for (x in listOf("managed", "not-signed-in")) press(use, "$use.answer~$x", true, says("$use.answer~$x")) { sc.use(work) }
        for (x in listOf("gone", "stale")) press(use, "$use.answer~$x", true, anyWords) { sc.use(work) }
        for (x in listOf("~already", "~unknown-extras")) press(use, "$use.answer$x", true, done) { sc.use(work) }
        for (x in listOf("in-use", "usual")) press(remove, "$remove.answer~$x", true, says("$remove.answer~$x")) { sc.remove(work) }
        for (x in listOf("", "~already", "~unknown-extras")) press(remove, "$remove.answer$x", true, done) { sc.remove(work) }
        press(rename, "$rename.answer~name-taken", false, says("$rename.answer~name-taken")) { sc.rename(work, "Press") }
        press(rename, "$rename.answer~gone", false, anyWords) { sc.rename(work, "Press") }
        press(rename, "$rename.answer~unknown-extras", false, done) { sc.rename(work, "Press") }
        press(main, "$main.answer~gone", false, anyWords) { sc.makeMain(work) }
        press(main, "$main.answer~unknown-extras", false, done) { sc.makeMain(work) }
        val signIn = "accounts.signin"
        for (x in listOf("busy", "machine-cannot")) press(signIn, "$signIn.answer~$x", true, says("$signIn.answer~$x")) { sc.signIn(work) }
        press(signIn, "$signIn.answer~gone", true, anyWords) { sc.signIn(work) }
        b.plays(remove, "$remove.answer~needs-confirmation"); sc.remove(work); b.until("the owner") { b.app.owner.question.value != null }; b.app.owner.yes()
        b.until("asked") { sc.picture.value.question?.says == Fixtures.obj("$remove.answer~needs-confirmation").o("refused").o("confirmation").s("says") }; sc.no()
        b.plays(signIn, "$signIn.answer~replaces"); sc.signIn(work); b.until("the owner") { b.app.owner.question.value != null }; b.app.owner.yes()
        b.until("asked") { sc.picture.value.question?.says == Fixtures.obj("$signIn.answer~replaces").o("refused").o("confirmation").s("says") }
    }

    @Test fun `every refusal to add an account keeps what was filled in and says why`() {
        val b = bed(); b.live.event(b.fx("accounts_changed")); val sc = b.app.agentAccounts(b.key, AgentKind.ClaudeCode).closing()
        b.until("both") { sc.picture.value.accounts.size == 2 }; sc.startAdding(); sc.addName("Press"); b.until("can") { sc.picture.value.adding?.add?.can == true }
        for (x in listOf("busy", "managed", "name-taken")) {
            b.plays("accounts.add", "accounts.add.answer~$x"); sc.add(); b.until("the owner") { b.app.owner.question.value != null }; b.app.owner.yes()
            b.until(x) { val a = sc.picture.value.adding!!; a.name == "Press" && a.add.can && (a.press as? Press.Refused)?.says == Fixtures.obj("accounts.add.answer~$x").o("refused").s("says") }
        }
    }

    @Test fun `every way a sign-in stands or ended has its words, and where nothing can be chosen the reason is said`() {
        val b = bed(); val sc = b.app.agentAccounts(b.key, AgentKind.ClaudeCode).closing()
        fun work() = sc.picture.value.accounts.firstOrNull { it.signingIn != null }?.signingIn
        val seen = HashSet<String>()
        for ((x, over) in listOf("checking" to false, "closed-too-early" to true, "not-allowed" to true, "sign-in-failed" to true, "sign-in-stopped" to true, "sign-in-timed-out" to true)) {
            b.live.event(b.fx("accounts_changed~changed-by-a-device")); b.until("none") { sc.picture.value.accounts.size == 2 && work() == null }
            b.live.event(b.fx("accounts_changed~$x")); b.until(x) { work()?.over == over }
            assertTrue(x, work()!!.words.isNotBlank() && seen.add(work()!!.words)); assertEquals(x, !over, work()!!.stop.can)
        }
        b.live.event(b.fx("accounts_changed~isolated-signing-in")); b.until("the isolated sessions' own") { sc.picture.value.isolated?.signingIn?.over == false }
        val codex = b.app.agentAccounts(b.key, AgentKind.Codex).closing()
        for (x in listOf("set-outside", "too-old")) { b.live.event(b.fx("accounts_changed~$x")); b.until(x) { !codex.picture.value.add.can && !codex.picture.value.add.why.isNullOrBlank() && codex.picture.value.add.why !in seen }; seen += codex.picture.value.add.why!! }
    }

    @Test fun `accounts stand by name, the main one first`() {
        val b = bed(); val sc = b.app.agentAccounts(b.key, AgentKind.ClaudeCode).closing()
        b.live.event(b.fx("accounts_changed") { e -> val l = (e.a("accounts").items[0] as JsonObject).a("accounts").items
            for ((id, n) in listOf("ac-z" to "zoo", "ac-a" to "Alto")) l.add((l[1] as JsonObject).copyDeep().also { it["accountId"] = jstr(id); it["name"] = jstr(n) }) })
        b.until("four") { sc.picture.value.accounts.size == 4 }
        val names = sc.picture.value.accounts.map { it.name }
        assertTrue(names.toString(), WordsAgentAccounts.main in sc.picture.value.accounts.first().marks)
        assertEquals(names.drop(1).sortedBy { it.lowercase() }, names.drop(1))
    }

    // ---- an agent's setup

    private fun Bed.setup(agent: AgentKind = AgentKind.ClaudeCode, at: String? = folder) = m.setup(key, agent, at).closing().also { s -> until("read") { s.picture.value.rows.isNotEmpty() } }

    @Test fun `a file that can't be written is said for each reason, and undo says that it is undone`() {
        val b = bed(); val s = b.setup(); val seen = HashSet<String>()
        for (x in listOf("broken-file", "is-link", "read-only")) {
            b.plays("setup.change", "setup.change.answer~$x"); s.setEveryday("default_model", "sonnet")
            b.until(x) { val p = s.picture.value.press as? Press.Refused; p != null && p.says.isNotBlank() && p.says !in seen }; seen += (s.picture.value.press as Press.Refused).says
        }
        b.plays("setup.undo", "setup.undo.answer"); s.undo(); b.until("undone") { s.picture.value.press == Press.Done(WordsSetup.undone) }
        b.plays("setup.text", "setup.text.answer"); s.showText(Level.User); b.until("text") { s.picture.value.text?.text == Fixtures.obj("setup.text.answer").o("ok").s("text") }
        // After a change with a secret in it the server offers no undo (NS-24): there is none to press.
        b.answer("setup.read") { b.ok("setup.read.answer").also { it["undo"] = jobj("possible" to jbool(false)) } }; s.read(); b.until("no undo") { s.picture.value.undo == null }
        s.undo(); never("undone again") { b.requestsOf("setup.undo").size > 1 }
    }

    @Test fun `an everyday choice is a switch only where one of just two means off`() {
        val b = bed(); fun choice(key: String, off: String?, vararg c: String) = jobj("key" to jstr(key), "value" to jstr(c.last()), "choices" to JsonArray(c.mapTo(ArrayList()) { jstr(it) }), "level" to jstr("user"), "counts" to jstr("new_sessions")).also { if (off != null) it["off"] = jstr(off) }
        b.answer("setup.read") { b.ok("setup.read.answer").also { it["everyday"] = JsonArray(arrayListOf(choice("two", "disabled", "disabled", "live"), choice("unsaid", null, "stable", "latest"), choice("web_search", "disabled", "disabled", "cached", "live"), choice("permission_mode", "plan", "plan", "default", "bypassPermissions"))) } }
        val rows = b.setup().picture.value.rows.filter { it.section == SetupRow.Section.Everyday }.associateBy { it.key }
        assertEquals(SetupRow.Turn("live", "disabled"), rows["two"]!!.turn)
        assertNull("which of two is on isn't guessed", rows["unsaid"]!!.turn); assertNull(rows["web_search"]!!.turn)
        assertEquals(listOf("plan", "default"), rows["permission_mode"]!!.choices)
    }

    @Test fun `a project's MCP server is let run for one folder and goes to that folder's own file`() {
        val b = bed(); b.answer("setup.change") { b.ok("setup.change.answer") }
        val home = b.setup(at = null); assertEquals(WordsTools.noFolder, home.picture.value.second!!.approveTool.why); assertEquals(WordsTools.noFolder, home.picture.value.second!!.switchTool.why)
        home.approveToolServer("db", true); home.switchToolServer("linear", false, ToolScope.Local); never("sent without a folder") { b.requestsOf("setup.change").isNotEmpty() }
        assertEquals(Press.Refused(WordsTools.noFolder, false), home.picture.value.press)
        val s = b.setup(); s.approveToolServer("db", false); b.until("one") { b.requestsOf("setup.change").size == 1 && s.picture.value.press is Press.Done }
        s.switchToolServer("linear", false, ToolScope.Local); b.until("two") { b.requestsOf("setup.change").size == 2 && s.picture.value.press is Press.Done }
        // Claude Code has no such switch for a person everywhere: nothing goes.
        s.switchToolServer("linear", false, ToolScope.User); never("for all projects") { b.requestsOf("setup.change").size > 2 }
        for ((sent, sample) in b.requestsOf("setup.change").zip(listOf("setup.change.request~tool-server-approve", "setup.change.request~tool-server-switch-local"))) { val want = Fixtures.obj(sample)
            assertEquals(sample, listOf("local", want.o("change").toString(), folder), listOf(sent.s("level"), sent.o("change").toString(), sent.s("folder"))) }
    }

    @Test fun `Codex keeps everything in its one file, and its skills are on or off`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~codex-cannot").also { it["cannot"] = JsonArray(ArrayList()); it["skills"] = JsonArray(arrayListOf(jobj("name" to jstr("pdf"), "state" to jstr("on")))) } }; b.answer("setup.change") { b.ok("setup.change.answer") }
        val s = b.setup(AgentKind.Codex, null); assertEquals(listOf("on", "off"), s.picture.value.rows.first { it.key == "pdf" }.choices)
        s.switchSkill("pdf", "name_only"); s.switchSkill("pdf", "user_only"); never("half on") { b.requestsOf("setup.change").isNotEmpty() }
        assertTrue(s.picture.value.second!!.switchTool.can)
        s.switchToolServer("linear", false, ToolScope.Local); b.until("one") { b.requestsOf("setup.change").size == 1 && s.picture.value.press is Press.Done }
        s.change(Level.User, SetupChange.PluginRemove("calendar")); b.until("two") { b.requestsOf("setup.change").size == 2 }
        assertEquals(Fixtures.obj("setup.change.request~tool-server-switch").o("change").toString(), b.requestsOf("setup.change")[0].o("change").toString())
        assertEquals(listOf("codex_config", "codex_config"), b.requestsOf("setup.change").map { it.s("level") })
    }

    @Test fun `a broken Codex file is shown with its reason and written nowhere`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~codex-broken") }
        val s = b.m.setup(b.key, AgentKind.Codex).closing(); b.until("read") { s.picture.value.files.any { it.second != null } }
        s.change(Level.User, SetupChange.SetSetting("model", "\"x\"")); b.until("said") { s.picture.value.press is Press.Refused }; never("sent") { b.requestsOf("setup.change").isNotEmpty() }
    }

    // ---- MCP servers

    @Test fun `every step and refusal of an MCP server's sign-in is said`() {
        val b = bed(); val s = b.m.toolSignIn(b.key, AgentKind.ClaudeCode, "village-calendar").closing(); b.until("can") { s.picture.value.start.can }
        b.plays("toolserver.signin.start", "toolserver.signin.start.answer~machine-cannot"); s.start()
        b.until("how at the computer") { (s.picture.value.press as? Press.Refused)?.says == Fixtures.obj("toolserver.signin.start.answer~machine-cannot").o("refused").s("says") }
        b.plays("toolserver.signin.start", "toolserver.signin.start.answer~gone"); s.start(); b.until("gone") { (s.picture.value.press as? Press.Refused)?.says == "It isn't there any more." }
        fun step(x: String) = b.fx("toolserver_signin_changed$x") { e -> (e.members["signIn"] as? JsonObject)?.let { it["name"] = jstr("village-calendar") } }
        b.live.event(step("~starting")); b.until("starting") { s.picture.value.stage == ToolSignInPicture.Stage.Starting && s.picture.value.canCancel }
        b.live.event(step("~unknown-step")); b.until("a step unknown") { s.picture.value.words == WordsTools.unknownStep && s.picture.value.canCancel }
        b.live.event(step("")); b.until("its page") { s.picture.value.canPaste }
        val at = "http://127.0.0.1:53771/callback?code=c0de&state=zz81"
        b.plays("toolserver.signin.finish", "toolserver.signin.finish.answer~wrong-address"); s.paste(at.toCharArray()); b.until("another's address") { s.picture.value.note == Fixtures.obj("toolserver.signin.finish.answer~wrong-address").o("ok").o("step").s("says") }
        b.plays("toolserver.signin.finish", "toolserver.signin.finish.answer~unknown-why"); b.until("can") { s.picture.value.canPaste }; s.paste(at.toCharArray()); b.until("a reason unknown") { b.requestsOf("toolserver.signin.finish").size == 2 && !s.picture.value.note.isNullOrBlank() }
        b.plays("toolserver.signin.finish", "toolserver.signin.finish.answer~gone"); b.until("can") { s.picture.value.canPaste }; s.paste(at.toCharArray()); b.until("over") { s.picture.value.note == WordsTools.gone }
        b.plays("toolserver.signin.cancel", "toolserver.signin.cancel.answer"); s.cancel(); b.until("called off") { b.requestsOf("toolserver.signin.cancel").size == 1 && !s.picture.value.press.busy }
        b.live.event(b.fx("toolserver_signin_changed~none")); b.until("none") { s.picture.value.stage == ToolSignInPicture.Stage.Start && s.picture.value.start.can }
    }

    @Test fun `what an MCP server offers is said to be unknown with the reason, and a gone one is said to be gone`() {
        val b = bed(); b.plays("toolserver.details", "toolserver.details.answer~unknown-why"); val d = b.m.toolServer(b.key, AgentKind.ClaudeCode, "village-calendar").closing()
        b.until("a reason unknown") { !d.picture.value.known && !d.picture.value.note.isNullOrBlank() }; val first = d.picture.value.note
        b.plays("toolserver.details", "toolserver.details.answer~gone"); d.read(); b.until("gone") { d.picture.value.note != first && !d.picture.value.note.isNullOrBlank() }
    }
}
