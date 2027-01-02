package nebrio.talk

import nebrio.model.common.MessageId
import nebrio.model.common.SessionId
import nebrio.testing.FakeServer
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.n
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoxTest : TalkBase() {
    private fun T.photo(n: Int): LocalFileRef { w.localFiles.put("ph-$n", ByteArray(2_000) { it.toByte() }); return LocalFileRef("ph-$n", "photo$n.jpg", "image/jpeg", LocalFileRef.Kind.Photo) }

    @Test fun `sending writes the message and empties the box, it shows on its way until in the chat`() {
        val t = T()
        val sc = t.screen(Spokes)
        sc.box.type("also update the changelog")
        t.eventually("send offered") { sc.picture.value.box.send.can }
        sc.box.send()
        t.eventually("sent") { t.got("message.send").size == 1 }
        t.eventually("box empty") { sc.picture.value.box.text.isEmpty() }
        assertEquals("also update the changelog", t.got("message.send").single().s("text"))
    }

    @Test fun `a message in the chat before the answer to its sending is shown there alone`() {
        val t = T()
        val held = t.s.holdBack { it.s("type") == "message.send" }
        val sc = t.screen(Choirbook); t.eventually("chat shown") { sc.picture.value.chat.rows.isNotEmpty() }
        sc.box.type("are you there"); t.eventually("send offered") { sc.picture.value.box.send.can }; sc.box.send()
        t.eventually("on its way") { sc.picture.value.box.mine.size == 1 && held.count == 1 }
        val id = sc.picture.value.box.mine.single().messageId
        t.event("chat_update") { e -> e.o("conversation")["helperId"] = null; e["epoch"] = jstr("ep-5"); e["revision"] = nebrio.testing.jnum(2)
            e["upserts"] = jarr(jobj("kind" to jstr("person"), "id" to jstr("e-own"), "order" to nebrio.testing.jnum(40_000), "text" to jstr("are you there"), "attachments" to jarr(), "messageId" to jstr(id.value), "from" to jstr("phone"), "at" to nebrio.testing.jnum(1_797_238_800_000))); e["removed"] = jarr(); e["appends"] = jarr() }
        t.eventually("in the chat") { sc.picture.value.chat.rows.any { it.id == "e-own" } }
        t.eventually("there alone") { sc.picture.value.box.mine.isEmpty() && sc.picture.value.chat.rows.filterIsInstance<ChatRow.Person>().count { it.text == "are you there" } == 1 }
        held.let()
        t.eventually("answered") { t.w.server(t.key).outbox.messages.value.isEmpty() }
    }

    @Test fun `V-11 written while away - waits, goes once when back, after the ones written before`() {
        val t = T()
        val sc = t.screen(Spokes)
        t.disconnect()
        listOf("first", "second", "also update the changelog").forEach { sc.box.type(it); sc.box.send(); t.eventually("box emptied") { sc.picture.value.box.text.isEmpty() } }
        try { t.eventually("waiting rows", 5) { sc.picture.value.chat.rows.filterIsInstance<ChatRow.Person>().count { it.pending != null } == 3 } }
        catch (e: AssertionError) { throw AssertionError("rows=" + sc.picture.value.chat.rows.filterIsInstance<ChatRow.Person>() + " outbox=" + t.w.server(t.key).outbox.messages.value) }
        assertTrue(sc.picture.value.chat.rows.filterIsInstance<ChatRow.Person>().filter { it.pending != null }.all { it.pending == "Sent once the computer is connected. After 12 hours you are asked first" })
        assertTrue(t.got("message.send").isEmpty())
        t.reconnect()
        t.w.until("sent", 600_000) { t.got("message.send").map { it.s("text") }.distinct().size == 3 }
        assertEquals(listOf("first", "second", "also update the changelog"), t.got("message.send").map { it.s("text") }.distinct())
        assertEquals(3, t.s.done.count { it.s("type") == "message.send" })
    }

    @Test fun `V-16 a message written while an ask is open is kept and shown as kept`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("queue shown") { sc.picture.value.box.queue.isNotEmpty() }
        val q = sc.picture.value.box.queue.single()
        assertEquals("m-q-1", q.messageId.value)
        assertTrue(q.where, q.where.startsWith("Queued until its question is answered"))
    }

    @Test fun `V-17 VS-7 opening a kept message to reword it holds it on the computer until finished`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.eventually("queue") { sc.picture.value.box.queue.firstOrNull()?.change?.can == true }
        sc.box.changeQueued(MessageId("m-q-1"))
        t.eventually("held") { sc.picture.value.box.editing != null }
        assertEquals(1, t.got("queue.hold").size)
        t.later(20 * 60_000L)
        assertTrue(t.got("queue.release").isEmpty())
        sc.box.editQueued("use the staging database, please")
        sc.box.saveQueued()
        t.eventually("changed and released") { t.got("queue.change").size == 1 && t.got("queue.release").size == 1 }
        assertEquals("use the staging database, please", t.got("queue.change").single().s("text"))
    }

    @Test fun `V-18 VS-22 words left in the terminal - nothing typed, the words shown, the person chooses`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "message.send" && r.members["terminalWords"] == null) FakeServer.Policy.Refuse(Fixtures.obj("message.send.answer~terminal-words").o("refused")) else FakeServer.Policy.Answer }
        val sc = t.screen(Spokes)
        sc.box.type("run the slow tests"); sc.box.send()
        t.eventually("terminal words shown") { sc.picture.value.box.mine.any { it.says.contains("check why the cover") } }
        val line = sc.picture.value.box.mine.single()
        assertEquals(listOf(OutboxAction.OpenTerminal, OutboxAction.Withdraw, OutboxAction.Replace), line.actions)
        never("sent again by itself", 800) { t.got("message.send").size > 1 }
        sc.box.replaceTerminalWords(line.messageId)
        t.eventually("sent with the digest") { t.got("message.send").any { (it.members["terminalWords"] as? nebrio.model.wire.JsonObject)?.s("digest") == "d".repeat(64) } }
    }

    @Test fun `V-33 an older server can't change queued messages - the choice isn't there, nothing errors`() {
        val t = T(edit = { snap -> snap.features().items.removeIf { (it as nebrio.model.wire.JsonString).value == "edit_queued" } })
        val sc = t.screen(Choirbook)
        t.eventually("queue") { sc.picture.value.box.queue.isNotEmpty() }
        val q = sc.picture.value.box.queue.single()
        assertFalse(q.change.can)
        assertEquals(Words.queueEditNotOnServer(), q.change.why)
        sc.box.changeQueued(q.messageId)
        never("asked") { t.got("queue.hold").isNotEmpty() }
    }

    @Test fun `V-33 not known whether the agent's queue can be changed means it can't`() {
        val t = T()
        val sc = t.screen(Ferry)
        t.eventually("queue") { sc.picture.value.box.queue.isNotEmpty() }
        assertFalse(sc.picture.value.box.queue.single().change.can)
    }

    @Test fun `V-39 VS-27 four photos, the last still uploading at send - the message goes once with all four`() {
        val t = T()
        val sc = t.screen(Spokes)
        (1..4).forEach { sc.box.attach(t.photo(it)); t.eventually("attached $it") { sc.picture.value.box.attachments.size == it } }
        sc.box.type("these four")
        sc.box.send()
        t.eventually("sent once with four") { t.got("message.send").isNotEmpty() && t.s.done.count { it.s("type") == "message.send" } == 1 }
        val sent = t.s.done.single { it.s("type") == "message.send" }
        assertEquals(4, sent.a("attachments").items.size)
        assertEquals(4, t.s.uploads.size)
    }

    @Test fun `V-40 the computer cleared the file away while the message waited - only the words go, and the person learns it`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "message.send") Fixtures.obj("message.send.answer~missing-file").o("ok").also { it["sessionId"] = r.members["sessionId"] } else t.s.defaultOk(r) }
        val sc = t.screen(Spokes)
        sc.box.attach(t.photo(1)); t.eventually("attached") { sc.picture.value.box.attachments.size == 1 }
        sc.box.type("look at this"); sc.box.send()
        t.eventually("sent") { t.got("message.send").isNotEmpty() }
        t.eventually("told") { t.w.server(t.key).outbox.results.value.values.any { it.missing.isNotEmpty() } }
    }

    @Test fun `C-27 a share into a session's box waits there - nothing is sent or uploaded`() {
        val t = T()
        t.talk.shareInto(t.key, SessionId(Spokes), listOf(t.photo(1)))
        val sc = t.screen(Spokes)
        t.eventually("in the box") { sc.picture.value.box.attachments.size == 1 }
        assertTrue(sc.picture.value.box.attachments.single().waitsForSend)
        never("anything sent") { t.got("message.send").isNotEmpty() || t.s.uploads.isNotEmpty() }
    }

    @Test fun `VS-26 returned words come back to the box, not lost`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.event("message_returned")
        t.eventually("returned shown") { sc.picture.value.box.returned.isNotEmpty() }
        val r = sc.picture.value.box.returned.single()
        assertEquals("use the large-print layout instead", r.text)
        sc.box.putBack(r.messageId)
        t.eventually("in the box") { sc.picture.value.box.text == "use the large-print layout instead" && sc.picture.value.box.returned.isEmpty() }
    }

    @Test fun `VS-26 removing a queued message puts its words in the box`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "queue.remove") jobj("text" to jstr("use the large-print layout instead"), "attachments" to jarr()) else t.s.defaultOk(r) }
        val sc = t.screen(Choirbook)
        t.eventually("queue") { sc.picture.value.box.queue.firstOrNull()?.remove?.can == true }
        sc.box.removeQueued(MessageId("m-q-1"))
        t.eventually("words back") { sc.picture.value.box.text == "use the large-print layout instead" }
    }

    @Test fun `VS-26 one that may have arrived says to look first, and can be sent again or taken back`() {
        val t = T()
        val sc = t.screen(Choirbook)
        t.change(Choirbook) { x -> x["queue"] = Fixtures.obj("session_changed~may-have-arrived").o("session")!!["queue"]!! }
        t.eventually("in the queue") { sc.picture.value.box.queue.singleOrNull()?.where?.startsWith("Check the chat first: the agent may have this.") == true }
        val q = sc.picture.value.box.queue.single()
        assertTrue(q.change.can && q.remove.can)
        sc.box.changeQueued(q.messageId); t.eventually("open") { sc.picture.value.box.editing != null }
        sc.box.saveQueued()
        t.eventually("sent again with the same words") { t.got("queue.change").singleOrNull()?.s("text") == "and prune the old pear tree" }
    }

    /** The session's queue as the server has it now: like the sample's one message, with these ids and words. */
    private fun T.queue(id: String, messages: List<Pair<String, String>>) = change(id) { x ->
        val like = s.snapshot("dev").session(Choirbook).a("queue").items.first() as nebrio.model.wire.JsonObject
        x["queue"] = nebrio.model.wire.JsonArray(ArrayList(messages.map { (m, text) -> like.copyDeep().also { it["messageId"] = jstr(m); it["text"] = jstr(text) } }))
    }

    @Test fun `one's own message taken back is not a lost one, and its files come back with its words`() {
        val t = T()
        // Sent, kept by the server, seen in its queue; then taken back: the queue changes before the answer comes.
        t.s.answerOk = { r -> when (r.s("type")) {
            "message.send" -> jobj("delivered" to jstr("kept"), "sessionId" to jstr(Choirbook), "missing" to jarr())
            "queue.remove" -> { t.queue(Choirbook, emptyList()); jobj("text" to jstr("with a list"), "attachments" to jarr(jobj("kind" to jstr("upload"), "uploadId" to jstr("up-9"), "name" to jstr("list.txt"), "size" to nebrio.testing.jnum(9), "picture" to jbool(false)))) }
            else -> t.s.defaultOk(r) } }
        val sc = t.screen(Choirbook)
        sc.box.type("with a list"); t.eventually("send offered") { sc.picture.value.box.send.can }; sc.box.send()
        t.eventually("kept") { sc.picture.value.box.mine.size == 1 }
        val id = sc.picture.value.box.mine.single().messageId
        t.queue(Choirbook, listOf(id.value to "with a list"))
        t.eventually("in the queue") { sc.picture.value.box.queue.any { it.messageId == id } }
        sc.box.removeQueued(id)
        t.eventually("words and files back") { sc.picture.value.box.text == "with a list" && sc.picture.value.box.attachments.map { it.name } == listOf("list.txt") }
        t.eventually("no more on its way") { sc.picture.value.box.mine.isEmpty() }
        never("said to be lost") { sc.picture.value.box.returned.isNotEmpty() }
    }

    @Test fun `the slash list - kept first, Codex offers none, terminal-only commands can't be sent`() {
        val t = T()
        val sc = t.screen(Choirbook)
        sc.box.type("/")
        t.eventually("list") { sc.picture.value.box.commands?.commands?.isNotEmpty() == true }
        val names = sc.picture.value.box.commands!!.commands.map { it.name }
        sc.box.keepCommand(names.last(), true)
        t.eventually("kept first") { sc.picture.value.box.commands!!.commands.first().name == names.last() }
        val term = sc.picture.value.box.commands!!.commands.firstOrNull { it.terminalOnly }
        // Chosen from the list.
        if (term != null) { sc.box.useCommand(term.name); sc.box.send(); t.eventually("refused") { sc.picture.value.box.sendPress is Press.Failed } }
        t.s.answerOk = { r -> if (r.s("type") == "commands.list") Fixtures.obj("commands.list.answer~codex").o("ok") else t.s.defaultOk(r) }
        val ferry = t.screen(Ferry)
        ferry.box.type("/")
        t.eventually("codex none") { ferry.picture.value.box.commands?.says == Words.noCommandsHere() }
    }

    @Test fun `a command that signs out everywhere asks first`() {
        val t = T()
        t.s.answerOk = { r -> if (r.s("type") == "commands.list") jobj("supported" to jbool(true), "commands" to jarr(jobj("name" to jstr("logout"), "wordsExpected" to jbool(false), "from" to jstr("builtin"), "terminalOnly" to jbool(false), "sweeping" to jbool(true), "signsOutAll" to jbool(true)))) else t.s.defaultOk(r) }
        val sc = t.screen(Spokes)
        sc.box.type("/")
        t.eventually("list") { sc.picture.value.box.commands?.commands?.isNotEmpty() == true }
        sc.box.type("/logout"); sc.box.send()
        t.eventually("asked") { sc.picture.value.box.sweeping != null }
        never("sent") { t.got("message.send").isNotEmpty() }
        sc.box.send()
        t.eventually("sent after yes") { t.got("message.send").size == 1 }
    }

    @Test fun `side questions - one at a time, answer shown`() {
        val t = T()
        val sc = t.screen(Spokes)
        sc.box.askAside("why does it round half to even?")
        t.eventually("asked") { t.got("session.side_question").size == 1 }
        sc.box.askAside("another")
        t.eventually("the second question has to wait") { sc.picture.value.box.side.offer == Offer.no(Words.sideOneAtATime()) }
        never("a second asked") { t.got("session.side_question").size > 1 }
        val qid = t.got("session.side_question").single().s("questionId")!!
        t.event("side_answer") { e -> e["questionId"] = jstr(qid) }
        t.eventually("answered") { sc.picture.value.box.side.state == Words.sideState(nebrio.model.sessions.SideQuestion.State.Answered) }
        assertNotNull(sc.picture.value.box.side.answer)
    }

    @Test fun `CS-62 attaching while not connected is refused with words, a message is kept to wait`() {
        val t = T()
        val sc = t.screen(Spokes)
        t.disconnect()
        sc.box.attach(t.photo(1))
        t.eventually("refused") { sc.picture.value.box.attachPress is Press.Failed }
        sc.box.type("hello")
        t.eventually("waits") { sc.picture.value.box.waitsForComputer != null }
        assertTrue(t.s.uploads.isEmpty())
    }

    @Test fun `saved prompts - at most sixty, used in the box`() {
        val t = T()
        val sc = t.screen(Spokes)
        repeat(nebrio.model.common.Limits.SAVED_PROMPTS + 1) { n -> sc.box.type("prompt $n"); sc.box.savePrompt("p$n") }
        assertEquals(nebrio.model.common.Limits.SAVED_PROMPTS, t.talk.store.prompts.value.size)
        assertTrue(t.notes.said.contains(Words.promptsFull()))
        sc.box.type("")
        sc.box.usePrompt(t.talk.store.prompts.value.first { it.title == "p0" }.id)
        t.eventually("used") { sc.picture.value.box.text == "prompt 0" }
    }

    @Test fun `a side question closed while it is on its way - its refusal doesn't land on the next one`() {
        val t = T()
        val sc = t.screen(Spokes)
        // The first question's answer is held while the person closes it and asks another.
        var first = true
        val held = t.s.holdBack { r -> r.s("type") == "session.side_question" && first.also { first = false } }
        sc.box.askAside("why does it round half to even?")
        t.eventually("asked") { held.count == 1 }
        sc.box.closeAside()
        sc.box.askAside("another")
        t.eventually("the second asked") { t.got("session.side_question").size == 2 }
        t.eventually("the second shown") { sc.picture.value.box.side.question == "another" }
        held.let(FakeServer.Policy.Refuse(jobj("cause" to jstr("server_broke"), "says" to jstr("x"), "retry" to jstr("now"))))
        never("the first's refusal on the second") {
            sc.picture.value.box.side.question != "another" || sc.picture.value.box.side.state == Words.sideState(nebrio.model.sessions.SideQuestion.State.Failed) ||
                sc.picture.value.box.side.press is Press.Failed
        }
    }

    @Test fun `many files at once - the message's limit holds, and it is said`() {
        val t = T()
        val sc = t.screen(Spokes)
        (1..BoxPart.MaxAttachments + 2).map { t.photo(it) }.forEach(sc.box::attach)
        t.eventually("as many as go") { sc.picture.value.box.attachments.size == BoxPart.MaxAttachments }
        t.eventually("said") { sc.picture.value.box.attachPress == Press.Failed(Words.tooManyFiles(BoxPart.MaxAttachments)) }
        never("one more") { sc.picture.value.box.attachments.size > BoxPart.MaxAttachments }
        t.eventually("no upload of the others is left") { t.w.server(t.key).outbox.uploads.value.size == BoxPart.MaxAttachments }
    }

    @Test fun `trying a file again while the computer is away keeps it in the box, and it goes in its place once back`() {
        val t = T()
        t.s.uploadRefusals.add(413 to Fixtures.obj("http.refusal~too-large"))
        val sc = t.screen(Spokes)
        sc.box.attach(t.photo(1))
        t.eventually("failed") { sc.picture.value.box.attachments.singleOrNull()?.failed == true }
        sc.box.attach(t.photo(2)); t.eventually("another behind it") { sc.picture.value.box.attachments.size == 2 }
        val key = sc.picture.value.box.attachments.first().key
        t.disconnect()
        sc.box.retryAttachment(key)
        t.eventually("said why not") { sc.picture.value.box.attachPress is Press.Failed }
        assertEquals(listOf("photo1.jpg", "photo2.jpg"), sc.picture.value.box.attachments.map { it.name })
        t.reconnect()
        sc.box.retryAttachment(key)
        t.eventually("in") { sc.picture.value.box.attachments.none { it.failed } }
        assertEquals(listOf("photo1.jpg", "photo2.jpg"), sc.picture.value.box.attachments.map { it.name })
    }

    @Test fun `shared files, one of them gone - the message stays, each file once, and it goes without that one`() {
        val t = T()
        t.talk.shareInto(t.key, SessionId(Spokes), listOf(t.photo(1), LocalFileRef("gone", "gone.jpg", "image/jpeg", LocalFileRef.Kind.Photo), t.photo(3)), "look at these")
        val sc = t.screen(Spokes)
        t.eventually("in the box") { sc.picture.value.box.attachments.size == 3 }
        sc.box.send()
        t.eventually("said which") { (sc.picture.value.box.sendPress as? Press.Failed)?.says == Words.fileUnreadable("gone.jpg") }
        t.eventually("back in the box") { sc.picture.value.box.text == "look at these" }
        assertEquals(listOf("gone.jpg", "photo1.jpg", "photo3.jpg"), sc.picture.value.box.attachments.map { it.name }.sorted())
        assertTrue(t.got("message.send").isEmpty())
        sc.box.removeAttachment(sc.picture.value.box.attachments.single { it.name == "gone.jpg" }.key)
        sc.box.send()
        t.eventually("sent") { t.got("message.send").isNotEmpty() }
        assertEquals(2, t.got("message.send").first().a("attachments").items.size)
    }

    @Test fun `VS-26 a message taken back brings its files with its words`() {
        val t = T()
        val sc = t.screen(Spokes)
        sc.box.attach(t.photo(1)); t.eventually("attached") { sc.picture.value.box.attachments.size == 1 }
        sc.box.attachServerFile("/home/priya/code/spokes/notes.md")
        t.disconnect()
        sc.box.type("with both"); sc.box.send()
        t.eventually("waits") { sc.picture.value.box.mine.size == 1 && sc.picture.value.box.attachments.isEmpty() }
        sc.box.recall(sc.picture.value.box.mine.single().messageId)
        t.eventually("back") { sc.picture.value.box.text == "with both" }
        assertEquals(listOf("photo1.jpg", "notes.md"), sc.picture.value.box.attachments.map { it.name })
        assertFalse("the file is still there to go", sc.picture.value.box.attachments.any { it.failed })
        t.reconnect()
        sc.box.send()
        t.eventually("sent with both") { t.got("message.send").singleOrNull()?.a("attachments")?.items?.size == 2 }
    }

    @Test fun `set for a quarter to three in the night without one - it goes when the clocks have jumped, as the picker had said`() {
        // The phone's zone is London: on 28 March 2027 one o'clock is two o'clock.
        val zone = java.time.ZoneId.of("Europe/London")
        fun at(day: Int, hour: Int) = java.time.LocalDate.of(2027, 3, day).atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
        val t = T(nebrio.testing.World(clock = nebrio.platform.VirtualClock(at(27, 12))))
        val sc = t.screen(Spokes)
        sc.box.type("in the night"); sc.box.openLater(); sc.box.pickLater(1, 1, 30)
        t.eventually("offered") { sc.picture.value.box.laterPick?.send?.can == true }
        assertEquals(Words.laterChosen(1, java.time.LocalDate.of(2027, 3, 28), 2, 0), sc.picture.value.box.laterPick!!.chosen)
        sc.box.sendLater()
        t.eventually("sent") { t.got("message.send").isNotEmpty() }
        assertEquals(at(28, 2), t.got("message.send").first().o("later").n("at"))
    }

    @Test fun `a new session begun from a message whose session has gone takes its files along, those on the computer and those sent up`() {
        val t = T(); val sc = t.screen(Choirbook); t.eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
        sc.box.type("and this page"); sc.box.attach(t.photo(1)); t.eventually("up") { sc.picture.value.box.attachments.singleOrNull()?.state == Words.uploaded() }
        sc.box.attachServerFile("/home/priya/code/choirbook/docs/notes.md")
        t.s.policy = { r -> if (r.s("type") == "message.send") FakeServer.Policy.Refuse(FakeServer.cause("gone")) else FakeServer.Policy.Answer }
        sc.box.send(); t.eventually("gone") { sc.picture.value.box.mine.any { OutboxAction.StartNew in it.actions } }
        sc.box.startNewWith(sc.picture.value.box.mine.first { OutboxAction.StartNew in it.actions }.messageId)
        val sh = t.talk.sheet; t.eventually("the sheet") { sh.picture.value?.start?.can == true }
        assertEquals("and this page", sh.picture.value!!.text); assertEquals(2, sh.picture.value!!.keptFiles.size)
        sh.start(); t.eventually("started") { t.got("session.start").size == 1 }
        assertEquals(listOf("upload", "server_file"), t.got("session.start").single().o("firstMessage").a("attachments").items.map { (it as nebrio.model.wire.JsonObject).s("kind") })
    }
}
