package nebrio.together

import nebrio.talk.ChatRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ChatTest : Bed() {
    @Test fun `a turn with every kind of entry is drawn as it was`() {
        val h = host(before = { h ->
            h.project("shop", "a.txt" to "one\n")
            h.play("claude", play(
                turn("everything", obj("think" to "Hm."), say("I look around."),
                    obj("tool" to "Read", "input" to obj("file_path" to "${h.projects}/shop/a.txt"), "output" to "one"),
                    obj("tool" to "Bash", "input" to obj("command" to "ls", "description" to "Lists"), "output" to "a.txt"),
                    obj("tool" to "Bash", "input" to obj("command" to "false", "description" to "Fails"), "output" to "no good", "fails" to true),
                    obj("edit" to obj("path" to "${h.projects}/shop/a.txt", "before" to "one\n", "after" to "two\n")),
                    obj("helper" to obj("description" to "Details", "prompt" to "Look at it.", "type" to "general-purpose", "steps" to arr(say("It is small.")))),
                    say("| Shelf | Jars |\n|---|---|\n| Damson | 14 |\n\n**All done.**")),
                turn("fail", obj("fails" to obj("text" to "Too many are asking at once.", "error" to "overloaded_error", "status" to 529))),
                turn(null, say("Noted."))))
        })
        val p = phone()
        val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "Do everything.") { it.pickCaution(nebrio.model.accounts.Caution.AcceptEdits) }
        s.shows("the last words") { says("All done.") }
        s.shows("the end of the turn") { all<ChatRow.AfterTurn>().isNotEmpty() }
        assertEquals("Do everything.", s.all<ChatRow.Person>().single().text)
        assertEquals("sent from the app, so nothing is said of a terminal", null, s.all<ChatRow.Person>().single().from)
        assertTrue(s.all<ChatRow.Person>().single().messageId != null)
        assertEquals("Details", s.all<ChatRow.Helper>().single().purpose.text)
        assertEquals(listOf("Read", "Bash", "Bash", "Edit", "Agent"), s.steps.map { it.tool })
        assertEquals(listOf(true, true, false, true, true), s.steps.map { it.failure == null })
        assertEquals("+1 −1", s.steps[3].file!!.counts)
        assertEquals(1, s.all<ChatRow.Thinking>().size)
        s.write("Now fail.")
        s.shows("why it stopped") { now.stop != null }
        assertEquals("Anthropic's service doesn't answer Claude Code on attic-box", s.now.stop!!.title)
        assertEquals("It won't continue by itself unless you turn that on here. Then it does, as soon as nothing stands in its way.", s.now.stop!!.whatFollows)
        // The list says the same, and the person can have it start again by itself.
        eventually("the card's stop") { p.card(s.sessionId.value)?.stop != null }
        s.changes.stopAction(s.now.stop!!.actions.last())
        s.shows("that it starts again by itself") { now.stop?.whatFollows?.startsWith("Continues") == true }
        // The server restarts: the conversation is the same, and still the app's own messages.
        h.restart()
        p.connected(key)
        s.shows("the conversation again") { now.chat.live && all<ChatRow.Person>().size == 2 }
        assertEquals(listOf(null, null), s.all<ChatRow.Person>().map { it.from })
        assertEquals("two\n", File(h.projects, "shop/a.txt").readText())
    }

    @Test fun `a long conversation opens at its end and is read back to its beginning`() {
        val h = host { h -> h.project("shop"); h.play("claude", play(turn("count", *(1..140).map { say("Number $it.") }.toTypedArray()))) }
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "count")
        s.shows("the end", 60) { says("Number 140.") }
        val other = phone("The phone in the kitchen"); val k = other.pair(h)
        val t = other.app.session(k, s.sessionId.value)
        t.shows("its end there") { says("Number 140.") }
        assertTrue("only its last page at first", !t.says("Number 1.") && t.now.chat.older.can)
        var pages = 0
        while (t.now.chat.older.can && pages < 10) { val had = t.rows.size; t.chat.older(); t.shows("an older page") { rows.size > had || !now.chat.older.can }; pages++ }
        assertEquals((1..140).map { "Number $it." }, t.all<ChatRow.Reply>().map { r -> Regex("Number [0-9]+[.]").find(r.blocks.toString())!!.value })
        assertEquals("count", t.all<ChatRow.Person>().single().text)
    }
}
