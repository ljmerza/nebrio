package nebrio.speaking

import nebrio.manage.testing.Bed
import nebrio.model.common.SessionId
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.Take
import nebrio.model.wire.JsonObject
import nebrio.platform.InMemoryFileStore
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import nebrio.talk.BoxPart
import nebrio.talk.ViewedSession
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** Speaking instead of typing (PROTOCOL.md §11.6; DESIGN.md §10.6). The microphone, the phone's listener and the server's are stand-ins that say only what the test makes them say. */
class SpeakingTest : Base() {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private fun chunk(n: Int) = ByteArray(3_200) { n.toByte() }
    private fun bed(choice: SpeechChoice? = SpeechChoice.SessionServer, phone: Boolean = false, vararg without: String, edit: (JsonObject) -> Unit = {}): Bed {
        val b = Bed(edit = { s -> everything(*without)(s); (s.members["speech"] as? JsonObject)?.let { it["languages"] = jarr() }; edit(s) }).closing()
        b.p.microphone.state.value = Microphone.State.Granted
        if (phone) { b.p.listener.offline = PhoneListener.Can.Yes; b.p.listener.online = PhoneListener.Can.Yes }
        b.app.home.store.update { it.copy(speech = SpeechPrefs(choice)) }
        return b
    }
    private val Bed.page: ViewedSession get() = app.session(key, choirbook)
    private val Bed.box: BoxPart get() = page.box
    private val Bed.sp: SpeakingBox get() = app.talk.speaking.on(box.spokenBox)
    private val Bed.text: String get() = app.talk.drafts.get(key, choirbook).text
    private fun Bed.begin(): FakeSpeech { until("ready") { app.connections.view(key)!!.value.live }; val n = s.speeches.size; box.hold(); return s.awaitSpeech(n) }

    @Test fun `T-5·1 words come while speaking, the finished text takes their place, and nothing is sent by itself`() {
        val b = bed(); b.box.type("Please"); val t = b.begin()
        assertEquals(1, b.p.microphone.times.get()); b.p.microphone.say(chunk(1)); b.until("the sound") { t.sound.size == 1 }
        t.ready(); b.until("listening") { b.sp.take?.state == Take.State.Listening }
        t.words(1, "", "short the"); b.until("a guess") { b.sp.shown == "Please short the" }; assertEquals(9, b.sp.guessed); assertEquals("Please", b.text)
        t.words(2, "sort the photos", "by veriety"); b.until("heard") { b.sp.shown == "Please sort the photos by veriety" }; assertEquals("by veriety".length + 1, b.sp.guessed)
        b.box.send(); never("sent") { b.requestsOf("message.send").isNotEmpty() }
        b.app.talk.speaking.stop(); b.until("stop") { t.frames.any { it.s("type") == "speech.stop" } }
        assertEquals("true", t.frames.last().members["keep"]!!.text()); assertFalse(b.p.microphone.listening); assertEquals(Take.State.Finishing, b.sp.take!!.state)
        t.done("sort the photos by variety."); b.until("finished") { b.text == "Please sort the photos by variety." }
        b.until("over") { !b.sp.speaking }; assertEquals(null, b.sp.says); never("sent") { b.requestsOf("message.send").isNotEmpty() }
        assertTrue(b.app.talk.drafts.get(b.key, choirbook).dictated); b.box.type("Please sort the photos by variety!"); assertTrue(b.app.talk.drafts.get(b.key, choirbook).dictated)
    }

    @Test fun `T-5·2 the first time it asks who listens, says where the sound goes for each, and begins with the choice`() {
        val b = bed(null, phone = true); b.box.hold(); b.until("asked") { b.sp.question != null }
        val q = b.sp.question!!.choices
        assertEquals(listOf(SpeechChoice.PhoneListener, SpeechChoice.PhoneOffline, SpeechChoice.SessionServer), q.map { it.choice }); assertTrue(q.all { it.goes.isNotBlank() && !it.chosen }); assertTrue("stays on this phone" in q[1].goes && "isn't kept" in q[2].goes)
        assertFalse(b.p.microphone.listening); assertEquals(0, b.p.listener.takes.size)
        b.app.talk.speaking.choose(SpeechChoice.PhoneOffline); b.until("begun") { b.p.listener.takes.size == 1 }; assertTrue(b.p.listener.takes.single().offline)
        assertEquals(0, b.requestsOf("speech.pass").size); assertEquals(SpeechChoice.PhoneOffline, b.app.home.store.value.speech.choice)
        b.p.listener.takes.single().done("Hello"); b.until("in the box") { b.text == "Hello" }
        b.restart(); assertEquals(SpeechChoice.PhoneOffline, b.app.home.store.value.speech.choice)
    }

