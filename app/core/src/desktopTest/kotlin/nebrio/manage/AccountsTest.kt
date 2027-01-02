package nebrio.manage

import nebrio.home.PhoneNotification
import nebrio.manage.testing.Bed
import nebrio.manage.testing.cards
import nebrio.manage.testing.posted
import nebrio.manage.testing.putAway
import nebrio.manage.testing.agent
import nebrio.manage.testing.agentIn
import nebrio.manage.testing.fine
import nebrio.manage.testing.providers
import nebrio.manage.testing.readAllowance
import nebrio.manage.testing.serverFacts
import nebrio.manage.testing.session
import nebrio.manage.testing.snapshotNow
import nebrio.manage.testing.window
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.Base
import nebrio.testing.jarr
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

class AccountsTest : Base() {
    private val reports = SessionId("0d9e8f7a-reports")
    private fun Bed.accountCards() = cards(TroubleCard.Kind.Account)
    private fun Bed.now() = w.clock.now()

    @Test fun `A-1 the short window runs out, one card, one quiet notice naming the server and when it lifts`() {
        val b = Bed("Fennel").closing()
        b.until("card") { b.accountCards().size == 1 }
        val card = b.accountCards().single()
        val end = b.t(1797246000000)
        assertEquals("Claude Code on Fennel: usage limit reached. Resets " + WordsCommon.inSentence(WordsCommon.moment(end, b.now(), b.p.device.zone)), card.title)
        assertFalse("only needs time", card.urgent)
        assertEquals(listOf(WordsAccounts.usage, WordsAccounts.moveToProvider), card.actions.map { it.label })
        b.until("notice") { b.posted(PhoneNotification.Kind.Limit).any() }
        val n = b.posted(PhoneNotification.Kind.Limit).single()
        assertTrue(n.quiet); assertTrue(n.title.contains("Fennel"))
        // The seam: the same trouble for the home screen and the line above a conversation.
        val tc = b.m.standing.trouble(b.key, AgentKind.ClaudeCode)
        b.until("trouble card") { tc.value != null }
        assertEquals(card.title, tc.value!!.title)
        val line = b.m.standing.allowance(b.key)
        b.until("line") { line.value?.spent == true }
        assertEquals(AgentKind.ClaudeCode, line.value!!.agent)
    }

    @Test fun `A-1 while the app is open the same arrives as a banner instead`() {
        val b = Bed("Fennel", edit = { it.agentIn()["account"] = fine() }).closing()
        // First the notifications for the snapshot's asks, then the app in view. The other way round the asks take the
        // banner, being more pressing, and the limit this test is about never gets there.
        b.until("asks told") { b.showing.count { it.id.startsWith("ask|") } >= 3 }
        b.p.device.onScreenFlow.value = true
        b.until("fine") { b.accountCards().isEmpty() && b.m.link.canAct(b.key) }
        b.agent { it["account"] = jobj("state" to jstr("stopped"), "trouble" to jobj("kind" to jstr("wait"), "window" to jstr("short"), "endsAt" to jnum(b.now() + 3_600_000)),
            "since" to jnum(b.now()), "occurrence" to jstr("occ-banner")) }
        // Home shows the same news as a banner while the app is on screen, in managing's words for it.
        b.until("banner, and the card beside it") { b.home.alerts.banner.value?.notification?.kind == PhoneNotification.Kind.Limit && b.accountCards().size == 1 }
        assertEquals(b.accountCards().single().title, b.home.alerts.banner.value!!.notification.title)
        assertTrue(b.posted(PhoneNotification.Kind.Limit).none())
    }

    @Test fun `A-2 the limit lifts with the phone out of reach, the card goes and the meter reads empty on time`() {
        val b = Bed("Fennel").closing()
        b.until("card") { b.accountCards().size == 1 }
        val panel = b.m.usage(b.key).closing()
        b.until("short full") { panel.picture.value.parts.firstOrNull()?.lines?.firstOrNull()?.full == true }
        b.g.refuse(); b.live.drop()
        b.until("offline") { !b.link.canAct(b.key) }
        b.w.clock.advanceBy(b.t(1797246000000) - b.now() + 1_000)
        b.until("card gone") { b.accountCards().isEmpty() }
        b.until("meter empty") { panel.picture.value.parts.first().lines.first().percent == 0 }
        assertEquals(WordsAccounts.startedAgain, panel.picture.value.parts.first().lines.first().endsWords)
        b.until("said to be old") { panel.picture.value.parts.first().old }
    }

    @Test fun `A-3 Claude Code corrects the end by a minute, the card's time changes, nobody is alerted again, a put-away card stays away`() {
        val b = Bed("Fennel").closing()
        b.until("card") { b.accountCards().size == 1 }
        b.until("notice") { b.posted(PhoneNotification.Kind.Limit).size == 1 }
        val before = b.accountCards().single().title
        assertTrue(b.putAway(b.accountCards().single()))
        b.until("away") { b.accountCards().isEmpty() }
        b.agent { a -> a.o("account").o("trouble")["endsAt"] = jnum(b.t(1797246000000) + 60_000) }
        b.until("time moved") { b.m.standing.trouble(b.key, AgentKind.ClaudeCode).value?.title?.let { it != before } == true }
        never("card back or a second notice") { b.accountCards().isNotEmpty() || b.posted(PhoneNotification.Kind.Limit).size > 1 }
    }

