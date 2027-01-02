package nebrio.home

import nebrio.model.asks.AskReply
import nebrio.model.common.SessionId
import nebrio.model.wire.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** Answers from a notification (NS-11…NS-14), waiting for you, a schedule that stopped, the card's branch and starter. */
class NotificationAnswersTest : Base() {
    private fun Kit.phone() = app.alerts.notifications.value
    private fun Kit.byId(id: String) = phone().firstOrNull { it.id == id }
    private fun Kit.newer(vararg sessions: String, edit: (JsonObject) -> Unit = {}) = pair(sessions = sessions.toList(), edit = { everything()(it); it["schedules"] = jarr(); edit(it) })
    private fun question(vararg labels: String): (JsonObject) -> Unit = { snap ->
        val ask = (snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith("ferry") }).a("asks").items[0] as JsonObject
        val q = ask.a("questions").items[0] as JsonObject
        ask["questions"] = jarr(q); q["multiple"] = jbool(false)
        val o = q.a("options").items[0] as JsonObject
        q["options"] = JsonArray(ArrayList(labels.map { l -> o.copyDeep().also { it["label"] = jstr(l) } }))
    }
    private fun Kit.ferry(p: Paired): PhoneNotification { eventually("announced") { phone().any { it.kind == PhoneNotification.Kind.Ask && it.server == p.key } }; return phone().first { it.kind == PhoneNotification.Kind.Ask } }

    // ---- NS-11, NS-14

    @Test fun `NS-11 a question's short choices are buttons`() {
        val k = Kit().closing(); val p = k.newer("ferry", edit = question("Yes, all", "Only the first"))
        val m = k.ferry(p)
        assertEquals(listOf("Yes, all", "Only the first"), m.buttons.map { it.label })
        assertTrue(m.buttons.all { it.needsUnlock })
        assertEquals(PressResult.Sent, k.app.alerts.press(m.opens, m.buttons[1].press))
        k.eventually("answered") { k.replies.sent.size == 1 }
        assertEquals(listOf(1), (k.replies.sent[0].second as AskReply.Answers).answers.single().chosen)
    }

    @Test fun `NS-14 an agent's option never passes for a button of the app`() {
        for (bad in listOf("Approve", "permit", "allow all of it", "Approve", "Reply", "Deny it", "Reject", "Approve plan", "Refuse \u202E", "Keep planning", "Write", "Open", "x".repeat(37), "two\nlines", "\u0410llow", "", " ")) {
            val k = Kit(); k.use {
                val p = k.newer("ferry", edit = question("Fine", bad))
                val n = k.ferry(p)
                assertEquals(emptyList<Any>(), n.buttons, "offered beside [$bad]")
                assertEquals(WordsAlerts.open, n.openButton, "[$bad]")
            }
        }
    }

    @Test fun `NS-11 four choices and choosing several only open`() {
        val k = Kit().closing(); val p = k.newer("ferry", edit = question("A1", "B1", "C1", "D1"))
        assertEquals(emptyList<Any>(), k.ferry(p).buttons)
        val k2 = Kit().closing(); val q = k2.newer("ferry", edit = { s -> question("A1", "B1")(s)
            ((s.a("sessions").items[0] as JsonObject).a("asks").items[0] as JsonObject).a("questions").items.forEach { (it as JsonObject)["multiple"] = jbool(true) } })
        assertEquals(emptyList<Any>(), k2.ferry(q).buttons)
    }

    // ---- NS-12

    @Test fun `NS-12 locked, a choice and a plan's approval aren't sent and stay, keep planning is`() {
        val k = Kit().closing()
        k.newer("tariffs", "ferry", edit = question("Yes", "No"))
        k.eventually("both") { k.phone().count { it.kind == PhoneNotification.Kind.Ask } == 2 }
        val plan = k.phone().first { it.id.endsWith("ask-8e2") }; val choice = k.phone().first { it.id.endsWith("ask-7d0") }
        k.parts.device.lockedFlow.value = true
        assertEquals(PressResult.NeedsUnlock, k.app.alerts.press(plan.opens, Press.Approve))
        assertEquals(PressResult.NeedsUnlock, k.app.alerts.press(choice.opens, Press.Choose(0)))
        k.never("sent") { k.replies.sent.isNotEmpty() }
        assertNotNull(k.byId(plan.id)); assertNotNull(k.byId(choice.id))
        assertEquals(PressResult.Sent, k.app.alerts.press(plan.opens, Press.PlanOn))
        k.eventually("kept planning") { k.replies.sent.size == 1 }
        assertEquals(AskReply.PlanOn(null), k.replies.sent[0].second)
    }

    // ---- Reply (NS-12, NS-13)

    private fun Paired.finishes(k: Kit, at: Long = T0 + 1000, watched: Boolean = false): PhoneNotification {
        val s = Kit.session("spokes"); if (watched) s["control"] = jstr("watches"); Kit.state(s, "at_rest", "outcome" to "done")
        s["lastReadableAt"] = jnum(at); s["lastWords"] = jobj("text" to jstr("All exported."), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false))
        live.event(Kit.changed(s))
        k.w.until("finished", 60_000) { k.phone().any { it.kind == PhoneNotification.Kind.Finished } }
        return k.phone().first { it.kind == PhoneNotification.Kind.Finished }
    }
    private fun Paired.sends() = s.requests.filter { it.s("type") == "message.send" }

    @Test fun `NS-13 a reply goes once, with what was shown, and only unlocked`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        val n = p.finishes(k)
        assertEquals(T0 + 1000, n.reply!!.ifStill); assertTrue(n.reply.needsUnlock)
        k.parts.device.lockedFlow.value = true
        assertEquals(PressResult.NeedsUnlock, k.app.alerts.reply(n.opens, "Thanks, and the totals?"))
        k.never("sent locked") { p.sends().isNotEmpty() }
        assertNotNull(k.byId(n.id)!!.reply, "it can still be written")
        k.parts.device.lockedFlow.value = false
        assertEquals(PressResult.Sent, k.app.alerts.reply(n.opens, "Thanks, and the totals?"))
        assertEquals(PressResult.Ignored, k.app.alerts.reply(n.opens, "Thanks, and the totals?"), "a second press")
        k.eventually("sent") { p.sends().size == 1 }
        val r = p.sends().single()
        assertEquals("notification", r.s("via")); assertEquals(T0 + 1000, r.o("ifStill").members["lastReadableAt"].let { (it as JsonNumber).toLongExactOrNull() })
        assertEquals("Thanks, and the totals?", r.s("text"))
    }

    @Test fun `NS-13 the agent said more meanwhile, the words come back to its box and the notification says so`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        val n = p.finishes(k)
        val before = p.s.policy
        p.s.policy = { req -> if (req.s("type") == "message.send") FakeServer.Policy.Refuse(jobj("cause" to jstr("moved_on"), "retry" to jstr("no"), "says" to jstr("The agent has said more since."))) else before(req) }
        assertEquals(PressResult.Sent, k.app.alerts.reply(n.opens, "Then ship it"))
        k.eventually("back") { k.w.server(p.key).outbox.returned.value.any { it.text == "Then ship it" } }
        k.eventually("said") { k.byId(n.id)?.state?.contains("The agent has said more since.") == true }
        assertEquals(1, p.sends().size, "never tried again")
    }

    @Test fun `NS-13 a reply with its computer away for good lands in the box, not lost`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        val n = p.finishes(k)
        p.g.refuse(); p.g.dropAll() // not close(): a connection taken a moment before could live on
        k.eventually("away") { !k.w.view(p.key).live }
        assertEquals(PressResult.Sent, k.app.alerts.reply(n.opens, "And the oboes, please"))
        k.w.until("back in the box", 180_000, 1_000) { k.w.server(p.key).outbox.returned.value.any { it.text == "And the oboes, please" } }
        assertEquals(0, p.sends().size)
    }

    @Test fun `no reply is offered for a session only watched`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        assertNull(p.finishes(k, watched = true).reply)
    }

    // ---- answers from a notification

    private fun held(why: String): JsonObject = Kit.session("spokes").also { s -> s["queue"] = jarr((Kit.session("choirbook").a("queue").items[0] as JsonObject).copyDeep().also { it["heldBecause"] = jstr(why) }) }

    @Test fun `§8 1 a message that waits for the person is told once, under its own switch, and goes when it goes`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        p.live.event(Kit.changed(held("words_in_terminal")))
        k.eventually("told") { k.phone().any { it.channel == PhoneNotification.Channel.WaitingForYou } }
        val n = k.phone().single { it.channel == PhoneNotification.Channel.WaitingForYou }
        assertEquals(SessionId(Kit.session("spokes").s("id")!!), n.sessionId)
        val a = n.announcement
        p.live.event(Kit.changed(held("words_in_terminal").also { it["stirredAt"] = jnum(T0 + 5) }))
        k.caughtUp()
        assertEquals(a, k.byId(n.id)!!.announcement, "not told twice")
        p.live.event(Kit.changed(Kit.session("spokes")))
        k.eventually("gone") { k.byId(n.id) == null }
        p.live.event(Kit.changed(held("may_have_arrived")))
        k.eventually("told of one that may have arrived") { k.phone().any { it.channel == PhoneNotification.Channel.WaitingForYou && it.text.startsWith("Check whether the agent has your message") } }
        p.live.event(Kit.changed(Kit.session("spokes")))
        k.eventually("gone too") { k.phone().none { it.channel == PhoneNotification.Channel.WaitingForYou } }
        k.app.choices.set(k.app.choices.prefs.value.copy(waitingForYou = false))
        p.live.event(Kit.changed(held("trust_question")))
        k.eventually("taken in") { k.app.inputs.value.view(p.key)!!.picture!!.sessions.values.single().queue.isNotEmpty() }; k.caughtUp()
        assertTrue(k.phone().none { it.channel != null }, "switched off")
    }

    @Test fun `§8 1 an ordinary wait isn't told`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        p.live.event(Kit.changed(held("turn_running")))
        k.eventually("taken in") { k.app.inputs.value.view(p.key)!!.picture!!.sessions.values.single().queue.isNotEmpty() }; k.caughtUp()
        assertTrue(k.phone().none { it.channel != null })
    }

    // ---- a schedule that stopped

    private fun schedule(state: JsonObject): JsonObject = (Fixtures.obj("snapshot~schedules").a("schedules").items[0] as JsonObject).copyDeep().also { it["state"] = state; it.members.remove("nextAt") }
    private fun changed(vararg s: JsonObject) = jobj("type" to jstr("schedules_changed"), "schedules" to jarr(*s))

    @Test fun `§3 1 a schedule that stopped is told once, also over a restart, and one that is done isn't`() {
        val k = Kit().closing(); val p = k.newer("spokes")
        fun stopped(why: String) = schedule(jobj("kind" to jstr("stopped"), "why" to jstr(why), "at" to jnum(T0), "says" to jstr("It failed 3 times in a row.")))
        p.live.event(changed(schedule(jobj("kind" to jstr("ended"), "why" to jstr("done"), "at" to jnum(T0), "says" to jstr("")))))
        k.eventually("in") { k.app.inputs.value.view(p.key)!!.picture!!.schedules?.size == 1 }; k.caughtUp()
        assertTrue(k.phone().none { it.id.startsWith("sched|") })
        p.live.event(changed(stopped("failures")))
        k.eventually("told") { k.phone().any { it.id.startsWith("sched|") } }
        val n = k.phone().single { it.id.startsWith("sched|") }
        assertTrue(n.text.contains("It failed 3 times in a row."))
        assertTrue(n.announcement > 0)
        p.s.snapshotEdit.let { e -> p.s.snapshotEdit = { s -> e(s); s["schedules"] = jarr(stopped("failures")) } }
        val k2 = Kit(world = k.w.restart()).closing()
        k2.eventually("there again") { k2.phone().any { it.id == n.id } }
        assertEquals(0L, k2.byId(n.id)!!.announcement, "no second sound")
        p.s.awaitLive().event(changed(schedule(jobj("kind" to jstr("waiting")))))
        k2.eventually("gone") { k2.byId(n.id) == null }
    }

    // ---- the card

    private fun Kit.cards() = app.home.picture.value.groups.flatMap { it.cards }
    private fun repo(branch: String?, main: Boolean?) = jobj("head" to jstr("a1b2c3d"), "worktree" to jbool(false)).also { r -> branch?.let { r["branch"] = jstr(it) }; main?.let { r["isMain"] = jbool(it) } }

    @Test fun `§1 4 a card has the branch only where it isn't the main one`() {
        val k = Kit().closing(); val p = k.newer("spokes", "docs", "garden")
        fun send(suffix: String, r: JsonObject?) = p.live.event(Kit.changed(Kit.session(suffix).also { s -> r?.let { s["repo"] = it } }))
        send("spokes", repo("fix\u202Eimporter", false)); send("docs", repo("main", true)); send("garden", repo(null, false))
        k.eventually("drawn") { k.cards().any { it.sessionId.value.endsWith("garden") && it.branch != null } }
        fun card(s: String) = k.cards().first { it.sessionId.value.endsWith(s) }
        assertTrue("\u202E" !in card("spokes").branch!!, "nothing hidden"); assertTrue(card("spokes").spoken.contains("On branch"))
        assertNull(card("docs").branch); assertEquals("on no branch, at a1b2c3d", card("garden").branch)
    }

    @Test fun `§7 6 a session started by another stands under it, and a device or a schedule is no session`() {
        val k = Kit().closing()
        val choirbook = Kit.session("choirbook").s("id")!!; val docs = Kit.session("docs").s("id")!!
        fun s(suffix: String, by: JsonObject) = Kit.session(suffix).also { it["startedBy"] = by }
        val p = k.newer("choirbook", "docs", "spokes", "garden", "reports")
        p.live.event(Kit.changed(s("spokes", jobj("kind" to jstr("session"), "sessionId" to jstr(choirbook)))))
        p.live.event(Kit.changed(s("garden", jobj("kind" to jstr("session"), "sessionId" to jstr(docs)))))
        p.live.event(Kit.changed(s("reports", jobj("kind" to jstr("schedule"), "scheduleId" to jstr("sch-x")))))
        fun card(s: String) = k.cards().firstOrNull { it.sessionId.value.endsWith(s) }
        k.eventually("drawn") { card("reports")?.startedBy != null }
        assertTrue(card("choirbook")!!.hanging!!.rows.any { (it.line.opens as? nebrio.model.sessions.HangingLine.Opens.SessionPage)?.session?.value?.endsWith("spokes") == true }); assertNull(card("spokes"))
        assertNull(card("garden"))
        assertEquals("Started by a schedule", card("reports")!!.startedBy)
    }

    /** Order forced: the arrival looks while Home's own copy still lists a session the connection knows is gone (C-26). */
    @Test fun `a session gone from the connection's list isn't opened because Home's copy lags`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("ferry"))
        k.eventually("posted") { k.phone().any { it.kind == PhoneNotification.Kind.Ask } }
        val opens = k.phone().first { it.kind == PhoneNotification.Kind.Ask }.opens
        p.s.answerOk = { req -> if (req.s("type") == "session.lookup") jobj("kind" to jstr("gone")) else p.s.defaultOk(req) }
        p.s.snapshotEdit = { Kit.keep(it, emptyList()) }
        k.caughtUp(); k.home.hold()
        try {
            k.app.arrivals.arrive(opens); val arriving = k.home.held()
            p.resnap(); k.eventually("the connection knows, and Home is about to") { k.w.view(p.key).picture!!.sessions.isEmpty() && (k.home.held() - arriving).isNotEmpty() }
            k.home.runHeld(later = k.home.held() - arriving)
            assertTrue(k.app.inputs.value.view(p.key)!!.picture!!.sessions.isNotEmpty(), "Home's copy still lags")
        } finally { k.home.release() }
        k.eventually("finding it") { k.app.arrivals.picture.value?.stage == nebrio.model.device.Arrival.Stage.WaitingForSession }
        k.w.until("gone said", 15_000, 1_000) { k.app.notes.now.value?.words == WordsHome.sessionGone }
        assertEquals(nebrio.model.device.LastScreen.Screen.Home, k.app.nav.now.value)
    }

    @Test fun `V-8 a widget nothing has fed for a while does nothing when pressed, even with its computer connected`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("choirbook"))
        k.eventually("kept") { k.app.store.value.widget?.servers?.single()?.rows?.size == 1 }
        k.caughtUp()
        val row = k.app.store.value.widget!!.servers.single().rows.single()
        k.home.hold()
        try {
            k.advance(nebrio.home.Widget.OLD_AFTER_MILLIS + 60_000)
            assertTrue(k.w.view(p.key).live, "still connected")
            assertEquals(PressResult.Ignored, k.app.widget.press(p.key, row.sessionId, row.askId!!, Press.Allow))
        } finally { k.home.release() }
        // Once it is fed again, the same press goes.
        k.advance(1_000); k.caughtUp()
        assertEquals(PressResult.Sent, k.app.widget.press(p.key, row.sessionId, row.askId!!, Press.Allow))
    }
}
