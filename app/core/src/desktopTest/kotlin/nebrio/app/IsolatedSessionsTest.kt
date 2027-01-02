package nebrio.app

import nebrio.home.HomeCard
import nebrio.home.WelcomePicture
import nebrio.home.Kit
import nebrio.isolated.FormField
import nebrio.isolated.IsolatedReach
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsAgentAccounts
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedRunMore
import nebrio.model.wire.*
import nebrio.talk.ChangePart
import nebrio.talk.Press
import nebrio.talk.WordsSessionAccounts
import nebrio.testing.*
import nebrio.testing.say.*
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.Test

/** Whose account a session has and goes on with, limits, the isolated form's sign-in, what is set for later. */
class IsolatedSessionsTest : Base() {
    private val led = SessionId("77aa01c4-spokes")
    private fun bed(vararg without: String, start: String = "accounts_changed", edit: (JsonObject) -> Unit = {}): Bed = Bed(edit = { everything(*without)(it); fine(it); edit(it) }).closing()
        .also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live }; if ("accounts" !in without) { b.live.event(b.fx(start)); b.until("accounts") { b.app.connections.view(b.key)!!.value.picture!!.accounts!!.first { it.agent == AgentKind.ClaudeCode }.accounts.size == 2 } } }
    /** The fixture's Claude Code stands at a limit, and then nothing asks for an account (TS-94): here it stands well. */
    private fun fine(s: JsonObject) { (s.a("agents").items.first { (it as JsonObject).s("agent") == "claude_code" } as JsonObject)["account"] = Fixtures.obj("agent_changed~paid-extra").o("agent").members["account"] }
    private fun Bed.card(): HomeCard? = home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == led }
    private fun Bed.spokes(edit: (JsonObject) -> Unit) = live.event(fx("session_changed~with-an-account") { e ->
        val s = (fx("snapshot").a("sessions").items.first { (it as JsonObject).s("id") == led.value } as JsonObject); s["account"] = jobj("accountId" to jstr("ac-choir"), "name" to jstr("Choir committee")); s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); s["turn"] = null; edit(s); e["session"] = s })
    private val limit = """{"wall":{"kind":"account","agent":"claude_code","trouble":{"kind":"wait","window":"short","endsAt":4000000000000},"says":"You've hit your limit"},"since":1797238320000,"whatNext":{"kind":"by_itself","after":"limit","at":4000000000000,"by":"nebrio"}}"""
    private fun Bed.restarts() = requestsOf("session.restart")
    private fun Bed.part() = app.session(key, led)

    // ---- which account

    @Test fun `a session says its account where there is more than one, on its card, aloud and in its header`() {
        val b = bed(); b.spokes { }; b.until("named") { b.card()?.account == "Choir committee" }; assertTrue("Account “Choir committee”" in b.card()!!.spoken); b.until("header") { b.part().picture.value.header.account == "Choir committee" }
        // Alone in its list there is nothing to tell apart; removed meanwhile it is still what the session has.
        b.live.event(b.fx("accounts_changed") { e -> (e.a("accounts").items[0] as JsonObject).a("accounts").items.removeAt(1) }); b.until("still its own") { b.card()?.account == "Choir committee" }
        b.spokes { it["account"] = jobj("accountId" to jstr("ac-usual"), "name" to jstr("Home")) }; b.until("nothing") { b.card()?.account == null }
    }

    @Test fun `started afresh it asks which account, sends nothing before the yes, and only another one is named to the server`() {
        val b = bed(); b.spokes { }; b.until("named") { b.part().picture.value.header.account == "Choir committee" }; val sc = b.part(); val c = sc.changes; val q = { sc.picture.value.changes.account }
        c.restart(); b.until("asked") { q() != null }; never("sent") { b.restarts().isNotEmpty() }
        assertEquals(listOf("Home" to true, "Choir committee" to false), q()!!.choices.map { it.name to it.chosen }); assertTrue(q()!!.choices[1].own); assertTrue("the conversation moves into a new session" in q()!!.says)
        c.accountNo(); b.until("away") { q() == null }; never("a no") { b.restarts().isNotEmpty() }
        c.restart(); b.until("again") { q() != null }; c.chooseAccount("ac-choir"); b.until("its own") { q()!!.chosen!!.own }; c.accountYes(q()!!); b.until("sent") { b.restarts().size == 1 }; assertEquals(null, b.restarts().single().members["accountId"])
        b.refuse("session.restart") { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) b.refused("session.restart.answer~other-account-needs-confirmation") else null }
        b.answer("session.restart") { b.ok("session.restart.answer~went-on-with-another-account") }
        // The session gone on in isn't on the list; asked where it is, the made-up server would say "moved" to another at once, and the screen would be there only some milliseconds.
        b.answer("session.lookup") { r -> b.ok("session.lookup.answer~listed").also { it.o("session")["id"] = r.members["sessionId"] } }
        b.until("idle") { sc.picture.value.changes.presses[ChangePart.Change.Restart] !is Press.OnItsWay }
        // The question answered before must be gone from the picture (it is made a moment after each press), or "a third time" is that one.
        b.until("the one before is gone") { q() == null }
        c.restart(); b.until("a third time") { q() != null }; c.accountYes(q()!!)
        b.until("the server asks") { sc.picture.value.changes.confirmation != null }; assertEquals("ac-usual", b.restarts().last().s("accountId"))
        c.confirm(); b.until("followed") { sc.sessionId.value.value == "9c9c9c9c-on" }; assertEquals("ac-usual", b.restarts().last().s("accountId")); assertEquals(1, b.restarts().last().a("confirmed").items.size)
    }

    @Test fun `with the account in use nothing is asked and it goes as it always did`() {
        val b = bed(); b.spokes { it["account"] = jobj("accountId" to jstr("ac-usual"), "name" to jstr("Home")) }; b.until("named") { b.part().picture.value.header.account == "Home" }; b.part().changes.restart(); b.until("sent") { b.restarts().size == 1 }; assertEquals(null, b.restarts().single().members["accountId"])
    }

    @Test fun `the swipe and the menu on Home ask the same, and picking up names the account too`() {
        val b = bed(); b.spokes { }; b.until("named") { b.card()?.account == "Choir committee" }; val h = b.home.home; val q = { h.picture.value.account }
        h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("asked") { q() != null }; never("sent") { b.restarts().isNotEmpty() }; assertEquals(null, h.picture.value.confirming)
        h.accountNo(); b.until("away") { q() == null }; h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("again") { q() != null }; h.accountYes(q()!!); b.until("sent") { b.restarts().singleOrNull()?.s("accountId") == "ac-usual" }
        b.part().changes.pickUp(); b.until("asked") { b.part().picture.value.changes.account != null }; b.part().changes.accountYes(b.part().picture.value.changes.account!!); b.until("picked up") { b.requestsOf("session.pick_up").singleOrNull()?.s("accountId") == "ac-usual" }
    }

    @Test fun `TS-32 a yes to a question that changed meanwhile sends nothing and says so`() {
        val b = bed(); b.spokes { }; b.until("named") { b.part().picture.value.header.account == "Choir committee" }; val c = b.part().changes; c.restart(); b.until("asked") { b.part().picture.value.changes.account != null }; val drawn = b.part().picture.value.changes.account!!
        b.live.event(b.fx("accounts_changed") { e -> ((e.a("accounts").items[0] as JsonObject).a("accounts").items[0] as JsonObject)["name"] = jstr("Garden") }); b.until("another") { b.part().picture.value.changes.account!!.choices[0].name == "Garden" }
        c.accountYes(drawn); b.until("said") { (b.part().picture.value.changes.presses[ChangePart.Change.Restart] as? Press.Failed)?.says == WordsSessionAccounts.changed }; never("sent") { b.restarts().isNotEmpty() }
    }

    @Test fun `TS-32 on Home too a yes to a question that changed meanwhile sends nothing and says so`() {
        val b = bed(); b.spokes { }; b.until("named") { b.card()?.account == "Choir committee" }; val h = b.home.home; h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("asked") { h.picture.value.account != null }; val drawn = h.picture.value.account!!
        b.live.event(b.fx("accounts_changed") { e -> ((e.a("accounts").items[0] as JsonObject).a("accounts").items[0] as JsonObject)["name"] = jstr("Garden") }); b.until("another") { h.picture.value.account!!.choices[0].name == "Garden" }
        h.accountYes(drawn); b.until("said") { WordsSessionAccounts.changed in b.said }; never("sent") { b.restarts().isNotEmpty() }
    }

    @Test fun `an account that was removed is said, one that is signed out can't be taken, and one not known can`() {
        val b = bed(start = "accounts_changed~in-its-terminal"); b.spokes { it["account"] = jobj("accountId" to jstr("ac-gone"), "name" to jstr("Press")) }; b.until("here") { b.part().picture.value.header.account == "Press" }
        b.part().changes.restart(); b.until("asked") { b.part().picture.value.changes.account != null }; val q = b.part().picture.value.changes.account!!; assertTrue("Its account, “Press”, was removed" in q.says); val work = q.choices.single { it.accountId == "ac-choir" }; assertFalse(work.offer.can); assertEquals("Signed out", work.offer.why)
        b.part().changes.chooseAccount("ac-choir"); never("chosen") { b.part().picture.value.changes.account!!.chosen!!.accountId != "ac-usual" }
        b.live.event(b.fx("accounts_changed") { e -> ((e.a("accounts").items[0] as JsonObject).a("accounts").items[1] as JsonObject)["state"] = jstr("asleep") }); b.until("not known") { b.part().picture.value.changes.account!!.choices.single { it.accountId == "ac-choir" }.offer.can }
    }

    // ---- TS-94: no limit leads to another account

    @Test fun `TS-94 held up by a limit a session names no account, asks for none and sends none`() {
        val b = bed(); b.spokes { it["stop"] = Json.parse(limit) }; b.until("held up") { b.part().picture.value.stop != null && b.card() != null }
        assertEquals(null, b.part().picture.value.header.account); assertEquals(null, b.card()!!.account)
        val all = (b.part().picture.value.stop.toString() + b.card().toString()); for (w in listOf("“Choir committee”", "“Home”", "another account", "Which account")) assertFalse(w in all, w)
        b.part().changes.restart(); b.until("sent") { b.restarts().size == 1 }; assertEquals(null, b.restarts().single().members["accountId"]); assertEquals(null, b.part().picture.value.changes.account)
        val h = b.home.home; h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; assertTrue(h.picture.value.menu!!.items.none { "ccount" in it.toString() }); h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("sent too") { b.restarts().size == 2 }; assertEquals(null, b.restarts().last().members["accountId"])
    }

    @Test fun `TS-94 while the agent itself stands at a limit nothing leads from one account to another`() {
        val b = bed(edit = { s -> (s.a("agents").items.first { (it as JsonObject).s("agent") == "claude_code" } as JsonObject)["account"] = Fixtures.obj("agent_changed").o("agent").members["account"] })
        b.spokes { }; b.until("named") { b.part().picture.value.header.account == "Choir committee" }; b.part().changes.restart(); b.until("goes with its own") { b.restarts().size == 1 }; assertEquals(null, b.restarts().single().members["accountId"]); assertEquals(null, b.part().picture.value.changes.account)
        // Signed out is no limit: then it may go on with another.
        b.live.event(b.fx("agent_changed~signed-out")); b.until("signed out") { b.app.connections.view(b.key)!!.value.picture!!.agents[AgentKind.ClaudeCode]!!.account.toString().contains("SignIn(") }
        b.until("idle") { b.part().picture.value.changes.presses[ChangePart.Change.Restart] !is Press.OnItsWay }; b.part().changes.restart(); b.until("asked") { b.part().picture.value.changes.account != null }
    }

    @Test fun `TS-94 a limit that is reached between the question and the yes takes the question away, and nothing is sent`() {
        val b = bed(); b.spokes { }; b.until("named") { b.part().picture.value.header.account == "Choir committee" }; val c = b.part().changes; c.restart(); b.until("asked") { b.part().picture.value.changes.account != null }; val drawn = b.part().picture.value.changes.account!!
        b.spokes { it["stop"] = Json.parse(limit) }; b.until("gone") { b.part().picture.value.changes.account == null }; c.accountYes(drawn); never("sent") { b.restarts().isNotEmpty() }
        val h = b.home.home; b.spokes { }; b.until("back") { b.card()?.account == "Choir committee" }; h.longPress(b.key, led); b.until("menu") { h.picture.value.menu != null }; h.choose(h.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }); b.until("asked") { h.picture.value.account != null }; val d = h.picture.value.account!!
        b.spokes { it["stop"] = Json.parse(limit) }; b.until("gone there") { h.picture.value.account == null }; h.accountYes(d); never("sent there") { b.restarts().isNotEmpty() }
    }

    @Test fun `TS-94 a server that says no at the yes, since the limit was reached there first, is said once and nothing goes again`() {
        val b = bed(); b.spokes { }; b.until("named") { b.part().picture.value.header.account == "Choir committee" }; val sc = b.part(); b.refuse("session.restart") { b.refused("session.restart.answer~at-a-limit") }
        sc.changes.restart(); b.until("asked") { sc.picture.value.changes.account != null }; sc.changes.accountYes(sc.picture.value.changes.account!!); b.until("refused") { sc.picture.value.changes.presses[ChangePart.Change.Restart] is Press.Failed }
        val says = (sc.picture.value.changes.presses[ChangePart.Change.Restart] as Press.Failed).says; assertEquals(b.refused("session.restart.answer~at-a-limit").s("says"), says, "the server's sentence, and nothing about an account to go to"); for (w in listOf("Home", "“")) assertFalse(w in says, says); never("again") { b.restarts().size > 1 || sc.picture.value.changes.account != null }
    }

    @Test fun `TS-94 no sentence of the accounts speaks of a limit, and none about a limit of another account`() {
        fun text(f: String) = java.io.File("src/commonMain/kotlin/nebrio/$f").readText()
        fun strings(s: String) = Regex("\"((?:[^\"\\\\\\n]|\\\\.)*)\"").findAll(s).map { it.groupValues[1].replace(Regex("\\$\\{[^}]*}"), "") }.toList()
        val accounts = strings(text("manage/WordsAccounts.kt").substringAfter("object WordsAgentAccounts")) + strings(text("talk/SessionAccounts.kt")); assertTrue(accounts.size > 60)
        for (s in accounts) assertFalse(Regex("(?i)limit|allowance|five-hour|runs? out|used up|\\bweek\\b|quota").containsMatchIn(s), s)
        val limits = strings(text("manage/WordsAccounts.kt").substringBefore("object WordsAgentAccounts")) + strings(text("talk/WordsTalk.kt")) + strings(text("home/WordsHome.kt")) + strings(text("later/WordsLater.kt"))
        for (s in limits.filter { Regex("(?i)limit|allowance|window|used up").containsMatchIn(it) }) assertFalse(Regex("(?i)(another|other|second|different) (account|subscription)|switch account").containsMatchIn(s), s)
    }

    // ---- TS-88: the isolated sessions' sign-in in the form, on the card and on the page

    private val warns = "All isolated sessions share this sign-in. What runs in one can use it, read it, and sign all of them out."
    private fun Bed.sheet(folder: String = "/home/priya/code/choirbook"): nebrio.talk.StartSheet { val sh = app.talk.sheet; sh.begin(key, folder, "Sort the photos", emptyList()); until("open") { sh.picture.value?.sealedOffer?.can == true }; sh.sealed(true); until("the form") { sh.picture.value?.isolated != null }; return sh }

    @Test fun `TS-88 the form says whole what the sign-in inside means, whatever is chosen, and not for a key that stays outside`() {
        val b = bed(); val sh = b.sheet(); val f = { sh.picture.value!!.isolated!! }
        for ((r, l) in listOf(IsolatedReach.NoInternet to SealedLess.Network.MakerOnly, IsolatedReach.Places to SealedLess.Network.Places, IsolatedReach.Internet to SealedLess.Network.InternetOnly, IsolatedReach.HomeNetwork to SealedLess.Network.HomeNetwork)) {
            sh.isolatedReach(r); val says = WordsIsolated.signInWith(l)!!; assertTrue(says.startsWith("What runs inside can read its sign-in")); assertEquals(says, f().signIn, "$r"); assertTrue(says in f().spoken) }
        assertEquals(null, f().signInFirst); sh.isolatedReach(IsolatedReach.Internet); sh.pickProvider(ProviderId("prv-quill")); b.until("a key: nothing to say") { f().signIn == null }; assertTrue("can read its sign-in" !in f().spoken)
        b.live.event(b.fx("accounts_changed~isolated-ended")); sh.pickProvider(ProviderId("subscription")); b.until("first") { f().signInFirst != null }; assertTrue("Sign in to Claude Code for isolated sessions first" in f().signInFirst!!)
        // What the agent didn't say isn't "signed out".
        b.live.event(b.fx("accounts_changed~unknown-words")); b.until("not known") { f().signInFirst == null }; assertEquals(WordsIsolated.signInWith(SealedLess.Network.InternetOnly), f().signIn)
    }

    @Test fun `TS-88 the card and the page say where the sign-in is, and one only a newer server knows may be able to`() {
        val b = bed(); val id = SessionId("d4e5f6a7-lists")
        for ((f, w) in listOf("sign-in-inside" to SealedRunMore.SignIn.Box, "key-outside" to SealedRunMore.SignIn.KeyOutside, "unknown-sign-in-place" to SealedRunMore.SignIn.Unknown)) {
            b.live.event(b.fx("session_changed~$f")); b.until(f) { b.app.connections.view(b.key)!!.value.picture!!.sessions[id]?.sealed?.more?.signIn == w }
            val sc = b.app.session(b.key, id); b.until("page $f") { b.app.isolated(b.key, id).picture.value.signIn == WordsIsolated.signIn(w) }; assertNotNull(sc)
            b.until("card $f") { b.home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }?.isolated?.signIn == WordsIsolated.signInShort(w) }
        }
        assertTrue("assume it can read yours" in WordsIsolated.signIn(SealedRunMore.SignIn.Unknown) && "May be able to read" in WordsIsolated.signInShort(SealedRunMore.SignIn.Unknown)); assertEquals(warns, WordsIsolated.signIn(SealedRunMore.SignIn.Box))
    }

    // ---- what is set for later has every choice, and says it

    @Test fun `every choice of the new-session form goes with a schedule, is said before it is set and while it waits, and comes back`() {
        val b = bed(); val sh = b.sheet(); val f = { sh.picture.value!!.isolated!! }
        sh.isolatedToolsShow(); b.until("tools") { f().toolChoices.isNotEmpty() }; assertEquals(listOf("github"), f().toolChoices.map { it.name }, "the project's own aren't the person's"); assertTrue(f().toolChoices.all { it.chosen })
        sh.isolatedTool("github", false); sh.isolatedReach(IsolatedReach.Places); sh.isolatedList("packages", true); assertEquals(null, sh.isolatedPlace("docs.python.org")); sh.isolatedCopy(true); sh.isolatedMinutes(60); sh.isolatedFinish(5)
        sh.addReadFolder("/home/priya/notes"); b.until("models") { sh.picture.value!!.models?.models?.isNotEmpty() == true }; val model = sh.picture.value!!.models!!.models.first().id; sh.takeModel(model); sh.pickEffort("high")
        b.app.startLater(); b.until("form") { b.app.scheduleForm.value != null }; val form = b.app.scheduleForm.value!!; form.kind(nebrio.later.Occasion.Daily); form.time("09:00"); b.until("can") { form.picture.value.save.can }
        val said = form.picture.value.choices; fun has(w: String) = assertTrue(said.any { w in it }, "$w in $said")
        for (w in listOf("Model: $model", "Effort: ", "“Packages”", "docs.python.org", "Works on a copy", "No MCP servers", "May read: /home/priya/notes", "1 h", "5 minutes after its last message", warns)) has(w)
        assertTrue(said.all { it.trimEnd('.') in form.picture.value.spoken }); form.save(); b.until("set") { b.requestsOf("schedule.put").size == 1 }
        val what = b.requestsOf("schedule.put").single().o("what"); assertEquals(model, what.s("model")); assertEquals("high", what.s("effort")); assertEquals("[]", what.o("sealed").o("less").a("tools").text())
        // The server has it now: its line says the same, and the sheet opened on it and saved again sends the very same.
        b.live.event(b.fx("schedules_changed~start-places") { e -> (e.a("schedules").items[0] as JsonObject)["what"] = what.copyDeep() })
        val w = b.app.waiting().closing(); b.until("waits") { w.picture.value.toString().contains("docs.python.org") }; val line = w.picture.value.lines.single { it.choices.isNotEmpty() }; assertEquals(said, line.choices); assertTrue(said.all { it.trimEnd('.') in line.spoken })
        val s = b.app.connections.view(b.key)!!.value.picture!!.schedules!!.single(); b.app.changeSchedule(b.key, s); b.until("sheet") { sh.picture.value?.isolated != null }; b.app.startLater(); b.until("form again") { b.app.scheduleForm.value.let { it != null && it !== form } }
        val again = b.app.scheduleForm.value!!; b.until("can again") { again.picture.value.save.can }; again.save(); b.until("saved") { b.requestsOf("schedule.put").size == 2 }; assertEquals(what.text(), b.requestsOf("schedule.put").last().o("what").text())
    }

    @Test fun `a schedule with a limit only a newer server knows says so, and one with nothing chosen says only how freely`() {
        val b = bed(); val p = b.app.connections.view(b.key)!!.value.picture; fun read(f: String) = assertIs<SchedulesChanged>((Interpreter.readEvent(b.fx(f).text()) as Decoded.Ok).value).schedules.firstNotNullOf { it.what as? nebrio.model.schedules.ScheduleWhat.Start }
        val w = read("schedules_changed"); assertEquals(1, nebrio.later.StartChoices.words(w, p).size)
        val odd = nebrio.model.schedules.ScheduleWhat.Start.Sealed("one_newer", emptyList(), emptyList(), notAllKnown = true); val said = nebrio.later.StartChoices.words(w.copy(sealed = odd), p); assertTrue(said.any { "newer app" in it } && said.none { "one_newer" in it }, said.toString())
        assertTrue(nebrio.later.StartChoices.words(read("schedules_changed~start-no-internet"), p).any { "nothing but the agent's maker" in it })
    }

    // ---- forms and rows as drawn

    @Test fun `a refusal says which field of the form it is about, and the mark goes with the next change`() {
        for ((w, f) in listOf("sealed.less.places" to FormField.Places, "change.what.less.places" to FormField.Places, "name" to FormField.Name, "sealed.writeFolders" to FormField.WriteFolders, "sealed.minutes" to FormField.Minutes, "caution" to FormField.Caution, "one.newer" to FormField.Other)) assertEquals(f, FormField.of(w), w)
        assertEquals(null, FormField.of(null))
        val b = bed(); val sh = b.sheet(); sh.isolatedReach(IsolatedReach.Places); sh.isolatedPlace("docs.python.org"); b.refuse("session.start") { b.refused("session.start.answer~not-a-place") }; b.until("can") { sh.picture.value!!.start.can }; sh.start()
        b.until("marked") { sh.picture.value!!.wrongAt == FormField.Places }; assertNotNull(sh.picture.value!!.failed); sh.isolatedReach(IsolatedReach.Internet); b.until("gone") { sh.picture.value!!.wrongAt == null }
    }

    @Test fun `the connected tools are one folder's, and a list that can't be read says so`() {
        val b = bed(); val sh = b.sheet(); val f = { sh.picture.value!!.isolated!! }; assertTrue(f().toolsOffer.can); never("by itself") { b.requestsOf("setup.read").isNotEmpty() }
        sh.isolatedToolsShow(); b.until("tools") { f().toolChoices.size == 1 }; sh.isolatedTool("one-newer", false); assertTrue(f().toolChoices.all { it.chosen }); sh.isolatedTool("github", false); assertFalse(f().toolChoices.single().chosen); sh.isolatedTool("github", true); assertEquals(null, f().tools)
        sh.takeFolder("/srv/spokes"); b.until("asked anew") { sh.picture.value!!.isolated?.toolChoices?.isEmpty() != false }
        sh.sealed(true); b.until("form") { sh.picture.value?.isolated?.toolsOffer?.can == true }; b.refuse("setup.read") { b.refused("setup.change.answer~forbidden") }; sh.isolatedToolsShow(); b.until("said") { f().toolsSays != null }; sh.isolatedCleanStart(true); assertTrue(f().toolChoices.isEmpty())
    }

    @Test fun `the places of an agent's accounts and of what waits come back after the app was ended`() {
        for (at in listOf<(Bed) -> LastScreen.Screen>({ LastScreen.Screen.AgentAccounts(it.key, AgentKind.Codex) }, { LastScreen.Screen.Waiting(it.key) })) {
            val b = bed(); val to = at(b); b.home.nav.open(to); b.until("there") { b.home.nav.now.value == to }; b.home.nav.leftApp(); b.until("kept") { b.p.files.list().any { n -> b.p.files.read(n)!!.decodeToString().let { "\"agent_accounts\"" in it || "\"waiting\"" in it } } }; b.restart(); b.home.nav.backAgain(); b.until("back at $to") { b.home.nav.now.value == to } }
    }

    @Test fun `a chat tried again is on its way though the screen is drawn at the very moment of the press`() {
        val b = bed(); val id = SessionId("6b1f0e2a-choirbook"); b.refuse("chat.follow") { FakeServer.cause("server_broke", retry = "no") }; val sc = b.app.session(b.key, id); b.until("not held") { sc.picture.value.chat.state is nebrio.talk.ChatState.NotHeld }
        val held = b.s.holdBack { it.s("type") == "chat.follow" }; val copy = b.app.connections.server(b.key)!!.chats.copy(sc.chat.conversation.value)!!; val drawn = java.util.concurrent.atomic.AtomicInteger()
        // The order made every time: the chat is asked for anew, and the screen draws before the press has gone on.
        val watch = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + Inline)
        watch.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { copy.collect { if (it.state == nebrio.model.chat.ChatCopy.State.Fetching) { drawn.incrementAndGet(); sc.rebuild() } } }
        try { sc.chat.tryAgain(); b.until("asked again") { held.count == 1 }; assertTrue(drawn.get() > 0); b.until("on its way") { sc.picture.value.chat.tryAgainPress == Press.OnItsWay }; assertEquals(nebrio.talk.ChatState.Loading, sc.picture.value.chat.state) } finally { watch.cancel() }
    }

    // ---- TS-96

    @Test fun `TS-96 the sentence about the makers stands whole on the first page of a phone and a desktop, and in the settings`() {
        val says = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."
        val k = Kit().closing(); k.eventually("phone") { (k.app.welcome.picture.value.showing as? WelcomePicture.Showing.FirstMeeting)?.notTheirs == says }
        val d = Kit(desktop = true).closing(); d.eventually("desktop") { (d.app.welcome.picture.value.showing as? WelcomePicture.Showing.PasteBox)?.notTheirs == says }
        val b = bed(); assertEquals(says, b.m.appSettings().closing().picture.value.about.sub); assertEquals(says, WordsAgentAccounts.notTheirs)
    }
}