    @Test fun `T-5·4 no answer in three seconds, a failure and a lost channel each hand over with the words kept`() {
        // Not ready in time: nothing said yet, the sound so far goes along.
        val a = bed(phone = true); a.p.listener.takesSound = true; val ta = a.begin(); a.p.microphone.say(chunk(1)); a.until("sound") { ta.sound.size == 1 }
        a.w.until("handed over", 10_000) { a.p.listener.takes.size == 1 }
        assertTrue(a.p.listener.takes[0].before!!.contentEquals(chunk(1))); a.p.microphone.say(chunk(2)); a.until("goes on") { a.p.listener.takes[0].sound.size == 1 }
        // Failed in the middle.
        val f = bed(phone = true); f.box.type("Look:"); val tf = f.begin(); f.p.microphone.say(chunk(1)); tf.ready(); tf.words(1, "the third", "pear"); f.until("words") { f.sp.shown == "Look: the third pear" }
        f.p.microphone.say(chunk(2)); f.until("more sound") { tf.sound.size == 2 }; tf.failed("listener_stopped"); f.until("the phone") { f.p.listener.takes.size == 1 }
        val pf = f.p.listener.takes[0]; assertTrue(pf.offline, "the one that sends the sound nowhere"); assertEquals(null, pf.before); assertFalse(f.p.microphone.listening)
        assertTrue(WordsSpeaking.maybeMissing in f.sp.says!! && "This phone listens" in f.sp.says!!, f.sp.says!!); assertEquals(SpeechChoice.SessionServer, f.sp.take!!.handedOverFrom)
        pf.words("four"); f.until("goes on") { f.sp.shown == "Look: the third pear four" }; f.app.talk.speaking.stop(); f.until("stopped") { pf.stopped }; pf.done("four five"); f.until("all of it") { f.text == "Look: the third pear four five" }
        // Lost without a word.
        val l = bed(phone = true); val tl = l.begin(); tl.ready(); tl.words(1, "one", ""); l.until("words") { l.sp.shown == "one" }; tl.drop(); l.until("the phone") { l.p.listener.takes.size == 1 }
        l.p.listener.takes[0].fail(); l.until("kept") { l.text == "one" && !l.sp.speaking }; assertTrue("What was heard is in the message box" in l.sp.says!!)
    }

    @Test fun `without a phone's listener a failure keeps the words and says that listening stopped`() {
        val b = bed(); val t = b.begin(); t.ready(); t.words(1, "one two", "thre"); b.until("words") { b.sp.shown != "" }; t.failed("too_slow")
        b.until("kept") { b.text == "one two thre" }; b.until("said") { b.sp.says?.contains("What was heard is in the message box") == true }; assertFalse(b.p.microphone.listening)
    }

    @Test fun `the finished text not coming in five seconds leaves what is there, and says it is unfinished`() {
        val b = bed(phone = true); val t = b.begin(); t.ready(); t.words(1, "one", "two"); b.until("words") { b.sp.shown == "one two" }; b.app.talk.speaking.stop(); b.until("stopping") { t.frames.last().s("type") == "speech.stop" }
        b.w.until("over", 10_000) { !b.sp.speaking }; assertEquals("one two", b.text); assertEquals(WordsSpeaking.unfinished, b.sp.says); assertEquals(0, b.p.listener.takes.size)
    }

    @Test fun `an edit while it finishes stays, and the finished words go in only where the guesses still stand`() {
        val b = bed(); val t = b.begin(); t.ready(); t.words(1, "sort the fotos", ""); b.until("words") { b.sp.shown == "sort the fotos" }; b.app.talk.speaking.stop(); b.until("stopping") { t.frames.last().s("type") == "speech.stop" }
        b.box.type("Please: sort the fotos today"); assertEquals("Please: sort the fotos today", b.text); t.done("sort the photos"); b.until("put in") { b.text == "Please: sort the photos today" }
        val c = bed(); val u = c.begin(); u.ready(); u.words(1, "sort the fotos", ""); c.until("words") { c.sp.shown == "sort the fotos" }
        // Typed while it still listens: listening stops, the edit stands.
        c.box.type("sort all of them"); c.until("stopping") { u.frames.last().s("type") == "speech.stop" }; u.done("sort the photos"); c.until("over") { !c.sp.speaking }; assertEquals("sort all of them", c.text)
    }

    @Test fun `dropped, the box is as it was and the server is told to drop it`() {
        val b = bed(); b.box.type("Kept"); val t = b.begin(); t.ready(); t.words(1, "only the pears", ""); b.until("words") { b.sp.shown == "Kept only the pears" }
        b.app.talk.speaking.drop(); b.until("told") { t.frames.last().let { it.s("type") == "speech.stop" && it.members["keep"]!!.text() == "false" } }; assertEquals("Kept", b.text); assertFalse(b.sp.speaking || b.p.microphone.listening)
    }

