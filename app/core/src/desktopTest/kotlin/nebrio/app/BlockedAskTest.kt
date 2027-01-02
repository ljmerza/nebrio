package nebrio.app

import nebrio.manage.testing.Bed
import nebrio.model.asks.TerminalMenu.AllowBlocked.Choice
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.talk.AskPart
import nebrio.talk.StuckPicture
import nebrio.talk.Press
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** Allowing what the agent program blocked, and the program's own question in an isolated session (T-1.5, T-8.1). */
class BlockedAskTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun bed(vararg without: String, fixture: String = "session_changed~allow-blocked", edit: (JsonObject) -> Unit = {}): Bed = Bed(edit = everything(*without)).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live }
        // The alerts have taken in the first picture (its question is posted): what changes before that is how it was on connecting, and isn't told.
        b.until("taken in") { b.showing.any { it.kind == nebrio.home.PhoneNotification.Kind.Ask } }; b.live.event(b.fx(fixture) { edit(it.o("session")) }) }
    private val Bed.part: AskPart get() = app.session(key, choirbook).asks
    private val Bed.card: StuckPicture? get() = app.session(key, choirbook).picture.value.asks.blocked
    private fun Bed.sent() = requestsOf("menu.choose")

    @Test fun `T-8·1 TS-25 the three choices go to exactly the prompt shown, by its showing and digest`() {
        val b = bed(); b.until("shown") { b.card != null }; val c = b.card!!; assertTrue(c.what.isNotBlank()); assertTrue(c.choices.none { it.choice == Choice.Unknown }); assertTrue(c.choices.all { it.offer.can })
        val menu = b.fx("session_changed~allow-blocked").o("session").o("menu"); val release = b.s.holdBack { it.s("type") == "menu.choose" }
        repeat(3) { b.part.allowBlocked(Choice.ThisSession) }; b.until("sent") { b.sent().size == 1 }; release.let(); val r = b.sent().single(); assertEquals(menu.s("showingId"), r.s("showingId")); assertEquals(menu.s("digest"), r.o("press").s("digest")); assertEquals("this_session", r.o("press").s("choice")); assertEquals("allow", r.o("press").s("kind"))
    }

    @Test fun `TS-25 another block in its place answers nothing and says so, and a press goes with what stands there now`() {
        val b = bed(); b.until("shown") { b.card != null }; b.refuse("menu.choose") { b.refused("menu.choose.answer~blocked-changed") }; b.part.allowBlocked(Choice.ThisSession); b.until("said") { b.card!!.press is Press.Failed }; assertEquals(1, b.sent().size)
        b.live.event(b.fx("session_changed~allow-blocked-cleaned") { it.o("session").o("menu")["showingId"] = jstr("show-91") }); b.until("the other") { "rm -r build" in b.card!!.what }; assertTrue(b.card!!.cleaned && "U+202E" in b.card!!.what); assertEquals(Press.Idle, b.card!!.press); never("by itself") { b.sent().size > 1 }
        b.part.allowBlocked(Choice.Always); never("not offered there") { b.sent().size > 1 || b.app.owner.question.value != null }
    }

    @Test fun `TS-26 from now on is given only after the owner, and what is replaced meanwhile isn't allowed`() {
        val b = bed(); b.until("shown") { b.card != null }; val always = b.card!!.choices.single { it.choice == Choice.Always }; assertTrue(always.asksOwner)
        b.part.allowBlocked(Choice.Always); b.until("the owner") { b.app.owner.question.value != null }; assertTrue(b.card!!.what in b.app.owner.question.value!!.says); b.app.owner.yes(byEnter = true); b.app.owner.no(); never("without") { b.sent().isNotEmpty() }
        b.part.allowBlocked(Choice.Always); b.until("again") { b.app.owner.question.value != null }; b.live.event(b.fx("session_changed~allow-blocked-cleaned")); b.until("another now") { "rm -r build" in b.card!!.what }; b.app.owner.yes(); never("the other") { b.sent().isNotEmpty() }
        b.live.event(b.fx("session_changed~allow-blocked")); b.until("back") { b.card!!.choices.any { it.choice == Choice.Always } }; b.part.allowBlocked(Choice.Always); b.until("third") { b.app.owner.question.value != null }; b.app.owner.yes(); b.until("sent") { b.sent().size == 1 }; assertEquals("always", b.sent().single().o("press").s("choice"))
    }

    @Test fun `TS-26 no notification offers more than to open it`() {
        val b = bed(); fun mine() = b.posted.filter { it.sessionId == choirbook }
        b.until("told") { mine().any { it.openButton != null } }; val n = mine().last { it.openButton != null }
        assertEquals(nebrio.home.PhoneNotification.Kind.YoursNow, n.kind); assertTrue(n.buttons.isEmpty() && n.reply == null, n.toString())
        assertTrue(mine().filter { it.kind != nebrio.home.PhoneNotification.Kind.Ask }.all { it.buttons.isEmpty() }, mine().toString())
    }

    @Test fun `an unknown reason is said as not known, and a server without the feature is sent nothing`() {
        val b = bed(fixture = "session_changed~allow-blocked-unknown-words"); b.until("shown") { b.card != null }; assertTrue(b.card!!.by.isNotBlank() && "_" !in b.card!!.by)
        val old = bed("after_turn_prompts"); old.until("shown") { old.card != null }; old.part.allowBlocked(Choice.ThisSession); never("sent") { old.sent().isNotEmpty() }
    }

    @Test fun `T-1·5 the program's own question says what is pressed when nobody answers, and when`() {
        val b = bed(fixture = "session_changed~another-server-own-question"); val id = SessionId(b.fx("session_changed~another-server-own-question").o("session").s("id")!!)
        // On the list first: a screen opened before it asks where the session is, and the made-up server says it moved to another.
        b.until("listed") { id in b.app.connections.view(b.key)!!.value.picture!!.sessions }; val sc = b.app.session(b.key, id)
        b.live.event(b.fx("session_changed~another-server-own-question") { it.o("session").o("menu").o("answersItself")["at"] = jnum(b.w.clock.now() + 120_000) })
        b.until("shown") { sc.picture.value.asks.menu?.answersItself?.contains("in 2 min") == true }; val m = sc.picture.value.asks.menu!!; assertNotNull(m.safe); assertTrue(m.options[m.safe!!].label.text in m.answersItself!!); val was = m.answersItself
        b.w.clock.advanceBy(20_000); b.until("counted down") { sc.picture.value.asks.menu?.answersItself.let { it != null && it != was && "in 1 min 40 s" in it } }
    }
}
