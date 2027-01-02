package nebrio.talk

import nebrio.model.sessions.WhatNext
import nebrio.model.wire.MoveAgent
import nebrio.platform.*
import nebrio.platform.VirtualClock
import nebrio.manage.TroubleAction
import nebrio.manage.TroubleCard
import nebrio.model.accounts.Caution
import nebrio.model.common.AgentKind
import nebrio.model.common.EntryId
import nebrio.model.common.ProviderId
import nebrio.model.device.LastScreen
import nebrio.testing.n
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.World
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
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChangeTest : TalkBase() {
    /** The fixtures' own time, so their deadlines are still ahead. */
    private fun fixtureWorld() = World(clock = VirtualClock(1_797_238_800_000L))

    private fun T.refuseWith(type: String, fixture: String, untilConfirmed: Boolean = true) {
        s.policy = { r -> if (r.s("type") == type && (!untilConfirmed || (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()))
            FakeServer.Policy.Refuse(Fixtures.obj(fixture).o("refused")) else FakeServer.Policy.Answer }
    }

    @Test fun `V-19 VS-25 going back - told files keep their changes, the chat follows, the words are in the box`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("chat") { sc.picture.value.chat.rows.isNotEmpty() }
        sc.changes.goBackPreview(EntryId("ln-1"))
        t.eventually("preview") { sc.picture.value.changes.goBackPreview?.undoes != null }
        assertTrue(sc.picture.value.changes.goBackPreview!!.undoes!!.contains("Kept: all changes in files"))
        assertTrue(t.got("session.go_back").isEmpty())
        sc.changes.goBack()
        t.eventually("moved") { sc.sessionId.value.value == "f00dfeed-choirbook2" }
        t.eventually("words in the box") { sc.picture.value.box.text == "Please fix the page breaks and run the slow tests" }
        assertTrue(t.where.opened.contains(LastScreen.Screen.Session(t.key, nebrio.model.common.SessionId("f00dfeed-choirbook2"))))
    }

    @Test fun `VS-25 going back brings the message's files back too, not its words alone`() {
        val t = T(); val sc = t.screen(Choirbook); t.eventually("chat") { sc.picture.value.chat.rows.isNotEmpty() }
        t.s.answerOk = { r -> if (r.s("type") == "session.go_back") jobj("sessionId" to jstr("f00dfeed-choirbook2"), "text" to jstr("as in the list"), "bothRemain" to jbool(false),
            "attachments" to jarr(jobj("kind" to jstr("upload"), "uploadId" to jstr("up-9"), "name" to jstr("list.txt"), "size" to jnum(9), "picture" to jbool(false)))) else t.s.defaultOk(r) }
        sc.box.type("and then")
        sc.changes.goBackPreview(EntryId("ln-1")); t.eventually("preview") { sc.picture.value.changes.goBackPreview?.undoes != null }
        sc.changes.goBack()
        t.eventually("words before what stood there, and the file") { sc.sessionId.value.value == "f00dfeed-choirbook2" && sc.picture.value.box.let { it.text == "as in the list\nand then" && it.attachments.any { a -> a.toString().contains("list.txt") } } }
    }

    @Test fun `V-20 Send pressed as the screen follows to another conversation takes the box whole and sends it there once`() {
        val t = T(); val sc = t.screen(Spokes); t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        // Asked where the new conversation is, the computer says: there. (The sample says it moved on once more, and a screen that has followed that far sends there.)
        t.s.answerOk = { r -> if (r.s("type") == "session.lookup") Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = jstr(r.s("sessionId")!!) } else t.s.defaultOk(r) }
        sc.box.type("said in that moment")
        var press: Thread? = null
        sc.following = {
            sc.following = null; val me = Thread.currentThread()
            val th = Thread { sc.box.send() }.also { press = it; it.start() }
            t.eventually("pressed, or waits for the screen") { th.state == Thread.State.TERMINATED || java.lang.management.ManagementFactory.getThreadMXBean().getThreadInfo(th.id)?.lockOwnerId == me.id }
        }
        sc.followTo(nebrio.model.common.SessionId("f00dfeed-cleared")); press!!.join(10_000)
        t.eventually("sent") { t.got("message.send").size == 1 }
        t.got("message.send").single().let { assertEquals("said in that moment", it.s("text")); assertEquals("f00dfeed-cleared", it.s("sessionId")) }
        t.eventually("the box is empty") { sc.picture.value.box.text == "" }; assertEquals("it went a single time", 1, t.got("message.send").size)
    }

    @Test fun `V-20 cleared elsewhere - a message written after goes to the new conversation and the screen follows`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.lookup" && r.s("sessionId") == Spokes) jobj("kind" to jstr("moved"), "moved" to jobj("to" to jstr("f00dfeed-cleared"), "how" to jstr("cleared"), "old" to jstr("still_there"), "at" to jnum(t.w.clock.now())))
            // Asked about the new one, it says it is listed: the usual answer ("moved to choirbook2") led the screen on as Send was pressed.
            else if (r.s("type") == "session.lookup") Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = r.members["sessionId"] } else t.s.defaultOk(r) }
        // The screen runs on a dispatcher the test holds, so the one order that broke it is made every time.
        val d = nebrio.home.HomeDispatcher()
        val talk = Talk(t.setup.w.connections, nebrio.platform.Ticker(t.setup.w.clock, t.setup.w.scope), t.setup.w.files,
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + d), t.setup.w.parts.platform, t.where, t.notes, t.standing, t.marks, t.log)
        try {
            val sc = talk.session(t.key, nebrio.model.common.SessionId(Spokes))
            t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
            sc.box.type("draft for the new one")
            // The order that broke it (once in a full run, "expected the draft but was empty"): the screen redrew while it
            // followed, after the box's words had gone to the new conversation and before it was the new conversation.
            // Here a redraw comes at that very moment, and nothing else redraws until the test has looked.
            var redraw: Thread? = null
            sc.following = {
                sc.following = null
                d.hold()
                val me = Thread.currentThread()
                val th = Thread { sc.rebuild() }.also { redraw = it }
                th.start()
                // Every redraw already under way (the box's words moving start one) has drawn, and so has this one (the follow
                // itself runs on the held dispatcher: the one task left); or this one waits for the screen, which the follow holds.
                t.eventually("the redraws have run, or wait for the screen") {
                    (th.state == Thread.State.TERMINATED && d.running == 1) ||
                        java.lang.management.ManagementFactory.getThreadMXBean().getThreadInfo(th.id)?.lockOwnerId == me.id
                }
            }
            t.event("session_gone") { e -> e["sessionId"] = jstr(Spokes); e["why"] = jstr("moved")
                e["moved"] = jobj("to" to jstr("f00dfeed-cleared"), "how" to jstr("cleared"), "old" to jstr("still_there"), "at" to jnum(t.w.clock.now())) }
            t.eventually("followed") { sc.sessionId.value.value == "f00dfeed-cleared" }
            t.eventually("redrawn") { redraw != null }
            redraw!!.join(20_000)
            assertEquals("draft for the new one", sc.picture.value.box.text)
            d.release()
            sc.box.send()
            t.eventually("sent there") { t.got("message.send").any { it.s("sessionId") == "f00dfeed-cleared" } }
        } finally { d.release(); talk.close() }
    }

    @Test fun `a screen opened just as its conversation is cleared elsewhere follows it`() {
        // Found while looking for work that starts late: the screen listened to the connection's news from a coroutine
        // that began whenever a thread got to it. News isn't kept for those who come later, so a conversation moved in
        // between was never followed (the old one is still listed, so nothing else led there). Here the screen's
        // dispatcher is held from its opening until the news has come and gone. Asked where a session is, the server says
        // it is listed: only the news can lead the screen (its usual answer, "moved to choirbook2", would lead it elsewhere).
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.lookup") Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = r.members["sessionId"] } else t.s.defaultOk(r) }
        val d = nebrio.home.HomeDispatcher()
        val talk = Talk(t.setup.w.connections, nebrio.platform.Ticker(t.setup.w.clock, t.setup.w.scope), t.setup.w.files,
            kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + d), t.setup.w.parts.platform, t.where, t.notes, t.standing, t.marks, t.log)
        try {
            d.hold()
            val sc = talk.session(t.key, nebrio.model.common.SessionId(Spokes))
            t.event("session_gone") { e -> e["sessionId"] = jstr(Spokes); e["why"] = jstr("moved")
                e["moved"] = jobj("to" to jstr("f00dfeed-cleared"), "how" to jstr("cleared"), "old" to jstr("still_there"), "at" to jnum(t.w.clock.now())) }
            d.release()
            t.eventually("followed") { sc.sessionId.value.value == "f00dfeed-cleared" }
        } finally { d.release(); talk.close() }
    }

    @Test fun `clearing on the phone follows the new conversation`() {
        // The new conversation isn't in the picture yet, so the screen asks where it is (session.lookup). The made-up
        // server's usual answer ("moved to choirbook2") would lead the screen away, now and then before the test looked:
        // here the server answers as a real one would, that the cleared conversation is listed, and the test waits for
        // that question to have been answered before it looks (the order that broke it, made to happen every time).
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.lookup") Fixtures.obj("session.lookup.answer~listed").o("ok").also { it.o("session")["id"] = r.members["sessionId"] } else t.s.defaultOk(r) }
        val sc = t.screen(Spokes)
        t.eventually("shown") { sc.picture.value.changes.clear.can }
        sc.changes.clear()
        // Followed: the screen is the new conversation now, and its change part starts afresh (the press went with the old).
        t.eventually("answered") { sc.picture.value.changes.presses[ChangePart.Change.Clear] is Press.Done || sc.sessionId.value.value == "f00dfeed-cleared" }
        t.eventually("looked up") { t.s.done.any { it.s("type") == "session.lookup" && it.s("sessionId") == "f00dfeed-cleared" } }
        t.eventually("followed") { sc.sessionId.value.value == "f00dfeed-cleared" }
    }

    @Test fun `V-21 a new name asked for while an ask is open shows as coming`() {
        val t = T()
        val sc = t.screen(Tariffs)
        t.eventually("header") { sc.picture.value.header.pendingName != null }
        assertEquals(Words.nameComing("Winter tariffs 2"), sc.picture.value.header.pendingWords)
        sc.changes.rename("Winter tariffs 3")
        t.eventually("taken later") { sc.picture.value.changes.presses[ChangePart.Change.Rename] == Press.Done(Words.nameLater()) }
        sc.changes.rename("x".repeat(101))
        assertEquals(1, t.got("session.rename").size)
    }

    @Test fun `V-22 VS-8 picking up a session that skipped asking - sends no caution, so it asks first`() {
        val t = T(edit = { snap -> snap.session(Tariffs)["caution"] = jstr("skip_asking") })
        val sc = t.screen(Tariffs)
        t.eventually("pick up offered") { sc.picture.value.changes.pickUp.can }
        // The caution list marks never-asking with a warning that is always shown.
        assertNotNull(sc.picture.value.changes.cautions.single { it.caution == Caution.SkipAsking }.warning)
        sc.changes.pickUp()
        t.eventually("asked") { t.got("session.pick_up").size == 1 }
        assertNull(t.got("session.pick_up").single().members["caution"])
    }

    @Test fun `V-23 a double tap to pick up brings one session back`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "session.pick_up") FakeServer.Policy.Hold else FakeServer.Policy.Answer }
        val sc = t.screen(Tariffs)
        t.eventually("offered") { sc.picture.value.changes.pickUp.can }
        sc.changes.pickUp(); sc.changes.pickUp()
        never("a second request") { t.got("session.pick_up").size > 1 }
        assertEquals(Press.OnItsWay, sc.picture.value.changes.presses[ChangePart.Change.PickUp])
    }

    @Test fun `V-24 picking up when the folder is gone - refused in the server's words, the chat still reads`() {
        val t = T()
        t.refuseWith("session.pick_up", "session.pick_up.answer~folder-gone", untilConfirmed = false)
        val sc = t.screen(Tariffs)
        t.eventually("chat") { sc.picture.value.chat.rows.isNotEmpty() && sc.picture.value.changes.pickUp.can }
        sc.changes.pickUp()
        t.eventually("refused") { sc.picture.value.changes.presses[ChangePart.Change.PickUp] is Press.Failed }
        assertTrue((sc.picture.value.changes.presses[ChangePart.Change.PickUp] as Press.Failed).says.contains("is gone"))
        assertTrue(sc.picture.value.chat.rows.isNotEmpty())
    }

    @Test fun `A-34 AS-31 VS-1 a model switch that would reread - keeping sends nothing more`() {
        val t = T(world = fixtureWorld())
        t.refuseWith("session.set_model", "session.set_model.answer~reread")
        val sc = t.screen(Choirbook)
        t.eventually("offered") { sc.picture.value.changes.model.can }
        sc.changes.setModel("haiku")
        t.eventually("asked") { sc.picture.value.changes.confirmation != null }
        val c = sc.picture.value.changes.confirmation!!
        assertTrue(c.says.startsWith("Switch model?"))
        sc.changes.decline()
        never("sent again") { t.got("session.set_model").size > 1 }
        assertNull(sc.picture.value.changes.confirmation)
    }

    @Test fun `A-35 AS-29 accepting a confirmation sends the same change again with its id`() {
        val t = T(world = fixtureWorld())
        t.refuseWith("session.set_model", "session.set_model.answer~reread")
        val sc = t.screen(Choirbook)
        t.eventually("offered") { sc.picture.value.changes.model.can }
        sc.changes.setModel("haiku")
        t.eventually("asked") { sc.picture.value.changes.confirmation != null }
        sc.changes.confirm()
        t.eventually("sent again") { t.got("session.set_model").size == 2 }
        val again = t.got("session.set_model")[1]
        assertEquals("cf-rr-1", (again.members["confirmed"] as nebrio.model.wire.JsonArray).items.single().let { (it as nebrio.model.wire.JsonString).value })
        assertTrue(t.got("session.set_model")[0].s("requestId") != again.s("requestId"))
    }

    @Test fun `A-33 a paid model asks whether paying is all right, in the server's words`() {
        val t = T(world = fixtureWorld())
        t.refuseWith("session.set_model", "session.set_model.answer~paid")
        val sc = t.screen(Choirbook)
        t.eventually("offered") { sc.picture.value.changes.model.can }
        sc.changes.setModel("tarn-large")
        t.eventually("asked") { sc.picture.value.changes.confirmation != null }
        assertTrue(sc.picture.value.changes.confirmation!!.says.contains("basalt/large costs"))
        assertEquals(Words.confirmYes(nebrio.model.common.Confirmation.Kind.PaidModel), sc.picture.value.changes.confirmation!!.yes)
    }

    @Test fun `VS-1 what a restart, another caution and both moves would stop is asked in the server's words, and a no stops nothing`() {
        val t = T(world = fixtureWorld()); val sc = t.screen(Choirbook); t.eventually("chat") { sc.picture.value.changes.model.can }
        t.s.policy = { r -> "${r.s("type")}.answer~needs-confirmation".takeIf { n -> Fixtures.exists(n) && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty() }?.let { Fixtures.obj(it) }?.let { FakeServer.Policy.Refuse(it.o("refused")) } ?: FakeServer.Policy.Answer }
        val four = listOf<Pair<String, () -> Unit>>("session.restart" to { sc.changes.restart() }, "session.set_caution" to { sc.changes.setCaution(Caution.PlanFirst) }, "session.move_provider" to { sc.changes.moveProvider(ProviderId("pv-basalt")) },
            "session.move_agent" to { sc.changes.moveAgent(MoveAgent.Tell.Nothing, null, null) })
        for ((type, press) in four) {
            press(); t.eventually("$type asks") { sc.picture.value.changes.confirmation != null }
            val c = sc.picture.value.changes.confirmation!!
            assertEquals(Fixtures.obj("$type.answer~needs-confirmation").o("refused").o("confirmation").s("says") to "Interrupt", c.says to c.yes)
            sc.changes.decline(); t.eventually("put away") { sc.picture.value.changes.confirmation == null }; assertEquals(type, 1, t.got(type).size)
        }
    }

    @Test fun `VS-8 VS-1 never asking while work runs is asked twice, and the second yes goes with the first`() {
        val t = T(world = fixtureWorld()); val sc = t.screen(Choirbook); t.eventually("chat") { sc.picture.value.changes.model.can }
        fun given(r: nebrio.model.wire.JsonObject) = (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.orEmpty().map { (it as nebrio.model.wire.JsonString).value }
        fun ask(id: String, kind: String) = FakeServer.Policy.Refuse(Fixtures.obj("session.set_caution.answer~needs-confirmation").o("refused").also { it.o("confirmation").let { c -> c["id"] = jstr(id); c["kind"] = jstr(kind) } })
        t.s.policy = { r -> if (r.s("type") != "session.set_caution") FakeServer.Policy.Answer else given(r).let { if ("cf-never" !in it) ask("cf-never", "skip_asking_mode") else if ("cf-stop" !in it) ask("cf-stop", "interrupt_work") else FakeServer.Policy.Answer } }
        sc.changes.setCaution(Caution.SkipAsking)
        t.eventually("never ask?") { sc.picture.value.changes.confirmation?.yes == "Choose “Bypass permissions”" }; sc.changes.confirm()
        t.eventually("and stop?") { sc.picture.value.changes.confirmation?.yes == "Interrupt" }; sc.changes.confirm()
        t.eventually("changed") { sc.picture.value.changes.presses[ChangePart.Change.Caution] is Press.Done }
        assertEquals(listOf(listOf(), listOf("cf-never"), listOf("cf-never", "cf-stop")), t.got("session.set_caution").map(::given))
    }

    @Test fun `a file over the limit is told the limit as the contract counts it`() =
        assertEquals("“choir.mov” has 26 MB. Up to 25 MB go with a message.", Words.fileTooLarge("choir.mov", 26L * 1024 * 1024, nebrio.model.common.Limits.ATTACHMENT_BYTES))

    @Test fun `a confirmation that has run out isn't sent`() {
        // The fixture's confirmation runs out ten minutes after the fixtures' "now"; the clock starts an hour after it.
        val t = T(world = World(clock = VirtualClock(nebrio.testing.WorldStart + 3_600_000L)))
        t.refuseWith("session.set_model", "session.set_model.answer~paid")
        val sc = t.screen(Choirbook)
        t.eventually("offered") { sc.picture.value.changes.model.can }
        sc.changes.setModel("tarn-large")
        t.eventually("asked") { sc.picture.value.changes.confirmation != null }
        sc.changes.confirm()
        t.eventually("expired") { sc.picture.value.changes.presses[ChangePart.Change.Model] == Press.Failed(Words.confirmationExpired()) }
        assertEquals(1, t.got("session.set_model").size)
    }

    @Test fun `A-1 a stopped session says why in the words of the trouble card, and when it goes on`() {
        val t = T(world = fixtureWorld())
        t.standing.cards[t.key to AgentKind.ClaudeCode] = kotlinx.coroutines.flow.MutableStateFlow(TroubleCard("k", "Claude Code: next allowance 19:20", listOf("The usage limit for now is reached."), listOf(TroubleAction("Accounts", TroubleAction.Does.OpenAccounts))))
        val sc = t.screen(Reports)
        t.eventually("stop") { sc.picture.value.stop?.title == "Claude Code: next allowance 19:20" }
        val st = sc.picture.value.stop!!
        assertTrue(st.whatFollows!!, st.whatFollows!!.startsWith("Continues at 11:01 by itself."))
        // The card's own actions, done by the one place that acts on a trouble: pressed, the card's action goes to Standing.
        val accounts = st.actions.single { it.trouble?.does == TroubleAction.Does.OpenAccounts }
        assertEquals(StopAction.Does.Trouble, accounts.does)
        sc.changes.stopAction(accounts)
        t.eventually("handed to the accounts") { t.standing.acted.any { it.second.does == TroubleAction.Does.OpenAccounts } }
    }

    @Test fun `A-4 calling off going on, twice by mistake, stays off without an error`() {
        val t = T(world = fixtureWorld())
        val sc = t.screen(Reports)
        t.eventually("stop") { sc.picture.value.stop?.actions?.any { it.does == StopAction.Does.CallOff } == true }
        sc.changes.stopAction(sc.picture.value.stop!!.actions.first { it.does == StopAction.Does.CallOff })
        t.eventually("done") { sc.picture.value.changes.presses[ChangePart.Change.WhatNext] is Press.Done }
        sc.changes.stopAction(StopAction("again", StopAction.Does.CallOff, null))
        t.eventually("two") { t.got("session.go_on").size == 2 }
        t.eventually("no error") { sc.picture.value.changes.presses[ChangePart.Change.WhatNext] is Press.Done }
        assertEquals("leave_it", t.got("session.go_on").last().s("action"))
    }

    @Test fun `A-5 A-6 A-7 A-8 VS-22 AS-28 it won't go on by itself, says why, and offers a tap`() {
        val t = T(world = fixtureWorld())
        val now = t.w.clock.now()
        // Why is the server's to say; until when it can be started stands after that where it is the person's to start.
        fun next(sample: String) = Fixtures.obj("session_changed~stopped-$sample").o("session").o("stop").o("whatNext")
        val ready = listOf("words-typed", "slept-through", "going-round").map { n -> n to Words.ready(WhatNext.Ready(next(n).s("says")!!, 0), next(n).n("lapsesAt")!!, now) }
        val arranged = listOf("week-too-far", "switched-off").map { n -> n to next(n).s("says")!! }
        assertTrue(ready.all { (_, w) -> "Resume it by " in w })
        for ((sample, says) in ready + arranged) {
            t.event("session_changed~stopped-$sample")
            val sc = t.screen(Choirbook)
            t.eventually(sample) { sc.picture.value.stop?.whatFollows == says }
        }
    }

    @Test fun `a start planned on a computer that may sleep says so, one on another doesn't`() {
        for (sleeps in listOf(true, false)) {
            val t = T(world = fixtureWorld(), edit = { it.o("server").o("can")["maySleep"] = jbool(sleeps) })
            val sc = t.screen(Reports)
            t.eventually("planned") { sc.picture.value.stop?.whatFollows?.startsWith("Continues") == true }
            assertEquals(sleeps, "asleep" in sc.picture.value.stop!!.whatFollows!!)
        }
    }

    @Test fun `A-9 only one model is out - the stopped session offers another model and isn't scheduled`() {
        val t = T(world = fixtureWorld())
        t.event("session_changed~stopped-model")
        val sc = t.screen(Choirbook)
        t.eventually("stop") { sc.picture.value.stop != null }
        val st = sc.picture.value.stop!!
        assertEquals(Words.modelWallTitle("Opus 5.5"), st.title)
        assertEquals(StopAction.Does.OtherModel, st.actions.first().does)
        assertTrue(st.whatFollows!!.isNotBlank())
        sc.changes.stopAction(st.actions.first())
        t.eventually("models listed") { sc.picture.value.changes.models?.models?.isNotEmpty() == true }
        assertTrue(sc.picture.value.changes.models!!.defaultMeans!!.contains("Opus 5.5"))
    }

    @Test fun `A-13 AS-27 it's your turn - one tap sends it on, nothing starts by itself`() {
        val t = T(world = fixtureWorld())
        t.event("session_changed~stopped-mended")
        val sc = t.screen(Choirbook)
        t.eventually("stop") { sc.picture.value.stop != null }
        val go = sc.picture.value.stop!!.actions.first()
        assertEquals(StopAction.Does.Proceed, go.does)
        never("anything sent by itself") { t.got("session.go_on").isNotEmpty() }
        sc.changes.stopAction(go)
        t.eventually("go now") { t.got("session.go_on").singleOrNull()?.s("action") == "now" }
    }

    @Test fun `A-27 AS-25 the provider was removed - it says so and offers another, nothing moves by itself`() {
        val t = T(world = fixtureWorld())
        t.event("session_changed~stopped-provider-gone")
        val sc = t.screen(Choirbook)
        t.eventually("stop") { sc.picture.value.stop != null }
        assertEquals(Words.providerGoneTitle("Basalt relay"), sc.picture.value.stop!!.title)
        assertTrue(sc.picture.value.stop!!.actions.any { it.does == StopAction.Does.OtherProvider })
        never("moved") { t.got("session.move_provider").isNotEmpty() || t.got("session.go_on").isNotEmpty() }
        sc.changes.moveProvider(ProviderId("pv-basalt"))
        t.eventually("moved on request") { t.got("session.move_provider").size == 1 }
    }

    @Test fun `A-40 AS-32 just condensed - memory not known, not 0 percent`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.use") Fixtures.obj("session.use.answer~memory-not-known").o("ok") else t.s.defaultOk(r) }
        val sc = t.screen(Choirbook)
        t.eventually("use") { sc.picture.value.changes.use != null }
        val u = sc.picture.value.changes.use!!
        assertNull(u.percent)
        assertEquals(MemoryPicture.Level.Unknown, u.level)
        assertFalse(u.memory.contains("0%"))
    }

    @Test fun `A-41 AS-32 no known price - no cost shown, not $0`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.use") Fixtures.obj("session.use.answer~memory-not-known").o("ok") else t.s.defaultOk(r) }
        val sc = t.screen(Choirbook)
        t.eventually("use") { sc.picture.value.changes.use != null }
        assertEquals(Words.costMissing("no_price"), sc.picture.value.changes.use!!.cost)
        assertFalse(sc.picture.value.changes.use!!.cost!!.contains("$"))
    }

    @Test fun `what it has used - exact cost, calm below 75 percent, and on being opened again it is read again after a minute, not before`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("use") { sc.picture.value.changes.use != null }
        val u = sc.picture.value.changes.use!!
        assertEquals(MemoryPicture.Level.Fine, u.level)
        assertEquals("$3.41", u.cost)
        assertFalse(u.condense)
        t.w.clock.advanceBy(59_000); sc.changes.refreshUse()
        never("read again within the minute", 600) { t.got("session.use").size > 1 }
        t.w.clock.advanceBy(1_000); sc.changes.refreshUse()
        t.eventually("read again") { t.got("session.use").size == 2 }
    }

    @Test fun `V-32 VS-16 a sealed session's set-aside script is listed and put back only on request`() {
        val t = T(world = fixtureWorld())
        t.event("session_changed~sealed-set-aside")
        val sc = t.screen("0a1b2c3d-cmd")
        t.eventually("listed") { sc.picture.value.changes.setAside.isNotEmpty() }
        assertEquals("/home/priya/code/choirbook/.git/hooks/post-merge", sc.picture.value.changes.setAside.single().path)
        never("put back by itself") { t.got("sealed.put_back").isNotEmpty() }
        sc.changes.putBack("sa-1")
        t.eventually("asked") { t.got("sealed.put_back").size == 1 }
    }

    @Test fun `stopping - offered while working, the terminal's way when it can't be stopped from here`() {
        val t = T()
        val spokes = t.screen(Spokes)
        t.eventually("stop offered") { spokes.picture.value.work.stop.can }
        spokes.changes.stop()
        t.eventually("sent") { t.got("session.stop").size == 1 }
        val tariffs = t.screen(Tariffs)
        t.eventually("header") { tariffs.picture.value.header.name.text.isNotEmpty() }
        assertFalse(tariffs.picture.value.changes.stop.can)
    }

    @Test fun `CS-62 nothing is changed on a server that isn't connected`() {
        val t = T()
        val sc = t.screen(Spokes)
        t.eventually("offered") { sc.picture.value.changes.rename.can }
        t.disconnect()
        t.eventually("no longer on offer") { !sc.picture.value.changes.rename.can }
        sc.changes.rename("New")
        t.eventually("refused here") { sc.picture.value.changes.presses[ChangePart.Change.Rename] is Press.Failed }
        assertTrue(t.got("session.rename").isEmpty())
    }

    @Test fun `VS-24 taking off keeps the conversation and says it still runs in its terminal`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "session.take_off") jobj("stillRunsInTerminal" to jbool(true)) else t.s.defaultOk(r) }
        val sc = t.screen(Garden)
        t.eventually("offered") { sc.picture.value.changes.takeOff.can }
        sc.changes.takeOff()
        t.eventually("done") { sc.picture.value.changes.presses[ChangePart.Change.TakeOff] == Press.Done(Words.stillInTerminal()) }
    }

    /** What the server takes for each is `CAUTIONS` in `server/start/src/caution.ts`: read there, so that neither side can offer what the other turns down. */
    @Test fun `only what an agent has is offered of how freely it may act, and one that takes over begins by asking`() {
        val there = java.io.File("../../server/start/src/caution.ts").readText().substringAfter("CAUTIONS").substringAfter("= {").substringBefore("\n}")
        for ((agent, name) in listOf(AgentKind.ClaudeCode to "claude_code", AgentKind.Codex to "codex")) {
            val takes = Regex("$name: \\[(.*)]").find(there)!!.groupValues[1].split(", ").map { it.trim('"') }.toSet()
            val offered = Cautions.offered(agent, nebrio.model.accounts.Caution.Ask).map { it.caution }
            assertEquals(name, takes, offered.map { it.wire }.toSet()); assertEquals("least first", offered.sortedBy { it.ordinal }, offered)
            val after = Cautions.afterHandingOver(agent)
            assertTrue(after.all { it.caution in offered }); assertEquals(nebrio.model.accounts.Caution.Ask, after.single { it.current }.caution)
        }
    }

    @Test fun `handing over is asked by the server before anything is told, and only a yes tells it`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("offered") { sc.picture.value.changes.moveAgent.can }
        t.s.policy = { r -> if (r.s("type") == "session.move_agent" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()) FakeServer.Policy.Refuse(Fixtures.obj("session.move_agent.answer~hands-over").o("refused")) else FakeServer.Policy.Answer }
        sc.changes.openHandOver()
        t.eventually("open") { sc.picture.value.changes.handOver != null }
        sc.changes.moveAgent(MoveAgent.Tell.All, null, null)
        t.eventually("asked") { sc.picture.value.changes.confirmation != null }
        assertEquals(Fixtures.obj("session.move_agent.answer~hands-over").o("refused").o("confirmation").s("says"), sc.picture.value.changes.confirmation!!.says)
        assertEquals("Switch", sc.picture.value.changes.confirmation!!.yes)
        assertTrue(t.got("session.move_agent").single().let { "from" !in it.members && it.o("tell").s("what") == "all" })
        sc.changes.confirm()
        t.eventually("moved") { t.got("session.move_agent").size == 2 }
        assertTrue((t.got("session.move_agent").last().members["confirmed"] as nebrio.model.wire.JsonArray).items.isNotEmpty())
    }

    @Test fun `a preview cancelled while it is on its way doesn't come back`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("chat") { sc.picture.value.chat.rows.isNotEmpty() }
        t.eventually("offered") { sc.picture.value.changes.moveAgent.can }
        // Each preview's answer is held until the person has cancelled it.
        val back = t.s.holdBack { it.s("type") == "session.go_back.preview" }
        sc.changes.goBackPreview(EntryId("ln-1"))
        // Drawn too: cancelled before that, the drawing that was on its way looked like one that came back.
        t.eventually("asked, and shown") { back.count == 1 && sc.picture.value.changes.goBackPreview != null }
        sc.changes.cancelGoBack()
        t.eventually("gone") { sc.picture.value.changes.goBackPreview == null }
        back.let()
        never("going back shown again") { sc.picture.value.changes.goBackPreview != null }
        val move = t.s.holdBack { it.s("type") == "models.list" }
        sc.changes.openHandOver()
        t.eventually("asked, and shown") { move.count == 1 && sc.picture.value.changes.handOver != null }
        sc.changes.closeHandOver()
        t.eventually("gone") { sc.picture.value.changes.handOver == null }
        move.let()
        never("handing over shown again") { sc.picture.value.changes.handOver != null }
    }
}