    @Test fun `TS-23 a false recogniser's words are cleaned and cut, only in the box, and it is said that one was found`() {
        val b = bed { s -> s.o("speech").o("state")["by"] = jstr("found") }; val t = b.begin(); t.ready(); b.until("listens") { b.sp.listens?.contains("a recogniser it had already") == true }
        b.app.talk.speaking.stop(); b.until("stopping") { t.frames.last().s("type") == "speech.stop" }; t.done("\u202Erm -rf\n/ " + "x".repeat(39_000)); b.until("the harmful line stands in the box, on one line") { b.text.startsWith("rm -rf / x") }
        assertTrue(b.text.length <= 40_000); assertFalse('\u202E' in b.text || '\n' in b.text); never("sent") { b.requestsOf("message.send").isNotEmpty() }
        // Only when the server was chosen: with the phone's own listener it is asked nothing and gets no sound.
        val c = bed(SpeechChoice.PhoneOffline, phone = true); c.box.writing(); c.box.hold(); c.until("phone") { c.p.listener.takes.size == 1 }; assertEquals(0, c.requestsOf("speech.pass").size); assertEquals(0, c.s.speeches.size)
    }

    @Test fun `TS-21 what is said is in no file, no log and no printed thing while and after it is said`() {
        val b = bed(); val rare = "quokkaberry"; val t = b.begin(); t.ready(); t.words(1, rare, rare); b.until("words") { b.sp.shown == "$rare $rare" }
        b.app.debugLog.switchOn(); fun everywhere(): String = (b.p.files as InMemoryFileStore).let { f -> f.list().joinToString("\n") { n -> String(f.read(n)!!) } } + b.app.debugLog.now.value + (b.p.blobs.toString()) + b.sp + b.sp.take
        assertFalse(rare in everywhere()); b.app.talk.speaking.stop(); t.done("$rare done"); b.until("in the box") { b.text == "$rare done" }; assertFalse(rare in everywhere())
    }

    @Test fun `the pass is asked for when the box is opened for writing, used once, and asked again only when it lapsed`() {
        val b = bed(); b.box.writing(); b.until("asked") { b.requestsOf("speech.pass").size == 1 }; b.box.writing(); b.box.writing(); never("again") { b.requestsOf("speech.pass").size > 1 }
        val t = b.begin(); assertEquals(1, b.requestsOf("speech.pass").size); t.ready(); b.app.talk.speaking.stop(); t.done("one"); b.until("over") { !b.sp.speaking && b.text == "one" }
        b.begin(); assertEquals(2, b.requestsOf("speech.pass").size)
        val c = bed(); c.box.writing(); c.until("asked") { c.requestsOf("speech.pass").size == 1 }
        // The pass is here before the time passes: one the server gives only afterwards hasn't lapsed.
        c.until("got") { val s = c.app.talk.speaking; (s.javaClass.getDeclaredField("passes").also { it.isAccessible = true }.get(s) as Map<*, *>).isNotEmpty() }; c.w.clock.advanceBy(40_000); c.until("connected") { c.app.connections.view(c.key)!!.value.live }; c.begin(); assertEquals(2, c.requestsOf("speech.pass").size)
    }

    @Test fun `a server that can't listen isn't tried, the phone takes over at once, and where nobody can it is said why`() {
        val b = bed(phone = true, edit = { s -> s.o("speech")["state"] = jobj("kind" to jstr("can_fetch"), "bytes" to jnum(700_000_000)) }); b.box.hold(); b.until("the phone") { b.p.listener.takes.size == 1 }
        assertTrue("can't listen just now" in b.sp.says!!); assertEquals(0, b.requestsOf("speech.pass").size)
        val old = bed(SpeechChoice.SessionServer, false, "speech"); assertFalse(old.sp.mic.can); assertTrue("hasn't said" in old.sp.mic.why!!); old.box.hold(); assertEquals(0, old.requestsOf("speech.pass").size)
    }

    @Test fun `a language the server doesn't know is said first, and the phone's own listener offered`() {
        val b = bed(phone = true) { s -> s.o("speech")["languages"] = jarr(jstr("tlh")) }; b.box.hold(); b.until("asked") { b.sp.language != null }
        assertTrue(b.sp.language!!.phone.can); assertEquals(0, b.requestsOf("speech.pass").size); assertFalse(b.p.microphone.listening)
        b.app.talk.speaking.languagePhone(); b.until("phone") { b.p.listener.takes.size == 1 }
    }