    @Test fun `a card put away can be brought back for as long as its matter lasts`() {
        val b = Bed("Fennel").closing()
        b.until("card") { b.accountCards().size == 1 }
        assertTrue(b.putAway(b.accountCards().single()))
        b.until("away") { b.accountCards().isEmpty() }
        assertTrue(b.home.home.bringBack(b.home.home.picture.value.notices.single { it.away }.key))
        b.until("back") { b.accountCards().size == 1 }
        assertTrue(b.putAway(b.accountCards().single()))
        b.w.clock.advanceBy(10_500)
        b.until("still there to press") { b.home.home.picture.value.notices.any { it.away } }
        b.home.nav.open(nebrio.model.device.LastScreen.Screen.Settings); b.home.nav.back(); b.until("nor lost with the page") { b.home.home.picture.value.notices.any { it.away } }
        // Kept across a restart of the app.
        b.restart()
        never("returns after restart") { b.accountCards().isNotEmpty() }
        // Tapping the account notification brings it back.
        b.until("notification") { b.showing.any { it.kind == PhoneNotification.Kind.Limit } }
        assertTrue(b.app.arrive(b.showing.first { it.kind == PhoneNotification.Kind.Limit }.opens))
        b.until("restored") { b.accountCards().isNotEmpty() }
    }

    @Test fun `A-10 paid extra usage covers replies, a calm card about money, nothing paused`() {
        val b = Bed().closing()
        b.live.event(b.fx("agent_changed~paid-extra"))
        b.until("calm card") { b.cards().any { it.kind == TroubleCard.Kind.PaidExtra } }
        val c = b.cards().single { it.kind == TroubleCard.Kind.PaidExtra }
        assertFalse(c.urgent)
        assertTrue(c.lines.single().let { it.startsWith("Replies cost money right now (extra usage). This stops by itself: ") && it.endsWith(".") })
        assertTrue(b.accountCards().isEmpty())
        assertNull(b.m.standing.trouble(b.key, AgentKind.ClaudeCode).value?.takeIf { !it.title.startsWith("You pay extra") })
    }

    @Test fun `A-11 the sign-in on Marlow is withdrawn, one notification naming Marlow, gone when signed in again`() {
        val b = Bed("Marlow", edit = { it.agentIn()["account"] = fine() }).closing()
        b.until("connected") { b.link.canAct(b.key) }
        b.live.event(b.fx("agent_changed~signed-out"))
        b.until("notice") { b.posted(PhoneNotification.Kind.Account).any() }
        val n = b.posted(PhoneNotification.Kind.Account).single()
        assertEquals("Sign in to Claude Code on Marlow", n.title)
        assertTrue(n.text, n.text.contains("The last sign-in has expired.") && n.text.contains("check the plan"))
        assertFalse(n.quiet)
        val card = b.accountCards().single()
        assertTrue(card.urgent)
        assertEquals(WordsAccounts.signIn, card.actions.first().label)
        // Heard again (a reconnect): not announced twice.
        b.live.event(b.fx("agent_changed~signed-out"))
        never("second notice") { b.posted(PhoneNotification.Kind.Account).size > 1 }
        b.agent { it["account"] = fine() }
        b.until("notice withdrawn") { b.showing.none { it.id == "acct|${b.key.value}|claude_code" } }
    }

    @Test fun `A-19 the sign-in's end, calm from two weeks before, put away until its last day, a warning in hours at the end`() {
        val b = Bed("Marlow", edit = { it.agentIn()["account"] = fine() }).closing()
        val earliest = b.t(1797757200000)
        b.until("calm notice") { b.cards().any { it.kind == TroubleCard.Kind.SignInEnding } }
        val c = b.cards().single { it.kind == TroubleCard.Kind.SignInEnding }
        assertFalse(c.urgent)
        assertTrue(c.title, c.title.contains(WordsCommon.date(earliest, b.p.device.zone, b.now())))
        assertTrue(b.putAway(c))
        b.until("away") { b.cards().none { it.kind == TroubleCard.Kind.SignInEnding } }
        b.w.clock.advanceBy(24 * 3_600_000L)
        never("back before its last day") { b.cards().any { it.kind == TroubleCard.Kind.SignInEnding } }
        b.w.clock.advanceBy(earliest - b.now() - 20 * 3_600_000L)
        b.until("warning in hours") { b.cards().any { it.kind == TroubleCard.Kind.SignInEnding && it.urgent && it.title.contains("20 hours left") } }
        b.w.clock.advanceBy(21 * 3_600_000L)
        b.until("any moment (DECISIONS #33)") { b.cards().any { it.title.contains("can end at any moment") } }
    }

