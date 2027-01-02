package nebrio.together

import nebrio.model.sessions.Later
import nebrio.talk.ChatRow
import nebrio.talk.LocalFileRef
import nebrio.talk.OutboxAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SendingTest : Bed() {
    @Test fun `a message goes with files from the phone and from the computer`() {
        val h = host(before = { h -> h.project("shop", "list.txt" to "milk\n"); h.play("claude", play(turn(null, say("Hello.")), turn(null, say("I have them.")), turn(null, say("Again.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "hello")
        s.shows("hello") { says("Hello.") }
        p.localFiles.put("ph-1", ByteArray(300_000) { it.toByte() })
        p.localFiles.put("ph-2", "some words".toByteArray())
        s.box.attach(LocalFileRef("ph-1", "photo1.jpg", "image/jpeg", LocalFileRef.Kind.Photo))
        s.box.attach(LocalFileRef("ph-2", "words.txt", "text/plain", LocalFileRef.Kind.File))
        s.box.attachServerFile("${h.projects}/shop/list.txt")
        s.shows("three files in the box") { now.box.attachments.size == 3 && now.box.attachments.none { it.failed } }
        s.write("Look at these.")
        s.shows("the reply") { says("I have them.") }
        val m = s.all<ChatRow.Person>().last()
        assertEquals("Look at these.", m.text)
        assertEquals(setOf("photo1.jpg", "words.txt", "list.txt"), m.attachments.toSet())
        // The agent is told of each by a path with its own name, and it is there to be read.
        val told = File(h.home, ".claude/projects").walk().filter { it.name.endsWith(".jsonl") }.flatMap { it.readLines() }.first { it.contains("Look at these") }
        val paths = Regex("""@(/[^\s"\\\\]+)""").findAll(told).map { it.groupValues[1] }.toList()
        assertEquals(setOf("photo1.jpg", "words.txt", "list.txt"), paths.map { it.substringAfterLast('/') }.toSet())
        assertEquals(300_000L, File(paths.first { it.endsWith("photo1.jpg") }).length())
    }

    @Test fun `what is written while the agent works waits, is changed, taken back, and goes`() {
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn("long", obj("streams" to arr("I begin.", "Done with the long one."), "until" to "go")), turn(null, say("Taken up.")), turn(null, say("Also that.")), turn(null, say("And that.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "long")
        h.reached("go")
        s.write("typed in behind it")
        s.shows("it on the way") { now.box.queue.isNotEmpty() || all<ChatRow.Person>().size == 2 }
        s.box.type("for when it rests"); s.box.send(Later.NextRest)
        s.box.type("one to take back")
        s.shows("sent") { now.box.sendPress != nebrio.talk.Press.OnItsWay && now.box.send.can }
        s.box.send(Later.NextRest)
        s.shows("three waiting") { now.box.queue.size == 3 && now.box.queue.any { it.text.contains("take back") } }
        val back = s.now.box.queue.first { it.text.contains("take back") }
        s.box.removeQueued(back.messageId)
        s.shows("one taken back, its words in the box") { now.box.queue.none { it.messageId == back.messageId } && now.box.text == "one to take back" && now.box.mine.none { it.messageId == back.messageId } }
        never("said to be lost") { s.now.box.returned.isNotEmpty() }
        s.box.type("")
        val change = s.now.box.queue.first { it.text.contains("rests") }
        s.box.changeQueued(change.messageId)
        s.shows("it open for changing") { now.box.editing != null }
        s.box.editQueued("for when it really rests"); s.box.saveQueued()
        s.shows("changed") { now.box.queue.any { it.text == "for when it really rests" } }
        h.open("go")
        s.shows("all gone") { now.box.queue.isEmpty() && all<ChatRow.Person>().size == 3 }
    }

    @Test fun `the server is away while the person writes - when it is back the words are there, a single time`() {
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn(null, say("Hello.")), turn(null, say("There you are.")), turn(null, say("Twice?")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "hello")
        s.shows("hello") { says("Hello.") }
        h.kill()
        eventually("away") { !p.view(key).live }
        s.box.type("are you there"); s.box.send()
        s.shows("it waits here") { now.box.mine.size == 1 }
        s.box.type("and this not"); s.box.send()
        s.shows("both wait") { now.box.mine.size == 2 }
        val no = s.now.box.mine.first { it.text == "and this not" }
        assertTrue(OutboxAction.Withdraw in no.actions)
        s.box.recall(no.messageId)
        s.shows("one taken back") { now.box.mine.size == 1 }
        // The app is closed and opened again meanwhile.
        p.restart()
        h.start()
        p.connected(key)
        val t = p.app.session(key, s.sessionId.value)
        t.shows("the answer") { says("There you are.") }
        assertEquals(listOf("hello", "are you there"), t.all<ChatRow.Person>().map { it.text })
        assertEquals(0, t.now.box.mine.size)
        never("sent twice", 1500) { t.all<ChatRow.Person>().size > 2 }
    }

    @Test fun `a message for a time goes at that time`() {
        val h = host(before = { h -> h.project("shop"); h.play("claude", play(turn(null, say("Hello.")), turn(null, say("Good morning.")))) })
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "hello")
        s.shows("hello") { says("Hello.") }
        s.box.type("good morning"); s.box.sendAt(p.clock.now() + 3_600_000)
        s.shows("set for later") { now.box.queue.size == 1 }
        h.later(3_600_000)
        s.shows("it went") { says("Good morning.") && now.box.queue.isEmpty() }
    }
}
