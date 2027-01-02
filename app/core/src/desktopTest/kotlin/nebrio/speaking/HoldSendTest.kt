package nebrio.speaking

import nebrio.home.DeviceFile
import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.device.HoldSend
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.SpeechFrame
import nebrio.model.speech.Take
import nebrio.model.wire.JsonObject
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import nebrio.talk.BoxPart
import nebrio.testing.*
import nebrio.testing.say.*
import org.json.JSONObject
import org.junit.Test

/** Speaking by holding Send, with something in the box and with nothing in it (DESIGN.md §10.6; SAFETY TS-122). */
class HoldSendTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun bed(does: HoldSend = HoldSend.SPEAK, choice: SpeechChoice? = SpeechChoice.SessionServer, phone: Boolean = false, vararg without: String, edit: (JsonObject) -> Unit = {}): Bed {
        val b = Bed(edit = { s -> everything(*without)(s); (s.members["speech"] as? JsonObject)?.let { it["languages"] = jarr() }; edit(s) }).closing()
        b.p.microphone.state.value = Microphone.State.Granted
        if (phone) { b.p.listener.offline = PhoneListener.Can.Yes; b.p.listener.online = PhoneListener.Can.Yes }
        b.app.home.store.update { it.copy(speech = SpeechPrefs(choice, does)) }
        b.until("live") { b.app.connections.view(b.key)!!.value.live }
        return b
    }
    private val Bed.box: BoxPart get() = app.session(key, choirbook).box
    private val Bed.sp: SpeakingBox get() = app.talk.speaking.on(box.spokenBox)
    private val Bed.text: String get() = app.talk.drafts.get(key, choirbook).text
    private val Bed.picture get() = app.session(key, choirbook).picture.value.box
    private fun Bed.hold(): FakeSpeech { val n = s.speeches.size; box.hold(); return s.awaitSpeech(n) }
    private fun Bed.nothingSent() { never("sent") { requestsOf("message.send").isNotEmpty() }; assertEquals(emptyList<Any>(), app.connections.server(key)!!.outbox.messages.value) }

    @Test fun `T-16·1 T-16·3 held with words in the box it listens, is felt when that has begun and not before, and sends nothing`() {
        val b = bed(); b.box.type("Please sort"); val t = b.hold()
        assertTrue(b.sp.beginning); assertFalse(b.sp.speaking); assertEquals(null, b.sp.knock); assertEquals("Please sort", b.sp.shown)
        b.until("Send is dead meanwhile") { !b.picture.send.can && b.picture.send.why == null }; b.box.send()
        t.ready(); b.until("begun") { b.sp.speaking }; assertFalse(b.sp.beginning); assertEquals(b.sp.take!!.takeId, b.sp.knock)
        t.words(1, "the photos", ""); b.until("words") { b.sp.shown == "Please sort the photos" }; b.app.talk.speaking.stop(); t.done("the photos."); b.until("in the box") { b.text == "Please sort the photos." && b.sp.take == null }
        assertEquals(null, b.sp.knock); b.nothingSent()
    }

    @Test fun `T-16·1 an empty box listens when it is held, whatever holding does to written words, and Send pressed there says so`() {
        for (does in HoldSend.entries) {
            val b = bed(does); assertTrue(b.sp.mic.can); assertEquals(WordsSpeaking.speak, b.sp.hold)
            b.box.pressedEmpty(); assertEquals(WordsSpeaking.pressedEmpty, b.sp.says); b.nothingSent(); assertFalse(b.p.microphone.listening)
            b.box.type("a"); assertEquals(null, b.sp.says); b.box.type(""); assertEquals(null, b.sp.says); b.box.pressedEmpty()
            // Blanks are no words: nothing of them could go later.
            b.box.type("  "); val t = b.hold(); assertTrue(b.sp.beginning && b.sp.says == null); assertFalse(b.picture.laterChoices); b.box.pressedEmpty(); assertEquals(null, b.sp.says)
            t.ready(); b.until("begun") { b.sp.speaking }; assertEquals(b.sp.take!!.takeId, b.sp.knock); t.words(1, "Sort them", ""); b.until("words") { b.sp.shown?.trim() == "Sort them" }
            b.app.talk.speaking.stop(); t.done("Sort them."); b.until("in the box") { b.text.trim() == "Sort them." && b.sp.take == null }; b.nothingSent()
            // Now there are words, and the setting counts.
            assertEquals(WordsSpeaking.hold(does), b.sp.hold)
        }
    }

    @Test fun `a file alone is something to send, so holding does what is set`() {
        val b = bed(HoldSend.SEND_LATER); b.app.talk.drafts.update(b.key, choirbook) { it.copy(serverFiles = listOf("/a/notes.md" to "notes.md")) }
        assertEquals("Send later", b.sp.hold); b.box.hold(); b.until("asks when") { b.picture.laterChoices }; assertFalse(b.p.microphone.listening)
    }

    @Test fun `T-16·2 on an empty box too, what can't listen is known before it is held, and said when it is`() {
        fun dead(b: Bed) { b.until("known") { !b.sp.mic.can && b.sp.mic.why != null }; val why = b.sp.mic.why; b.box.hold(); b.until("said") { b.sp.says != null }; assertEquals(why, b.sp.says); assertTrue(b.sp.question == null && b.sp.take == null); assertEquals("", b.text); b.nothingSent() }
        dead(bed(without = arrayOf("speech")))
        // Nobody was chosen yet, and there is nobody to choose: it isn't asked who.
        dead(bed(choice = null, without = arrayOf("speech")))
        bed().let { b -> b.p.microphone.state.value = Microphone.State.None; dead(b) }
        // One that could still listen makes it live: the phone's own, chosen or not yet.
        assertTrue(bed(phone = true, without = arrayOf("speech")).sp.mic.can)
        val c = bed(choice = null, phone = true, without = arrayOf("speech")); assertTrue(c.sp.mic.can); c.box.hold(); c.until("asked") { c.sp.question != null }; assertFalse(c.p.microphone.listening)
    }

    @Test fun `begun by the answer to who listens it is seen at work at once and isn't felt`() {
        val b = bed(choice = null); b.box.hold(); b.until("asked") { b.sp.question != null }; b.app.talk.speaking.choose(SpeechChoice.SessionServer)
        val t = b.s.awaitSpeech(0); assertTrue(b.sp.speaking && !b.sp.beginning); t.ready(); b.until("listening") { b.sp.take?.state == Take.State.Listening }; assertEquals(null, b.sp.knock)
    }

    @Test fun `T-16·4 the words go where the cursor is, in place of what is selected, and dropping brings that back`() {
        val b = bed(); b.box.type("sort the files today"); b.box.cursor(TextPlace(9, 14)); val t = b.hold(); t.ready(); t.words(1, "holiday", "pictures"); b.until("in its place") { b.sp.shown == "sort the holiday pictures today" }
        assertEquals("files", b.sp.take!!.replaces); assertEquals(TextPlace(25), b.sp.cursor); assertEquals(" pictures".length, b.sp.guessed)
        b.app.talk.speaking.drop(); assertEquals("sort the files today", b.text); assertEquals(TextPlace(9, 14), b.sp.cursor); assertEquals(null, b.sp.shown)
        // Again, and kept: the next take goes on behind it, where the cursor is now.
        val u = b.hold(); u.ready(); b.app.talk.speaking.stop(); u.done("photos"); b.until("kept") { b.text == "sort the photos today" }; b.until("over") { b.sp.take == null }; assertEquals(TextPlace(15), b.sp.cursor)
        val v = b.hold(); v.ready(); v.words(1, "of May", ""); b.until("behind") { b.sp.shown == "sort the photos of May today" }; b.app.talk.speaking.drop(); assertEquals("sort the photos today", b.text)
    }

    @Test fun `the cursor of another text is no cursor - the words go to the end`() {
        val b = bed(); b.box.type("reed oak"); b.box.cursor(TextPlace(0)); b.box.type("reed oak elm"); val t = b.hold(); t.ready(); t.words(1, "ash", ""); b.until("at the end") { b.sp.shown == "reed oak elm ash" }
    }

    @Test fun `what is typed meanwhile stays and stands behind the take, and dropping takes only the take`() {
        val b = bed(); b.box.type("Sort them"); b.box.cursor(TextPlace(4)); val t = b.hold(); t.ready(); t.words(1, "all of", ""); b.until("words") { b.sp.shown == "Sort all of them" }
        b.box.type("Sort allx of them"); assertEquals("Sort all ofx them", b.text); b.until("stops") { t.frames.last().s("type") == "speech.stop" }
        b.box.type("Sort all ofx them, please"); b.app.talk.speaking.drop(); assertEquals("Sortx them, please", b.text)
        val c = bed(); c.box.type("Sort"); val u = c.hold(); u.ready(); c.until("begun") { c.sp.speaking }; c.box.type("Sort!"); c.until("stops") { u.frames.last().s("type") == "speech.stop" }; u.done("them all"); c.until("both") { c.text == "Sort them all!" }
    }

    @Test fun `words that come back to the box while somebody speaks stay there`() {
        val b = bed(); b.box.type("reed"); val t = b.hold(); t.ready(); t.words(1, "oak", ""); b.until("words") { b.sp.shown == "reed oak" }
        b.app.talk.drafts.update(b.key, choirbook) { it.copy(text = "reed\ncame back") }; b.app.talk.speaking.stop(); t.done("oak"); b.until("both") { b.text == "reed oak\ncame back" }
    }

    @Test fun `a take that goes over to the phone's listener is dropped as one`() {
        val b = bed(phone = true); b.box.type("Look"); val t = b.hold(); t.ready(); t.words(1, "reed oak", ""); b.until("words") { b.sp.shown == "Look reed oak" }; t.failed("listener_stopped"); b.until("the phone") { b.p.listener.takes.size == 1 }
        b.p.listener.takes[0].words("elm"); b.until("goes on") { b.sp.shown == "Look reed oak elm" }; b.app.talk.speaking.drop(); assertEquals("Look", b.text); assertEquals(null, b.sp.shown)
    }

    @Test fun `TS-122 T-16·2 what can't be done is said in a line, and nothing is sent, spoken or changed in its place`() {
        fun says(b: Bed, says: String) { b.until("said") { b.sp.says == says }; assertEquals("Please", b.text); assertFalse(b.picture.laterChoices || b.sp.take != null); b.nothingSent() }
        // No microphone; one that isn't allowed; nothing that could listen.
        bed().let { b -> b.box.type("Please"); b.p.microphone.state.value = Microphone.State.None; b.box.hold(); says(b, WordsSpeaking.noMicrophone) }
        bed().let { b -> b.box.type("Please"); b.p.microphone.state.value = Microphone.State.Unasked; b.p.microphone.allows = false; b.box.hold(); says(b, WordsSpeaking.microphoneRefused); assertEquals(0, b.s.speeches.size) }
        bed(without = arrayOf("speech")).let { b -> b.box.type("Please"); b.box.hold(); b.until("said") { b.sp.says != null }; says(b, b.sp.says!!) }
        // The server's listener has no place free: said when it is asked for a pass, and when it says so after the start.
        bed().let { b -> b.box.type("Please"); b.s.policy = { r -> if (r.s("type") == "speech.pass") FakeServer.Policy.Refuse(Fixtures.obj("speech.pass.answer~busy").o("refused")) else FakeServer.Policy.Answer }; b.box.hold(); b.until("said") { b.sp.says != null }; says(b, b.sp.says!!); assertTrue("already has as many dictations as it can handle" in b.sp.says!!, b.sp.says!!) }
        bed().let { b -> b.box.type("Please"); val t = b.hold(); t.failed("too_many"); b.until("said") { b.sp.says != null }; assertTrue("already has as many dictations as it can handle" in b.sp.says!!); says(b, b.sp.says!!) }
        // The connection goes while it is held.
        bed().let { b -> b.box.type("Please"); val t = b.hold(); t.drop(); b.until("said") { b.sp.says != null }; says(b, b.sp.says!!) }
        // Set to later, over a server that keeps nothing for later.
        bed(HoldSend.SEND_LATER, edit = { s -> s.o("server").a("features").items.removeIf { it.text() == "\"scheduled_messages\"" } }).let { b -> b.box.type("Please"); b.box.hold(); says(b, nebrio.talk.Words.laterNotOnServer()); assertFalse(b.p.microphone.listening) }
    }

    @Test fun `set to sending later, it asks when, and never listens`() {
        val b = bed(HoldSend.SEND_LATER); b.box.type("Please"); assertEquals("Send later", b.sp.hold); b.box.hold(); b.until("asks when") { b.picture.laterChoices }; assertFalse(b.p.microphone.listening); assertEquals(0, b.requestsOf("speech.pass").size); b.nothingSent()
        // A box whose words can't wait says that.
        val side = object : SpokenBox { override val key = "side"; override val server = b.key; override fun read() = "x"; override fun write(text: String) = Unit }
        b.app.talk.speaking.hold(side); assertEquals(WordsSpeaking.notLater, b.app.talk.speaking.on(side).says); assertFalse(b.p.microphone.listening)
    }

    @Test fun `from a locked phone it does nothing`() {
        val b = bed(); b.box.type("Please"); b.w.device.lockedFlow.value = true; b.box.hold(); b.box.type(""); b.box.hold(); never("listens") { b.p.microphone.listening || b.s.speeches.isNotEmpty() }; assertEquals(null, b.sp.says)
    }

    @Test fun `what holding does is the device's, speaks until it is changed, and choosing who listens keeps it`() {
        val b = bed(choice = null, phone = true); val sc = b.app.speech().closing(); assertEquals(listOf("Dictate" to true, "Send later" to false), sc.picture.value.hold.map { it.label to it.chosen })
        sc.chooseHold(HoldSend.SEND_LATER); b.until("chosen") { sc.picture.value.hold.single { it.chosen }.does == HoldSend.SEND_LATER }; sc.choose(SpeechChoice.PhoneOffline); assertEquals(SpeechPrefs(SpeechChoice.PhoneOffline, HoldSend.SEND_LATER), b.app.home.store.value.speech)
        b.restart(); assertEquals(HoldSend.SEND_LATER, b.app.home.store.value.speech.holdSend)
        assertEquals(SpeechPrefs(SpeechChoice.PhoneOffline, HoldSend.SPEAK), DeviceFile.read(JSONObject("""{"speech":{"choice":"${SpeechChoice.PhoneOffline.stored}","holdSend":"something new"}}"""), b.app.home.store.value).speech)
    }

    @Test fun `a take of fifteen minutes ends by itself, and it says so and whether anything of it is in the box`() {
        val most = Fixtures.obj("speech.failed~too-long").s("says")!!; assertEquals(most, WordsSpeaking.tooLong(false)); val second = ByteArray(2 * SpeechFrame.Rate)
        val b = bed(); val t = b.hold(); t.ready(); t.words(1, "one", ""); b.until("words") { b.sp.shown == "one" }; repeat(SpeechFrame.MaxSeconds) { i -> b.p.microphone.say(second); if (i % 100 == 99) b.until("on its way") { t.sound.size > i } }
        b.until("stops") { t.frames.last().s("type") == "speech.stop" }; assertFalse(b.p.microphone.listening); t.done("one"); b.until("said") { b.sp.says == "$most What was heard is in the message box." }; assertEquals("one", b.text)
        // The server counted before the app did, and nothing was heard: no other listener begins.
        val c = bed(phone = true); val u = c.hold(); u.ready(); u.failed("too_long"); c.until("said") { c.sp.says == most }; assertEquals("", c.text); assertEquals(0, c.p.listener.takes.size)
    }

    @Test fun `a device removed while it speaks is told that, and keeps the words`() {
        val b = bed(); val t = b.hold(); t.ready(); t.words(1, "one", ""); b.until("words") { b.sp.shown == "one" }; t.close(4330); b.until("said") { b.sp.says?.startsWith(WordsSpeaking.removed(false)) == true }; assertEquals("one", b.text)
    }
}
