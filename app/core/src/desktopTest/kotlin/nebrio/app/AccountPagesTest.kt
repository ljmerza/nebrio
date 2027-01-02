package nebrio.app

import nebrio.manage.*
import nebrio.manage.testing.Bed
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignedIn
import nebrio.model.common.AgentKind
import nebrio.model.device.OwnerAskedBy
import nebrio.model.wire.*
import nebrio.platform.OwnerHand
import nebrio.talk.TerminalPicture
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The page of an agent's accounts, the terminal its own sign-in runs in, the isolated sessions' sign-in. */
class AccountPagesTest : Base() {
    private fun bed(vararg without: String, start: String? = "accounts_changed", edit: (JsonObject) -> Unit = {}): Bed = Bed(edit = { everything(*without)(it); edit(it) }).closing()
        .also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live }; start?.let { b.live.event(b.fx(it)) } }
    private fun Bed.page(agent: AgentKind = AgentKind.ClaudeCode): AgentAccountsScreen = app.agentAccounts(key, agent).closing()
    private fun Bed.asks(type: String, question: String, ok: String) { refuse(type) { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) refused(question) else null }; answer(type) { ok(ok) } }
    private fun Bed.owner(what: String = "the owner") = until(what) { app.owner.question.value != null }.let { app.owner.question.value!! }
    private val AgentAccountsScreen.p get() = picture.value
    private fun AgentAccountsScreen.line(id: String) = p.accounts.single { it.accountId == id }
    /** The work account of an event, to change it. */
    private fun work(e: JsonObject) = (e.a("accounts").items[0] as JsonObject).a("accounts").items[1] as JsonObject
    private fun step(e: JsonObject) = work(e).o("signingIn").o("step")
    private fun Bed.never(type: String) = never("$type sent") { requestsOf(type).isNotEmpty() }

    // ---- the page

    @Test fun `the page shows each account whole, the main one first, and the isolated sessions' own beside them`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }; val (home, work) = sc.p.accounts
        assertTrue(sc.p.known); assertEquals(null, sc.p.state)
        assertEquals(listOf("In use", "Main", "Default folder"), home.marks); assertEquals("Max", home.plan); assertTrue("@quaver.example" in home.whose!!); assertEquals("3 sessions run with it.", home.running)
        assertEquals(emptyList<String>(), work.marks); assertTrue(work.use.can); assertFalse(home.use.can); assertTrue(work.makeMain.can); assertFalse(home.makeMain.can)
        assertEquals(listOf("Instructions (CLAUDE.md)", "MCP servers", "Settings"), work.shares.map { it.label })
        assertTrue(sc.p.isolated!!.warns.isNotBlank()); assertFalse(sc.p.secure)
        assertEquals(WordsAgentAccounts.removeUsual, home.remove.why); assertEquals(WordsAgentAccounts.removeRunning, work.remove.why)
        val codex = b.page(AgentKind.Codex); b.until("codex") { codex.p.accounts.size == 1 }; assertEquals("Not signed in yet", codex.p.isolated!!.state); assertFalse(codex.p.isolated!!.needsSigningIn)
    }

    @Test fun `TS-17 what the agent didn't say, and a state only a newer server knows, is never signed out`() {
        val b = bed(start = "accounts_changed~not-known"); val sc = b.page(); b.until("here") { sc.p.accounts.any { "didn't say" in it.state } }
        val list = b.app.connections.view(b.key)!!.value.picture!!.accounts!!.first { it.agent == AgentKind.ClaudeCode }.accounts
        assertTrue(list.any { it.state == SignedIn.NotKnown })
        for (k in list) assertEquals(k.state == SignedIn.No, sc.line(k.accountId).needsSigningIn, k.accountId)
        b.live.event(b.fx("accounts_changed~unknown-words")); b.until("unknown") { sc.p.accounts.any { it.signingIn != null } && sc.p.isolated?.state?.contains("didn't say") == true }
        assertFalse(sc.line("ac-usual").needsSigningIn); assertFalse(sc.p.isolated!!.needsSigningIn); assertTrue("Signed out" !in sc.line("ac-usual").spoken)
        // The sign-in at a step this app doesn't know goes on, with its terminal; a part and a way of sharing are said as not known.
        val s = sc.line("ac-choir").signingIn!!; assertFalse(s.over); assertTrue(s.terminal.can && s.stop.can); assertTrue("newer app" in s.words && "knocking" !in s.words)
        assertTrue("newer app" in sc.line("ac-choir").shares.single().label); assertFalse(sc.p.add.can)
        // None of the sample's own unknown words is shown to anybody.
        for (word in listOf("by_post", "choir_practice", "half_asleep", "knocking", "on_leave", "recipes")) { assertTrue(word in b.fx("accounts_changed~unknown-words").text(), word); assertTrue(word !in sc.p.toString(), word) }
    }

    @Test fun `TS-87 what follows, what was copied once and what was left out is said, by names alone`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }; val s = sc.line("ac-choir").shares
        assertEquals(listOf("same as in your default folder", "copied once, its own since", "copied once, its own since"), s.map { it.how })
        assertEquals(listOf(null, "Not copied: village-calendar.", "Not copied: apiKeyHelper."), s.map { it.leftOut })
        // Before adding: each part says whether it follows or is copied, nothing is chosen beforehand, and what is sent is what was chosen.
        sc.startAdding(); b.until("adding") { sc.p.adding != null }; val a = sc.p.adding!!; assertTrue(a.shares.none { it.chosen }); assertEquals(listOf(SharedPart.Instructions, SharedPart.Skills, SharedPart.ToolServers, SharedPart.Settings), a.shares.map { it.part })
        assertTrue(a.shares.filter { it.part == SharedPart.ToolServers || it.part == SharedPart.Settings }.all { "Copied when the account is added, then its own." in it.means && ("come without it" in it.means || "aren't copied" in it.means) }); assertTrue("always deny applies" in a.note)
        b.answer("accounts.add") { b.ok("accounts.add.answer") }; sc.share(SharedPart.Unknown, true); sc.share(SharedPart.Settings, true); sc.share(SharedPart.Instructions, true); sc.share(SharedPart.Settings, false); sc.addName(" Press "); b.until("can") { sc.p.adding!!.add.can }
        sc.add(); val q = b.owner(); assertTrue("instructions (CLAUDE.md)" in q.says && "settings" !in q.says); b.app.owner.yes(); b.until("sent") { b.requestsOf("accounts.add").size == 1 }
        val r = b.requestsOf("accounts.add").single(); assertEquals("Press", r.s("name")); assertEquals("""["instructions"]""", r.a("shares").text())
    }

    @Test fun `a name that is empty, too long, hidden or taken isn't sent, and a refusal is said in the app's words`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }; sc.startAdding(); b.until("adding") { sc.p.adding != null }
        assertEquals(null, sc.p.adding!!.nameWrong)
        for ((bad, says) in listOf("home" to WordsAgentAccounts.nameTaken, "x".repeat(nebrio.model.common.Limits.ACCOUNT_NAME + 1) to WordsAgentAccounts.nameWrong, "a\u202Eb" to WordsAgentAccounts.nameWrong, "a\nb" to WordsAgentAccounts.nameWrong)) {
            sc.addName(bad); b.until("wrong") { sc.p.adding!!.name == bad && sc.p.adding!!.nameWrong == says }; sc.add() }
        sc.addName("   "); b.until("blank") { sc.p.adding!!.name == "   " }; assertEquals(null, sc.p.adding!!.nameWrong); assertFalse(sc.p.adding!!.add.can); sc.add()
        never("asked") { b.app.owner.question.value != null }; b.never("accounts.add")
        b.refuse("accounts.add") { b.refused("accounts.add.answer~too-many") }; sc.addName("Press"); b.until("can") { sc.p.adding!!.add.can }; sc.add(); b.owner(); b.app.owner.yes()
        b.until("refused") { (sc.p.adding?.press as? Press.Refused)?.says == WordsAgentAccounts.noRoomLeft(10) }; assertEquals("Press", sc.p.adding!!.name)
        sc.rename("ac-choir", "HOME"); b.until("taken") { (sc.line("ac-choir").press as? Press.Refused)?.says == WordsAgentAccounts.nameTaken }; b.never("accounts.rename")
        b.answer("accounts.rename") { b.ok("accounts.rename.answer") }; sc.rename("ac-choir", " Press "); b.until("renamed") { sc.line("ac-choir").press is Press.Done }; assertEquals("Press", b.requestsOf("accounts.rename").single().s("name"))
        b.answer("accounts.set_main") { b.ok("accounts.set_main.answer") }; sc.makeMain("ac-choir"); b.until("main") { b.requestsOf("accounts.set_main").size == 1 }
    }

    @Test fun `why none can be added is said, and one that an administrator chose can't be switched`() {
        val b = bed(start = "accounts_changed~managed"); val sc = b.page(); b.until("managed") { "Whoever manages" in sc.p.add.why.orEmpty() }; sc.startAdding(); assertEquals(null, sc.p.adding)
        assertTrue(sc.p.accounts.none { it.use.can }); val codex = b.page(AgentKind.Codex); b.until("not listed") { codex.p.state == WordsAgentAccounts.notListed(AgentKind.Codex, codex.p.serverName) }
        for ((f, w) in listOf("not-installed" to "isn't installed", "too-old" to "knows only one account", "set-outside" to "wins over a choice made here")) { b.live.event(b.fx("accounts_changed~$f")); b.until(f) { w in codex.p.add.why.orEmpty() } }
    }

    // ---- the owner first

    @Test fun `TS-19 using, removing, adding and signing in send nothing without the owner, and Enter is no yes`() {
        val b = bed { }; b.live.event(b.fx("accounts_changed") { work(it)["running"] = jnum(0) }); val sc = b.page(); b.until("free") { sc.p.accounts.size == 2 && sc.line("ac-choir").remove.can }
        sc.startAdding(); sc.addName("Press"); b.until("can") { sc.p.adding?.add?.can == true }
        val ways = listOf<Pair<String, () -> Unit>>("accounts.use" to { sc.use("ac-choir") }, "accounts.remove" to { sc.remove("ac-choir") }, "accounts.signin" to { sc.signIn("ac-choir") }, "accounts.signin" to { sc.signInIsolated() }, "accounts.add" to { sc.add() })
        for ((type, press) in ways) { press(); b.owner(type); b.app.owner.yes(byEnter = true); assertNotNull(b.app.owner.question.value); b.app.owner.no(); b.until("gone") { b.app.owner.question.value == null }; b.never(type) }
        // A finger that says no is a no; one that can't be asked is asked in words.
        b.p.owner.how = OwnerAskedBy.Fingerprint; b.p.owner.answers = { OwnerHand.Answer.No }
        for ((n, w) in ways.withIndex()) { b.until("pressable") { sc.p.accounts.none { it.press.busy } }; w.second(); b.until("finger ${w.first}") { b.p.owner.asked.size == n + 1 }; b.never(w.first); assertEquals(null, b.app.owner.question.value) }
        b.p.owner.answers = { OwnerHand.Answer.CantAsk }; sc.use("ac-choir"); b.owner(); b.app.owner.no(); b.never("accounts.use")
    }

    @Test fun `TS-19 after the owner the server's own question is asked, and the yes goes for what was seen`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }; b.asks("accounts.use", "accounts.use.answer~needs-confirmation", "accounts.use.answer")
        sc.use("ac-choir"); val q = b.owner(); assertTrue("3 sessions that run with another account stay with it" in q.says, q.says); b.app.owner.yes(); b.until("the server asks") { sc.p.question != null }; assertTrue("stay there" in sc.p.question!!.says)
        sc.no(); never("a no") { b.requestsOf("accounts.use").size > 1 }
        sc.use("ac-choir"); b.owner(); b.app.owner.yes(); b.until("again") { sc.p.question != null }; sc.yes(); b.until("done") { sc.line("ac-choir").press is Press.Done }
        val r = b.requestsOf("accounts.use").last(); assertEquals("ac-r14", r.s("basedOn")); assertEquals("ac-choir", r.s("accountId")); assertEquals(1, r.a("confirmed").items.size); assertTrue("until restarted" in (sc.line("ac-choir").press as Press.Done).says)
    }

    @Test fun `removing says that the account stays, and one the agent couldn't sign out of stays on the list and says why`() {
        val b = bed(start = null); b.live.event(b.fx("accounts_changed") { work(it)["running"] = jnum(0) }); val sc = b.page(); b.until("free") { sc.p.accounts.size == 2 && sc.line("ac-choir").remove.can }
        b.refuse("accounts.remove") { b.refused("accounts.remove.answer~did-not-sign-out") }; sc.remove("ac-choir"); assertTrue("Your account with the maker stays" in b.owner().says); b.app.owner.yes()
        b.until("said") { (sc.line("ac-choir").press as? Press.Refused)?.says?.contains("couldn't sign out of") == true }; assertEquals(2, sc.p.accounts.size)
        sc.remove("ac-usual"); never("the usual one") { b.app.owner.question.value != null }
    }

    @Test fun `TS-20 at a limit nothing is used, asked or offered by itself`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }; val before = b.s.requests.count { it.s("type")!!.startsWith("accounts.") }
        b.live.event("providers_changed~paused"); b.w.clock.advanceBy(3_600_000); never("by itself") { b.s.requests.count { it.s("type")!!.startsWith("accounts.") } != before || b.app.owner.question.value != null || sc.p.question != null }
        assertTrue(b.posted.none { "Work" in it.toString() && "account" in it.toString().lowercase() })
    }

    // ---- the sign-in and its terminal

    /** A sign-in to the choir's account pressed here, its terminal open. */
    private fun Bed.signing(sc: AgentAccountsScreen): FakeTerminal {
        until("both") { sc.p.accounts.size == 2 }; answer("accounts.signin") { fx("accounts.signin.answer").o("ok").also { it["attemptId"] = jstr("as-1") } }
        sc.signIn("ac-choir"); owner(); app.owner.yes(); until("asked for") { requestsOf("accounts.signin").size == 1 }
        live.event(fx("accounts_changed~in-its-terminal")); val t = s.awaitTerminal(); until("open") { sc.p.terminal is TerminalPicture.Open }; return t
    }

    @Test fun `a sign-in opens the agent's own terminal once it is there, and what is typed goes to it alone`() {
        val b = bed(); val sc = b.page(); b.until("both") { sc.p.accounts.size == 2 }
        b.answer("accounts.signin") { b.ok("accounts.signin.answer").also { it["attemptId"] = jstr("as-1") } }; sc.signIn("ac-choir"); assertTrue("The current sign-in is replaced." in b.owner().says); b.app.owner.yes()
        b.until("opening") { sc.p.terminal == TerminalPicture.Opening }; assertTrue(sc.p.secure); b.live.event(b.fx("accounts_changed~sign-in-begun")); never("before there is one") { b.s.terminals.isNotEmpty() }
        b.live.event(b.fx("accounts_changed~in-its-terminal")); val t = b.s.awaitTerminal(); b.until("open") { sc.p.terminal is TerminalPicture.Open }; assertEquals("as-1", t.sessionId)
        sc.terminal.type("SECRET-CODE"); sc.terminal.key(nebrio.talk.TerminalPage.Keys.Enter); b.until("typed") { t.typed.joinToString("") == "SECRET-CODE\r" }
        assertTrue(sc.p.secure); val p = sc.line("ac-choir").signingIn!!; assertEquals("as-1", p.attemptId); assertNotNull(p.timeLeft); assertFalse(p.over)
        b.live.event(b.fx("accounts_changed~signed-in-just-now")); t.ended("done"); b.until("over") { sc.p.terminal is TerminalPicture.Ended }; assertFalse(sc.p.secure); assertFalse((sc.p.terminal as TerminalPicture.Ended).toString().contains("SECRET"))
    }

    @Test fun `TS-97 the way to the terminal lost mid sign-in sends nothing twice, and opened again it shows the same one`() {
        val b = bed(); val sc = b.page(); val t = b.signing(sc); sc.terminal.type("abc"); b.until("typed") { t.typed.toList() == listOf("abc") }
        t.close(1011); b.until("lost") { sc.p.terminal is TerminalPicture.Ended }; assertEquals(WordsAgentAccounts.terminalLost, (sc.p.terminal as TerminalPicture.Ended).says)
        sc.terminal.type("lost"); never("by itself") { b.s.terminals.size > 1 }
        sc.showTerminal("as-1"); val again = b.s.awaitTerminal(after = 1); b.until("open again") { sc.p.terminal is TerminalPicture.Open }; assertEquals(1, b.requestsOf("accounts.signin").size)
        assertEquals(null, b.app.owner.question.value); never("typed again") { again.typed.isNotEmpty() }
    }

    @Test fun `a device removed while its sign-in's terminal is open is told so, and the size asked for is one the server takes`() {
        val b = bed(); val sc = b.page(); val t = b.signing(sc)
        sc.terminal.resize(12, 3); sc.terminal.type("a"); b.until("sized") { t.cols == 26 && t.rows == 7 }
        sc.terminal.resize(900, 700); sc.terminal.type("b"); b.until("sized again") { t.cols == 400 && t.rows == 200 }
        t.close(4330); b.until("ended") { sc.p.terminal is TerminalPicture.Ended }
        assertEquals(nebrio.talk.Words.terminalEnded("device_removed"), (sc.p.terminal as TerminalPicture.Ended).says)
    }

    @Test fun `TS-97 a terminal that is over by the time it is asked for says so, and nothing is asked again by itself`() {
        val b = bed(start = "accounts_changed~in-its-terminal"); val sc = b.page(); b.until("runs") { sc.p.accounts.any { it.signingIn != null } }
        b.s.fault(FakeServer.Way.Terminal, FakeServer.Fault.Refuse(404, FakeServer.cause("gone"))); sc.showTerminal("as-1"); assertTrue("was started elsewhere" in b.owner().says); b.app.owner.yes()
        b.until("over") { (sc.p.terminal as? TerminalPicture.Failed)?.says == WordsAgentAccounts.terminalOver }; never("asked again") { b.s.terminals.isNotEmpty() }
    }

    @Test fun `TS-97 a terminal put away while its channel is opening shows nothing, and its channel is closed`() {
        val b = bed(start = "accounts_changed~in-its-terminal"); val sc = b.page(); b.until("runs") { sc.p.accounts.any { it.signingIn != null } }; val asked = CountDownLatch(1); val go = CountDownLatch(1)
        b.s.beforeTerminal = { asked.countDown(); go.await(10, TimeUnit.SECONDS) }; sc.showTerminal("as-1"); b.owner(); b.app.owner.yes(); assertTrue(asked.await(10, TimeUnit.SECONDS)); sc.terminal.close(); b.until("away") { sc.p.terminal == TerminalPicture.Closed }; go.countDown()
        b.until("opened there and closed again") { b.s.terminals.singleOrNull()?.let { it.ws != null && !it.open } == true }; never("shown") { sc.p.terminal != TerminalPicture.Closed || sc.p.secure }
    }

    @Test fun `TS-97 one begun elsewhere shows its terminal only to the owner`() {
        val b = bed(start = "accounts_changed~in-its-terminal"); val sc = b.page(); b.until("runs") { sc.p.accounts.any { it.signingIn != null } }
        sc.showTerminal("as-1"); b.owner(); b.app.owner.no(); never("opened") { b.s.terminals.isNotEmpty() }; assertEquals(TerminalPicture.Closed, sc.p.terminal); sc.showTerminal("sa-none"); never("an unknown one") { b.app.owner.question.value != null }
    }

    @Test fun `TS-97 the page to open is shown by its host, only https without a name before it, and only the one drawn is opened`() {
        val b = bed(start = "accounts_changed~in-its-terminal"); val sc = b.page(); b.until("page") { sc.p.accounts.any { it.signingIn?.page != null } }; val drawn = sc.line("ac-choir").signingIn!!.page!!
        assertEquals("claude.example", drawn.host); assertEquals("Open claude.example", drawn.label); assertTrue("client_id" !in drawn.toString())
        sc.openPage(drawn); assertEquals(listOf(drawn.address), b.p.outside.opened.toList())
        fun page(a: String) { b.live.event(b.fx("accounts_changed~in-its-terminal") { step(it)["page"] = jstr(a) }) }
        page("https://evil.example/oauth"); b.until("another") { sc.line("ac-choir").signingIn?.page?.host == "evil.example" }; sc.openPage(drawn); assertEquals(1, b.p.outside.opened.size)
        page("https://xn--clude-3ve.ai/x"); b.until("look-alike") { sc.line("ac-choir").signingIn?.page?.host?.contains("reads") == true }
        for (bad in listOf("http://claude.ai/x", "https://claude.ai@evil.example/x", "javascript:alert(1)", "file:///etc/passwd")) {
            page("https://claude.ai/ok"); b.until("good") { sc.line("ac-choir").signingIn?.page?.address == "https://claude.ai/ok" }; page(bad); b.until(bad) { sc.line("ac-choir").signingIn.let { it != null && it.page == null } } }
        assertEquals(1, b.p.outside.opened.size)
    }

    @Test fun `how it ended is said for each reason, and the terminal is offered no more`() {
        val b = bed(); val sc = b.page()
        for ((f, w) in listOf("sign-in-timed-out" to "nothing happened for a while", "sign-in-stopped" to "Canceled", "not-allowed" to "may not use", "closed-too-early" to "before it was signed in", "sign-in-failed" to "The sign-in failed.")) {
            b.live.event(b.fx("accounts_changed~$f")); b.until(f) { sc.p.accounts.mapNotNull { it.signingIn }.any { w in it.words && it.over && !it.terminal.can && !it.stop.can } } }
        b.live.event(b.fx("accounts_changed~in-its-terminal")); b.until("runs") { sc.p.accounts.any { it.signingIn?.over == false } }; assertTrue(sc.p.accounts.none { it.signIn.can }); assertEquals(WordsAgentAccounts.otherRuns(AgentKind.ClaudeCode), sc.p.add.why)
        b.answer("accounts.signin.stop") { b.ok("accounts.signin.stop.answer") }; sc.stop("as-1"); b.until("stopped") { b.requestsOf("accounts.signin.stop").single().s("attemptId") == "as-1" }; assertEquals(null, b.app.owner.question.value)
    }

    // ---- nothing of it is kept

    @Test fun `TS-97 no page, no typed character and no line of the terminal is on the phone or in its log`() {
        val b = bed(); b.m.debugLog.switchOn(); val sc = b.page(); val t = b.signing(sc); val marks = listOf("MARK-TYPED", "MARK-SHOWN", "MARK-PAGE")
        b.live.event(b.fx("accounts_changed~in-its-terminal") { step(it)["page"] = jstr("https://claude.ai/oauth?state=MARK-PAGE") }); b.until("page") { sc.line("ac-choir").signingIn?.page?.address?.contains("MARK-PAGE") == true }
        sc.terminal.type("MARK-TYPED"); t.output("MARK-SHOWN"); b.until("typed") { "MARK-TYPED" in t.typed.joinToString("") }
        val l = b.live; b.s.gates.forEach { it.refuse() }; l.drop(); b.until("away") { !b.app.connections.view(b.key)!!.value.live }; b.until("terminal gone") { sc.p.terminal is TerminalPicture.Ended }; assertFalse(sc.p.secure)
        b.restart(connected = false); b.until("kept") { b.app.connections.view(b.key)!!.value.picture?.accounts != null }
        val kept = b.p.files.list().map { b.p.files.read(it)!!.decodeToString() } + b.p.blobs.list().map { b.p.blobs.read(it)!!.decodeToString() } + b.m.debugLog.now.value.toString() + b.app.connections.log.entries.value.map { it.toString() }
        assertTrue(kept.size > 3); for (m in marks) assertTrue(kept.none { m in it }, m)
        assertTrue(b.app.connections.view(b.key)!!.value.picture!!.accounts!!.flatMap { it.accounts }.all { it.signingIn == null })
    }

    // ---- the isolated sessions' own

    @Test fun `TS-88 signing in for isolated sessions is warned about whole, to the owner and in the server's question`() {
        val b = bed(start = "accounts_changed~isolated-ended"); val sc = b.page(); b.until("signed out") { sc.p.isolated?.needsSigningIn == true }; val warns = "All isolated sessions share this sign-in. What runs in one can use it, read it, and sign all of them out."
        assertEquals(warns, sc.p.isolated!!.warns); assertTrue(warns in sc.p.isolated!!.spoken)
        b.asks("accounts.signin", "accounts.signin.answer~isolated-needs-confirmation", "accounts.signin.answer"); sc.signInIsolated(); assertTrue(warns in b.owner().says); b.app.owner.yes()
        b.until("the server asks") { sc.p.question != null }; assertEquals(b.refused("accounts.signin.answer~isolated-needs-confirmation").o("confirmation").s("warning"), sc.p.question!!.warning); assertEquals(1, b.requestsOf("accounts.signin").size); sc.yes(); b.until("sent") { b.requestsOf("accounts.signin").size == 2 }
        assertEquals("isolated", b.requestsOf("accounts.signin").last().o("where").s("kind"))
    }
}
