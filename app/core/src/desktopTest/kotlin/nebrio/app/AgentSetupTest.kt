package nebrio.app

import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.common.*
import nebrio.model.wire.*
import nebrio.news.*
import nebrio.sealing.*
import nebrio.testing.*
import nebrio.testing.say.*
import nebrio.tools.*
import org.junit.Test

/** All of an agent's setup, MCP servers and their sign-in, and what's new. */
class AgentSetupTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun arr(vararg v: JsonValue) = JsonArray(arrayListOf(*v))
    private fun Bed.reads(edit: (JsonObject) -> Unit = {}) = answer("setup.read") { ok("setup.read.answer").also(edit) }
    private fun Bed.setup(agent: AgentKind = AgentKind.ClaudeCode, folder: String? = null) = m.setup(key, agent, folder).closing().also { s -> until("read") { s.picture.value.rows.isNotEmpty() } }

    // ---- §4 setup

    @Test fun `§4 4 what Codex can't do is said before it is tried, and nothing is sent`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~codex-cannot") }
        val s = b.setup(AgentKind.Codex)
        assertEquals("Codex keeps no approvals to forget.", s.picture.value.second!!.forget.why)
        s.change(nebrio.model.setup.Level.User, nebrio.model.setup.SetupChange.PluginSwitch("calendar", false)); b.until("said") { s.picture.value.press == Press.Refused("A plugin of Codex's can't be switched off from here; remove it instead.", false) }
        never("sent") { b.requestsOf("setup.change").isNotEmpty() }
        assertEquals(WordsTools.updateMovesPlugins, s.picture.value.second!!.updateNote)
    }

    @Test fun `§4 1 a Codex that does have a skill switch says it is for every folder`() {
        val b = bed(); b.answer("setup.read") { b.ok("setup.read.answer~codex-cannot").also { it["cannot"] = arr(); it["skills"] = arr(jobj("name" to jstr("pdf"), "state" to jstr("on"), "contextTokens" to jnum(1200))) } }
        b.answer("setup.change") { b.ok("setup.change.answer") }
        val s = b.setup(AgentKind.Codex); val k = s.picture.value.rows.first { it.key == "pdf" }
        assertTrue(k.changeable); assertEquals(listOf("Uses about 1.2k tokens in every session.", WordsTools.skillsEverywhere), k.more)
        s.switchSkill("pdf", "off"); b.until("sent") { b.requestsOf("setup.change").size == 1 }
        assertEquals("codex_config", b.requestsOf("setup.change")[0].s("level"))
    }

    @Test fun `NS-24 an MCP server added by a form shows the server's yes, and its values are in no picture and gone after`() {
        val b = bed(); b.reads(); val s = b.setup(folder = "/home/priya/code/choirbook"); val f = s.addToolServer().closing()
        f.name("village-calendar"); f.address("https://user:pw@mcp.linear.app/sse"); b.until("no secret in the address") { f.picture.value.add.why == WordsTools.addressSecret }
        f.address("http://mcp.linear.app"); b.until("plain") { f.picture.value.add.why == WordsTools.plainAddress }
        f.address("https://mcp.linear.app/sse"); f.events(true); f.addField(); f.field(0, "Authorization")
        val value = "Bearer s3cr3t-x".toCharArray(); f.value(0, value); assertTrue(value.all { it == '\u0000' })
        b.until("the field is drawn, and it can") { f.picture.value.fields.singleOrNull() == nebrio.tools.SecretField("Authorization", true) && f.picture.value.add.can }
        b.refuse("setup.change") { r -> if (r.members["confirmed"].let { (it as? JsonArray)?.items.orEmpty().isEmpty() }) b.refused("setup.change.answer~needs-confirmation") else null }
        b.answer("setup.change") { b.ok("setup.change.answer") }
        f.add(); b.until("asked") { f.picture.value.question != null }
        assertTrue("s3cr3t" !in f.picture.value.toString() + s.picture.value.toString())
        f.yes(); b.until("added") { f.picture.value.added }
        val c = b.requestsOf("setup.change").last(); assertEquals("""{"kind":"address","url":"https://mcp.linear.app/sse","transport":"sse","headers":[{"name":"Authorization","value":"Bearer s3cr3t-x"}]}""", Json.write(c.o("change").o("form")))
        assertEquals("user", c.o("change").s("scope")); assertEquals("sha-91ab", c.s("basedOn"))
        assertEquals(emptyList<Any>(), f.picture.value.fields)
        assertTrue("s3cr3t" !in b.p.files.list().joinToString { n -> String(b.p.files.read(n) ?: ByteArray(0)) }, "kept on this device")
    }

    @Test fun `NS-24 a secret option of a plugin is only written, and what was typed keeps its kind`() {
        val b = bed()
        // A server that sends a secret all the same, against its contract: still never drawn.
        b.reads { o -> (((o.a("plugins").items[0] as JsonObject).a("options").items[0]) as JsonObject)["value"] = jstr("leak-1"); (o.a("plugins").items[0] as JsonObject).a("options").items.add(jobj("key" to jstr("strict"), "sensitive" to jbool(false), "value" to jbool(false))) }
        b.answer("setup.change") { b.ok("setup.change.answer") }
        val s = b.setup(); val o = s.picture.value.second!!.options
        assertEquals(listOf(null, "false"), o.map { it.value }); assertEquals(WordsTools.secretOption, o[0].hidden)
        assertTrue("leak-1" !in s.picture.value.second.toString() && o.none { "leak-1" in it.spoken })
        s.setPluginOption("lint-helper", "strict", "true".toCharArray()); b.until("one") { b.requestsOf("setup.change").size == 1 && s.picture.value.press is nebrio.manage.Press.Done }
        s.setPluginOption("lint-helper", "apiKey", "123".toCharArray()); b.until("two") { b.requestsOf("setup.change").size == 2 }
        assertEquals(listOf("true", "\"123\""), b.requestsOf("setup.change").map { Json.write(it.o("change").members["value"]!!) })
    }

    @Test fun `§4 3 approvals and a project's things need a project chosen`() {
        val b = bed(); b.reads(); val s = b.setup()
        assertEquals(WordsTools.noFolder, s.picture.value.second!!.forget.why)
        s.forgetApprovals(); s.installPlugin("x", "community", true); never("sent") { b.requestsOf("setup.change").isNotEmpty() }
        b.answer("setup.change") { b.ok("setup.change.answer") }
        val t = b.setup(folder = "/home/priya/code/choirbook"); t.forgetApprovals(); b.until("sent") { b.requestsOf("setup.change").size == 1 }
        assertEquals("local", b.requestsOf("setup.change")[0].s("level"))
    }

    // ---- MCP servers

    @Test fun `NS-5 NS-23 an MCP server's words are its own and what it says of its tools is a claim`() {
        val b = bed(); b.answer("toolserver.details") { b.ok("toolserver.details.answer") }
        val d = b.m.toolServer(b.key, AgentKind.ClaudeCode, "village-calendar").closing(); b.until("known") { d.picture.value.known }
        val p = d.picture.value
        assertEquals(WordsTools.whose, p.whose)
        assertEquals(listOf(WordsTools.saysReadOnly, WordsTools.saysDestructive, WordsTools.saysNothing), p.tools.map { it.claim })
        assertTrue(p.tools[2].about!!.cleaned); assertNull(p.note)
        // Both claims at once is a contradiction: the graver one is said.
        b.answer("toolserver.details") { b.ok("toolserver.details.answer").also { o -> (o.a("tools").items[0] as JsonObject)["destructive"] = jbool(true) } }
        d.read(); b.until("both") { d.picture.value.tools.firstOrNull()?.claim == WordsTools.saysDestructive }
        for (why in listOf("no_running_session", "not_approved", "off", "failed", "windfall")) {
            b.answer("toolserver.details") { b.ok("toolserver.details.answer~not-approved").also { it["why"] = jstr(why) } }
            d.read(); b.until(why) { d.picture.value.note == WordsTools.notKnown(why) }; assertFalse(d.picture.value.known)
        }
        assertEquals(0, b.s.requests.count { it.s("type")!!.startsWith("setup.change") || it.s("type") == "session.tool_server.reconnect" }, "looking starts nothing")
    }

    @Test fun `NS-23 turning on one not approved asks with the exact change, for this session only unless kept`() {
        val b = bed(); b.answer("session.tool_servers") { b.ok("session.tool_servers.answer").also { (it.a("servers").items[1] as JsonObject)["state"] = jstr("not_approved") } }
        val s = b.app.session(b.key, choirbook); b.until("live") { s.picture.value.header.live }
        s.toolServers.open(); b.until("read") { s.picture.value.toolServers.servers.size == 2 }
        assertEquals(listOf(true, false), s.picture.value.toolServers.servers.map { it.switch!!.on })
        b.refuse("session.tool_server.switch") { r -> if ((r.members["confirmed"] as? JsonArray)?.items.orEmpty().isEmpty()) b.refused("session.tool_server.switch.answer~needs-confirmation") else null }
        s.toolServers.switch("db", true); b.until("asked") { s.picture.value.toolServers.question != null }
        assertTrue(s.picture.value.toolServers.question!!.command!!.contains("project-db"))
        s.toolServers.no(); b.until("put away") { s.picture.value.toolServers.question == null }; assertEquals(1, b.requestsOf("session.tool_server.switch").size)
        s.toolServers.switch("db", true); b.until("asked") { s.picture.value.toolServers.question != null }; s.toolServers.yes()
        b.until("sent") { b.requestsOf("session.tool_server.switch").size == 3 }
        val r = b.requestsOf("session.tool_server.switch").last()
        assertEquals(false, (r.members["keepForNewSessions"] as JsonBool).value); assertEquals("""["cf-ts-4"]""", Json.write(r.members["confirmed"]!!))
    }

    @Test fun `keeping an MCP server so for new sessions isn't offered or sent for a session of Codex`() {
        val b = bed(edit = { o -> (o.a("sessions").items.first { ((it as JsonObject)).s("id") == choirbook.value } as JsonObject)["agent"] = jstr("codex") }); b.answer("session.tool_servers") { b.ok("session.tool_servers.answer") }; b.answer("session.tool_server.switch") { b.ok("session.tool_server.switch.answer") }
        val s = b.app.session(b.key, choirbook); b.until("live") { s.picture.value.header.live }; s.toolServers.open(); b.until("read") { s.picture.value.toolServers.servers.isNotEmpty() }
        val t = s.picture.value.toolServers.servers.first { it.switch!!.turn.can }; assertNull(t.switch!!.keep)
        s.toolServers.switch(t.name, false, keep = true); never("kept") { b.requestsOf("session.tool_server.switch").isNotEmpty() }
        s.toolServers.switch(t.name, false); b.until("for this session") { b.requestsOf("session.tool_server.switch").size == 1 }
    }

    @Test fun `NS-25 only this attempt's own way back is taken`() {
        val p = "http://localhost:43117/callback"
        for (ok in listOf("$p?code=x&state=st-91", p, "$p#x", "$p/")) assertTrue(ToolAddresses.caught(ok, p), ok)
        for (bad in listOf("http://localhost:43118/callback?code=x", "http://localhost:4311/callback", "https://localhost:43117/callback?code=x", "http://localhost:43117/callback-other?code=x", "http://localhost:43117@evil.example/callback?code=x",
            "http://evil.example/?u=$p", "http://127.0.0.1:43117/callback?code=x", "javascript:alert(1)", "", " $p", "http://localhost.evil.example:43117/callback")) assertFalse(ToolAddresses.caught(bad, p), bad)
        assertFalse(ToolAddresses.caught("https://evil.example/cb?x", "https://evil.example/cb"), "a prefix that isn't this computer's own catches nothing")
        assertFalse(ToolAddresses.caught("http://localhost:80801/x", "http://localhost:80"))
        assertTrue(ToolAddresses.isLoopback("http://[::1]:99/x")); assertFalse(ToolAddresses.isLoopback("http://localhost@evil.example/"))
        assertFalse(ToolAddresses.opens("http://linear.app")); assertFalse(ToolAddresses.opens("https://linear.app@evil.example/"))
    }

    @Test fun `NS-25 a sign-in is pasted or caught, another's is refused here, and the address stays nowhere`() {
        val b = bed(); b.answer("toolserver.signin.start") { b.ok("toolserver.signin.start.answer") }
        val s = b.m.toolSignIn(b.key, AgentKind.ClaudeCode, "village-calendar").closing()
        b.until("can") { s.picture.value.start.can }; s.start(); b.until("begun") { b.requestsOf("toolserver.signin.start").size == 1 }
        b.live.event(b.fx("toolserver_signin_changed")); b.until("page") { s.picture.value.canPaste }
        assertTrue(s.picture.value.secure); assertEquals(WordsTools.paste, s.picture.value.words)
        assertTrue(s.openPage())
        s.paste("https://evil.example/callback?code=abc".toCharArray()); b.until("refused here") { s.picture.value.note == WordsTools.wrongAddress }
        assertFalse(s.caught("http://localhost:1/callback?code=abc"))
        never("sent") { b.requestsOf("toolserver.signin.finish").isNotEmpty() }
        b.answer("toolserver.signin.finish") { b.ok("toolserver.signin.finish.answer") }
        val typed = " http://127.0.0.1:53771/callback?code=c0de-9&state=zz81 ".toCharArray(); s.paste(typed); assertTrue(typed.all { it == '\u0000' })
        b.until("sent") { b.requestsOf("toolserver.signin.finish").size == 1 }
        assertEquals("ts-4", b.requestsOf("toolserver.signin.finish")[0].s("attemptId")); assertTrue("c0de-9" !in s.picture.value.toString())
        b.live.event(b.fx("toolserver_signin_changed~done")); b.until("done") { s.picture.value.stage == ToolSignInPicture.Stage.Done }
        assertEquals(WordsTools.done, s.picture.value.words); assertFalse(s.picture.value.secure)
        assertTrue("c0de-9" !in b.p.files.list().joinToString { n -> String(b.p.files.read(n) ?: ByteArray(0)) })
        // Another device's sign-in of another MCP server isn't this page's: nothing is caught for it.
        b.live.event(b.fx("toolserver_signin_changed") { it.o("signIn")["name"] = jstr("other") }); b.until("other's") { s.picture.value.words == WordsTools.otherSignIn }
        // One at a time on a server: starting here would end the other one unasked, so it is called off first.
        assertFalse(s.picture.value.start.can); assertTrue(s.picture.value.canCancel); s.start(); s.cancel()
        b.until("called off") { b.requestsOf("toolserver.signin.cancel").size == 1 }; assertEquals(1, b.requestsOf("toolserver.signin.start").size)
        assertFalse(s.caught("http://127.0.0.1:53771/callback?code=abc")); assertFalse(s.picture.value.canPaste)
    }

    // ---- §8.3 what's new

    @Test fun `NS-26 notes are text, and a link opens only after its real address was shown`() {
        val b = bed(); b.answer("release.notes") { b.ok("release.notes.answer").also { (it.a("notes").items[0] as JsonObject)["markdown"] = jstr("<script>alert(1)</script>\n\n![x](https://evil.example/p.png)\n\n[Update now](https://evil.example/get)") } }
        val n = b.m.whatsNew(b.key, app = false).closing(); b.until("read") { n.picture.value.notes.size == 2 }
        assertEquals("server", b.requestsOf("release.notes")[0].s("of")); assertNotNull(b.requestsOf("release.notes")[0].s("since"))
        assertTrue(n.picture.value.notes[0].spoken.contains("<script>"), "markup stays letters")
        val opened = b.p.outside.opened.size
        n.pressLink("Update now", "https://evil.example/get"); b.until("shown") { n.picture.value.link?.address == "https://evil.example/get" }
        assertEquals(opened, b.p.outside.opened.size); n.openLink(); assertEquals("https://evil.example/get", b.p.outside.opened.last())
        n.pressLink("x", "javascript:alert(1)"); b.until("no page") { n.picture.value.link?.opens == false }; n.openLink(); assertEquals(opened + 1, b.p.outside.opened.size)
    }

    @Test fun `§8 3 nothing newer and couldn't be read are two things`() {
        val b = bed(); b.answer("release.notes") { b.ok("release.notes.answer~unavailable") }
        val n = b.m.whatsNew(b.key, app = true).closing(); b.until("said") { n.picture.value.state?.startsWith(WordsNews.nothingKept) == true }
        assertEquals("0.9.0", b.requestsOf("release.notes")[0].s("since"))
        b.answer("release.notes") { b.ok("release.notes.answer").also { it["notes"] = arr() } }; n.read(); b.until("none") { n.picture.value.state == WordsNews.nothing }
    }
}
