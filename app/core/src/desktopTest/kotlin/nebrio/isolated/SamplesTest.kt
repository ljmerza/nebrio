package nebrio.isolated

import nebrio.manage.Press
import nebrio.manage.testing.Bed
import nebrio.model.chat.*
import nebrio.model.common.*
import nebrio.model.sealed.*
import nebrio.model.wire.*
import nebrio.sealing.WordsSealing
import nebrio.talk.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** What the contract's samples of these messages come to on the pages: each has words, and none says more than the server did. */
class SamplesTest : Base() {
    private val asker = SessionId("6b1f0e2a-choirbook")
    private fun bed(edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything()(it); edit(it) }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live } }
    private fun update(name: String): ServerEvent.ChatUpdate = (Interpreter.readEvent(Fixtures.text(name)) as Decoded.Ok).value as ServerEvent.ChatUpdate

    @Test fun `what waits for a place says how it stands, and why one couldn't start`() {
        for (n in listOf("", "~choice-gone", "~could-not-start", "~answer-in-app", "~lowered", "~unknown-words").filter { Fixtures.exists("sealed_line_changed$it") }) {
            val line = ((Interpreter.readEvent(Fixtures.text("sealed_line_changed$n")) as Decoded.Ok).value as SealedLineChanged).line
            assertTrue(WordsIsolated.places(line.running, SealedLimit.UpTo(3)).startsWith("${line.running} running"))
            for (w in line.waiting) when (val s = w.state) {
                is SealedWaiting.State.CouldNotStart -> { assertTrue(WordsIsolated.couldNotStart(s.why).startsWith("Not started"), "$n: ${s.why}"); assertTrue(s.says.isNotBlank(), n) }
                SealedWaiting.State.Waiting -> assertTrue(WordsIsolated.waits(w.place).let { "place" in it || "in line" in it })
                else -> {}
            }
        }
        assertEquals("Not started: whoever asked for it is gone", WordsIsolated.couldNotStart(SealedWaiting.State.CouldNotStart.Why.AskerGone))
    }

    @Test fun `what is needed is never called ready unless the server says so`() {
        val b = bed(); val s = b.app.manage.sealed(b.key).closing(); b.until("known") { s.picture.value.images.size == 2 }
        fun send(n: String, answer: Boolean = false) = b.live.event(jobj("type" to jstr("sealed_status_changed"), "status" to if (answer) b.ok(n) else b.fx(n).o("status")))
        send("sealed_status_changed~image-failed"); b.until("an older one and a failed one") { s.picture.value.images.count { !it.need.good } == 2 }
        send("sealed_status_changed~image-missing"); b.until("one is missing") { s.picture.value.images.count { it.need.good } == 1 }
        send("sealed_status_changed~sign-in-not-known"); b.until("not known isn't there") { !s.picture.value.canStart && s.picture.value.needs.any { it.title == WordsSealing.signInTitle && !it.good } }
        send("sealed.status.answer~unknown-states", answer = true); b.until("unknown isn't ready") { s.picture.value.images.isNotEmpty() && s.picture.value.images.none { it.need.good } && s.picture.value.needs.none { it.title == WordsSealing.signInTitle && it.good } }
        send("sealed.status.answer~outdated", answer = true); b.until("the recipe") { s.picture.value.images.any { i -> listOfNotNull(i.need.state, i.need.says).any { "Outdated: rebuild it" in it } } }
    }

    @Test fun `a start that is refused says it in the server's words, and marks the field it is about`() {
        for ((n, at) in mapOf("copies-too-large" to FormField.OnCopy, "home-network-name" to FormField.Places, "not-shut-for-this-agent" to FormField.Reach, "not-signed-in-inside" to null)) {
            val b = bed(); val sh = b.app.talk.sheet; sh.begin(b.key, "/home/priya/code/choirbook", "Sort the photos", emptyList()); b.until("open") { sh.picture.value?.sealedOffer?.can == true }; sh.sealed(true)
            val r = b.refused("session.start.answer~$n"); b.refuse("session.start") { r }; b.until("can") { sh.picture.value!!.start.can }; sh.start()
            b.until(n) { sh.picture.value?.failed != null }; assertTrue(r.s("says")!!.substringBefore('.') in sh.picture.value!!.failed!!, "$n: ${sh.picture.value!!.failed}")
            if (at != null) assertEquals(at, sh.picture.value!!.wrongAt, n); assertTrue(sh.picture.value!!.sealed, "never less isolated instead"); assertEquals("Sort the photos", sh.picture.value!!.text)
        }
    }

    @Test fun `a file set aside is put back only for a press, and while the session runs the server's words say why not`() {
        val at = SessionId("0a1b2c3d-cmd")
        for (n in listOf("", "~running")) {
            val b = bed(); b.live.event(b.fx("session_changed~sealed-set-aside")); b.until("known") { b.app.connections.view(b.key)!!.value.picture!!.sessions.containsKey(at) }; val sc = b.app.session(b.key, at); b.until("listed") { sc.picture.value.changes.setAside.isNotEmpty() }
            val r = b.fx("sealed.put_back.answer$n"); if (n.isEmpty()) b.answer("sealed.put_back") { r.o("ok") } else b.refuse("sealed.put_back") { r.o("refused") }
            never("by itself") { b.requestsOf("sealed.put_back").isNotEmpty() }; sc.changes.putBack("sa-1")
            b.until("answered") { sc.picture.value.changes.presses[ChangePart.Change.PutBack].let { it is nebrio.talk.Press.Done || it is nebrio.talk.Press.Failed } }
            for (q in b.requestsOf("sealed.put_back")) { assertEquals("sa-1", q.s("fileId")); assertEquals(at.value, q.s("sessionId")) }
            if (n.isEmpty()) assertTrue(sc.picture.value.changes.presses[ChangePart.Change.PutBack] is nebrio.talk.Press.Done)
            else assertEquals("The session is still running; put files back once it ends.", (sc.picture.value.changes.presses[ChangePart.Change.PutBack] as nebrio.talk.Press.Failed).says)
        }
    }

    @Test fun `TS-127 an outcome only a newer server knows is called what it is, and a chat out of the store reads like one just fetched`() {
        val odd = update("chat_update~unknown-turned-outcome").upserts.single() as ChatEntry.Helper
        assertEquals(TurnedOutcome.Unknown, odd.turnedInto!!.outcome); val t = AsHelper.entry(odd.turnedInto, false); assertFalse(t.done); assertFalse("finished" in t.state.orEmpty() || "failed" in t.state.orEmpty(), t.state.orEmpty())
        val entries = update("chat_update~turned-helpers").upserts + odd
        val key = ServerKey("srv"); val ref = ConversationRef(asker, null); val cache = ChatCache(nebrio.platform.InMemoryFileStore())
        cache.save(ChatCopy(key, ref, entries, true, ChatCursor("ep-5", 21, entries.maxOf { it.order }), true, ChatCopy.State.Ready), 1_000)
        fun shown(l: List<ChatEntry>) = l.map { AsHelper.entry((it as ChatEntry.Helper).turnedInto!!, false) }
        assertEquals(shown(entries), shown(cache.load(key, ref, 2_000)!!.entries))
    }
}
