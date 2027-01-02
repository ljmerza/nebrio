package nebrio.manage

import nebrio.manage.testing.Bed
import nebrio.manage.testing.agent
import nebrio.manage.testing.agentIn
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.a
import nebrio.testing.bool
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Keeping the three programs current (PROTOCOL.md §6.11), against the contract's own samples. */
class AgentUpdateTest : Base() {
    private fun Bed.page(p: KeptCurrent = KeptCurrent.ClaudeCode) = m.agentUpdate(key, p).closing()
    private fun JsonObject.yeses() = (members["confirmed"] as? JsonArray)?.items.orEmpty()
    /** Refuses with [question] until the yes comes with the request. */
    private fun Bed.asks(type: String, question: String) = refuse(type) { if (it.yeses().isEmpty()) refused(question) else null }
    private val AgentUpdateScreen.now get() = picture.value

    // ---- looking and updating now

    @Test fun `A-49 AS-24 an update goes on while the phone is away, and the page then says which version is there`() {
        val b = Bed().closing()
        val u = b.page()
        b.until("can update") { u.now.canUpdate }
        assertEquals("2.1.342 is available.", u.now.newer)
        b.asks("agent.update.start", "agent.update.start.answer~needs-confirmation")
        u.start()
        b.until("asked") { u.now.question != null }
        assertEquals("claude update", u.now.question!!.command)
        assertTrue(u.now.question!!.says.contains("they keep the version they began with"))
        u.yes()
        b.until("started") { b.requestsOf("agent.update.start").size == 2 }
        b.requestsOf("agent.update.start").forEach { assertTrue("the phone names no version: ${it.members.keys}", it.members.keys - setOf("type", "requestId", "agent", "confirmed") == emptySet<String>()) }
        b.until("output") { u.now.output.isNotEmpty() }
        val old = b.s.snapshotEdit
        b.s.snapshotEdit = { snap -> old(snap); val a = snap.agentIn(); a["version"] = jstr("2.1.342")
            a.o("update").a("history").items.add(0, jobj("from" to jstr("2.1.340"), "to" to jstr("2.1.342"), "result" to jstr("changed"), "how" to jstr("tap"), "at" to jnum(b.w.clock.now()))) }
        b.s.lives.last().drop()
        b.until("reconnected") { u.now.installed == "Claude Code 2.1.342 is installed." }
        assertEquals("2.1.342, after 2.1.340.", u.now.history.first().words)
        assertTrue(u.now.history.first().at, u.now.history.first().at.endsWith(", by you"))
        assertNull(u.now.newer)
    }

    // The case is A-50; `WALK.md` names this test by the number it had before.
    @Test fun `A-50 TS-120 what an update came to follows the version found, not the updater's word`() {
        val b = Bed().closing()
        val u = b.page()
        b.live.event(b.fx("agent_changed~update-gave-up"))
        b.until("drawn") { u.now.history.size == 3 }
        assertEquals("Still 2.1.340: the update failed.", u.now.history[0].words)
        assertEquals("The updater said: no write permission for /opt/node/lib.", u.now.history[0].says)
        assertTrue(u.now.history[0].at.endsWith(", by Nebrio itself"))
        assertEquals("Still 2.1.340, though the updater said it was done.", u.now.history[1].words)
        assertTrue(u.now.history[2].at.endsWith(", at the computer"))
        assertEquals(WordsAgentUpdate.gaveUp("2.1.342"), u.now.upkeep!!.gaveUp)
        assertTrue("a tap may try again", u.now.canUpdate)
        b.agent { a -> a.o("update").a("history").items.add(0, jobj("from" to jstr("2.1.338"), "to" to jstr("2.1.340"), "result" to jstr("failed"), "how" to jstr("switch"), "at" to jnum(b.w.clock.now()))) }
        b.until("both said") { u.now.history.first().words == "2.1.340, after 2.1.338, though the updater said it had failed." }
    }

    @Test fun `Codex installed by another user can't be updated from here, and gives the command`() {
        val b = Bed().closing()
        b.agent("codex") { a -> a.o("update")["fromPhone"] = jobj("possible" to jbool(false), "says" to jstr("Codex was installed by another user."), "command" to jstr("npm i -g @openai/codex")) }
        val u = b.page(KeptCurrent.Codex)
        b.until("drawn") { u.now.notFromPhone != null }
        assertFalse(u.now.canUpdate)
        assertTrue(u.copyCommand())
        assertEquals("npm i -g @openai/codex", b.p.clipboard.copied.single())
    }

