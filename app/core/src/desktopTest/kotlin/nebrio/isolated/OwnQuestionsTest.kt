package nebrio.isolated

import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.SealedImage
import nebrio.model.wire.JsonObject
import nebrio.talk.StartSheet
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The agent's own questions before the first isolated session, the answers taken back, trust, and the two images. */
class OwnQuestionsTest : Base() {
    private val welcome = "9a8e50cac37a8b5345de0753b404abe502179f27af391426f9b11e06d6c2e4f4"
    private val unasked = "c6e9711c2f9c2e737455bde11cb22506cdb9fda8dccd30d531c9b31e702df343"
    private val choirbook = "/home/priya/code/choirbook"
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live } }
    /** [done]: how many of the two are answered. */
    private fun open(done: Int = 0): (JsonObject) -> Unit = { s -> val q = (s.a("isolatedAnswers").items[0] as JsonObject).a("questions").items; for (i in done until q.size) (q[i] as JsonObject).members.remove("answered") }
    private fun Bed.sheet(agent: AgentKind = AgentKind.ClaudeCode): OwnQuestionsSheet = app.ownQuestions(key, agent).closing()
    private val OwnQuestionsSheet.card: OwnQuestionCard? get() = picture.value.card
    private fun Bed.gives() = requestsOf("isolated_answers.give")
    private fun Bed.answered(name: String = "isolated_answers_changed", edit: (JsonObject) -> Unit = {}) = live.event(fx(name, edit))

    @Test fun `answers the server says nothing of are neither shown nor said to be none`() {
        val b = bed(edit = { it["isolatedAnswers"] = null }); val p = b.page().picture.value
        assertNull(b.app.connections.view(b.key)!!.value.picture!!.isolatedAnswers); assertTrue(p.agents.isEmpty()); assertFalse(Regex("\\b(none|nothing|no)\\b", RegexOption.IGNORE_CASE).containsMatchIn(p.toString()), p.toString())
        assertNull(b.sheet().card)
    }

    // ---- giving

    @Test fun `TS-103 both are asked one after another, whole, with no look chosen beforehand, and only a yes answers`() {
        val b = bed(edit = open()); b.answer("isolated_answers.give") { b.ok("isolated_answers.give.answer") }; val sc = b.sheet(); val c = sc.card!!
        assertEquals(OwnQuestion.Welcome, c.question); assertEquals("1 of 2", c.place); assertTrue(c.words.startsWith("Welcome to Claude Code\n") && c.words.endsWith("only use it with code you trust.")); assertTrue(c.words in c.spoken)
        assertTrue(c.choices.size == 3 && c.choices.none { it.chosen }); assertEquals(WordsOwnQuestions.pickLook, c.give.why); sc.yes(c); never("nothing picked") { b.gives().isNotEmpty() }
        sc.choose("no-such-look"); assertTrue(sc.card!!.choices.none { it.chosen }); sc.choose("light"); b.until("picked") { sc.card!!.give.can }
        b.w.clock.advanceBy(60_000); never("by waiting") { b.gives().isNotEmpty() }; sc.notNow(); b.until("closed, and nothing picked any more") { sc.picture.value.closed && sc.card!!.choices.none { it.chosen } }; never("by closing") { b.gives().isNotEmpty() }
        b.until("connected") { b.app.connections.view(b.key)!!.value.live }; sc.choose("light"); b.until("again") { sc.card!!.give.can }; sc.yes(sc.card!!); b.until("sent") { b.gives().size == 1 }
        b.gives().single().let { assertEquals(listOf("claude_code", "welcome", welcome, "light"), listOf(it.s("agent"), it.s("question"), it.s("digest"), it.s("choice"))) }
        // The server says that it is answered, and the second one comes: no look in it, and the owner is asked.
        b.answered { e -> open(1)(jobj("isolatedAnswers" to e.a("answers"))) }; b.until("asked whether it works unasked") { sc.card?.question == OwnQuestion.WorksUnasked }; assertEquals("2 of 2", sc.card!!.place); assertEquals(WordsOwnQuestions.worksUnasked, sc.card!!.yes)
        sc.yes(sc.card!!); b.until("the owner's check") { b.app.owner.question.value != null }; assertTrue("accept all responsibility" in b.app.owner.question.value!!.says); never("before it") { b.gives().size > 1 }
        b.app.owner.yes(byEnter = true); never("by Enter") { b.gives().size > 1 }; b.app.owner.no(); b.until("over") { b.app.owner.question.value == null }; never("a no") { b.gives().size > 1 }
        b.until("can again") { sc.card!!.give.can }; sc.yes(sc.card!!); b.until("asked again") { b.app.owner.question.value != null }; b.app.owner.yes(); b.until("sent") { b.gives().size == 2 }
        assertEquals("works_unasked", b.gives()[1].s("question")); assertEquals(unasked, b.gives()[1].s("digest")); assertNull(b.gives()[1].members["choice"])
        b.answered(); b.until("all") { sc.card == null && sc.picture.value.done == WordsOwnQuestions.allAnswered }
    }

    @Test fun `TS-104 words changed under the finger, during the owner's check or on the way are never answered by the old yes`() {
        val b = bed(edit = open()); val sc = b.sheet(); sc.choose("dark"); b.until("picked") { sc.card!!.give.can }; val old = sc.card!!
        b.answered("isolated_answers_changed~nothing-answered") { e -> val q = (e.a("answers").items[0] as JsonObject).a("questions").items[0] as JsonObject; q["words"] = jstr("Welcome. One word more."); q["digest"] = jstr("ab".repeat(32)) }
        b.until("other words") { sc.card!!.digest != old.digest }; assertTrue(sc.card!!.choices.none { it.chosen }, "a look picked under other words"); sc.yes(old); never("the old yes") { b.gives().isNotEmpty() }
        b.until("said") { (sc.card!!.press as? Press.Refused)?.says == WordsOwnQuestions.changed }
        // While the owner's check is open.
        val c = bed(edit = open(1)); val s2 = c.sheet(); s2.yes(s2.card!!); c.until("check") { c.app.owner.question.value != null }
        c.answered("isolated_answers_changed~other-words"); c.until("other words") { s2.card!!.digest != unasked }; c.app.owner.yes(); never("a yes to words nobody read") { c.gives().isNotEmpty() }; c.until("said") { (s2.card!!.press as? Press.Refused)?.says == WordsOwnQuestions.changed }
        // The server knows of the new words before the app does.
        val d = bed(edit = open()); d.refuse("isolated_answers.give") { d.refused("isolated_answers.give.answer~other-words") }; val s3 = d.sheet(); s3.choose("dark"); d.until("picked") { s3.card!!.give.can }; s3.yes(s3.card!!)
        d.until("stale") { (s3.card!!.press as? Press.Refused)?.says == WordsOwnQuestions.changed }; never("again by itself") { d.gives().size > 1 }
    }

    @Test fun `TS-103 what only a newer server knows can't be answered here, and a broken connection answers nothing by itself later`() {
        val b = bed(edit = open()); b.answered("isolated_answers_changed~nothing-answered") { e -> ((e.a("answers").items[0] as JsonObject).a("questions").items[0] as JsonObject)["question"] = jstr("favourite_colour") }
        val sc = b.sheet(); b.until("unknown") { sc.card?.question == OwnQuestion.Unknown }; assertEquals(WordsOwnQuestions.newer, sc.card!!.cant); sc.choose("dark"); sc.yes(sc.card!!); never("sent") { b.gives().isNotEmpty() }
        val c = bed(edit = open()); c.s.holdBack { it.s("type") == "isolated_answers.give" }; val s2 = c.sheet(); s2.choose("dark"); c.until("picked") { s2.card!!.give.can }; s2.yes(s2.card!!); c.until("sent") { c.gives().size == 1 }; s2.yes(s2.card!!)
        c.w.clock.advanceBy(120_000); c.until("not known") { s2.card!!.press is Press.NotKnown }; never("sent by itself") { c.gives().size > 1 }
        val d = bed(edit = open()); val s3 = d.sheet(); s3.choose("dark"); d.until("picked") { s3.card!!.give.can }; val drawn = s3.card!!; d.g.refuse(); d.live.drop(); d.until("away") { !s3.card!!.give.can }; s3.yes(drawn); never("kept for later") { d.gives().isNotEmpty() }
        d.g.reopen(); d.w.until("back", 300_000, 1_000) { d.app.connections.view(d.key)!!.value.live }; s3.choose("dark"); d.until("can again") { s3.card?.give?.can == true }; never("sent once back") { d.gives().isNotEmpty() }
    }

    // ---- the page of answers

    private fun Bed.page(): OwnAnswersScreen = app.ownAnswers(key).closing().also { s -> until("page") { s.picture.value.note == null } }

    @Test fun `each answer says by whom and when, and is taken back by itself, a folder and all folders too`() {
        val b = bed(); val sc = b.page(); val a = { sc.picture.value.agents.single() }; assertEquals("Claude Code", a().name); assertEquals(listOf("Dark mode", "Yes"), a().answers.map { it.answer }); assertTrue(a().answers.all { it.who!!.startsWith("On Priya's phone, ") })
        assertEquals(listOf("/home/priya/code/choirbook", "/home/priya/code/spokes"), a().folders.map { it.folder }); assertTrue(a().folders[1].who.startsWith("On Priya's desktop, ")); assertFalse(a().answer.can)
        b.answer("isolated_answers.take_back") { b.ok("isolated_answers.take_back.answer") }; val sent = { b.requestsOf("isolated_answers.take_back").map { it.o("what").text() } }
        sc.askAnew(AgentKind.ClaudeCode, OwnQuestion.WorksUnasked); b.until("one") { sent().size == 1 }; sc.askAgainFor(AgentKind.ClaudeCode, "/home/priya/code/spokes"); b.until("two") { sent().size == 2 }; sc.askAgainForAll(AgentKind.ClaudeCode); b.until("three") { sent().size == 3 }
        assertEquals(listOf("""{"kind":"question","question":"works_unasked"}""", """{"kind":"folder","folder":"/home/priya/code/spokes"}""", """{"kind":"all_folders"}"""), sent())
        sc.askAgainFor(AgentKind.ClaudeCode, "/home/priya"); sc.askAnew(AgentKind.Codex, OwnQuestion.Welcome); never("not there") { sent().size > 3 }
        b.until("said") { (a().answers[1].press as? Press.Done)?.says == WordsOwnQuestions.takenBack }
        b.answered("isolated_answers_changed~nothing-answered"); b.until("open again") { a().answer.can && a().answers.all { it.answer == WordsOwnQuestions.notAnswered && !it.askAnew.can } }
    }

    @Test fun `an agent or question only a newer server knows stands in the list without a button, one to be answered in the terminal with a word on that`() {
        val b = bed(); val sc = b.page(); b.answered("isolated_answers_changed~unknown-words"); b.until("unknown") { sc.picture.value.agents.singleOrNull()?.answers?.singleOrNull()?.question == OwnQuestion.Unknown }
        assertFalse(sc.picture.value.agents.single().answers.single().askAnew.can); sc.askAnew(sc.picture.value.agents.single().agent, OwnQuestion.Unknown); never("sent") { b.requestsOf("isolated_answers.take_back").isNotEmpty() }
        // Of an agent it can't name, not even what it knows.
        b.answered { e -> (e.a("answers").items[0] as JsonObject)["agent"] = jstr("gemini") }; b.until("known questions, unknown agent") { sc.picture.value.agents.singleOrNull()?.answers?.size == 2 }
        sc.picture.value.agents.single().let { a -> assertTrue(a.answers.none { it.askAnew.can } && a.folders.size == 2 && a.folders.none { it.askAnew.can } && !a.allFolders.can); sc.askAgainForAll(a.agent); sc.askAgainFor(a.agent, a.folders[0].folder) }; never("sent for nobody") { b.requestsOf("isolated_answers.take_back").isNotEmpty() }
        b.answered("isolated_answers_changed~asks-in-its-terminal"); b.until("in its terminal") { sc.picture.value.agents.any { it.none == WordsOwnQuestions.asksItself } }
    }

    // ---- the form of a start

    private val Bed.sh: StartSheet get() = app.talk.sheet
    private val Bed.f: IsolatedForm get() = sh.picture.value!!.isolated!!
    private fun Bed.form(folder: String = choirbook): StartSheet {
        app.talk.sheet.begin(key, folder, "Sort the photos", emptyList()); until("open") { sh.picture.value?.sealedOffer?.can == true }; sh.sealed(true); until("the form") { sh.picture.value?.isolated != null }; return sh
    }
    private fun Bed.starts() = requestsOf("session.start")

    @Test fun `TS-103 nothing isolated starts before both are answered, the form says why, and a start that isn't isolated goes on`() {
        val b = bed(edit = open()); val sh = b.form(); b.until("blocked") { sh.picture.value!!.ownQuestions != null }; val n = sh.picture.value!!.ownQuestions!!; assertEquals(AgentKind.ClaudeCode, n.agent); assertEquals(WordsOwnQuestions.answerFirst, n.says); assertEquals(WordsOwnQuestions.answerThem, n.label)
        assertFalse(sh.picture.value!!.start.can); sh.start(); never("started") { b.starts().isNotEmpty() }
        b.answered { e -> open(1)(jobj("isolatedAnswers" to e.a("answers"))) }; never("one of two is enough") { sh.picture.value!!.start.can }
        b.answered(); b.until("both") { sh.picture.value!!.start.can && sh.picture.value!!.ownQuestions == null }
        b.answered("isolated_answers_changed~nothing-answered"); b.until("again") { !sh.picture.value!!.start.can }; sh.sealed(false); b.until("not isolated") { sh.picture.value!!.start.can && sh.picture.value!!.ownQuestions == null }
    }

    @Test fun `TS-105 trust in the form says for what it holds, and is sent only after a yes`() {
        val b = bed(); b.refuse("session.start") { r -> if (r.members["trust"] == null) b.refused("session.start.answer~isolated-needs-trust") else null }; val sh = b.form(); b.until("can") { sh.picture.value!!.start.can }; sh.start(); b.until("asked") { sh.picture.value!!.trust != null }
        val t = sh.picture.value!!.trust!!; assertEquals(WordsIsolated.trustOnlyIsolated, t.note); assertTrue(t.words.startsWith("Trust this folder?\n/home/priya/code/new-clone\n")); assertEquals("/home/priya/code/new-clone", t.folder); never("by itself") { b.starts().size > 1 }
    }

    @Test fun `TS-113 the two images can be chosen, only the small one is said, and an unmade image can't be`() {
        val b = bed(); val sh = b.form(); assertEquals(listOf(SealedImage.WithTools to true, SealedImage.Small to false), b.f.images.map { it.image to it.chosen }); assertTrue(b.f.images.all { it.offer.can })
        sh.isolatedImage(SealedImage.Small); b.until("small") { b.f.images[1].chosen }; assertNotNull(b.f.unusual); sh.start(); b.until("sent") { b.starts().size == 1 }; assertEquals("small", b.starts().single().s("image") ?: b.starts().single().o("sealed").s("image"))
        val c = bed(); c.form().isolatedImage(SealedImage.WithTools); c.until("can") { c.sh.picture.value!!.start.can }; c.sh.start(); c.until("sent") { c.starts().size == 1 }; assertFalse("\"image\"" in c.starts().single().text())
        val d = bed(); d.live.event("sealed_status_changed~one-image-building"); d.form(); d.until("being made") { !d.f.images[1].offer.can }; assertNotNull(d.f.images[1].offer.why); d.sh.isolatedImage(SealedImage.Small); assertFalse(d.f.images[1].chosen)
    }

    @Test fun `TS-113 a preset keeps its image, and one with the tools says nothing new`() {
        val b = bed(); b.answer("isolated_choices.change") { b.ok("isolated_choices.change.answer") }; val sc = b.app.isolatedSettings(b.key).closing(); b.until("here") { sc.picture.value.presets != null }
        for ((n, i) in listOf(SealedImage.Small, SealedImage.WithTools).withIndex()) {
            sc.newPreset(choirbook); b.until("editing") { sc.picture.value.editing != null }; sc.name("P$n"); sc.image(i); b.until("can") { sc.picture.value.editing!!.let { e -> e.save.can && e.form.images.single { it.chosen }.image == i } }; sc.save()
            b.until("sent") { b.requestsOf("isolated_choices.change").size == n + 1 }; assertEquals(if (n == 0) "small" else null, b.requestsOf("isolated_choices.change").last().o("change").o("what").s("image")); b.until("closed") { sc.picture.value.editing == null }
        }
    }
}
