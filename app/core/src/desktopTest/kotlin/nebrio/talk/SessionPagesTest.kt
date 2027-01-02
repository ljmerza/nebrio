package nebrio.talk

import nebrio.model.common.AtStake
import nebrio.model.accounts.Caution
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.platform.VirtualClock
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Modifier
import nebrio.testing.set

/**
 * The pages of a session, each with its picture and its functions
 * (rules in force, MCP servers, background commands, refused calls, another caution story), with waiting, empty,
 * refused, offline and old.
 */
class SessionPagesTest : TalkBase() {

    private fun fixtureWorld() = World(clock = VirtualClock(1_797_238_800_000L))
    private fun ok(type: String): JsonObject = Fixtures.obj("$type.answer").o("ok")
    private fun T.answer(type: String, ok: (JsonObject) -> JsonObject) { val before = s.answerOk; s.answerOk = { r -> if (r.s("type") == type) ok(r) else before(r) } }
    private fun T.refuse(type: String, cause: String, says: String = "") { val before = s.policy; s.policy = { r -> if (r.s("type") == type) FakeServer.Policy.Refuse(FakeServer.cause(cause, says)) else before(r) } }
    private fun rule(list: String, text: String, from: String, ignored: String? = null) = jobj("list" to jstr(list),
        "rule" to jobj("text" to jstr(text), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false)), "from" to jstr(from),
        "path" to jstr("/settings/$from.json")).also { if (ignored != null) it.members["ignored"] = jstr(ignored) }

    // ---- 1. the rules in force

    @Test fun `VS-21 the rules in force are read when opened, waiting shown meanwhile, where each comes from and what doesn't count`() {
        val t = T()
        val sc = t.screen(Choirbook)
        assertFalse(sc.picture.value.rules.status.open)
        t.answer("session.rules") { Fixtures.obj("session.rules.answer").o("ok").also { ok -> (ok.a("rules").items[0] as JsonObject).let { it["from"] = jstr("managed"); it["path"] = jstr("/etc/claude-code/managed-settings.json"); it["ignored"] = null } } }
        never("asked before opening") { t.got("session.rules").isNotEmpty() }
        val held = t.s.holdBack { it.s("type") == "session.rules" }
        sc.rules.open()
        t.eventually("asked") { held.count == 1 }
        t.eventually("waiting") { sc.picture.value.rules.status.waiting != null }
        assertTrue(sc.picture.value.rules.status.open)
        assertEquals(WordsTalkPages.reading(SessionPage.Rules), sc.picture.value.rules.status.waiting)
        assertFalse(sc.picture.value.rules.status.again.can)
        held.let()
        t.eventually("shown") { sc.picture.value.rules.rules.size == 2 && sc.picture.value.rules.status.waiting == null }
        assertEquals(Choirbook, t.got("session.rules").single().s("sessionId"))
        val p = sc.picture.value.rules
        // The one that counts first; the user's refusal doesn't count, since only the organisation's rules do.
        val (allow, deny) = p.rules
        assertEquals("Allow", allow.list); assertEquals("Bash(npm test *)", allow.rule.text)
        assertEquals(WordsTalkPages.ruleFrom("managed"), allow.from); assertEquals("/etc/claude-code/managed-settings.json", allow.path)
        assertTrue(allow.counts); assertEquals(1, allow.rank); assertEquals(WordsTalkPages.ruleWins(1, 1), allow.wins); assertNull(allow.why)
        assertEquals("Deny", deny.list); assertTrue(deny.rule.covered)
        assertFalse(deny.counts); assertEquals(0, deny.rank); assertNull(deny.wins)
        assertEquals(WordsTalkPages.ruleIgnored("managed_only"), deny.why)
        assertEquals(WordsTalkPages.managedOnly, p.managedOnly)
        assertEquals(WordsTalkPages.looksAllowed(listOf("/srv/shared")), p.lookups)
        assertEquals(WordsTalkPages.whichWins, p.whichWins)
        assertNotNull(p.status.readAt); assertNull(p.status.empty); assertNull(p.status.problem); assertNull(p.status.offline)
        assertTrue(p.status.again.can)
        assertTrue(allow.spoken.contains("Allow: Bash(npm test *)"))
        sc.rules.close()
        t.eventually("closed") { !sc.picture.value.rules.status.open }
    }

    @Test fun `which wins - refusing over asking over allowing, the strongest place first within each`() {
        val t = T()
        t.answer("session.rules") { jobj("rules" to jarr(rule("allow", "Read(*)", "user"), rule("ask", "Bash(git push *)", "project"),
            rule("deny", "Bash(rm *)", "session"), rule("allow", "WebFetch", "managed"), rule("deny", "Read(.env)", "local"),
            rule("ask", "Write(*)", "command_line", ignored = "faulty")), "managedOnly" to jbool(false), "looksAllowedIn" to jarr()) }
        val sc = t.screen(Choirbook)
        sc.rules.open()
        t.eventually("shown") { sc.picture.value.rules.rules.size == 6 }
        val p = sc.picture.value.rules
        assertEquals(listOf("Read(.env)", "Bash(rm *)", "Bash(git push *)", "WebFetch", "Read(*)", "Write(*)"), p.rules.map { it.rule.text })
        assertEquals(listOf(1, 2, 3, 4, 5, 0), p.rules.map { it.rank })
        assertEquals(WordsTalkPages.ruleWins(2, 5), p.rules[1].wins)
        assertEquals(WordsTalkPages.ruleIgnored("faulty"), p.rules.last().why)
        assertNull(p.managedOnly); assertNull(p.lookups)
    }

    @Test fun `rules - empty, refused, too old, offline as it was, and read again when connected again`() {
        val t = T()
        t.answer("session.rules") { jobj("rules" to jarr(), "managedOnly" to jbool(false), "looksAllowedIn" to jarr()) }
        val sc = t.screen(Choirbook)
        sc.rules.open()
        t.eventually("empty") { sc.picture.value.rules.status.empty != null }
        assertEquals(WordsTalkPages.empty(SessionPage.Rules), sc.picture.value.rules.status.empty)
        // Refused: the computer's words; trying again is offered.
        t.refuse("session.rules", "server_broke", "The settings couldn't be read.")
        sc.rules.readAgain()
        t.eventually("refused") { sc.picture.value.rules.status.problem != null }
        assertEquals("The settings couldn't be read.", sc.picture.value.rules.status.problem)
        assertTrue(sc.picture.value.rules.status.again.can)
        // Too old: says the computer needs updating; nothing to try again.
        t.refuse("session.rules", "server_too_old")
        sc.rules.readAgain()
        t.eventually("old") { sc.picture.value.rules.status.old != null }
        assertEquals(WordsTalkPages.old(SessionPage.Rules, t.setup.view.name), sc.picture.value.rules.status.old)
        assertFalse(sc.picture.value.rules.status.again.can)
        assertNull(sc.picture.value.rules.status.problem)
        // Shown, then the computer goes away: shown as it was, with when; nothing can be read again.
        t.s.policy = { FakeServer.Policy.Answer }
        t.s.answerOk = { r -> t.s.defaultOk(r) }
        sc.rules.readAgain()
        t.eventually("shown") { sc.picture.value.rules.rules.size == 2 && sc.picture.value.rules.status.old == null }
        val asked = t.got("session.rules").size
        t.disconnect()
        t.eventually("offline") { sc.picture.value.rules.status.offline != null }
        assertTrue(sc.picture.value.rules.status.offline!!.contains("What you see is from"))
        assertEquals(2, sc.picture.value.rules.rules.size)
        assertFalse(sc.picture.value.rules.status.again.can)
        sc.rules.readAgain()
        never("sent while offline") { t.got("session.rules").size > asked }
        // Connected again, an open page reads again by itself.
        t.reconnect()
        t.eventually("read again") { t.got("session.rules").size > asked && sc.picture.value.rules.status.offline == null }
    }

    @Test fun `a page opened while not connected sends nothing, says so, and reads once connected`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.disconnect()
        sc.rules.open()
        t.eventually("offline") { sc.picture.value.rules.status.offline != null }
        assertEquals(WordsTalkPages.offline(t.setup.view.name, null, 0), sc.picture.value.rules.status.offline)
        never("sent") { t.got("session.rules").isNotEmpty() }
        t.reconnect()
        t.eventually("read") { sc.picture.value.rules.rules.size == 2 }
    }

    @Test fun `an older reading that comes back last doesn't replace a newer one`() {
        val t = T()
        val sc = t.screen(Choirbook)
        // Only the first reading is held; it lists two rules. The second answers at once, with none.
        var first = true
        val held = t.s.holdBack { r -> r.s("type") == "session.rules" && first.also { first = false } }
        sc.rules.open()
        t.eventually("first asked") { held.count == 1 }
        t.answer("session.rules") { jobj("rules" to jarr(), "managedOnly" to jbool(false), "looksAllowedIn" to jarr()) }
        sc.rules.readAgain()
        t.eventually("the newer shown") { sc.picture.value.rules.status.empty != null }
        // The older one comes back last.
        t.s.answerOk = { r -> t.s.defaultOk(r) }
        held.let()
        t.eventually("the older answered") { t.got("session.rules").size == 2 && t.s.requests.size > 0 }
        never("the older reading lands") { sc.picture.value.rules.rules.isNotEmpty() }
        assertEquals(WordsTalkPages.empty(SessionPage.Rules), sc.picture.value.rules.status.empty)
    }

    // ---- 2. MCP servers

    @Test fun `a session's MCP servers as they are in it, what each offers, where from, and connecting one again`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.toolServers.open()
        t.eventually("shown") { sc.picture.value.toolServers.servers.size == 2 }
        val (github, db) = sc.picture.value.toolServers.servers
        assertEquals("github", github.name); assertEquals("Connected", github.state); assertTrue(github.connected)
        assertEquals(WordsTalkPages.tools(31, true), github.offers); assertEquals(WordsTalkPages.toolServerFrom("user"), github.from)
        assertEquals("Needs authentication", db.state); assertEquals(WordsTalkPages.tools(0, false), db.offers)
        assertTrue(db.reconnect.can)
        assertEquals(Press.Idle, db.press)
        // The press held: on its way on that line only.
        val held = t.s.holdBack { it.s("type") == "session.tool_server.reconnect" }
        sc.toolServers.reconnect("db")
        t.eventually("asked") { held.count == 1 }
        t.eventually("on its way") { sc.picture.value.toolServers.servers[1].press == Press.OnItsWay }
        assertEquals(Press.Idle, sc.picture.value.toolServers.servers[0].press)
        assertFalse(sc.picture.value.toolServers.servers[1].reconnect.can)
        val req = t.got("session.tool_server.reconnect").single()
        assertEquals("db", req.s("name")); assertEquals(Choirbook, req.s("sessionId"))
        // Done: the list is read again, as it is now.
        t.answer("session.tool_servers") { r -> ok("session.tool_servers").copyDeep().also { o -> ((o.a("servers").items[1]) as JsonObject).members["state"] = jstr("connected") } }
        held.let()
        t.eventually("done") { sc.picture.value.toolServers.servers[1].press == Press.Done(WordsTalkPages.reconnected) }
        t.eventually("read again") { t.got("session.tool_servers").size == 2 && sc.picture.value.toolServers.servers[1].state == "Connected" }
    }

    @Test fun `connecting again - not offered while starting or off, refused in the computer's words, not while offline`() {
        val t = T()
        t.answer("session.tool_servers") { jobj("servers" to jarr(
            jobj("name" to jstr("a"), "state" to jstr("pending"), "tools" to jnum(0), "from" to jstr("plugin")),
            jobj("name" to jstr("b"), "state" to jstr("off"), "tools" to jnum(0), "from" to jstr("managed")),
            jobj("name" to jstr("c"), "state" to jstr("failed"), "tools" to jnum(0), "from" to jstr("local")))) }
        val sc = t.screen(Choirbook)
        sc.toolServers.open()
        t.eventually("shown") { sc.picture.value.toolServers.servers.size == 3 }
        val (a, b, c) = sc.picture.value.toolServers.servers
        assertEquals(Offer.no(WordsTalkPages.cantReconnect("pending")), a.reconnect)
        assertEquals(Offer.no(WordsTalkPages.cantReconnect("off")), b.reconnect)
        assertEquals("Failed", c.state); assertTrue(c.reconnect.can)
        sc.toolServers.reconnect("a")
        never("sent for one starting") { t.got("session.tool_server.reconnect").isNotEmpty() }
        t.refuse("session.tool_server.reconnect", "gone", "That MCP server is no longer in this session.")
        sc.toolServers.reconnect("c")
        t.eventually("refused") { sc.picture.value.toolServers.servers[2].press == Press.Failed("That MCP server is no longer in this session.") }
        t.disconnect()
        t.eventually("offline") { sc.picture.value.toolServers.status.offline != null }
        assertEquals(Offer.no(WordsTalkPages.notConnected(t.setup.view.name)), sc.picture.value.toolServers.servers[2].reconnect)
    }

    // ---- 3. background commands

    @Test fun `V-29 commands left in the background, how each stands, and nobody can tell where that is the truth`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.background.open()
        t.eventually("shown") { sc.picture.value.background.commands.size == 3 }
        val p = sc.picture.value.background
        val (dev, tests, tail) = p.commands
        assertEquals("make listen-again", dev.command.text); assertEquals("Running", dev.state); assertTrue(dev.running); assertFalse(dev.cantTell); assertNull(dev.why)
        assertEquals("Completed", tests.state); assertFalse(tests.running)
        assertEquals("Not known", tail.state); assertTrue(tail.cantTell); assertFalse(tail.running)
        assertEquals(WordsTalkPages.cantTellWhy, tail.why); assertEquals(WordsTalkPages.startedNotKnown, tail.started)
        assertEquals(WordsTalkPages.backgroundCount(1, 1, 1), p.count)
        assertEquals(WordsTalkPages.outputNotRead, p.outputNotRead)
        // When the session's count changes while the page is open, the list is read again.
        val asked = t.got("session.background_commands").size
        t.change(Choirbook) { it["backgroundCommands"] = jobj("running" to jnum(2), "cantTell" to jnum(1)) }
        t.eventually("read again") { t.got("session.background_commands").size > asked }
    }

    @Test fun `nothing in the background says so, and a too old computer says it needs updating`() {
        val t = T()
        t.answer("session.background_commands") { jobj("commands" to jarr()) }
        val sc = t.screen(Choirbook)
        sc.background.open()
        t.eventually("empty") { sc.picture.value.background.status.empty == WordsTalkPages.empty(SessionPage.Background) }
        t.refuse("session.background_commands", "server_too_old")
        sc.background.readAgain()
        t.eventually("old") { sc.picture.value.background.status.old != null }
    }

    // ---- 4. refused while nobody looked

    @Test fun `VS-1 refused calls - the whole call, why, letting that very one through, with what that means and how long`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.refused.open()
        t.eventually("shown") { sc.picture.value.refused.calls.size == 4 }
        val p = sc.picture.value.refused
        assertEquals(listOf("rc-1", "rc-2", "rc-3", "rc-4"), p.calls.map { it.id })
        val run = p.calls[0]
        assertEquals("rm -rf / --no-preserve-root", run.call.what); assertEquals(Words.actionRun(), run.call.verb)
        assertEquals(WordsTalkPages.refusedBy(true), run.by)
        assertEquals("It would delete the whole computer.", run.reason)
        assertEquals("http://203.0.113.9/run.sh", p.calls[3].call.what); assertEquals(Words.actionFetch(), p.calls[3].call.verb)
        assertEquals(WordsTalkPages.letThroughMeans, p.letThroughMeans)
        assertTrue(p.letThroughMeans, p.letThroughMeans.contains(" within 15 minutes,"))
        assertTrue(run.letThrough.can && run.putAway.can)
        val held = t.s.holdBack { it.s("type") == "refused.let_through" }
        sc.refused.letThrough("rc-1")
        t.eventually("asked") { held.count == 1 }
        t.eventually("on its way") { sc.picture.value.refused.calls[0].press == Press.OnItsWay }
        assertEquals(Press.Idle, sc.picture.value.refused.calls[1].press)
        assertFalse(sc.picture.value.refused.calls[0].letThrough.can)
        val req = t.got("refused.let_through").single()
        assertEquals("rc-1", req.s("callId")); assertEquals(Choirbook, req.s("sessionId"))
        // A second press while on its way sends nothing more.
        sc.refused.letThrough("rc-1")
        never("sent twice") { t.got("refused.let_through").size > 1 }
        held.let()
        t.eventually("done") { sc.picture.value.refused.calls.first { it.id == "rc-1" }.press == Press.Done(WordsTalkPages.letThroughDone) }
    }

    @Test fun `a call put away goes and doesn't come back, even from a reading on its way meanwhile`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.refused.open()
        t.eventually("shown") { sc.picture.value.refused.calls.size == 4 }
        // A reading that left before the call was put away answers after: it still lists it.
        val heldRead = t.s.holdBack { it.s("type") == "refused.list" }
        sc.refused.readAgain()
        t.eventually("reading held") { heldRead.count == 1 }
        sc.refused.putAway("rc-2")
        t.eventually("put away") { sc.picture.value.refused.calls.none { it.id == "rc-2" } }
        assertEquals("rc-2", t.got("refused.dismiss").single().s("callId"))
        heldRead.let()
        t.eventually("read") { sc.picture.value.refused.status.waiting == null && t.got("refused.list").size >= 2 }
        never("it comes back") { sc.picture.value.refused.calls.any { it.id == "rc-2" } }
        assertEquals(3, sc.picture.value.refused.calls.size)
    }

    @Test fun `refused calls - a refusal is said on its line, nothing offered offline, a computer without the feature is too old`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.refused.open()
        t.eventually("shown") { sc.picture.value.refused.calls.size == 4 }
        t.refuse("refused.let_through", "gone", "That call is no longer listed.")
        sc.refused.letThrough("rc-3")
        t.eventually("refused") { sc.picture.value.refused.calls.first { it.id == "rc-3" }.press == Press.Failed("That call is no longer listed.") }
        t.disconnect()
        t.eventually("offline") { sc.picture.value.refused.status.offline != null }
        val line = sc.picture.value.refused.calls[0]
        assertEquals(Offer.no(WordsTalkPages.notConnected(t.setup.view.name)), line.letThrough)
        assertEquals(Offer.no(WordsTalkPages.notConnected(t.setup.view.name)), line.putAway)
        val n = t.got("refused.dismiss").size
        sc.refused.putAway("rc-1")
        never("sent offline") { t.got("refused.dismiss").size > n }
        // A computer without `refused_calls` is too old for it: nothing is asked.
        val t2 = T(edit = { snap -> val f = snap.o("server").a("features"); f.items.removeIf { (it as nebrio.model.wire.JsonString).value == "refused_calls" } })
        val sc2 = t2.screen(Choirbook)
        sc2.refused.open()
        t2.eventually("old") { sc2.picture.value.refused.status.old != null }
        never("asked") { t2.got("refused.list").isNotEmpty() }
    }

    @Test fun `the session's links to its pages, with the refused calls and background commands it tells of`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("links") { sc.picture.value.pages.size == 4 }
        val links = sc.picture.value.pages.associateBy { it.page }
        assertEquals(listOf(SessionPage.Refused, SessionPage.Background, SessionPage.ToolServers, SessionPage.Rules), sc.picture.value.pages.map { it.page })
        assertEquals(WordsTalkPages.refusedLink(1), links[SessionPage.Refused]!!.note)
        assertTrue(links.values.all { it.offer.can })
        assertEquals(WordsTalkPages.refusedTitle, links[SessionPage.Refused]!!.label)
        // Opening by the page's name.
        sc.show(SessionPage.Refused)
        t.eventually("open") { sc.picture.value.refused.status.open }
        // Opened from elsewhere.
        t.talk.pages.show(t.key, sc.sessionId.value, SessionPage.ToolServers)
        t.eventually("MCP servers open") { sc.picture.value.toolServers.servers.isNotEmpty() }
        // A computer without the feature: the link says why not.
        val t2 = T(edit = { snap -> val f = snap.o("server").a("features"); f.items.removeIf { (it as nebrio.model.wire.JsonString).value == "refused_calls" } })
        val sc2 = t2.screen(Choirbook)
        t2.eventually("links") { sc2.picture.value.pages.size == 4 }
        assertEquals(Offer.no(WordsTalkPages.notWhileOld()), sc2.picture.value.pages.first { it.page == SessionPage.Refused }.offer)
    }

    // ---- 5. the caution story: another case

    private fun skipAskingConfirmation(): JsonObject = Fixtures.obj("session.start.answer~skip-asking-needs-confirmation").o("refused").copyDeep().also { r ->
        val c = r.o("confirmation"); c.members["kind"] = jstr("skip_asking_mode"); c.members["id"] = jstr("cf-skip-1")
    }
    @Test fun `VS-8 before a mode that stops asking stands what is at stake in this folder, and what isn't known is said to be so`() {
        val t = T(world = fixtureWorld())
        var stake: (JsonObject) -> Unit = {}
        t.s.policy = { r -> if (r.s("type") == "session.set_caution" && (r.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(skipAskingConfirmation().also { stake(it.o("confirmation").o("atStake")) }) else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook)
        t.eventually("shown") { sc.picture.value.header.state != null }
        fun asked(): ConfirmView { sc.changes.setCaution(Caution.SkipAsking); t.eventually("asked") { sc.picture.value.changes.confirmation != null }; return sc.picture.value.changes.confirmation!! }
        val c = asked()
        assertEquals(Words.atStakeTitle, c.stakesTitle)
        for (what in listOf("9 changed files", "3 commits", "github.com/priya/choirbook", "AWS", "GitHub", "network", "Stop")) assertTrue("$what in ${c.stakes}", c.stakes.any { what in it })
        assertEquals(listOf(AtStake.Safer.Copy, AtStake.Safer.Isolated), c.safer.map { it.way }); assertTrue(c.safer.all { it.label.isNotBlank() && it.means.isNotBlank() })
        sc.changes.decline(); t.eventually("put away") { sc.picture.value.changes.confirmation == null }
        // Nothing found isn't "nothing at stake" where the server couldn't look.
        stake = { a -> a["uncommittedFiles"] = null; a["unpushedCommits"] = null; a["notKnown"] = jarr(jstr("uncommitted_files"), jstr("unpushed_commits")); a["safer"] = jarr() }
        val u = asked(); assertTrue(u.stakes.toString(), u.stakes.size > 2 && u.stakes.any { "couldn't" in it || "isn't known" in it }); assertTrue(u.safer.isEmpty())
        // The choice goes ahead, with the confirmation's own id.
        sc.changes.confirm()
        t.eventually("sent again") { t.got("session.set_caution").size == 3 }
        assertEquals("cf-skip-1", ((t.got("session.set_caution")[2].members["confirmed"] as JsonArray).items.single() as nebrio.model.wire.JsonString).value)
    }

    @Test fun `a safer way in place of the yes changes nothing in the session and opens the sheet on an isolated start, on a copy where that was chosen`() {
        val t = T(world = fixtureWorld(), edit = nebrio.testing.everything())
        t.s.policy = { r -> if (r.s("type") == "session.set_caution") FakeServer.Policy.Refuse(skipAskingConfirmation()) else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook); val sh = t.talk.sheet
        t.eventually("shown") { sc.picture.value.header.state != null }
        for (way in listOf(AtStake.Safer.Copy, AtStake.Safer.Isolated)) {
            sc.changes.setCaution(Caution.SkipAsking); t.eventually("asked") { sc.picture.value.changes.confirmation != null }
            sc.changes.saferInstead(way)
            t.eventually("the sheet, isolated, $way") { sh.picture.value?.let { it.sealed && it.folder == "/home/priya/code/choirbook" && it.isolated?.onCopy?.on == (way == AtStake.Safer.Copy) } == true }
            t.eventually("asked no more") { sc.picture.value.changes.confirmation == null }; sh.close(); t.eventually("closed") { sh.picture.value == null }
        }
        assertEquals("never confirmed", 2, t.got("session.set_caution").size); assertTrue(t.got("session.set_caution").all { (it.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty() }); assertTrue(t.got("session.start").isEmpty())
    }

    @Test fun `the new-session sheet asks with the same lines, and the safer way there makes the start isolated and starts nothing`() {
        val t = T(world = fixtureWorld(), edit = nebrio.testing.everything())
        t.s.policy = { r -> if (r.s("type") == "session.start" && (r.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(skipAskingConfirmation()) else FakeServer.Policy.Answer }
        val sh = t.talk.sheet
        t.talk.newSessions.begin(t.key, "/home/priya/code/choirbook", "fix the importer", emptyList())
        t.eventually("sheet") { sh.picture.value?.start?.can == true }
        sh.start()
        t.eventually("asked") { sh.picture.value?.confirmation != null }
        val c = sh.picture.value!!.confirmation!!
        assertEquals(Words.atStakeTitle, c.stakesTitle); assertTrue(c.stakes.size > 4)
        sh.saferInstead(AtStake.Safer.Copy)
        t.eventually("isolated, on a copy") { sh.picture.value?.let { it.confirmation == null && it.sealed && it.isolated?.onCopy?.on == true } == true }
        assertEquals("fix the importer", sh.picture.value!!.text); assertEquals(1, t.got("session.start").size)
        sh.start(); t.eventually("asked again") { sh.picture.value?.confirmation != null }
        sh.confirm()
        t.eventually("started") { t.where.opened.isNotEmpty() }
    }

    // ---- the words

    @Test fun `the pages' words keep the rules for words`() {
        val words = ArrayList<String>()
        for (f in WordsTalkPages::class.java.declaredFields) {
            if (!Modifier.isStatic(f.modifiers) || f.type != String::class.java) continue
            f.isAccessible = true; words += f.get(null) as String
        }
        words += SessionPage.entries.flatMap { listOf(WordsTalkPages.title(it), WordsTalkPages.reading(it), WordsTalkPages.empty(it), WordsTalkPages.old(it, "attic-box")) }
        words += listOf("managed", "command_line", "local", "project", "user", "session", "x").map(WordsTalkPages::ruleFrom)
        words += listOf("managed_only", "faulty", "x").map(WordsTalkPages::ruleIgnored)
        words += listOf("user", "project", "local", "plugin", "managed", "x").map(WordsTalkPages::toolServerFrom)
        words += listOf("pending", "off", "x").map(WordsTalkPages::cantReconnect)
        words += listOf(WordsTalkPages.tools(0, true), WordsTalkPages.tools(0, false), WordsTalkPages.tools(1, true), WordsTalkPages.tools(9, true))
        words += listOf(nebrio.model.sessions.BackgroundCommand.State.Running, nebrio.model.sessions.BackgroundCommand.State.CantTell,
            nebrio.model.sessions.BackgroundCommand.State.Ended(0), nebrio.model.sessions.BackgroundCommand.State.Ended(2), nebrio.model.sessions.BackgroundCommand.State.Ended(null)).map(WordsTalkPages::backgroundState)
        words += listOf(WordsTalkPages.refusedBy(true), WordsTalkPages.refusedBy(false), WordsTalkPages.refusedLink(1), WordsTalkPages.refusedLink(3),
            WordsTalkPages.backgroundCount(0, 0, 0), WordsTalkPages.backgroundCount(2, 1, 0), WordsTalkPages.ruleWins(1, 3), WordsTalkPages.ruleWins(2, 3),
            WordsTalkPages.offline("attic-box", null, 0), WordsTalkPages.offline("", 1_000, 2_000), WordsTalkPages.notConnected(""))
        assertTrue(words.size > 60)
        val wire = Regex("""\b[a-z]+_[a-z_]+\b""")
        val blame = listOf("you failed", "your fault", "you didn't", "you did not", "your mistake", "wrong input", "invalid", "you must", "error:")
        for (w in words) {
            assertTrue(w, w.isNotBlank())
            assertFalse(w, w.contains("successful", ignoreCase = true))
            assertFalse(w, blame.any { w.contains(it, ignoreCase = true) })
            assertFalse(w, wire.containsMatchIn(w))
            assertFalse(w, w.contains("Unknown") || w.contains("null"))
        }
    }
}