    @Test fun `A-19 the end of a sign-in is told two weeks before, not earlier, and is a warning from three days before`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        fun at(before: Long) { b.agent { a -> a["signInEnds"] = jobj("reported" to jnum(b.now() + before + 3 * DayMillis), "earliest" to jnum(b.now() + before)) } }
        fun card() = b.cards().singleOrNull { it.kind == TroubleCard.Kind.SignInEnding }
        b.until("connected") { b.link.canAct(b.key) }
        at(15 * DayMillis); b.until("none, too early") { card() == null }
        at(14 * DayMillis - 1_000); b.until("told calmly") { card()?.urgent == false }
        at(3 * DayMillis + 60_000); never("a warning too early") { card()?.urgent == true }
        at(3 * DayMillis - 1_000); b.until("a warning") { card()?.urgent == true }
    }

    @Test fun `a limit with no stated end holds five hours, a silent service half an hour, and a fault without a name makes no card`() {
        val b = Bed().closing()
        b.until("connected") { b.link.canAct(b.key) }
        fun trouble(kind: String, ago: Long) = b.providers { l -> l.onEach { p -> if (p.s("id") == "pv-or") p["trouble"] = jobj("kind" to jstr(kind), "since" to jnum(b.now() - ago), "sessionsWaiting" to jnum(1), "occurrence" to jstr("occ-$kind-$ago"), "says" to jstr("made up")) } }
        fun shown() = b.link.view(b.key)!!.value.let { v -> CardMaker.provider(v, v.picture!!.providers!!.first { it.id.value == "pv-or" }, b.now(), b.p.device.zone) != null }
        fun waitFor(o: String) = b.until(o) { b.link.view(b.key)!!.value.picture!!.providers!!.first { it.id.value == "pv-or" }.trouble?.occurrence == o }
        for ((kind, ago, expected) in listOf(Triple("paused", 5 * 3_600_000L - 60_000, true), Triple("paused", 5 * 3_600_000L + 1, false),
            Triple("silent", 29 * 60_000L, true), Triple("silent", 30 * 60_000L + 1, false), Triple("other", 60_000L, false))) {
            trouble(kind, ago); waitFor("occ-$kind-$ago")
            assertEquals("$kind after $ago", expected, shown())
        }
    }

    @Test fun `what is left is read on opening its page, then every three minutes while a session of that account works, and not once it is closed`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine()
            (s.members["sessions"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }.forEach { x: nebrio.model.wire.JsonObject -> x["asks"] = nebrio.testing.jarr(); x["state"] = if (x.s("agent") == "claude_code") jobj("kind" to jstr("under_way"), "because" to jstr("main")) else jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) } }).closing()
        b.answer("allowance.refresh") { b.ok("allowance.refresh.answer") }
        b.until("connected") { b.link.canAct(b.key) }
        val panel = b.m.usage(b.key)
        fun asked(agent: String) = b.requestsOf("allowance.refresh").count { it.s("agent") == agent }
        b.until("read on opening") { asked("claude_code") == 1 }
        b.until("settled") { !panel.picture.value.refreshing }
        // Counted only now: Codex is read on opening too, after Claude Code.
        val codex = asked("codex")
        panel.refresh()
        b.until("a tap hears why") { panel.picture.value.note == WordsAccounts.readTooSoon() }
        b.w.clock.advanceBy(2 * 60_000L)
        never("read too soon") { asked("claude_code") > 1 }
        b.w.clock.advanceBy(60_000L)
        b.until("read again") { asked("claude_code") == 2 }
        never("read where nothing works") { asked("codex") > codex }
        b.until("settled again") { !panel.picture.value.refreshing }
        // Nothing uses any of it now, so nothing is read.
        (b.s.snapshot(b.live.device.deviceId).members["sessions"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }.filter { it.s("agent") == "claude_code" }.forEach { x: nebrio.model.wire.JsonObject -> b.session(x.s("id")!!) { it["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) } }
        b.until("completed") { b.link.view(b.key)!!.value.picture!!.sessions.values.none { it.group == nebrio.model.sessions.Group.Working } }
        b.w.clock.advanceBy(10 * 60_000L)
        never("read while all rest") { asked("claude_code") > 2 }
        panel.close()
        b.w.clock.advanceBy(10 * 60_000L)
        never("read behind a closed page") { asked("claude_code") > 2 }
    }

    @Test fun `a trouble that costs money offers its page first, then a look again, then the way around it`() {
        for (e in listOf("balance", "own_cap", "prepaid")) {
            val t = nebrio.model.accounts.AccountHindrance.Pay(nebrio.model.accounts.AccountHindrance.Pay.Errand.entries.first { it.wire == e }, null)
            assertEquals(e, listOf(TroubleAction.Does.OpenPage, TroubleAction.Does.TryAgain, TroubleAction.Does.MoveSessions), CardMaker.actions(AgentKind.ClaudeCode, t).map { it.does })
        }
    }

    @Test fun `A-21 a plan without a short window, nothing mentions one`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine("Pro"); s.agentIn()["allowance"] = readAllowance(nebrio.manage.testing.FixtureNow, window("week", 30, 1797584400000)) }).closing()
        val panel = b.m.usage(b.key).closing()
        b.until("drawn") { panel.picture.value.parts.firstOrNull()?.lines?.isNotEmpty() == true }
        val all = panel.picture.value.parts.flatMap { it.lines.map { l -> l.label + l.spoken } + it.notes + it.spoken } + listOfNotNull(b.m.standing.allowance(b.key).value?.let { it.short + it.spoken })
        assertTrue(all.isNotEmpty())
        assertTrue(all.toString(), all.none { it.contains("five-hour", ignoreCase = true) || it.contains("short", ignoreCase = true) })
    }

    @Test fun `A-22 an offline server shows its last numbers marked offline, and a window that ended reads empty`() {
        val b = Bed("Marlow", edit = { s -> s.agentIn()["account"] = fine(); s.agentIn()["allowance"] = readAllowance(nebrio.manage.testing.FixtureNow,
            window("short", 72, nebrio.manage.testing.FixtureNow + 80 * 60_000L), window("week", 40, 1797584400000)) },
            homeDispatcher = nebrio.home.HomeDispatcher()).closing()
        val panel = b.m.usage().closing()
        b.until("drawn") { panel.picture.value.parts.firstOrNull()?.lines?.size == 2 }
        b.g.refuse(); b.live.drop()
        b.until("offline") { panel.picture.value.parts.first().old }
        assertTrue(panel.picture.value.parts.first().notes.first().startsWith("As it was "))
        assertEquals(72, panel.picture.value.parts.first().lines[0].percent)
        // The order that broke it once, every time: the clock goes past the window's end while the app's ticker is
        // between publishing a moment and choosing its next wake-up, and Home, whose countdowns ask the ticker for each next
        // second, takes its turn only after (on a busy computer: late, so what it asks for is past and nothing).
        b.homeDispatcher!!.hold()
        try { nebrio.testing.advanceAcrossStep(b.w.clock, b.app.ticker, 81 * 60_000L) } finally { b.homeDispatcher.release() }
        b.until("ended reads empty") { panel.picture.value.parts.first().lines[0].percent == 0 }
        assertEquals(40, panel.picture.value.parts.first().lines[1].percent)
    }

    @Test fun `A-23 day three of a week at 61 percent reads well ahead of an even spread, with no date guessed`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine() }).closing()
        b.agent { a -> a["allowance"] = readAllowance(b.now(), window("week", 61, b.now() + (4 * 24 + 12) * 3_600_000L)) }
        val panel = b.m.usage(b.key).closing()
        b.until("pace") { panel.picture.value.parts.firstOrNull()?.lines?.firstOrNull()?.pace != null }
        val l = panel.picture.value.parts.first().lines.first()
        assertEquals("Day 3 of 7: 25% over pace.", l.pace)
        assertFalse(l.spoken.contains("run out"))
    }

    @Test fun `a figure is what the server last read, also far less once a window was emptied early, and at the limit it shows full`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine() }).closing()
        val end = b.now() + 3_600_000L
        b.agent { a -> a["allowance"] = readAllowance(b.now(), window("short", 62, end)) }
        val panel = b.m.usage(b.key).closing()
        fun now() = panel.picture.value.parts.firstOrNull()?.lines?.firstOrNull()
        b.until("62") { now()?.percent == 62 }
        b.agent { a -> a["allowance"] = readAllowance(b.now(), window("short", 3, end)) }
        b.until("emptied") { now()?.percent == 3 }
        b.agent { a -> a["allowance"] = readAllowance(b.now(), window("short", 97, end, atLimit = true)) }
        b.until("full") { now()!!.let { it.percent == 100 && it.full && it.warn } }
    }

    @Test fun `where one figure has room it is that of the agent with more sessions there, whoever makes it, and of two alike the one used further`() {
        fun sessions(s: JsonObject, vararg agents: String) {
            val one = s.a("sessions").items[0]
            s["sessions"] = jarr(*agents.mapIndexed { i, a -> (one as JsonObject).copyDeep().also { it["id"] = jstr("s-$i"); it["agent"] = jstr(a) } }.toTypedArray())
        }
        fun inFront(vararg agents: String, codexUsed: Long = 10): AgentKind? {
            val b = Bed(edit = { s ->
                sessions(s, *agents)
                s.agentIn("claude_code").let { it["account"] = fine(); it["allowance"] = readAllowance(nebrio.manage.testing.FixtureNow, window("short", 40, nebrio.manage.testing.FixtureNow + 3_600_000L)) }
                s.agentIn("codex").let { it["account"] = fine(); it["allowance"] = readAllowance(nebrio.manage.testing.FixtureNow, window("short", codexUsed, nebrio.manage.testing.FixtureNow + 3_600_000L)) }
            }).closing()
            val line = b.m.standing.allowance(b.key)
            b.until("line") { line.value != null }
            return line.value!!.agent
        }
        assertEquals(AgentKind.Codex, inFront("codex", "claude_code", "codex"))
        assertEquals(AgentKind.ClaudeCode, inFront("codex", "claude_code", "claude_code"))
        assertEquals(AgentKind.ClaudeCode, inFront("codex", "claude_code"))
        assertEquals(AgentKind.Codex, inFront("codex", "claude_code", codexUsed = 55L))
    }

    @Test fun `AS-32 nothing yet is neither zero nor fine, and nothing to measure shows no figure`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine(); s.agentIn()["allowance"] = jobj("state" to jstr("nothing_yet")) }).closing()
        val line = b.m.standing.allowance(b.key)
        b.until("line") { line.value != null }
        assertNull(line.value!!.fill)
        assertEquals(WordsAccounts.nothingYet(AgentKind.ClaudeCode), line.value!!.short)
        b.live.event(b.fx("agent_changed~signed-out"))
        val panel = b.m.usage(b.key).closing()
        b.until("nothing to measure") { panel.picture.value.parts.firstOrNull()?.notes?.firstOrNull() == "Usage shows up with Claude Code's first reply after you have signed in." }
        b.until("the errand") { line.value!!.short == "Sign in to Claude Code" }
        assertTrue(panel.picture.value.parts.first().lines.isEmpty())
    }

    @Test fun `Basalt relay runs out of credit, two waiting are told, and once when credit is back, without starting them`() {
        val b = Bed().closing()
        b.until("credit notice") { b.posted(PhoneNotification.Kind.Provider).any() }
        val n = b.posted(PhoneNotification.Kind.Provider).single()
        assertEquals("Basalt relay, on attic-box", n.title)
        assertTrue(n.text, n.text.contains("Add credit at Basalt relay: there is none left.") && n.text.contains("This holds up 2 sessions."))
        b.providers { l -> l.onEach { it.members.remove("trouble") } }
        b.until("back") { b.posted(PhoneNotification.Kind.CreditBack).size == 1 }
        assertEquals(1, b.posted(PhoneNotification.Kind.Provider).size)
        assertTrue(b.posted(PhoneNotification.Kind.CreditBack).single().text.endsWith("Basalt relay has been topped up. Its 2 sessions continue when you say so."))
        assertTrue(b.requestsOf("session.go_on").isEmpty())
    }

    @Test fun `a cap the person set says cap, and topping up isn't suggested`() {
        val b = Bed().closing()
        b.providers { l -> l.onEach { p -> if (p.s("id") == "pv-basalt") p.o("trouble")["kind"] = jstr("cap_reached") } }
        b.until("cap") { b.cards().any { it.kind == TroubleCard.Kind.Provider && it.lines.first().contains("spending limit") } }
        val c = b.cards().single { it.kind == TroubleCard.Kind.Provider }
        assertTrue(c.lines.first().contains("More credit wouldn't help"))
        assertTrue(c.actions.none { it.label == WordsAccounts.addCredit })
    }

    @Test fun `a two-minute rate limit shows when sessions go on, and the phone stays silent`() {
        val b = Bed(edit = { s -> (s.members["providers"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }.first { it.s("id") == "pv-basalt" }.members.remove("trouble") }).closing()
        b.until("connected") { b.link.canAct(b.key) }
        b.providers { l -> l.onEach { p -> if (p.s("id") == "pv-or") p["trouble"] = jobj("kind" to jstr("paused"), "since" to jnum(b.now()), "until" to jnum(b.now() + 120_000), "sessionsWaiting" to jnum(2), "occurrence" to jstr("occ-rl")) } }
        b.until("card") { b.cards().any { it.kind == TroubleCard.Kind.Provider } }
        assertTrue(b.cards().single { it.kind == TroubleCard.Kind.Provider }.lines.first().contains("is rate limiting until"))
        never("an alert") { b.posted(PhoneNotification.Kind.Provider).any() }
        b.w.clock.advanceBy(121_000)
        b.until("over") { b.cards().none { it.kind == TroubleCard.Kind.Provider } }
    }

    @Test fun `A-27 a provider is removed while three sessions use it, they say so, offer others, none slides to the subscription`() {
        val b = Bed().closing()
        for (id in listOf("5a5a5a5a-docs", "99c0ffee-garden", reports.value)) b.session(id) { s ->
            s["provider"] = jobj("id" to jstr("prv-gone"), "name" to jstr("Oldhub"))
            s["stop"] = jobj("wall" to jobj("kind" to jstr("provider_gone"), "providerId" to jstr("prv-gone"), "name" to jstr("Oldhub")), "since" to jnum(b.now()),
                "whatNext" to jobj("kind" to jstr("something_first"), "first" to jstr("provider")))
        }
        b.until("card") { b.cards().any { it.kind == TroubleCard.Kind.ProviderGone && it.lines.first() == "This holds up 3 sessions." } }
        assertTrue(b.requestsOf("session.move_provider").isEmpty())
    }

    @Test fun `going on elsewhere from the card moves every stopped session and opens the first`() {
        val b = Bed().closing()
        val e = b.m.moveSessions(b.key).closing()
        b.until("choices") { e.picture.value.providers.isNotEmpty() }
        assertEquals(1, e.picture.value.stopped)
        assertEquals("what stands still is picked, and nothing else is", listOf(reports), e.picture.value.lines.filter { it.picked }.map { it.id })
        e.choose(ProviderId("pv-or"))
        b.until("moved") { e.picture.value.press is Press.Done }
        assertEquals(listOf("0d9e8f7a-reports"), b.requestsOf("session.move_provider").map { it.s("sessionId") })
        b.until("opened") { b.opened.isNotEmpty() }
    }

    @Test fun `with nothing standing still the sessions that rest can be picked, and none goes unpicked`() {
        val b = Bed().closing()
        b.session(reports.value) { it["stop"] = null; it["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")) }
        val e = b.m.moveSessions(b.key).closing()
        b.until("drawn") { e.picture.value.providers.isNotEmpty() && e.picture.value.lines.isNotEmpty() && e.picture.value.stopped == 0 }
        val p = e.picture.value
        assertEquals(WordsAccounts.noneStopped, p.note); assertTrue(p.lines.none { it.picked } && !p.canGo)
        // Only what the same account would stop: at rest, of this agent, on its own account, and not in somebody's own terminal.
        assertTrue(p.lines.all { l -> b.link.view(b.key)!!.value!!.picture!!.sessions.getValue(l.id).let { it.agent == AgentKind.ClaudeCode && it.providerId.value == "subscription" && it.stop == null } })
        e.choose(ProviderId("pv-or"))
        never("sent with none picked") { b.requestsOf("session.move_provider").isNotEmpty() || b.app.talk.sheet.picture.value != null }
        e.pick(reports, true); b.until("picked") { e.picture.value.canGo }
        e.choose(ProviderId("pv-or"))
        b.until("moved") { e.picture.value.press is Press.Done }
        assertEquals(listOf(reports.value), b.requestsOf("session.move_provider").map { it.s("sessionId") })
    }

    /** Three sessions the account's trouble stopped, the longest waiting first; what [refuse] says to a move is answered. */
    private fun threeStopped(refuse: (nebrio.model.wire.JsonObject) -> nebrio.model.wire.JsonObject?): Pair<Bed, MovingSessions> {
        val b = Bed().closing()
        val stop = b.snapshotNow().let { (it.members["sessions"] as nebrio.model.wire.JsonArray).items.map { s -> s as nebrio.model.wire.JsonObject }.first { s -> s.s("id") == reports.value }.o("stop") }
        listOf("5a5a5a5a-docs", "99c0ffee-garden").forEachIndexed { i, id -> b.session(id) { s ->
            s["stop"] = jobj("wall" to stop.members["wall"]!!, "since" to jnum(b.now() + 1_000L * (i + 1)), "whatNext" to stop.members["whatNext"]!!) } }
        b.refuse("session.move_provider", refuse)
        val e = b.m.moveSessions(b.key).closing()
        b.until("three stopped") { e.picture.value.stopped == 3 && e.picture.value.providers.isNotEmpty() }
        return b to e
    }

    @Test fun `of three sessions sent on elsewhere the second is refused, what moved and why the rest didn't are both said`() {
        val (b, e) = threeStopped { r -> if (r.s("sessionId") == reports.value) null else jobj("cause" to jstr("failed"), "says" to jstr("OpenRouter didn't take it."), "retry" to jstr("later")) }
        e.choose(ProviderId("pv-or"))
        b.until("ended") { e.picture.value.press.let { it !is Press.Ready && !it.busy } }
        val p = e.picture.value.press
        assertTrue("$p", p is Press.Refused)
        val said = "1 of 3 sessions moved to OpenRouter. "
        assertTrue("$p", (p as Press.Refused).says.startsWith(said) && p.says.length > said.length)
        assertEquals(2, b.requestsOf("session.move_provider").size)
    }

    @Test fun `of three sessions sent on elsewhere one asks for a yes, after it all three are counted and the first one opens`() {
        var asked = false
        val (b, e) = threeStopped { r -> if (r.s("sessionId") == reports.value || asked) null else { asked = true
            jobj("cause" to jstr("needs_confirmation"), "says" to jstr("Needs a yes."), "retry" to jstr("no"),
                "confirmation" to jobj("id" to jstr("cf-3"), "kind" to jstr("paid_model"), "says" to jstr("It costs."), "expiresAt" to jnum(System.currentTimeMillis() * 2))) } }
        e.choose(ProviderId("pv-or"))
        b.until("asked") { e.question.value != null }
        assertTrue(b.opened.isEmpty())
        e.yes()
        b.until("all moved") { e.picture.value.press == Press.Done(WordsAccounts.moved(3, "OpenRouter")) }
        b.until("opened") { b.opened.isNotEmpty() }
        assertTrue("${b.opened}", b.opened.single().toString().contains(reports.value))
    }

    @Test fun `A-37 only Codex on Marlow, its allowance leads and nothing mentions Claude's account`() {
        val b = Bed("Marlow", edit = { s ->
            s.agentIn()["version"] = null
            val cx = s.agentIn("codex"); cx["readiness"] = jobj("ready" to jbool(true))
            cx["allowance"] = readAllowance(nebrio.manage.testing.FixtureNow, window("week", 20, 1797584400000))
        }).closing()
        val line = b.m.standing.allowance(b.key)
        b.until("codex line") { line.value?.agent == AgentKind.Codex }
        assertTrue(line.value!!.short.startsWith("Codex:"))
        val panel = b.m.usage().closing()
        b.until("drawn") { panel.picture.value.parts.isNotEmpty() }
        assertEquals(listOf(AgentKind.Codex), panel.picture.value.parts.map { it.agent })
        val words = b.cards().map { it.title + it.lines } + panel.picture.value.parts.map { it.spoken }
        assertTrue(words.toString(), words.none { it.contains("Claude") })
        assertNull(b.m.standing.trouble(b.key, AgentKind.ClaudeCode).value)
    }

    @Test fun `A-38 Codex signed out with Claude Code fine, its page gives the command to copy`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine(); it.agentIn("codex")["readiness"] = jobj("ready" to jbool(false), "why" to jstr("signed_out"), "says" to jstr("Codex isn't signed in on attic-box."), "command" to jstr("codex login")) }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.Codex).closing()
        b.until("drawn") { page.picture.value.notReady != null }
        assertEquals("Codex isn't signed in on attic-box.", page.picture.value.notReady)
        assertEquals("codex login", page.picture.value.command)
        assertTrue(page.copyCommand())
        assertEquals(listOf("codex login"), b.p.clipboard.copied)
        assertFalse("no sign-in from the phone for Codex", page.picture.value.canSignIn)
    }

    @Test fun `A-39 Codex's week is used up, Claude Code's card and line are untouched`() {
        val b = Bed().closing()
        val before = b.m.standing.trouble(b.key, AgentKind.ClaudeCode)
        b.until("claude card") { before.value != null }
        val title = before.value!!.title
        b.agent("codex") { a -> a["readiness"] = jobj("ready" to jbool(true)); a["account"] = jobj("state" to jstr("stopped"), "trouble" to jobj("kind" to jstr("wait"), "window" to jstr("week"), "endsAt" to jnum(b.now() + 2 * 86_400_000L)),
            "since" to jnum(b.now()), "occurrence" to jstr("occ-cx-week")) }
        val cx = b.m.standing.trouble(b.key, AgentKind.Codex)
        b.until("codex card") { cx.value != null }
        assertTrue(cx.value!!.title.startsWith("Codex on attic-box: usage limit reached. Resets "))
        assertEquals(title, before.value!!.title)
        assertEquals(AgentKind.ClaudeCode, b.m.standing.allowance(b.key).value!!.agent)
    }

    @Test fun `A-52 a Mac's battery at the level where it runs short alerts once, again only after it was charged past the level that counts as charged`() {
        val b = Bed("vestry-mac").closing()
        b.until("connected") { b.link.canAct(b.key) }
        val short = nebrio.model.common.Limits.BATTERY_RUNS_SHORT; val anew = nebrio.model.common.Limits.BATTERY_ANEW
        fun batt(p: Int, power: String) = b.serverFacts { it["battery"] = jobj("kind" to jstr("reading"), "percent" to jnum(p.toLong()), "power" to jstr(power), "readAt" to jnum(b.now())) }
        fun alerts() = b.posted(PhoneNotification.Kind.Battery).size
        batt(short + 1, "on_battery"); never("above the level") { alerts() > 0 }
        batt(short, "on_battery"); b.until("alert") { alerts() == 1 }
        batt(short - 5, "on_battery"); never("second alert") { alerts() > 1 }
        // Charged, but not past that level: no news when it runs down again.
        batt(anew, "charging"); batt(short - 1, "on_battery"); never("after a short charge") { alerts() > 1 }
        batt(anew + 1, "charging")
        // The app has taken in the charging before the battery runs down again.
        b.until("charging taken in") { b.home.store.value.announced.batteryWarned[b.key] == null }
        batt(short, "on_battery"); b.until("alert again") { alerts() == 2 }
    }

    @Test fun `A-54 an account trouble only a newer server knows shows the server's sentence and a way to check again`() {
        val b = Bed().closing()
        b.live.event(b.fx("agent_changed~unknown-trouble"))
        b.until("card") { b.accountCards().any { it.lines.any { l -> l.contains("The pear was grafted this week and has to take first.") } } }
        val c = b.accountCards().single()
        assertEquals(listOf(WordsAccounts.checkAgain), c.actions.map { it.label })
        assertTrue(b.m.standing.act(b.key, c.actions.single()))
        b.until("checked") { b.requestsOf("account.check").isNotEmpty() }
    }

    @Test fun `A-55 a server that doesn't know the after-sign-in switch says it needs updating, and nothing is sent`() {
        val b = Bed(edit = { s -> s.o("settings")["continueAfterSignIn"] = null }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("drawn") { page.picture.value.switches.isNotEmpty() }
        val sw = page.picture.value.switches.single()
        assertNull(sw.on)
        assertEquals(WordsCommon.needsUpdating("attic-box"), sw.needsUpdating)
        page.setSwitch("continue_after_signin", false)
        b.until("said") { page.picture.value.press is Press.CantNow }
        assertTrue(b.requestsOf("settings.change").isEmpty())
    }

    @Test fun `a switch the server asks about first is asked about by its own name, off as on`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("drawn") { page.picture.value.switches.singleOrNull()?.on != null && b.link.canAct(b.key) }
        val sw = page.picture.value.switches.single()
        b.refuse("settings.change") { jobj("cause" to jstr("needs_confirmation"), "says" to jstr("Needs a yes."), "retry" to jstr("no"), "confirmation" to
            jobj("id" to jstr("cf-sw"), "kind" to jstr("paid_model"), "says" to jstr("It costs."), "expiresAt" to jnum(b.now() + 600_000))) }
        for (on in listOf(false, true)) {
            page.setSwitch(sw.id, on); b.until("asked") { page.question.value != null }
            assertEquals(sw.label to if (on) WordsCommon.turnItOn else WordsCommon.switchOff, page.question.value!!.let { it.title to it.yes })
            page.no(); b.until("put away") { page.question.value == null }
        }
    }

    @Test fun `nothing is queued while the server is away`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("drawn") { page.picture.value.switches.isNotEmpty() && b.link.canAct(b.key) }
        b.g.refuse(); b.live.drop()
        b.until("offline") { page.picture.value.old }
        val before = b.s.requests.size
        page.setSwitch("continue_after_signin", false)
        b.until("can't now") { page.picture.value.press is Press.CantNow }
        page.checkAgain()
        never("sent", 200) { b.s.requests.size > before }
        assertFalse("reach=" + b.app.connections.view(b.key)?.value?.reachability, page.picture.value.canSignOut)
    }

    @Test fun `signing out asks first, because it signs out every session on that server`() {
        val b = Bed(edit = { it.agentIn()["account"] = fine() }).closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("can sign out") { page.picture.value.canSignOut }
        fun given(r: nebrio.model.wire.JsonObject) = (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.orEmpty().map { (it as nebrio.model.wire.JsonString).value }
        // The server always wants a yes for it (`sign_out_everywhere`): its question is the one that is shown, and the yes goes back with its id.
        b.refuse("agent.sign_out") { r -> if (given(r).isEmpty()) jobj("cause" to jstr("needs_confirmation"), "says" to jstr("Signs everybody out."), "retry" to jstr("no"), "confirmation" to
            jobj("id" to jstr("cf-out"), "kind" to jstr("sign_out_everywhere"), "says" to jstr("Every session there stops working."), "command" to jstr("claude auth logout"), "expiresAt" to jnum(b.now() + 600_000))) else null }
        page.signOut()
        b.until("asked") { page.question.value != null }
        assertEquals(WordsAccounts.signOutTitle(AgentKind.ClaudeCode, "attic-box") to "Every session there stops working.", page.question.value!!.title to page.question.value!!.says)
        page.no()
        never("signed out after a no") { b.requestsOf("agent.sign_out").size > 1 }
        assertEquals(listOf(emptyList<String>()), b.requestsOf("agent.sign_out").map(::given))
        page.signOut(); b.until("asked again") { page.question.value != null }; page.yes()
        b.until("done") { page.picture.value.press is Press.Done }
        assertEquals(listOf("cf-out"), given(b.requestsOf("agent.sign_out").last()))
    }

    @Test fun `checking the account is at most once in a minute`() {
        val b = Bed().closing()
        val page = b.m.agentAccount(b.key, AgentKind.ClaudeCode).closing()
        b.until("live") { b.link.canAct(b.key) }
        page.checkAgain()
        b.until("one") { b.requestsOf("account.check").size == 1 && !page.picture.value.press.busy }
        page.checkAgain()
        b.until("refused") { page.picture.value.press is Press.Refused }
        b.w.clock.advanceBy(59_000)
        page.checkAgain()
        never("before the minute is over") { b.requestsOf("account.check").size > 1 }
        b.w.clock.advanceBy(1_000)
        page.checkAgain()
        b.until("again") { b.requestsOf("account.check").size == 2 }
    }

    @Test fun `a meter warns from 75 percent, as its colour does`() {
        val b = Bed(edit = { s -> s.agentIn()["account"] = fine() }).closing()
        val panel = b.m.usage(b.key).closing()
        fun warns() = panel.picture.value.parts.firstOrNull()?.lines?.firstOrNull()
        for ((percent, expected) in listOf(74 to false, 75 to true)) {
            b.agent { a -> a["allowance"] = readAllowance(b.now(), window("short", percent.toLong(), b.now() + 3_600_000L)) }
            b.until("$percent") { warns()?.percent == percent }
            assertEquals("$percent", expected, warns()!!.warn)
        }
    }

    @Test fun `the newest three crashes are kept, for a month`() {
        val b = Bed().closing()
        for (i in 1..4) { b.m.debugLog.recordCrash(IllegalStateException("words $i")); b.w.clock.advanceBy(DayMillis) }
        assertEquals(3, b.m.debugLog.crashRecords.value.size)
        b.w.clock.advanceBy(27L * DayMillis)
        b.restart()
        assertEquals("the oldest of them is a month old", 2, b.m.debugLog.crashRecords.value.size)
        assertFalse(b.m.debugLog.crashRecords.value.toString().contains("words"))
    }
}
