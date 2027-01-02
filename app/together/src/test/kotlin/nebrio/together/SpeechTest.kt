package nebrio.together

import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.SpeechStatus
import nebrio.platform.Microphone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Words spoken into the box, heard by a made-up recogniser on the server's computer: one that was there, and one the server fetched. */
class SpeechTest : Bed() {
    /** Sound as the made-up recogniser hears it: each number a word (`w7`), 0 a pause. */
    private fun sound(vararg words: Int): ByteArray = words.toList().flatMap { n -> val at = if (n == 0) 800 else 300; (0 until at * 16).flatMap { i -> val v = if (i % 2 == 1) n * 100 else -n * 100; listOf(v.toByte(), (v shr 8).toByte()) } }.toByteArray()
    /** As a microphone gives it: a tenth of a second at a time. */
    private fun Phone.speak(vararg words: Int) { sound(*words).toList().chunked(3200).forEach { microphone.say(it.toByteArray()); Thread.sleep(15) } }

    @Test fun `words spoken into the box are heard on the computer, put in it and sent, and when it stops listening that is said`() {
        val h = host(Computer(recogniser = true)) { h -> h.project("shop"); h.play("claude", play(turn(null, say("Fine.")))) }
        val p = phone(); val key = p.pair(h); p.microphone.state.value = Microphone.State.Unasked
        val at = p.app.speech(key)
        eventually("a recogniser found", 20, { "${at.picture.value} ${p.picture(key).speech}" }) { at.picture.value.listens }
        assertTrue("${p.picture(key).speech}", p.picture(key).speech!!.state == SpeechStatus.State.Ready(SpeechStatus.State.Ready.By.Found))
        val all = p.app.speech(); all.choose(SpeechChoice.SessionServer)
        eventually("the server chosen", more = { "${all.picture.value}" }) { all.picture.value.choices.any { it.choice == SpeechChoice.SessionServer && it.chosen } && all.picture.value.servers.any { it.server == key && it.can } }
        val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("an answer") { says("Fine.") }
        s.box.type("Then"); s.box.hold()
        s.shows("listening", 20) { p.microphone.listening && now.box.speaking!!.speaking }
        p.speak(7, 0, 8)
        s.shows("words while speaking", 20) { now.box.speaking!!.shown?.contains("w7") == true }
        p.speak(9); p.app.talk.speaking.stop()
        s.shows("the words in the box", 20) { now.box.text.contains("w7") && now.box.text.contains("w8 w9") && !now.box.speaking!!.speaking }
        assertTrue(s.now.box.text, s.now.box.text.startsWith("Then"))
        s.shows("a box that can send") { now.box.send.can }; s.box.send()
        s.shows("the words with the agent", 30) { all<nebrio.talk.ChatRow.Person>().any { it.text.contains("w8 w9") } }
        // Dropped: nothing of it stays.
        s.box.hold(); s.shows("listening again", 20) { p.microphone.listening && now.box.speaking!!.speaking }; p.speak(5)
        p.app.talk.speaking.drop(); s.shows("nothing of it", 10) { !now.box.speaking!!.speaking && now.box.text.isEmpty() }
        // The test of who listens, in the settings.
        eventually("can be tried", more = { "${all.picture.value.tests}" }) { all.picture.value.tests.any { it.server == key && it.attempt.can } }
        all.tryOne(all.picture.value.tests.first { it.server == key })
        eventually("it listens", more = { "${all.picture.value.tests}" }) { p.microphone.listening }
        p.speak(3); all.tryOne(all.picture.value.tests.first { it.server == key })
        eventually("what it heard", more = { "${all.picture.value.tests}" }) { all.picture.value.tests.first { it.server == key }.result != null }
        // The recogniser goes while somebody speaks to it.
        s.box.hold(); s.shows("listening once more", 20) { p.microphone.listening && now.box.speaking!!.speaking }; p.speak(4)
        h.order("deaf"); p.speak(6); p.app.talk.speaking.stop()
        s.shows("why it stopped", 20) { !now.box.speaking!!.speaking && now.box.speaking!!.says != null }
        eventually("can be looked at") { at.picture.value.check.can }
        at.check(); eventually("no recogniser any more", 20, { "${at.picture.value} ${p.picture(key).speech}" }) { !at.picture.value.listens }
        at.close(); all.close()
    }

    @Test fun `the server fetches a recogniser of its own, is stopped and tries again, listens with it, and it is taken away`() {
        val h = host(Computer(fetches = true)) { h -> h.project("shop"); h.play("claude", play(turn(null, say("Fine.")))) }
        val p = phone(); val key = p.pair(h); p.microphone.state.value = Microphone.State.Granted
        val at = p.app.speech(key)
        eventually("one to fetch, with its size", 20, { "${at.picture.value}" }) { at.picture.value.fetch.can && p.picture(key).speech!!.state is SpeechStatus.State.CanFetch }
        h.order("holdFetch", "on" to true)
        at.fetch(); eventually("on its way", 20, { "${at.picture.value}" }) { at.picture.value.question?.let { at.yes() }; at.picture.value.progress != null && at.picture.value.stop.can }
        at.stop(); eventually("stopped", 20, { "${at.picture.value}" }) { at.picture.value.progress == null && at.picture.value.fetch.can }
        h.order("holdFetch", "on" to false)
        at.fetch(); eventually("there", 30, { "${at.picture.value}\n${h.log().takeLast(1200)}" }) { at.picture.value.listens }
        assertEquals(SpeechStatus.State.Ready(SpeechStatus.State.Ready.By.Own), p.picture(key).speech!!.state)
        p.app.speech().let { it.choose(SpeechChoice.SessionServer); it.close() }
        val s = p.begin(key, "${h.projects}/shop", "hello"); s.shows("an answer") { says("Fine.") }
        s.box.hold(); s.shows("listening", 30) { p.microphone.listening && now.box.speaking!!.speaking }
        p.speak(7, 8); p.app.talk.speaking.stop(); s.shows("its words", 30) { now.box.text.contains("w7 w8") }
        eventually("can go", more = { "${at.picture.value}" }) { at.picture.value.remove.can }
        at.remove(); eventually("asked first") { at.picture.value.question != null }; at.yes()
        eventually("gone", 20, { "${at.picture.value}" }) { !at.picture.value.listens && at.picture.value.fetch.can }
        at.close()
    }
}