    @Test fun `a newest version that couldn't be learned is never said to be the newest`() {
        val b = Bed().closing()
        val u = b.page()
        b.agent { a -> a.o("update").also { it["standing"] = jstr("cannot_tell"); it["newest"] = jstr("2.1.342") } }
        b.until("can't tell") { u.now.standing == WordsAgentUpdate.cannotTell }
        assertNull(u.now.newer); assertFalse(u.now.canUpdate)
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("the agent's page") { page.picture.value.installed }
        assertNull(page.picture.value.update)
        b.agent { a -> a.o("update")["standing"] = jstr("current") }
        b.until("the newest") { u.now.standing == WordsAgentUpdate.current }
    }

    @Test fun `a look is a tap, asks nothing and says that it was made`() {
        val b = Bed().closing()
        val u = b.page()
        b.until("can look") { u.now.canLook }
        u.check()
        b.until("looked") { u.now.press == Press.Done(WordsAgentUpdate.looked) }
        assertEquals("claude_code", b.requestsOf("agent.update.check").single().s("agent"))
        assertTrue(b.requestsOf("agent.update.start").isEmpty())
    }

    // ---- the switch

    @Test fun `TS-116 TS-118 turning the switch on makes sure of the owner, then shows the server's yes whole`() {
        val b = Bed().closing()
        val u = b.page()
        b.until("off") { u.now.upkeep?.switch?.on == false }
        b.asks("agent.update.switch", "agent.update.switch.answer~needs-confirmation")
        u.keep(true)
        b.until("the owner") { b.app.owner.question.value != null }
        assertEquals("Update Claude Code automatically?", b.app.owner.question.value!!.title)
        b.app.owner.no()
        never("without the owner") { b.requestsOf("agent.update.switch").isNotEmpty() }
        b.until("can again") { u.now.upkeep!!.switch!!.offer.can }
        u.keep(true)
        b.until("the owner again") { b.app.owner.question.value != null }
        b.app.owner.yes()
        b.until("the server asks") { u.now.question != null }
        assertEquals(b.refused("agent.update.switch.answer~needs-confirmation").o("confirmation").s("says"), u.now.question!!.says)
        assertTrue(b.requestsOf("agent.update.switch").single().yeses().isEmpty())
        u.yes()
        b.until("sent") { b.requestsOf("agent.update.switch").size == 2 }
        val sent = b.requestsOf("agent.update.switch").last()
        assertEquals("cf-agent-upkeep-on-1", (sent.yeses().single() as nebrio.model.wire.JsonString).value)
        assertEquals("only the program and on or off", setOf("type", "requestId", "agent", "on", "confirmed"), sent.members.keys.toSet())
    }

    @Test fun `turning the switch off asks nothing`() {
        val b = Bed().closing()
        val u = b.page()
        b.live.event(b.fx("agent_changed~update-waiting"))
        b.until("on") { u.now.upkeep?.switch?.on == true }
        assertEquals("Turned on on Priya's phone.", u.now.upkeep!!.onBy)
        assertTrue(u.now.upkeep!!.waiting!!, "no session is working" in u.now.upkeep!!.waiting!!)
        u.keep(false)
        b.until("sent") { b.requestsOf("agent.update.switch").size == 1 }
        assertFalse(b.requestsOf("agent.update.switch").single().bool("on"))
        assertNull(b.app.owner.question.value)
    }

    @Test fun `off never says that the program stays as it is, and who else updates it stands beside`() {
        val b = Bed().closing()
        val u = b.page()
        for ((itself, words) in listOf("yes" to "Claude Code also updates itself, whatever is chosen here.", "no" to "Claude Code doesn't update itself.", "cannot_tell" to "Whether Claude Code updates itself isn't known.")) {
            b.agent { a -> a.o("update").also { it["itself"] = jstr(itself); it["switch"] = jobj("possible" to jbool(true), "on" to jbool(false)) } }
            b.until(itself) { u.now.upkeep?.itself == words }
            assertEquals("Off. You install updates yourself.", u.now.upkeep!!.switch!!.says)
        }
    }

