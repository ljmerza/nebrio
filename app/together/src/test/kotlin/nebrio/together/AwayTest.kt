package nebrio.together

import nebrio.talk.ChatRow
import nebrio.talk.TerminalPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server stands still, dies under a question, is stopped as for an update: what the screens say meanwhile and that nothing is lost or done twice. */
class AwayTest : Bed() {
    private val question = obj("tool" to "Bash", "input" to obj("command" to "touch one.txt", "description" to "A file"), "ask" to obj(), "output" to "")

    @Test fun `a server that stands still is noticed, what was read stays to be read, and once it goes on everything is there`() {
        val h = host { h -> h.project("shop"); h.play("claude", play(turn("begin", say("Hello."), obj("until" to "go"), say("While you were away.")), turn("and now", say("Now too.")))) }
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "begin")
        s.shows("hello") { says("Hello.") }
        h.open("go"); h.freeze()
        Thread.sleep(300); p.clock.putOn(91_000)   // 91 s of silence
        eventually("noticed", 60, { p.story() }) { !p.view(key).live }
        assertTrue(s.says("Hello."))
        eventually("the card faded") { p.card(s.sessionId.value)?.faded == true && p.card(s.sessionId.value)?.outOfReach != null }
        h.thaw()
        p.connected(key, 60)
        s.shows("what came meanwhile") { says("While you were away.") }
        s.write("and now"); s.shows("on it goes") { says("Now too.") }
        assertEquals(listOf("begin", "and now"), s.all<ChatRow.Person>().map { it.text })
    }

    @Test fun `a question the server was restarted or died under is the same one afterwards - permitted, turned down, or allowed on its terminal`() {
        val h = host { h -> h.project("shop"); h.play("claude", play(turn("begin", question, say("First done.")), turn("again", question, say("Second done.")), turn("once more", question, say("Third done.")), turn("then", say("Fourth.")))) }
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "begin")
        fun asked(what: String) { s.shows(what, 60) { now.asks.cards.singleOrNull()?.canAnswer?.can == true } }
        asked("the ask")
        val first = s.now.asks.cards.single()
        h.restart(); p.connected(key, 60)
        asked("the ask is there again")
        s.now.asks.cards.single().let { c -> assertEquals(first.id, c.id); assertEquals(first.buttons.map { it.kind }, c.buttons.map { it.kind }); assertEquals("since the same moment", first.silence, c.silence); assertNull(c.leftStack) }
        s.asks.allowOnce(first.id)
        s.shows("permitted from here", 40) { says("First done.") && now.asks.cards.isEmpty() }
        s.write("again"); asked("the next")
        h.kill()
        s.shows("nothing can be answered now", 30) { now.asks.cards.none { it.canAnswer.can } }
        h.start(); p.connected(key, 60)
        asked("it can again")
        s.asks.refuse(s.now.asks.cards.single().id, null)
        s.shows("refused", 40) { now.asks.cards.isEmpty() && !says("Second done.") }
        s.write("once more"); asked("the third")
        h.restart(); p.connected(key, 60); asked("the third is there again")
        s.terminal.open()
        eventually("its dialog in the terminal", 20) { h.screens().any { it.contains("Do you want to proceed?") } }
        Thread.sleep(500); s.terminal.key(TerminalPage.Keys.Enter)
        s.shows("answered there", 40) { says("Third done.") && now.asks.cards.isEmpty() }
        s.write("then"); s.shows("on it goes") { says("Fourth.") }
    }
    /** On a computer where typing takes seconds the server ends while a message is on its way: between its words and the Enter, and before the conversation is seen to have it. */
    @Test fun `on a slow computer no message is typed twice and none is lost, stopped or killed while one is on its way`() {
        val h = host(Computer(slow = true)) { h -> h.project("shop"); h.play("claude", play(turn("begin", question, say("First done.")), turn("again", question, say("Second done.")), turn("halfway", say("Third done.")), turn("quickly", say("Fourth done.")))) }
        val p = phone(); val key = p.pair(h)
        val s = p.begin(key, "${h.projects}/shop", "begin")
        fun asked(what: String) { s.shows(what, 60) { now.asks.cards.singleOrNull()?.canAnswer?.can == true } }
        fun said(vararg words: String) = assertEquals(words.toList(), s.all<ChatRow.Person>().map { it.text })
        // The agent asks at once; the server still looks whether the conversation has the message.
        asked("the ask"); h.restart(); p.connected(key, 60); asked("the ask is there again")
        s.asks.allowOnce(s.now.asks.cards.single().id)
        s.shows("permitted", 60) { says("First done.") && now.asks.cards.isEmpty() }
        said("begin")
        s.write("again"); asked("the next"); h.kill()
        s.shows("nothing can be answered now", 30) { now.asks.cards.none { it.canAnswer.can } }
        h.start(); p.connected(key, 60); asked("it can again")
        // Read from the screen alone it isn't known to be whole: it is allowed where it stands.
        s.terminal.open()
        eventually("its dialog in the terminal", 20) { h.screens().any { it.contains("Do you want to proceed?") } }
        Thread.sleep(500); s.terminal.key(TerminalPage.Keys.Enter)
        s.shows("permitted as well", 60) { says("Second done.") && now.asks.cards.isEmpty() }
        said("begin", "again")
        // Its words stand in the box and want their Enter.
        s.write("halfway")
        eventually("its words in the box", 30, { h.screens().joinToString() }) { h.screens().any { t -> t.lines().any { it.startsWith("❯") && it.contains("halfway") } } }
        h.kill(); h.start(); p.connected(key, 60)
        s.shows("sent off by the next server", 60) { says("Third done.") }
        // An orderly stop sees it through, or leaves it to the next.
        s.write("quickly"); Thread.sleep(1_000); h.restart(); p.connected(key, 60)
        s.shows("there as well", 60) { says("Fourth done.") }
        Thread.sleep(3_000)
        said("begin", "again", "halfway", "quickly")
        s.shows("nothing waits", 30) { now.box.queue.isEmpty() && now.box.mine.isEmpty() && now.box.returned.isEmpty() }
    }
}
