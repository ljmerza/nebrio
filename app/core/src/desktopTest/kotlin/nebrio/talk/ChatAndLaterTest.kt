package nebrio.talk

import nebrio.model.common.SessionId
import nebrio.model.sessions.Later
import nebrio.testing.FakeServer
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Modifier

/** Fetching a chat again, a time picked for later, what a command takes, attachments taken away. */
class ChatAndLaterTest : TalkBase() {

    // ---- 5. a chat that couldn't be held can be tried again

    @Test fun `a chat that couldn't be fetched offers to try again, is on its way while asked, and shows once answered`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "chat.follow") FakeServer.Policy.Refuse(FakeServer.cause("server_broke", retry = "no")) else FakeServer.Policy.Answer }
        val sc = t.screen(Choirbook)
        t.eventually("not held") { sc.picture.value.chat.state is ChatState.NotHeld }
        assertTrue(sc.picture.value.chat.tryAgain.can)
        // The order held: the second ask stays unanswered until the test lets it go.
        t.s.policy = { FakeServer.Policy.Answer }
        val held = t.s.holdBack { it.s("type") == "chat.follow" }
        val before = t.got("chat.follow").size
        sc.chat.tryAgain()
        t.eventually("asked again") { held.count == 1 }
        t.eventually("drawn") { sc.picture.value.chat.tryAgainPress == Press.OnItsWay } // The picture is drawn a step after the request goes
        assertEquals(Press.OnItsWay, sc.picture.value.chat.tryAgainPress)
        assertEquals(ChatState.Loading, sc.picture.value.chat.state)
        assertFalse(sc.picture.value.chat.tryAgain.can)
        held.let()
        t.eventually("shown") { sc.picture.value.chat.state == ChatState.Shown }
        assertEquals(Press.Idle, sc.picture.value.chat.tryAgainPress)
        assertFalse(sc.picture.value.chat.tryAgain.can)
        assertTrue(t.got("chat.follow").size > before)
    }

    @Test fun `trying again while the computer is away tries the computer at once, and the chat comes with it`() {
        val t = T()
        t.s.policy = { r -> if (r.s("type") == "chat.follow") FakeServer.Policy.Refuse(FakeServer.cause("server_broke", retry = "no")) else FakeServer.Policy.Answer }
        val sc = t.screen(Ferry)
        t.eventually("not held") { sc.picture.value.chat.state is ChatState.NotHeld }
        t.s.policy = { FakeServer.Policy.Answer }
        t.disconnect()
        assertTrue(sc.picture.value.chat.tryAgain.can)
        t.s.gates.forEach { it.reopen() }
        val lives = t.s.lives.size
        // No time passes on the app's clock: only the press makes it try the computer now.
        sc.chat.tryAgain()
        t.eventually("connected at once") { t.setup.view.live && t.s.lives.size > lives }
        t.eventually("shown") { sc.picture.value.chat.state == ChatState.Shown }
        assertEquals(Press.Idle, sc.picture.value.chat.tryAgainPress)
    }

    // ---- 6. a time for later on the computer's clock

    @Test fun `a time picked on the phone goes at that moment on the computer, whose clock is five minutes ahead`() {
        val ahead = 5 * 60_000L
        val t = T(serverAhead = ahead)
        t.eventually("offset known") { t.setup.view.picture?.clock?.millis == ahead }
        val sc = t.screen(Choirbook)
        val phoneMoment = t.w.clock.now() + 3_600_000L
        sc.box.type("tidy up the tests")
        sc.box.sendAt(phoneMoment)
        t.eventually("sent") { t.got("message.send").size == 1 }
        val later = t.got("message.send").single().o("later")
        assertEquals("at", later.s("kind"))
        assertEquals(phoneMoment + ahead, (later.members["at"] as nebrio.model.wire.JsonNumber).toLongExactOrNull())
        val m = t.w.server(t.key).outbox.messages.value.single()
        assertEquals(Later.AtTime(phoneMoment + ahead), m.later)
        // Shown back on the phone's clock: the moment picked.
        t.eventually("line") { sc.picture.value.box.mine.isNotEmpty() }
        assertEquals(Words.later(Later.AtTime(phoneMoment + ahead), { it - ahead }, t.w.clock.now()), sc.picture.value.box.mine.single().later)
    }

    // ---- 7. what a command takes, in one form

    @Test fun `what the slash list takes has one form, in angle brackets`() {
        val t = T()
        t.s.answerOk = { r ->
            if (r.s("type") == "commands.list") jobj("supported" to jbool(true), "commands" to jarr(
                cmd("review", "<pr number>"), cmd("explain", "file"), cmd("plan", "  <a goal>  "), cmd("tidy", null), cmd("fix", "<<issue>>")))
            else t.s.defaultOk(r)
        }
        val sc = t.screen(Spokes)
        sc.box.type("/")
        t.eventually("list") { sc.picture.value.box.commands?.commands?.size == 5 }
        val takes = sc.picture.value.box.commands!!.commands.associate { it.name to it.takes }
        assertEquals(mapOf("review" to "<pr number>", "explain" to "<file>", "plan" to "<a goal>", "tidy" to null, "fix" to "<issue>"), takes)
    }

    private fun cmd(name: String, takes: String?) = jobj("name" to jstr(name), "wordsExpected" to jbool(takes != null), "from" to jstr("own"),
        "terminalOnly" to jbool(false), "sweeping" to jbool(false), "signsOutAll" to jbool(false)).also { o -> if (takes != null) o.members["takes"] = jstr(takes) }

    // ---- 8. taking an attachment away by its key

    @Test fun `an attachment of any kind is taken away by its key alone`() {
        val t = T()
        val sc = t.screen(Spokes)
        t.w.localFiles.put("ph-1", ByteArray(2_000) { it.toByte() })
        t.w.localFiles.put("ph-2", ByteArray(2_000) { it.toByte() })
        sc.box.attach(LocalFileRef("ph-1", "photo1.jpg", "image/jpeg", LocalFileRef.Kind.Photo))
        t.eventually("uploaded") { sc.picture.value.box.attachments.size == 1 }
        t.talk.shareInto(t.key, SessionId(Spokes), listOf(LocalFileRef("ph-2", "photo2.jpg", "image/jpeg", LocalFileRef.Kind.Photo)))
        sc.box.attachServerFile("/home/priya/code/choirbook/notes.md")
        t.eventually("three") { sc.picture.value.box.attachments.size == 3 }
        for (line in sc.picture.value.box.attachments.toList()) {
            val left = sc.picture.value.box.attachments.size
            sc.box.removeAttachment(line.key)
            t.eventually("${line.name} taken away") { sc.picture.value.box.attachments.size == left - 1 && sc.picture.value.box.attachments.none { it.key == line.key } }
        }
        // A key that names nothing takes nothing away.
        sc.box.attachServerFile("/a/b.txt")
        t.eventually("one") { sc.picture.value.box.attachments.size == 1 }
        sc.box.removeAttachment("file:/somewhere/else.txt")
        sc.box.removeAttachment("local:none")
        sc.box.removeAttachment("no-such-upload")
        assertEquals(1, sc.picture.value.box.attachments.size)
    }

    // ---- 11. the frame's words

    @Test fun `a session's frame words are here, by plain names, and keep the rules for words`() {
        assertEquals("Jump to latest", WordsTalkFrame.goToNewest)
        assertEquals("Always allow", WordsTalkFrame.always)
        assertEquals("Always", WordsTalkFrame.alwaysKey)
        assertEquals("Deny and say why", WordsTalkFrame.refuseWithWord)
        TerminalPage.Keys.entries.forEach { assertTrue(WordsTalkFrame.keyLabel(it).isNotBlank()); assertTrue(WordsTalkFrame.keySpoken(it).isNotBlank()) }
        val words = ArrayList<String>()
        for (f in WordsTalkFrame::class.java.declaredFields) {
            if (!Modifier.isStatic(f.modifiers) || f.type != String::class.java) continue
            f.isAccessible = true
            (f.get(null) as? String)?.let { words += it }
        }
        TerminalPage.Keys.entries.forEach { words += WordsTalkFrame.keyLabel(it); words += WordsTalkFrame.keySpoken(it) }
        assertTrue(words.size > 60)
        val wire = Regex("""\b[a-z]+_[a-z_]+\b""")
        for (w in words) {
            assertFalse(w, w.contains("successful", ignoreCase = true))
            assertFalse(w, wire.containsMatchIn(w))
            assertFalse(w, listOf("you failed", "your fault", "invalid", "you must", "error").any { w.contains(it, ignoreCase = true) })
        }
    }
}