    @Test fun `in a container the reason and the command stand where the switch would`() {
        val b = Bed().closing()
        val u = b.page()
        b.live.event(b.fx("agent_changed~cannot-update-here"))
        b.until("drawn") { u.now.upkeep?.cannot != null }
        val k = u.now.upkeep!!
        assertNull(k.switch); assertTrue(k.own.isEmpty())
        assertEquals("In a container a rebuild brings the new version.", k.cannot)
        assertTrue(u.copyCommand(ofSwitch = true))
        assertEquals("docker compose build --pull --no-cache && docker compose up -d", b.p.clipboard.copied.single())
        u.keep(true); u.own(false)
        never("sent") { b.requestsOf("agent.update.switch").isNotEmpty() || b.requestsOf("agent.update.own").isNotEmpty() || b.app.owner.question.value != null }
    }

    @Test fun `a server that can't keep programs current shows no switch, and what it refuses is said in its words`() {
        val b = Bed().closing()
        val u = b.page()
        b.until("a switch") { u.now.upkeep?.switch != null }
        b.agent { a -> a.o("update").members.remove("switch") }
        b.until("none") { u.now.upkeep == null }
        b.live.event(b.fx("agent_changed~update-waiting"))
        b.until("on") { u.now.upkeep?.switch?.on == true }
        for (x in listOf("machine-cannot", "gone")) {
            b.refuse("agent.update.switch") { b.refused("agent.update.switch.answer~$x") }
            b.until("can") { u.now.upkeep!!.switch!!.offer.can }
            u.keep(false)
            b.until(x) { val p = u.now.upkeep!!.press as? Press.Refused; p != null && p.says == if (x == "gone") WordsAgentUpdate.gone("Claude Code") else b.refused("agent.update.switch.answer~$x").s("says") }
        }
    }

    // ---- the program's own updating

    @Test fun `TS-119 the program's own updating changes only after a yes that shows the very change`() {
        val b = Bed().closing()
        val u = b.page()
        b.agent { a -> a.o("update")["itself"] = jstr("yes") }
        b.until("can stop it") { u.now.upkeep?.own?.map { it.on } == listOf(false) }
        assertEquals("Stop Claude Code from updating itself", u.now.upkeep!!.own.single().label)
        b.asks("agent.update.own", "agent.update.own.answer~needs-confirmation")
        u.own(false)
        b.until("asked") { u.now.question != null }
        assertEquals("~/.claude/settings.json: env.DISABLE_AUTOUPDATER = \"1\"", u.now.question!!.command)
        u.no()
        never("changed") { b.requestsOf("agent.update.own").size > 1 }
        b.refuse("agent.update.own") { if (it.yeses().isEmpty()) b.refused("agent.update.own.answer~needs-confirmation") else b.refused("agent.update.own.answer~stale") }
        u.own(false)
        b.until("asked again") { u.now.question != null }
        u.yes()
        b.until("stale") { (u.now.upkeep!!.press as? Press.Refused)?.says == WordsAgentUpdate.ownStale }
        val sent = b.requestsOf("agent.update.own").last()
        assertFalse(sent.bool("on")); assertEquals(1, sent.yeses().size)
    }

    // ---- Copilot CLI

    @Test fun `Copilot CLI stands where the versions stand, says that keeping it current is all, and goes when it isn't there`() {
        val b = Bed().closing()
        val agent = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        val u = b.page(KeptCurrent.Copilot)
        b.live.event(b.fx("companions_changed"))
        b.until("behind") { u.now.newer == "1.2.0 is available." }
        assertEquals("Copilot CLI 1.1.4 is installed.", u.now.installed)
        assertEquals(WordsAgentUpdate.onlyKept("Copilot CLI"), u.now.only)
        b.until("its row") { agent.picture.value.companions.singleOrNull()?.says == "1.1.4 is installed. " + nebrio.manage.WordsAgentUpdate.newer("1.2.0") + " Nebrio only keeps it up to date." }
        b.until("can") { u.now.canUpdate }
        u.check()
        b.until("looked") { b.requestsOf("agent.update.check").singleOrNull()?.s("agent") == "copilot" }
        b.live.event(b.fx("companions_changed~updating"))
        b.until("running") { u.now.running != null && !u.now.canUpdate }
        b.live.event(b.fx("companions_changed~unknown-program"))
        b.until("one that only a newer server knows has no line here") { b.link.view(b.key)!!.value.picture!!.companions!!.any { it.program != "copilot" } }
        b.until("no row for it") { agent.picture.value.companions.all { it.program == KeptCurrent.Copilot } }
        b.live.event(b.fx("companions_changed~none"))
        b.until("gone") { u.now.installed == "Copilot CLI isn't installed." && agent.picture.value.companions.isEmpty() }
        assertNull(u.now.upkeep); assertFalse(u.now.canUpdate); assertFalse(u.now.canLook); assertNull(u.now.only)
    }
}
