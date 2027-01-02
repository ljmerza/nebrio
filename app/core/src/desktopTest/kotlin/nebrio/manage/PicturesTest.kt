package nebrio.manage

import kotlinx.coroutines.flow.StateFlow
import nebrio.manage.testing.Bed
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNull
import nebrio.model.wire.JsonObject
import nebrio.model.wire.OpenWeb
import nebrio.testing.Base
import nebrio.testing.Fixtures
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every picture of this piece with the server offline, older than the app, newer than the app, and with the longest
 * words and lists: each is drawn without breaking, says what it should, and offers nothing that can't work.
 */
class PicturesTest : Base() {
    private val reports = SessionId("0d9e8f7a-reports")

    /** Opens every screen for the Bed's server and returns name → picture. */
    private fun everything(b: Bed): Map<String, StateFlow<*>> {
        val m = b.m
        val k = b.key
        fun <T : AutoCloseable> T.c(): T = closing()
        return linkedMapOf(
            "folder" to m.folder(k, root = "projects").c().picture,
            "file" to m.file(k, "/home/priya/code/choirbook/README.md").c().picture,
            "plan" to m.plan(k, AgentKind.ClaudeCode, "plan.md").c().picture,
            "web" to m.webPage(k, OpenWeb.Target.Site(5173)).c().picture,
            "usage" to m.usage().c().picture,
            "signIn" to m.signIn(k).c().picture,
            "claude" to m.agentAccount(k, AgentKind.ClaudeCode).c().picture,
            "codex" to m.agentAccount(k, AgentKind.Codex).c().picture,
            "moving" to m.moveSessions(k).c().picture,
            "providers" to m.providers(k).c().picture,
            "providerForm" to m.providerEntry(k).c().picture,
            "report" to m.report().c().picture,
            "setup" to m.setup(k, AgentKind.ClaudeCode).c().picture,
            "agentUpdate" to m.agentUpdate(k, KeptCurrent.ClaudeCode).c().picture,
            "health" to m.health(k).c().picture,
            // The server's page and the connection log are Home's: one page, one log screen. The log is a
            // screen of its own, so it is opened after the page is looked at.
            "servers" to b.home.servers.also { s -> s.openPage(k) }.picture,
            "appSettings" to m.appSettings().c().picture,
            "homeCards" to m.standing.cards(k),
            "allowance" to m.standing.allowance(k),
            "trouble" to m.standing.trouble(k, AgentKind.ClaudeCode),
            "downloads" to m.downloads.rows,
            "appUpdate" to m.ownUpdate.picture,
        )
    }

    private fun settle() = Thread.sleep(700)

    @Test fun `offline - every picture is drawn from what was last known, marked old, and nothing is sent`() {
        val b = Bed().closing()
        b.until("live") { b.link.canAct(b.key) }
        b.g.refuse(); b.live.drop()
        b.until("offline") { !b.link.canAct(b.key) }
        val before = b.s.requests.size
        val all = everything(b)
        fun old(name: String) = all[name]!!.value!!.let { it.javaClass.getMethod("getOld").invoke(it) }
        val kept = listOf("claude", "providers", "setup", "health", "agentUpdate", "signIn")
        // Until each has drawn what was kept.
        b.until("every picture drawn from what was kept") { kept.all { runCatching { old(it) == true }.getOrDefault(false) } }
        for ((name, p) in all) assertTrue(name, p.value.toString().isNotEmpty())
        for (n in kept) assertEquals(n, true, old(n))
        b.until("server page from what was kept") { (all["servers"]!!.value as nebrio.home.ServersPicture).page?.lastHeard != null }
        b.home.servers.openLog(b.key)
        b.until("the log from what was kept") { (all["servers"]!!.value as nebrio.home.ServersPicture).log != null }
        // The usage panel still shows numbers, marked old; nothing that changes anything is offered.
        val claude = all["claude"]!!.value as AgentAccountPicture
        assertFalse(claude.canSignIn || claude.canSignOut)
        assertTrue((all["providers"]!!.value as ProvidersPicture).rows.none { it.removable })
        assertEquals(before, b.s.requests.size)
    }

    private fun newer(snap: JsonObject) {
        val x = Fixtures.obj("snapshot~unknown-words")
        for (k in listOf("settings", "devices", "appOffer", "sessions", "activity", "agents", "signIn", "weather")) snap[k] = x.members[k]?.let { v -> nebrio.model.wire.Json.parse(nebrio.model.wire.Json.write(v)) } ?: JsonNull
        for (k in listOf("serverUpdate", "serverLog", "providers")) snap.members.remove(k)
        snap.o("server")["battery"] = x.o("server").members["battery"]
        snap.o("server")["features"] = x.o("server").members["features"]
    }

