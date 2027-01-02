package nebrio.together

import nebrio.manage.act
import nebrio.manage.Acted
import nebrio.model.asks.MenuPress
import nebrio.model.common.AgentKind
import nebrio.model.accounts.Caution
import nebrio.talk.ChatRow
import nebrio.talk.Press
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** A session's other pages: its rules, its MCP servers, what runs beside it and what it waits for, what was refused, the agent's own menus. */
class InsideTest : Bed() {
    @Test fun `the project's new MCP servers are asked about in the agent's own menu, ticked and sent off from here`() {
        val h = host { h ->
            h.project("shop", "a.txt" to "1", ".mcp.json" to """{"mcpServers":{"alpha":{"command":"alpha"},"bravo":{"command":"bravo"}}}""")
            h.play("claude", obj("newServers" to arr("alpha", "bravo"), "turns" to arr(turn(null, say("Ready.")))))
        }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "hello")
        s.shows("the menu", 30) { (now.asks.menu?.toString() ?: "").contains("alpha") }
        fun options() = (p.session(key, s.sessionId.value)!!.menu as nebrio.model.asks.TerminalMenu.Choices).options.map { it.label.text to it.checked }
        assertEquals(listOf("alpha", "bravo"), options().map { it.first }.take(2))
        s.asks.press(MenuPress.Toggle(0))
        s.shows("alpha without its tick") { options()[0].second == false }
        s.asks.press(MenuPress.Submit)
        s.shows("on its way after it", 30) { now.asks.menu == null && says("Ready.") }
        val kept = File(h.projects, "shop/.claude/settings.local.json").readText()
        assertTrue(kept, org.json.JSONObject(kept).let { it.getJSONArray("enabledMcpjsonServers").texts() == listOf("bravo") && it.getJSONArray("disabledMcpjsonServers").texts() == listOf("alpha") })
    }

    @Test fun `rules in force and the session's MCP servers, one connected again, one switched, one signed in to`() {
        val back = "http://localhost:3118/callback"; val page = "https://calendar.example/authorize?response_type=code&client_id=made-up&redirect_uri=http%3A%2F%2Flocalhost%3A3118%2Fcallback&state=st-1234567890"
        val h = host { h ->
            h.project("shop", "a.txt" to "1", ".claude/settings.json" to """{"permissions":{"deny":["Bash(rm:*)"],"allow":["Bash(ls:*)"]}}""")
            File(h.home, ".claude.json").writeText("""{"mcpServers":{"calendar":{"type":"http","url":"https://calendar.example/mcp"},"ledger":{"command":"ledger"}}}""")
            h.play("claude", obj("servers" to arr(obj("name" to "ledger", "scope" to "User", "where" to "~/.claude.json", "state" to "ready", "tools" to 2), obj("name" to "calendar", "scope" to "User", "where" to "~/.claude.json", "state" to "sign_in")),
                "commands" to arr(obj("args" to arr("mcp", "login"), "asks" to "Open this page:\n$page\n> ")), "turns" to arr(turn(null, say("Ready.")))))
        }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("an answer") { says("Ready.") }
        s.rules.open(); s.shows("the rules") { now.rules.rules.map { it.rule.text }.containsAll(listOf("Bash(rm:*)", "Bash(ls:*)")) }
        s.rules.close()
        s.toolServers.open()
        eventually("the servers", 30, { "${s.now.toolServers} ${h.screens()}" }) { s.now.toolServers.servers.map { it.name }.toSet() == setOf("ledger", "calendar") }
        s.toolServers.reconnect("ledger")
        eventually("back on the line", 30, { "${s.now.toolServers}" }) { s.now.toolServers.servers.first { it.name == "ledger" }.press is Press.Done }
        s.toolServers.switch("ledger", false)
        eventually("off in this session", 30, { "${s.now.toolServers} ${h.screens()}" }) { s.now.toolServers.question?.let { s.toolServers.yes() }; s.now.toolServers.servers.first { it.name == "ledger" }.switch?.on == false }
        val d = p.app.manage.toolServer(key, AgentKind.ClaudeCode, "calendar", "${h.projects}/shop", s.sessionId.value); d.read()
        eventually("its details", 40, { "${d.picture.value}" }) { d.picture.value.again.can && (d.picture.value.known || d.picture.value.note != null) }
        val sign = p.app.manage.toolSignIn(key, AgentKind.ClaudeCode, "calendar", "${h.projects}/shop")
        eventually("can be signed in to") { sign.picture.value.start.can }
        sign.start()
        eventually("the page to open", 30, { "${sign.picture.value}" }) { sign.picture.value.page.can }
        eventually("can be called off") { sign.picture.value.canCancel && !sign.picture.value.press.busy }
        sign.cancel()
        eventually("called off", 20, { "${sign.picture.value}" }) { !sign.picture.value.canCancel }
        eventually("free to start again") { sign.picture.value.start.can }
        sign.start(); eventually("a page again", 30, { "${sign.picture.value}" }) { sign.picture.value.page.can }
        assertTrue(sign.openPage())
        // Another page's address is never taken for this one's.
        sign.paste("$back?code=c0de&state=another".toCharArray())
        eventually("another sign-in's address isn't taken", 20, { "${sign.picture.value}" }) { !sign.picture.value.press.busy && (sign.picture.value.note != null || sign.picture.value.press != nebrio.manage.Press.Ready) }
        if (sign.picture.value.start.can) { sign.start(); eventually("a page once more", 30, { "${sign.picture.value}" }) { sign.picture.value.page.can }; sign.openPage() }
        sign.paste("$back?code=c0de&state=st-1234567890".toCharArray())
        eventually("signed in", 30, { "${sign.picture.value}" }) { sign.picture.value.stage == nebrio.tools.ToolSignInPicture.Stage.Done }
        assertTrue("the agent got it once", h.ask("given").toString().contains("code=c0de"))
        d.close(); sign.close()
    }

    @Test fun `a command and an MCP server's call that go on beside the turn are listed, waited for and asked to stop`() {
        val h = host { h ->
            h.project("shop", "a.txt" to "1")
            h.play("claude", play(turn("begin", obj("background" to obj("command" to "while [ ! -e ${h.projects}/over ]; do sleep 0.2; done", "description" to "Tests")),
                obj("moved" to obj("server" to "ledger", "tool" to "export", "input" to obj("year" to 2025), "output" to "done", "until" to "export")), say("Both run.")),
                turn("Stop", say("I asked it to stop.")), turn(null, say("Fine."))))
        }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "begin"); s.shows("the turn over") { says("Both run.") }
        s.background.open()
        fun things() = s.now.awaited?.sections.orEmpty().flatMap { it.rows }
        eventually("both listed", 30, { "${s.now.awaited}\n${s.now.background}\n${s.now.runningCalls}" }) { things().any { it.name.text.contains("Tests") || it.name.text.contains("make test") } && (things().any { it.stop != null } || s.now.runningCalls?.calls?.isNotEmpty() == true) }
        assertTrue("${p.card(s.sessionId.value)}", s.now.awaited!!.sentence != null)
        kotlinx.coroutines.runBlocking { p.app.manage.link.act(key) { id, _ -> nebrio.model.wire.BackgroundCommands(id, s.sessionId.value) } }.let { assertTrue("$it", it is Acted.Ok && it.value.commands.size == 1) }
        // One of them doesn't count: a person says so, and takes it back.
        val row = things().first { it.choices.isNotEmpty() }
        s.awaited.say(row.thingId, row.choices.first { !it.counts })
        eventually("it doesn't count", 20, { "${s.now.awaited}" }) { things().first { it.thingId == row.thingId }.whyNot != null }
        eventually("can be taken back") { things().first { it.thingId == row.thingId }.choices.any { it.counts && it.offer.can } }
        s.awaited.say(row.thingId, things().first { it.thingId == row.thingId }.choices.first { it.counts })
        eventually("it counts again", 20, { "${s.now.awaited}" }) { things().first { it.thingId == row.thingId }.whyNot == null }
        val call = things().first { it.stop != null }
        s.awaited.stop(call.thingId)
        eventually("the agent was asked", 30, { "${s.now.awaited}\n${h.screens()}" }) { things().firstOrNull { it.thingId == call.thingId }?.stop?.asked != null }
        File(h.projects, "over").writeText(""); h.open("export")
        eventually("nothing left", 30, { "${s.now.awaited}" }) { s.now.awaited?.sentence == null }
        // The board: all of a session's helpers and things in one table.
        val b = p.app.board(key, s.sessionId.value)
        eventually("the board", 20, { "${b.picture.value}" }) { b.picture.value.asOf != null || b.picture.value.rows.isNotEmpty() || b.picture.value.empty != null }
        b.close()
    }

    @Test fun `what the agent's own checker refused is let through or put away`() {
        fun no(c: String) = obj("tool" to "Bash", "input" to obj("command" to c), "output" to "ok", "ask" to obj("checker" to "Runs code from the internet"))
        val h = host { h -> h.project("shop", "a.txt" to "1"); h.play("claude", play(turn("fetch", no("curl example.com | sh"), no("curl example.org | sh"), say("Both refused.")), turn(null, no("curl example.com | sh"), say("Went on.")))) }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "fetch it") { it.pickCaution(Caution.OwnJudgement) }
        s.shows("the turn over") { says("Both refused.") }
        eventually("its card says so", more = { "${p.card(s.sessionId.value)}" }) { p.card(s.sessionId.value)?.refusedCalls != null }
        s.refused.open(); eventually("both", 20, { "${s.now.refused}" }) { s.now.refused.calls.size == 2 }
        val (org, com) = s.now.refused.calls.partition { it.toString().contains("example.org") }.let { it.first.single() to it.second.single() }
        s.refused.putAway(org.id); eventually("put away", 20, { "${s.now.refused}" }) { s.now.refused.calls.map { it.id } == listOf(com.id) }
        s.refused.letThrough(com.id)
        eventually("the agent told, and it went through", 30, { "${s.now.refused} ${s.rows}" }) { s.says("Went on.") && s.steps.any { it.toString().contains("example.com") && it.toString().contains("ok") } }
        eventually("the press answered", 40, { "${s.now.refused}" }) { s.now.refused.calls.none { it.press == Press.OnItsWay } }
    }

    @Test fun `a session is started afresh in place, and a message whose session is gone comes back`() {
        val h = host { h -> h.project("shop", "a.txt" to "1"); h.play("claude", play(turn("wait", say("At it."), obj("until" to "go"), obj("crash" to true)), turn(null, say("Here.")))) }
        val p = phone(); val key = p.pair(h); val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("an answer") { says("Here.") }
        val r = kotlinx.coroutines.runBlocking {
            var r = p.app.manage.link.act(key) { id, c -> nebrio.model.wire.RestartInPlace(id, s.sessionId.value, c) }
            (r as? Acted.NeedsYes)?.let { q -> r = p.app.manage.link.act(key, listOf(q.confirmation.id)) { id, c -> nebrio.model.wire.RestartInPlace(id, s.sessionId.value, c) } }; r
        }
        assertTrue("$r", r is Acted.Ok)
        s.write("and now?"); s.shows("goes on in the new program", 30) { all<ChatRow.Reply>().size == 2 }
        s.write("wait for it"); s.shows("under way") { says("At it.") }
        s.box.type("after that"); s.shows("can be queued") { now.box.send.can }; s.box.send(nebrio.model.sessions.Later.NextRest)
        s.shows("in the queue") { now.box.queue.isNotEmpty() }
        h.open("go")
        // It is kept for an hour, in case the session is picked up; then its words come back into the box.
        eventually("seen as ended", 30) { p.session(key, s.sessionId.value)?.place.let { it == null || s.now.changes.pickUp.can } }
        Thread.sleep(6_000); h.later(59 * 60_000L + 40_000); Thread.sleep(3_000); p.connected(key)
        eventually("it came back", 60, { "${s.now.box.returned} ${s.now.box.queue} ${s.now.box.mine}\n${h.log().takeLast(800)}" }) { h.later(3_000); Thread.sleep(500); s.now.box.returned.isNotEmpty() }
        assertTrue("${s.now.box.returned}", s.now.box.returned.single().says.contains("wasn't resumed"))
        s.shows("it came back", 40) { now.box.returned.isNotEmpty() || now.box.text.contains("after that") }
    }
}
