package nebrio.app

import nebrio.home.PhoneNotification
import nebrio.home.Press
import nebrio.manage.testing.Bed
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AskId
import nebrio.model.common.SessionId
import nebrio.talk.OutsideAnswers
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** An ask to work on the computer itself instead of in an isolated session (PROTOCOL.md §10.5, §11.3; TS-126). */
class OutsideAskTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun bed(sample: String) = Bed(edit = { everything()(it) }).closing().also { b ->
        b.until("live") { b.app.connections.view(b.key)!!.value.live }
        b.live.event(b.fx(sample)); b.until("asked") { b.ask != null }
    }
    private val Bed.ask: Ask.Outside? get() = app.connections.view(key)!!.value.picture?.sessions?.get(choirbook)?.asks?.filterIsInstance<Ask.Outside>()?.firstOrNull()
    private val Bed.part get() = app.session(key, choirbook).asks
    private fun Bed.answers() = requestsOf("ask.answer")

    @Test fun `TS-126 a notification refuses it or opens the app, and nothing outside the app allows it`() {
        val b = bed("session_changed~outside-docker"); val ask = b.ask!!
        // The session had other asks before this one, and their notifications may come first.
        fun told() = b.posted.lastOrNull { it.kind == PhoneNotification.Kind.Ask && it.sessionId == choirbook && "Docker" in it.text }
        b.until("told") { told() != null }
        val n = told()!!
        assertEquals(listOf<Press>(Press.Refuse), n.buttons.map { it.press }); assertTrue(n.openButton != null && n.reply == null, n.toString())
        for (via in AnsweredVia.entries.filter { it != AnsweredVia.App }) {
            assertTrue(!OutsideAnswers.may(ask, AskReply.AllowOnce, via), "allowed by $via"); assertTrue(OutsideAnswers.may(ask, AskReply.Refuse(null), via), "not refused by $via")
        }
    }

    @Test fun `TS-126 in the app it is allowed once, only after the owner's own hand`() {
        val b = bed("session_changed~outside-docker"); val id = b.ask!!.id
        b.until("shown") { b.app.session(b.key, choirbook).picture.value.asks.cards.any { it.id == id } }
        b.part.allowOnce(id); b.until("the owner") { b.app.owner.question.value != null }; assertTrue("lending test database" in b.app.owner.question.value!!.says)
        b.app.owner.yes(byEnter = true); b.app.owner.no(); never("without the owner") { b.answers().isNotEmpty() }
        b.until("free again") { b.app.owner.question.value == null }
        b.part.allowOnce(id); b.until("asked again") { b.app.owner.question.value != null }; b.app.owner.yes(); b.until("sent") { b.answers().size == 1 }
        assertEquals("allow_once", b.answers().single().o("reply").s("kind")); assertEquals("app", b.answers().single().s("via"))
    }

    @Test fun `TS-126 what stands in its place while the owner is asked isn't allowed by that yes`() {
        val b = bed("session_changed~outside-docker"); val id: AskId = b.ask!!.id
        b.until("shown") { b.app.session(b.key, choirbook).picture.value.asks.cards.any { it.id == id } }
        b.part.allowOnce(id); b.until("the owner") { b.app.owner.question.value != null }
        b.live.event(b.fx("session_changed~outside-more-work")); b.until("another ask") { b.ask?.id != id }
        b.app.owner.yes(); never("the other") { b.answers().isNotEmpty() }
    }

    @Test fun `TS-126 one that isn't shown whole can't be allowed`() {
        val b = bed("session_changed~outside-only-its-beginning"); val id = b.ask!!.id; assertTrue(!b.ask!!.whole)
        b.until("shown") { b.app.session(b.key, choirbook).picture.value.asks.cards.any { it.id == id } }
        b.part.allowOnce(id); never("allowed") { b.answers().isNotEmpty() || b.app.owner.question.value != null }
    }
}
