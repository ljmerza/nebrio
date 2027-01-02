package nebrio.talk

import nebrio.model.wire.JsonObject
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jstr
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A command from the `/` list, or typed, reaches the server as the agent knows it, with one slash, and is
 * recognised on the way: one that takes words waits for them, one that takes none goes before the words after it, one
 * that signs out everywhere asks first, one the terminal opens is refused here, and one nobody knows goes as written.
 * Each for the contract's names (`"/review"`, the fixture) and for names without their slash (`"review"`).
 */
class CommandsTest : TalkBase() {
    /** The fixture's four, with their slash, or the same without it. */
    private fun T.commands(slashed: Boolean) {
        val list = Fixtures.obj("commands.list.answer").o("ok")
        if (!slashed) list.a("commands").items.forEach { c -> (c as JsonObject).members["name"] = jstr(c.s("name")!!.removePrefix("/")) }
        s.answerOk = { r -> if (r.s("type") == "commands.list") list else s.defaultOk(r) }
    }
    private fun T.sent(): List<String?> = got("message.send").map { it.s("text") }
    private fun name(slashed: Boolean, bare: String) = if (slashed) "/$bare" else bare
    private fun T.box(slashed: Boolean): ViewedSession {
        commands(slashed)
        val sc = screen(Spokes)
        sc.box.type("/")
        eventually("the list") { sc.picture.value.box.commands?.commands?.size == 4 }
        return sc
    }

    @Test fun `a command chosen from the list reaches the server with one slash, with names that carry it`() = chosen(slashed = true)
    @Test fun `a command chosen from the list reaches the server with one slash, with names without it`() = chosen(slashed = false)

    private fun chosen(slashed: Boolean) {
        val t = T()
        val sc = t.box(slashed)
        // One that takes words: in the box with one slash, and waits for its words.
        sc.box.useCommand(name(slashed, "review"))
        t.eventually("in the box") { sc.picture.value.box.text == "/review " }
        t.eventually("waits for its words") { !sc.picture.value.box.send.can }
        assertEquals(Words.commandNeedsWords("/review", "<pr number>"), sc.picture.value.box.send.why)
        sc.box.send()
        t.eventually("said why") { sc.picture.value.box.sendPress == Press.Failed(Words.commandNeedsWords("/review", "<pr number>")) }
        never("sent without its words") { t.sent().isNotEmpty() }
        sc.box.type(sc.picture.value.box.text + "12")
        sc.box.send()
        t.eventually("sent") { t.sent() == listOf("/review 12") }
        // One that takes none.
        sc.box.useCommand(name(slashed, "clear"))
        t.eventually("in the box") { sc.picture.value.box.text == "/clear " }
        sc.box.send()
        t.eventually("sent") { t.sent() == listOf("/review 12", "/clear") }
        // One that signs out everywhere: asked first, in words with one slash.
        sc.box.useCommand(name(slashed, "logout"))
        t.eventually("in the box") { sc.picture.value.box.text == "/logout " }
        sc.box.send()
        t.eventually("asked first") { sc.picture.value.box.sweeping != null }
        assertEquals(Words.signsOutEverywhere("/logout"), sc.picture.value.box.sweeping)
        assertTrue(sc.picture.value.box.sweeping!!.startsWith("/logout "))
        never("not sent before the yes") { t.sent().size > 2 }
        sc.box.send()
        t.eventually("sent after the yes") { t.sent() == listOf("/review 12", "/clear", "/logout") }
        // One the terminal opens: refused here, said with one slash.
        sc.box.useCommand(name(slashed, "config"))
        t.eventually("in the box") { sc.picture.value.box.text == "/config " }
        t.eventually("no longer on offer") { !sc.picture.value.box.send.can }
        assertEquals("Type /config in its terminal: it only works there.", sc.picture.value.box.send.why)
        sc.box.send()
        t.eventually("refused") { sc.picture.value.box.sendPress == Press.Failed(Words.commandAtTerminal(name(slashed, "config"))) }
        never("sent") { t.sent().size > 3 }
        // Each used one is remembered under the list's own name, so it comes first next time.
        val recent = t.talk.store.commands(t.key, nebrio.model.common.AgentKind.ClaudeCode).recent
        assertEquals(setOf(name(slashed, "review"), name(slashed, "clear"), name(slashed, "logout")), recent.toSet())
    }