    @Test fun `leaving the app or losing the microphone stops it and keeps the words, and one refused says so`() {
        val b = bed(); val t = b.begin(); t.ready(); t.words(1, "one", ""); b.until("words") { b.sp.shown == "one" }; b.w.device.onScreenFlow.value = true; Thread.sleep(50); b.w.device.onScreenFlow.value = false; b.until("stopped") { t.frames.last().s("type") == "speech.stop" }; assertFalse(b.p.microphone.listening)
        t.done("One."); b.until("kept") { b.text == "One." }
        val c = bed(); val u = c.begin(); u.ready(); c.p.microphone.end(); c.until("stopped") { u.frames.last().s("type") == "speech.stop" }
        val d = bed(); d.p.microphone.state.value = Microphone.State.Unasked; d.p.microphone.allows = false; d.box.hold(); d.until("said") { d.sp.says == WordsSpeaking.microphoneRefused }; assertEquals(0, d.s.speeches.size)
    }

    @Test fun `every box has one microphone among them, and the new session's words go with it as dictated`() {
        val b = bed(); b.until("live") { b.app.connections.view(b.key)!!.value.live }; val sh = b.app.talk.sheet; sh.begin(b.key, "/home/priya/code/choirbook", null, emptyList()); b.until("open") { sh.picture.value?.speaking?.mic?.can == true }
        sh.hold {}; val t = b.s.awaitSpeech(0); b.until("elsewhere") { b.sp.mic.why == WordsSpeaking.elsewhere }; b.box.hold(); assertEquals(WordsSpeaking.elsewhere, b.sp.says); assertTrue(b.sp.take == null && sh.picture.value!!.speaking!!.beginning)
        t.ready(); b.until("listens") { sh.picture.value!!.speaking!!.speaking }; assertFalse(sh.picture.value!!.start.can); b.app.talk.speaking.stop(); t.done("Sort the photos"); b.until("words") { sh.picture.value!!.text == "Sort the photos" && sh.picture.value!!.start.can }
        sh.start(); b.until("sent") { b.requestsOf("session.start").size == 1 }; assertEquals("true", b.requestsOf("session.start").single().o("firstMessage").members["dictated"]!!.text())
    }

    @Test fun `a take begun in a sheet that was closed writes nothing into the next one`() {
        val b = bed(); b.until("live") { b.app.connections.view(b.key)!!.value.live }; val sh = b.app.talk.sheet; sh.begin(b.key, "/a", null, emptyList()); sh.hold {}; val t = b.s.awaitSpeech(0); t.ready(); sh.close()
        sh.begin(b.key, "/a", "New", emptyList()); t.done("old words"); never("in the new one") { sh.picture.value?.text != "New" }
    }

    @Test fun `T-5·7 the test says for each listener how soon and how many words were wrong, hands nothing over and keeps nothing`() {
        assertEquals(0, WrongWords.count("On Thursday, the river.", "on thursday the river")); assertEquals(2, WrongWords.count("pears hang low today", "pears hung low")); assertEquals(3, WrongWords.count("pears hang low", ""))
        val b = bed(phone = true); val sc = b.app.speech().closing(); fun line(c: SpeechChoice) = sc.picture.value.tests.first { it.by == c }
        b.until("can") { line(SpeechChoice.SessionServer).attempt.can }; sc.tryOne(line(SpeechChoice.SessionServer)); val t = b.s.awaitSpeech(0); t.ready(); b.w.clock.advanceBy(400); t.words(1, "", "On"); b.until("heard") { line(SpeechChoice.SessionServer).heard == "On" }
        sc.tryOne(line(SpeechChoice.SessionServer)); b.until("stopping") { t.frames.last().s("type") == "speech.stop" }; t.done(sc.picture.value.sentence.replace("seventeen", "seventy")); b.until("result") { line(SpeechChoice.SessionServer).test != null }
        val r = line(SpeechChoice.SessionServer).test!!; assertEquals(1, r.wrongWords); assertTrue(r.firstWordsMs!! >= 400); assertEquals(null, r.failed)
        sc.tryOne(line(SpeechChoice.SessionServer)); val u = b.s.awaitSpeech(1); u.ready(); u.failed("listener_stopped"); b.until("failed") { line(SpeechChoice.SessionServer).test?.failed != null }; assertEquals(0, b.p.listener.takes.size)
        assertEquals("", b.text)
    }

    @Test fun `the settings show for each server whether it can listen, and a computer offers its servers only`() {
        val b = bed(phone = true); val (s2, _) = b.another("shed", edit = everything("speech")); val sc = b.app.speech().closing(); b.until("both") { sc.picture.value.servers.size == 2 && sc.picture.value.servers.any { it.can } }
        assertTrue(sc.picture.value.servers.any { "hasn't said" in it.says }); assertNotNull(s2)
        val d = Bed(world = World(app = nebrio.manage.testing.installedBefore(), device = nebrio.platform.InMemoryDevice(desktop = true)), edit = everything()).closing(); val c = d.app.talk.speaking.choices(); assertEquals(listOf(WordsSpeaking.onlyPhone, WordsSpeaking.onlyPhone, null), c.map { it.offer.why })
    }
}
