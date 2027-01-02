package nebrio.talk

import nebrio.manage.testing.Bed
import nebrio.model.asks.AnswerKind
import nebrio.model.common.AskId
import nebrio.model.common.SessionId
import nebrio.model.device.HoldSend
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.wire.JsonObject
import nebrio.platform.Microphone
import nebrio.speaking.WordsSpeaking
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What an ask shows and offers, and the boxes that go with one: one's own words, a word with a no, a side question (DESIGN.md §10.6, PROTOCOL.md §6.4, §11.3). */
class AskWordsTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val turned = SessionId("c41e77a0-turned")
    private val questions = AskId("ask-turned-1")

    private fun bed(does: HoldSend = HoldSend.SPEAK, edit: (JsonObject) -> Unit = {}): Bed {
        val b = Bed(edit = { s -> everything()(s); (s.members["speech"] as? JsonObject)?.let { it["languages"] = jarr() }; edit(s) }).closing()
        b.p.microphone.state.value = Microphone.State.Granted
        b.app.home.store.update { it.copy(speech = SpeechPrefs(SpeechChoice.SessionServer, does)) }
        b.until("live") { b.app.connections.view(b.key)!!.value.live }
        return b
    }
    private fun Bed.at(id: SessionId) = app.session(key, id)
    private fun Bed.cards(id: SessionId = choirbook) = at(id).picture.value.asks.cards
    private fun Bed.card(ask: String, id: SessionId = choirbook): AskPicture { until("shown") { cards(id).any { it.id.value == ask } }; return cards(id).first { it.id.value == ask } }
    /** A screen opened before its session is on the list asks where it is, and the made-up server's answer leads it elsewhere. */
    private fun Bed.listed(id: SessionId) = until("on the list") { id in app.connections.view(key)!!.value.picture!!.sessions }
    private fun Bed.replies() = requestsOf("ask.answer").map { it.o("reply") }

    @Test fun `TS-126 work on the computer itself - the app's own words first, the agent's marked as its claim, the task whole`() {
        val b = bed(); b.live.event(b.fx("session_changed~outside-docker")); val c = b.card("ask-out-2110")
        assertEquals("Everything else here is isolated; this wouldn't be. If you approve, it may do whatever the agent itself may, this one time.", c.means)
        assertTrue(c.why!!.startsWith("The agent gives as a reason that it needs Docker."), c.why!!)
        assertEquals("Start the lending test database in Docker and run the integration tests in tests/lending. Report which fail and why.", c.action!!.what)
        assertEquals(setOf(AnswerKind.AllowOnce, AnswerKind.Refuse), c.buttons.map { it.kind }.toSet()); assertEquals(null, c.atTerminal)
    }

    @Test fun `TS-126 of work that can't be shown whole only the no is offered, whatever the list of answers says`() {
        val b = bed(); b.live.event(b.fx("session_changed~outside-only-its-beginning") { e -> e.o("session").a("asks").items.forEach { (it as JsonObject)["answers"] = jarr(jstr("allow_once"), jstr("allow_always"), jstr("refuse")) } })
        val c = b.card("ask-out-2116"); assertEquals(listOf(AnswerKind.Refuse), c.buttons.map { it.kind }); assertTrue(c.atTerminal!!.startsWith("See it at the computer"))
    }

    @Test fun `a need only a newer server knows is shown in whatever words the server has for it`() {
        val b = bed(); b.live.event(b.fx("session_changed~unknown-outside-words")); val c = b.card("ask-out-2117")
        val short = b.app.connections.view(b.key)!!.value.picture!!.sessions[choirbook]!!.asks.first { it.id.value == "ask-out-2117" }.short.text
        assertTrue(c.why!!.startsWith(short), c.why!!)
    }

    @Test fun `VS-3 always is offered only beside a rule to show`() {
        val b = bed(); assertTrue(b.card("asked-7b").buttons.any { it.kind == AnswerKind.AllowAlways })
        val c = bed(edit = { s -> s.session("6b1f0e2a-choirbook").a("asks").items.forEach { (it as JsonObject).members["ruleOffers"]?.let { _ -> it["ruleOffers"] = jarr() } } })
        assertTrue(c.card("asked-7b").buttons.none { it.kind == AnswerKind.AllowAlways }); assertTrue(c.card("asked-7b").buttons.any { it.kind == AnswerKind.AllowOnce })
    }

    @Test fun `T-16·5 a word with a no is spoken into its own box, goes with the no once it is finished, and stands there until then`() {
        val b = bed(); b.card("asked-7b"); val p = b.at(choirbook).asks; val id = AskId("asked-7b")
        p.note(id).type("Not on"); p.note(id).hold(); val t = b.s.awaitSpeech(0); t.ready(); t.words(1, "this branch", "")
        b.until("beside the note") { b.card("asked-7b").note!!.speaking.shown == "Not on this branch" }
        p.refuseWithNote(id); never("sent while it is still said") { b.replies().isNotEmpty() }
        b.app.talk.speaking.stop(); t.done("this branch."); b.until("in the note") { b.card("asked-7b").note!!.text == "Not on this branch." && !p.note(id).listening }
        p.refuseWithNote(id); b.until("sent") { b.replies().size == 1 }
        assertEquals("refuse", b.replies().single().s("kind")); assertEquals("Not on this branch.", b.replies().single().s("note"))
    }

    @Test fun `T-16·5 an answer in one's own words is spoken too, and picking doesn't take away what is still being said`() {
        val b = bed(); b.live.event(b.fx("session_changed~in-place-asks-the-person")); b.listed(turned)
        val q = b.card("ask-turned-1", turned).questions.first { it.takesOwn }; val p = b.at(turned).asks
        p.own(questions, q.id).type("Both"); p.own(questions, q.id).hold(); val t = b.s.awaitSpeech(0); t.ready(); t.words(1, "of them", "")
        fun view() = b.card("ask-turned-1", turned).questions.first { it.id == q.id }
        b.until("shown") { view().speaking!!.shown == "Both of them" }
        if (!q.multiple) { p.pick(questions, q.id, 0); assertTrue(view().options.none { it.picked }) }
        p.sendAnswers(questions); never("sent") { b.replies().isNotEmpty() }
        b.app.talk.speaking.stop(); t.done("of them."); b.until("kept") { view().own == "Both of them." }
    }

    @Test fun `somebody speaks to an ask that is answered elsewhere - the listening ends`() {
        val b = bed(); b.card("asked-7b"); val note = b.at(choirbook).asks.note(AskId("asked-7b")); note.hold(); val t = b.s.awaitSpeech(0); t.ready(); b.until("listens") { note.listening }
        b.live.event(b.fx("session_changed~outside-docker")); b.until("over") { !note.listening && b.app.talk.speaking.holding() == null }
    }

    @Test fun `TS-122 where sending later is what holding does, a note says it can't wait and nothing goes`() {
        val b = bed(HoldSend.SEND_LATER); b.card("asked-7b"); val note = b.at(choirbook).asks.note(AskId("asked-7b")); note.type("No"); note.hold()
        b.until("said") { b.card("asked-7b").note!!.speaking.says == WordsSpeaking.notLater }; never("sent") { b.replies().isNotEmpty() }; assertEquals("No", note.read())
    }

    @Test fun `a side question keeps its words until the computer has taken it`() {
        val b = bed(); val box = b.at(choirbook).box; b.card("asked-7b")
        b.s.policy = { r -> if (r.s("type") == "session.side_question") FakeServer.Policy.Refuse(jobj("cause" to jstr("busy"), "says" to jstr("Later, please."), "retry" to jstr("now"))) else FakeServer.Policy.Answer }
        box.asideField.type("why half to even?"); box.askAside(); b.until("refused") { b.at(choirbook).picture.value.box.side.press is Press.Failed }
        b.until("back in its box") { b.at(choirbook).picture.value.box.side.field!!.text == "why half to even?" }
        b.s.policy = { FakeServer.Policy.Answer }; box.askAside(); b.until("asked") { b.requestsOf("session.side_question").size == 2 }; b.until("taken") { box.asideField.read() == "" }
    }
}