    @Test fun `a typed command is recognised as one, with names that carry their slash`() = typed(slashed = true)
    @Test fun `a typed command is recognised as one, with names without it`() = typed(slashed = false)

    private fun typed(slashed: Boolean) {
        val t = T()
        val sc = t.box(slashed)
        sc.box.type("/review")
        t.eventually("waits for its words") { sc.picture.value.box.send.why == Words.commandNeedsWords("/review", "<pr number>") }
        sc.box.send()
        never("sent without its words") { t.sent().isNotEmpty() }
        sc.box.type("/review 12"); sc.box.send()
        t.eventually("sent") { t.sent() == listOf("/review 12") }
        // Takes no words, with words after it: two messages, the command first.
        sc.box.type("/clear then run the tests"); sc.box.send()
        t.eventually("two") { t.sent() == listOf("/review 12", "/clear", "then run the tests") }
        sc.box.type("/logout"); sc.box.send()
        t.eventually("asked first") { sc.picture.value.box.sweeping == Words.signsOutEverywhere("/logout") }
        never("not before the yes") { t.sent().size > 3 }
        sc.box.send()
        t.eventually("after the yes") { t.sent().size == 4 && t.sent().last() == "/logout" }
        sc.box.type("/config")
        t.eventually("no longer on offer") { sc.picture.value.box.send.why == Words.commandAtTerminal("config") }
        sc.box.send()
        never("sent") { t.sent().size > 4 }
        // Not known here: the words go as they are.
        sc.box.type("/frobnicate the widgets"); sc.box.send()
        t.eventually("sent as written") { t.sent().size == 5 }
        assertEquals(listOf("/review 12", "/clear", "then run the tests", "/logout", "/frobnicate the widgets"), t.sent())
        // Two slashes is no command of the list.
        sc.box.type("//clear and more"); sc.box.send()
        t.eventually("as written") { t.sent().size == 6 }
        assertEquals("//clear and more", t.sent().last())
    }

    @Test fun `a command sent before the list has come waits for it, and is asked about first`() {
        val t = T()
        t.commands(slashed = true)
        val sc = t.screen(Spokes)
        val list = t.s.holdBack { it.s("type") == "commands.list" }
        sc.box.type("/logout")
        t.eventually("the list asked for") { list.count == 1 }
        sc.box.send()
        never("a command goes though nobody has the list yet") { t.sent().isNotEmpty() }
        list.let()
        t.eventually("asked first") { sc.picture.value.box.sweeping == Words.signsOutEverywhere("/logout") }
        never("not before the yes") { t.sent().isNotEmpty() }
        assertEquals("the words stay", "/logout", sc.picture.value.box.text)
        sc.box.keepSweeping()
        t.eventually("no") { sc.picture.value.box.sweeping == null }
        never("nothing sent") { t.sent().isNotEmpty() }
    }

