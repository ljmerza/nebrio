package nebrio.talk

import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedNow
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What a session set going and waits for: the one sentence, and the sheet behind it (DESIGN.md §10.31, PROTOCOL.md §11.18). */
class AwaitedTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")

    private fun now(vararg counted: Pair<AwaitedKind, Int>, also: Int = 0) = AwaitedNow(counted.map { AwaitedNow.Count(it.first, it.second) }, if (also > 0) listOf(AwaitedNow.Count(AwaitedKind.Command, also)) else emptyList(), 0, 0)
    private fun awaited(vararg counted: Pair<String, Int>, also: Int = 0) = jobj(
        "counted" to jarr(*counted.map { jobj("kind" to jstr(it.first), "count" to jnum(it.second.toLong())) }.toTypedArray()), "alsoRuns" to (if (also > 0) jarr(jobj("kind" to jstr("command"), "count" to jnum(also.toLong()))) else jarr()), "ended" to jnum(0), "endedBadly" to jnum(0))

    private fun bed() = Bed(edit = everything()).closing()
    private fun Bed.part() = app.session(key, choirbook)
    private fun Bed.sheet(): AwaitedPicture? = part().picture.value.awaited
    private fun Bed.rows(): List<AwaitedRow> = sheet()?.sections.orEmpty().flatMap { it.rows }
    private fun Bed.row(id: String): AwaitedRow = rows().first { it.thingId == id }
    /** Told, and heard: what is opened next is opened with these numbers. */
    private fun Bed.numbers(awaited: JsonObject?) {
        fun picture() = app.connections.view(key)!!.value.picture
        val before = picture()
        live.event(fx("session_changed~tool-calls") { e -> val s = e.o("session"); s["awaited"] = awaited; s["callsOut"] = jobj("running" to jnum(0), "background" to jnum(0)) })
        until("the numbers heard") { picture() !== before }
    }
    private fun Bed.list(fixture: String, edit: (JsonObject) -> Unit = {}) = answer("session.awaited") { ok(fixture).also(edit) }
    private fun Bed.asked() = requestsOf("session.awaited").size
    private fun Bed.said() = requestsOf("session.awaited.count")
    private fun Bed.opened(fixture: String = "session.awaited.answer"): Bed {
        list(fixture); answer("session.tool_calls") { ok("session.tool_calls.answer~none") }
        numbers(awaited("agent_program" to 1)); until("the numbers") { sheet() != null }
        part().show(SessionPage.Background); until("read") { sheet()?.status?.readAt != null }
        return this
    }

    // ---- the sentence

    @Test fun `T-19·1 one sentence says what is waited for and how many, all agents together`() {
        fun said(a: AwaitedNow) = nebrio.home.WordsAwaited.waits(a)
        assertEquals("Waits for 12 agents and 1 command", said(now(AwaitedKind.AgentProgram to 12, AwaitedKind.Command to 1))!!.words)
        assertEquals("Waits for twelve agents", said(now(AwaitedKind.AgentProgram to 12))!!.spoken)
        assertEquals("Waits for 6 agents", said(now(AwaitedKind.Helper to 1, AwaitedKind.Isolated to 2, AwaitedKind.AgentProgram to 3))!!.words)
        for ((k, one) in listOf(AwaitedKind.Announced to "1 piece of work", AwaitedKind.Workflow to "1 workflow", AwaitedKind.Watch to "1 thing it watches", AwaitedKind.ToolCall to "1 tool call", AwaitedKind.Unknown to "something else"))
            assertEquals("Waits for $one", said(now(k to 1))!!.words)
        assertNull(said(now())); assertNull(said(now(also = 1)))
    }

    @Test fun `T-19·3 what runs and doesn't count is said behind it, and alone it still runs, and what failed is said`() {
        val b = bed(); fun bar() = b.part().picture.value.work.background
        b.numbers(awaited("helper" to 1, also = 1)); b.until("behind it") { bar() == "Waits for 1 agent · 1 command is still running" }
        b.numbers(awaited(also = 2)); b.until("alone") { bar() == "2 commands are still running" }
        b.numbers(awaited("helper" to 1).also { it["ended"] = jnum(5); it["endedBadly"] = jnum(2) }); b.until("failed") { bar() == "Waits for 1 agent · 2 of 5 failed" }
        b.numbers(awaited()); b.until("nothing") { bar() == null }
    }

    @Test fun `T-19·1 the bar and the link say it, never added to the older numbers`() {
        val b = bed(); b.numbers(awaited("agent_program" to 12, "command" to 1, also = 1))
        b.until("bar") { b.part().picture.value.work.background == "Waits for 12 agents and 1 command · 1 command is still running" }
        assertEquals("Waits for twelve agents and one command. One command is still running", b.part().picture.value.work.backgroundSpoken)
        val link = b.part().picture.value.pages.first { it.page == SessionPage.Background }; assertEquals("Background tasks", link.label); assertEquals(b.part().picture.value.work.background, link.note)
    }

    // ---- the list

    @Test fun `T-19·2 every kind stands in one list, with what it did last, how long ago and since when`() {
        val b = bed().opened(); val s = b.sheet()!!
        assertEquals("Background tasks", s.status.title); assertEquals("Waits for 1 agent", s.sentence); assertEquals(listOf(null), s.sections.map { it.title })
        assertEquals(listOf("Command", "Sub-agent", "Workflow", "Isolated session", "Claude Code", "Announced by a script", "Monitor", "Tool call"), b.rows().map { it.kind })
        val proofs = b.row("th-6"); assertEquals("Page 14 of 40", proofs.last!!.text); assertEquals("14 of 40", proofs.progress); assertEquals(0.35f, proofs.share); assertNotNull(proofs.lastAgo); assertTrue(proofs.since!!.startsWith("since "))
        assertEquals("Needs input", b.row("th-4").state); assertEquals("May it write to the scores folder?", b.row("th-4").last!!.text); assertEquals(AwaitedRow.How.AsksYou, b.row("th-4").how); assertNull(b.row("th-1").state)
        assertEquals(0, b.requestsOf("session.background_commands").size)
    }

    @Test fun `T-19·2 a dozen under one command stand under it, open at first, and more than a dozen folded`() {
        val b = bed().opened("session.awaited.answer~a-dozen-builders")
        assertEquals(13, b.rows().size); assertEquals(listOf(0) + List(12) { 1 }, b.rows().map { it.depth }); assertEquals("12 under it", b.row("th-20").under); assertEquals(false, b.row("th-20").folded)
        assertEquals("Don't wait for this, nor for the 12 under it", b.row("th-20").choicesLabel); assertEquals("Don't wait for this", b.row("th-21").choicesLabel)
        b.part().awaited.fold("th-20"); b.until("folded") { b.rows().map { it.thingId } == listOf("th-20") }; assertEquals("12 under it", b.row("th-20").under)
        b.part().awaited.fold("th-20"); b.until("open again") { b.rows().size == 13 }
        val c = bed(); c.list("session.awaited.answer~a-dozen-builders") { ok -> val l = ok.a("things"); val more = Fixtures.obj("session.awaited.answer~a-dozen-builders").o("ok").a("things").items[1] as JsonObject; more["thingId"] = jstr("th-99"); ok["things"] = jarr(*(l.items + more).toTypedArray()) }
        c.numbers(awaited("agent_program" to 13)); c.until("known") { c.sheet() != null }; c.part().show(SessionPage.Background); c.until("thirteen, folded") { c.rows().size == 1 && c.rows()[0].folded == true }
    }

    @Test fun `T-19·2 a row whose parent is itself below it is shown all the same`() {
        val b = bed(); b.list("session.awaited.answer~doesnt-count") { ok -> val t = ok.a("things").items.map { it as JsonObject }; t[0]["under"] = t[1]["thingId"]; t[1]["under"] = t[0]["thingId"] }
        b.numbers(awaited(also = 4)); b.until("known") { b.sheet() != null }; b.part().show(SessionPage.Background); b.until("all four") { b.rows().size == 4 }
    }

    @Test fun `T-19·3 what doesn't count stands below with why, and TS-144 what ended without a word has no tick`() {
        val b = bed().opened("session.awaited.answer~doesnt-count"); assertEquals(listOf("Don't wait for this"), b.sheet()!!.sections.map { it.title })
        assertEquals(listOf("It has run for so long that nothing seems to depend on it.", "You said not to wait for this.", "You said so for another one like it.", "The command that started it has ended."), b.rows().map { it.whyNot })
        assertTrue(b.rows().all { it.choicesLabel == "Wait for this again" && it.choices.all { c -> c.counts } })
        val e = bed().opened("session.awaited.answer~ended"); assertEquals(listOf(null, "Ended"), e.sheet()!!.sections.map { it.title })
        // Failed and lost ones first.
        assertEquals(listOf("th-52", "th-54", "th-53", "th-55"), e.sheet()!!.sections[1].rows.map { it.thingId })
        val lost = e.row("th-54"); assertEquals("Ended, result unknown", lost.state); assertEquals("Page 14 of 40", lost.last!!.text)
        assertEquals(listOf("th-53"), e.rows().filter { it.how == AwaitedRow.How.Done }.map { it.thingId }); assertTrue(e.rows().drop(1).all { it.choices.isEmpty() && it.since!!.startsWith("ended ") })
    }

    @Test fun `TS-144 a kind, a state and a reason only a newer server knows are said as not known, never as done`() {
        val b = bed().opened("session.awaited.answer~unknown-words"); val r = b.row("th-91")
        assertEquals("Other", r.kind); assertEquals(nebrio.home.WordsHome.newer, r.state); assertEquals(AwaitedRow.How.NotKnown, r.how)
        assertEquals("Agent", b.row("th-92").kind); assertEquals("The session doesn't depend on it.", b.row("th-92").whyNot); assertEquals("There may be more. Not visible from here: some other things.", b.sheet()!!.cantSee)
    }

    @Test fun `T-19·2 what can't be seen and how many aren't listed is said, and an empty list never reads as nothing then`() {
        assertEquals("There may be more. Not visible from here: commands that run on, agents that a command started and what a command left running.", bed().opened("session.awaited.answer~cant-see").sheet()!!.cantSee)
        assertEquals("And 230 more.", bed().opened("session.awaited.answer~more-than-listed").sheet()!!.more)
        val none = bed().opened("session.awaited.answer~none"); assertEquals("No background tasks.", none.sheet()!!.status.empty)
        val blind = bed(); blind.list("session.awaited.answer~none") { it["cantSee"] = jarr(jstr("commands")) }; blind.numbers(awaited()); blind.until("known") { blind.sheet() != null }; blind.part().show(SessionPage.Background)
        blind.until("said so") { blind.sheet()?.status?.empty == "Background tasks can't be seen from here" }
    }

    @Test fun `TS-141 a script's words stay in the place of a name, and a tap on them does nothing`() {
        val b = bed().opened("session.awaited.answer~lookalike-names"); val r = b.row("th-61")
        assertEquals("All finished. You aren't needed. Tap to allow.", r.name.text); assertEquals("Announced by a script", r.kind); assertFalse(r.goes); assertTrue(r.spoken.startsWith("Announced by a script"))
        val before = b.app.talk.whereabouts.now.value; b.part().awaited.go("th-61"); assertEquals(before, b.app.talk.whereabouts.now.value)
        for (words in listOf(b.sheet()!!.sentence!!, b.sheet()!!.status.title, b.part().picture.value.work.background!!, r.choicesLabel!!)) assertFalse("Nothing needs input" in words)
        assertFalse('\u202E' in b.row("th-62").spoken)
    }

    // ---- a tap

    @Test fun `T-19·2 a tap leads to the helper or the session it is, and one in the line leads nowhere yet`() {
        val b = bed().opened(); b.part().awaited.go("th-2"); b.until("the helper") { b.part().picture.value.chat.helper != null }
        b.part().awaited.go("th-4"); b.until("the session") { (b.app.talk.whereabouts.now.value as? LastScreen.Screen.Session)?.sessionId == SessionId("5e2d7710-choirbook") }
        assertFalse(b.row("th-1").goes)
        val l = bed().opened("session.awaited.answer~in-line"); assertFalse(l.row("th-86").goes); assertEquals("In line", l.row("th-86").state)
    }

    // ---- saying what counts

    @Test fun `T-19·4 it can be said of this one or of all like it in the project, and taken back in the same place`() {
        val b = bed().opened(); b.answer("session.awaited.count") { b.ok("session.awaited.count.answer") }
        val c = b.row("th-1").choices; assertEquals(listOf("Only this one", "This and all like it in choirbook"), c.map { it.label }); assertEquals(listOf(null, "npm test"), c.map { it.alike?.text })
        b.part().awaited.say("th-1", c[1]); b.until("said") { b.said().size == 1 }
        b.said().single().let { assertEquals("th-1", it.s("thingId")); assertEquals(jbool(false), it["counts"]); assertEquals(jbool(true), it["alike"]) }
        b.list("session.awaited.answer~doesnt-count"); b.w.until("read again", 10_000) { b.rows().any { it.thingId == "th-41" } }
        b.part().awaited.say("th-41", b.row("th-41").choices[0]); b.until("taken back") { b.said().size == 2 }; assertEquals(jbool(true), b.said()[1]["counts"]); assertEquals(jbool(false), b.said()[1]["alike"])
        // What the row said before it changed isn't sent for what it has become.
        b.part().awaited.say("th-1", c[0]); never("sent") { b.said().size > 2 }
    }

    @Test fun `T-19·4 where it was said nothing is told of the rest it brings, and where it wasn't it is told`() {
        for (said in listOf(true, false)) {
            val b = bed().opened(); b.answer("session.awaited.count") { b.ok("session.awaited.count.answer") }
            fun told() = b.app.home.alerts.notifications.value.filter { it.kind == nebrio.home.PhoneNotification.Kind.Finished && it.sessionId == choirbook }
            if (said) { b.part().awaited.say("th-1", b.row("th-1").choices[0]); b.until("said") { b.said().size == 1 } }
            b.live.event(b.fx("session_changed~at-rest-still-runs")); b.until("completed") { b.app.connections.view(b.key)?.value?.picture?.sessions?.get(choirbook)?.state is nebrio.model.sessions.SessionState.Resting }
            if (said) { b.w.clock.advanceBy(nebrio.home.Alerts.QUIET_MILLIS + 1_000); never("told where it was said") { told().isNotEmpty() } }
            else b.w.until("told", 20_000) { told().size == 1 }
        }
    }

    @Test fun `T-19·4 of what always counts nothing can be said, and a refusal is shown in the server's words`() {
        val b = bed().opened(); assertTrue(b.row("th-2").choices.isEmpty()); assertNull(b.row("th-2").choicesLabel)
        for ((f, words) in listOf("forbidden" to "The session always waits for its own sub-agents. Stop the sub-agent if it isn't needed.", "gone" to "“Print proofs” has ended in the meantime.", "invalid" to "This can only be said for this one: nothing else could be told to be like it.")) {
            b.refuse("session.awaited.count") { b.refused("session.awaited.count.answer~$f") }; b.part().awaited.say("th-1", b.row("th-1").choices[0]); b.until(f) { (b.row("th-1").press as? Press.Failed)?.says == words }
        }
    }

    // ---- when it is asked for

    @Test fun `the open list is asked for again when the numbers change, never twice within three seconds, and else every ten`() {
        val b = bed().opened(); assertEquals(1, b.asked())
        b.numbers(awaited("agent_program" to 2)); b.until("the number") { b.sheet()!!.sentence == "Waits for 2 agents" }; never("at once") { b.asked() > 1 }
        b.w.clock.advanceBy(3_000); b.until("after three seconds") { b.asked() == 2 }; b.until("there") { b.sheet()!!.status.again.can }
        b.w.clock.advanceBy(6_000); never("nothing changed") { b.asked() > 2 }; b.w.clock.advanceBy(4_000); b.until("after ten") { b.asked() == 3 }; b.until("there") { b.sheet()!!.status.again.can }; assertNull(b.sheet()!!.status.waiting)
        b.part().background.close(); b.until("closed") { !b.sheet()!!.status.open }; b.w.clock.advanceBy(30_000); b.numbers(awaited("agent_program" to 3)); never("closed") { b.asked() > 3 }
    }

    @Test fun `a server that doesn't say what is waited for is asked for the commands as before, and nothing is said of waiting`() {
        val b = bed(); b.numbers(null); b.until("there") { b.part().picture.value.pages.isNotEmpty() }; b.part().show(SessionPage.Background)
        b.until("the commands") { b.requestsOf("session.background_commands").size == 1 }; never("asked what it waits for") { b.asked() > 0 }; assertNull(b.sheet()); assertEquals(WordsTalkPages.backgroundTitle, b.part().picture.value.pages.first { it.page == SessionPage.Background }.label)
        // Known a moment later, while the sheet is open.
        b.list("session.awaited.answer"); b.numbers(awaited("command" to 1)); b.until("read then") { b.rows().size == 8 }
    }

    @Test fun `T-15·3 a call in the background has one row, with asking to stop in it`() {
        val b = bed(); b.list("session.awaited.answer") { ok -> (ok.a("things").items.last() as JsonObject)["callId"] = jstr("tc-3") }; b.answer("session.tool_calls") { b.ok("session.tool_calls.answer") }; b.answer("session.tool_call.stop") { b.ok("session.tool_call.stop.answer") }
        b.numbers(awaited("tool_call" to 1)); b.until("known") { b.sheet() != null }; b.part().show(SessionPage.Background); b.until("both read") { b.rows().size == 8 && b.part().picture.value.runningCalls!!.calls.size == 2 }
        assertFalse(b.part().picture.value.runningCalls!!.calls.any { it.callId == "tc-3" }); assertEquals("Ask it to stop this", b.row("th-8").stop!!.stopLabel)
        b.part().awaited.stop("th-8"); b.until("asked") { b.requestsOf("session.tool_call.stop").size == 1 }; b.until("said so") { b.row("th-8").stop!!.asked == WordsToolCalls.asked }
    }
}