    @Test fun `a newer server with kinds this app has never heard of - shown in general words, never taken for fine, the rest unbroken`() {
        val b = Bed(edit = { snap -> newer(snap) }).closing()
        b.until("live") { b.link.canAct(b.key) }
        val all = everything(b)
        settle()
        for ((name, p) in all) assertTrue(name, p.value.toString().isNotEmpty())
        // An agent only a newer server knows is left out; Claude Code isn't installed there: no trace of it.
        assertTrue((all["usage"]!!.value as UsagePicture).parts.isEmpty())
        b.live.event(b.fx("agent_changed~unknown-trouble"))
        b.until("unknown trouble shown") { @Suppress("UNCHECKED_CAST") (all["homeCards"]!!.value as List<TroubleCard>).any { c -> c.lines.any { it.contains("The pear was grafted this week and has to take first.") } } }
        b.live.event(b.fx("session_changed~unknown-state-and-ask"))
        b.live.event(b.fx("chat_update~unknown-entry"))
        settle()
        assertTrue(b.link.canAct(b.key))
    }

    @Test fun `a server without a feature - what it lacks says it needs updating where looked for, and nothing at all elsewhere`() {
        val b = Bed(edit = { snap -> newer(snap); snap["agents"] = Fixtures.obj("snapshot").members["agents"]; snap.o("server")["features"] = jarr(jstr("terminal")) }).closing()
        b.until("live") { b.link.canAct(b.key) }
        val all = everything(b)
        b.until("providers say so") { (all["providers"]!!.value as ProvidersPicture).note == WordsCommon.needsUpdating("attic-box") }
        b.until("page") { (all["servers"]!!.value as nebrio.home.ServersPicture).page != null }
        val page = (all["servers"]!!.value as nebrio.home.ServersPicture).page!!
        assertEquals(null, page.update?.switch)
        assertEquals(null, page.serverLog)
        assertEquals(null, page.folders)
        b.until("setup says so") { (all["setup"]!!.value as SetupPicture).note == WordsCommon.needsUpdating("attic-box") }
        b.until("health says so") { (all["health"]!!.value as HealthPicture).note == WordsCommon.needsUpdating("attic-box") }
        b.until("report names it") { (all["report"]!!.value as ReportPicture).notes.any { it.contains(WordsSetup.missingOld) } }
        assertEquals(WordsCommon.needsUpdating("attic-box"), (all["claude"]!!.value as AgentAccountPicture).switches.single().needsUpdating)
        // Elsewhere: no provider card, no meter for what isn't there, no "try again" for what can't help.
        @Suppress("UNCHECKED_CAST") assertTrue((all["homeCards"]!!.value as List<TroubleCard>).none { it.kind == TroubleCard.Kind.Provider })
    }

    @Test fun `the longest words and lists - every name whole, every count right`() {
        val long = "vestry-" + "x".repeat(150)
        val b = Bed(edit = { snap ->
            snap.o("server")["name"] = jstr(long)
            val sessions = snap.members["sessions"] as JsonArray
            val base = sessions.items.map { it as JsonObject }.first { it.s("id") == reports.value }
            for (i in 0 until 120) sessions.items.add(base.copyDeep().also { it["id"] = jstr("aaaa%04d-many".format(i)); it.o("name").o("text")["text"] = jstr("A session with a long name, number $i, " + "y".repeat(80)) })
            val provs = snap.members["providers"] as JsonArray
            for (i in 0 until 46) provs.items.add(jobj("id" to jstr("prv-$i"), "kind" to jstr("anthropic_compatible"), "name" to jstr(("P$i-" + "z".repeat(40)).take(nebrio.model.common.Limits.PROVIDER_NAME)),
                "address" to jstr("https://gw$i.example/anthropic"), "models" to jobj(), "hasKey" to nebrio.testing.jbool(true), "sessionsUsing" to nebrio.testing.jnum(0), "revision" to jstr("r$i")))
        }).closing()
        b.until("live") { b.link.canAct(b.key) }
        val all = everything(b)
        b.until("providers") { (all["providers"]!!.value as ProvidersPicture).rows.size == 50 }
        assertTrue((all["providers"]!!.value as ProvidersPicture).rows.all { it.name.length <= nebrio.model.common.Limits.PROVIDER_NAME })
        @Suppress("UNCHECKED_CAST") val card = (all["homeCards"]!!.value as List<TroubleCard>).first { it.kind == TroubleCard.Kind.Account }
        assertTrue(card.title, card.title.contains(long))
        val e = all["moving"]!!.value as MovingSessions.Picture
        assertEquals(121, e.stopped); assertEquals(121, e.lines.count { it.picked })
        assertTrue((all["usage"]!!.value as UsagePicture).parts.all { it.serverName == long && it.spoken.contains(long) })
    }
}