    @Test fun `kept prompts that are commands are recognised the same, sent with one press or put in the box`() {
        val t = T()
        t.commands(slashed = true)
        assertTrue(t.talk.store.addPrompt("Sign out", "/logout"))
        assertTrue(t.talk.store.addPrompt("Tidy", "/clear and then sum up"))
        assertTrue(t.talk.store.addPrompt("Settings", "/config"))
        val sc = t.screen(Spokes)
        t.eventually("prompts") { sc.picture.value.box.prompts.any { it.title == "Settings" } && sc.picture.value.box.promptSend.can }
        val id = sc.picture.value.box.prompts.associate { it.title to it.id }
        // Sent with one press, the list not asked for yet: it is asked for, and signing out asks first.
        sc.box.sendPrompt(id.getValue("Sign out"))
        t.eventually("asked first") { sc.picture.value.box.sweeping == Words.signsOutEverywhere("/logout") }
        never("not before the yes") { t.sent().isNotEmpty() }
        sc.box.sendPrompt(id.getValue("Sign out"))
        t.eventually("after the yes") { t.sent() == listOf("/logout") }
        sc.box.sendPrompt(id.getValue("Tidy"))
        t.eventually("two") { t.sent() == listOf("/logout", "/clear", "and then sum up") }
        sc.box.sendPrompt(id.getValue("Settings"))
        t.eventually("refused") { sc.picture.value.box.sendPress == Press.Failed(Words.commandAtTerminal("/config")) }
        never("sent") { t.sent().size > 3 }
        // Put in the box, then sent: as typed.
        sc.box.usePrompt(id.getValue("Sign out"))
        t.eventually("in the box") { sc.picture.value.box.text == "/logout" }
        sc.box.send()
        t.eventually("asked first") { sc.picture.value.box.sweeping == Words.signsOutEverywhere("/logout") }
        never("not before the yes") { t.sent().size > 3 }
    }

    @Test fun `a new session's first message is recognised the same`() {
        val t = T()
        t.commands(slashed = false)
        val sh = t.talk.sheet
        // From a share, the list not asked for: starting asks for it, and signing out asks first.
        t.talk.newSessions.begin(t.key, "/home/priya/code/choirbook", "/logout", emptyList())
        t.eventually("sheet") { sh.picture.value?.start?.can == true }
        sh.start()
        t.eventually("asked first") { sh.picture.value?.sweeping == Words.signsOutEverywhere("/logout") }
        never("not started before the yes") { t.got("session.start").isNotEmpty() }
        sh.keepSweeping()
        t.eventually("no") { sh.picture.value?.sweeping == null && sh.picture.value?.press == Press.Idle }
        // One the terminal opens, one without its words: refused before anything is sent.
        sh.useCommand("config")
        t.eventually("in the words") { sh.picture.value?.text == "/config " }
        t.eventually("no longer on offer") { sh.picture.value?.start?.why == Words.commandAtTerminal("config") }
        sh.start()
        sh.useCommand("review")
        t.eventually("waits for its words") { sh.picture.value?.start?.why == Words.commandNeedsWords("/review", "<pr number>") }
        sh.start()
        never("nothing started") { t.got("session.start").isNotEmpty() }
        // Takes no words, with words after it: the command first, then the words, to the new session.
        sh.type("/clear then tidy the importer")
        t.eventually("offered") { sh.picture.value?.start?.can == true }
        sh.start()
        t.eventually("started") { t.got("session.start").size == 1 }
        assertEquals("/clear", t.got("session.start").single().o("firstMessage").s("text"))
        t.eventually("the words after it") { t.got("message.send").any { it.s("text") == "then tidy the importer" } }
        assertEquals("f1e2d3c4-new", t.got("message.send").single().s("sessionId"))
        // A command chosen from the list starts it as written, with one slash.
        t.talk.newSessions.begin(t.key, "/home/priya/code/choirbook", null, emptyList())
        t.eventually("sheet again") { sh.picture.value?.start?.can == true && sh.picture.value?.text == "" }
        sh.type("/")
        t.eventually("the list") { sh.picture.value?.commands?.commands?.size == 4 }
        sh.useCommand("review"); sh.type(sh.picture.value!!.text + "12")
        t.eventually("offered") { sh.picture.value?.start?.can == true }
        sh.start()
        t.eventually("started") { t.got("session.start").size == 2 }
        assertEquals("/review 12", t.got("session.start").last().o("firstMessage").s("text"))
    }
}
