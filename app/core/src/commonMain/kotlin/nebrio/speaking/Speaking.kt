package nebrio.speaking

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import nebrio.connection.ClockTimeoutException
import nebrio.connection.Connections
import nebrio.connection.RouteResult
import nebrio.connection.SpeechChannel
import nebrio.connection.SpeechEnd
import nebrio.connection.deadline
import nebrio.manage.local
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.device.HoldSend
import nebrio.model.device.SpeechPrefs
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.SpeechFrame
import nebrio.model.speech.SpeechStatus
import nebrio.model.speech.Take
import nebrio.model.wire.SpeechPass
import nebrio.platform.AppPlatform
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import nebrio.sending.RequestIds
import nebrio.talk.Offer

/** A text box that can be spoken to. [server]: the one the session is on, or is to be on. [write] gets finished words only, never a guess. */
interface SpokenBox {
    val key: String
    val server: ServerKey?
    fun read(): String
    fun write(text: String)
    /** There is nothing in it that could go: no words, and nothing that goes along with them. */
    val empty: Boolean get() = read().isBlank()
}

/** Sending later, for a box whose words can wait. [why]: it can't be now; null: it can. [open]: shows the choices of when. */
class LaterWay(val why: () -> String?, val open: () -> Unit)

/** Where the choice of who listens, and of what holding Send does, is kept. */
interface SpeechPrefsStore { fun now(): SpeechPrefs; fun set(p: SpeechPrefs) }

@Immutable data class ListenerChoice(val choice: SpeechChoice, val label: String, /** Where the sound goes. */ val goes: String, val chosen: Boolean, val offer: Offer)
/** The first press asks who is to listen, once for the device. */
@Immutable data class ListenerQuestion(val title: String, val says: String, val choices: List<ListenerChoice>)
/** The computer doesn't know the phone's language. [phone]: the phone's own listener takes this one. */
@Immutable data class LanguageQuestion(val says: String, val phone: Offer, val phoneLabel: String, val goOnLabel: String)
/**
 * What stands beside one box. [mic]: whether it can be spoken into now, by holding the key that sends; [label]: the key that ends it. While [shown] isn't null the box shows it in place
 * of its own text, the [guessed] characters before [cursor] drawn as a guess. [listens]: who hears now; [says]: what went otherwise, and what became of the words.
 * [cursor]: where it belongs whenever the text was changed from here; null: nothing to say of it.
 */
@Immutable data class SpeakingBox(val mic: Offer, val label: String, val speaking: Boolean, val take: Take?, val shown: String?, val guessed: Int, val listens: String?, val says: String?, val question: ListenerQuestion?, val language: LanguageQuestion?, val spoken: String,
    val cursor: TextPlace? = null,
    /** What holding Send does here ([Speaking.hold]), as the name of an action. */
    val hold: String = WordsSpeaking.hold(nebrio.model.device.HoldSend.SPEAK),
    /** Begun by holding Send: listening was asked for and hasn't begun, so nothing shows it yet; Send does nothing meanwhile. */
    val beginning: Boolean = false,
    /** Another value than before: listening has begun after Send was held, to be felt once. */
    val knock: String? = null,
    /** Holding speaks, and doesn't ask when to send: the grey words may promise it. */
    val holdSpeaks: Boolean = true) {
    override fun toString() = "SpeakingBox($label, speaking=$speaking, $take)"
}

/**
 * The app's one microphone, for every box (PROTOCOL.md §11.6, DESIGN.md §10.6). One take at a time; its sound and words are in memory only,
 * never in the log or in what a crash says, and nothing is ever sent by itself. A computer that doesn't answer, fails or is lost hands
 * over to the phone's own listener with the words kept. The words of a take are one piece where the cursor stood, and go as one.
 */
class Speaking(private val connections: Connections, private val platform: AppPlatform, private val prefs: SpeechPrefsStore, private val scope: CoroutineScope, private val language: () -> String? = { java.util.Locale.getDefault().toLanguageTag().takeIf { it != "und" } }) {
    /** How a take went, for the test in the settings: moments on the app's clock. */
    internal class Timing(val began: LocalAt) { @Volatile var first: LocalAt? = null; @Volatile var stopped: LocalAt? = null; @Volatile var done: LocalAt? = null; @Volatile var failed: String? = null }
    private class Run(val box: SpokenBox, var take: Take, val server: ServerKey?, val timing: Timing, val alone: Boolean, val held: Boolean, val ended: ((Timing) -> Unit)?) {
        val stop = CompletableDeferred<Unit>()
        /** Where the words go in [Take.before]. */
        val at get() = TextPlace(take.cursor, take.cursor + take.replaces.length)
        /** What a listener before this one made of it: the words go on from there. */
        var earlier = ""
        /** Sound not sent yet, or not yet become words. */
        val fresh = Channel<ByteArray>(Channel.UNLIMITED)
        val waiting = ArrayDeque<ByteArray>()
        var mic: Microphone.Listening? = null
        var phone: PhoneListener.Take? = null
        var channel: SpeechChannel? = null
        var job: Job? = null
        /** The person changed the box by hand: it has the words as they stood then, and shows its own text. */
        var byHand = false
        /** Those words, and where they stand in the box; null: the person changed the words themselves, which are theirs now. */
        var guess = ""
        var piece: TextPlace? = null
        var lead = false
        var trail = false
        var tooLong = false
        var begun = false
        var heard = 0L
        var micEnded = false
        /** Its words are being put in the box: it can't be dropped any more. */
        var closing = false
    }
    private data class S(val asking: SpokenBox? = null, val language: SpokenBox? = null, val says: Pair<String, String>? = null, val turn: Long = 0)
    /** Where the cursor was put in a box; it counts as long as the box has the text it was put in. */
    private class Cursor(val key: String, val text: String, val place: TextPlace)
    private class Pass(val pass: String, val until: LocalAt)

    private val lock = Any()
    private var run: Run? = null
    private var starting: String? = null
    private var cursor: Cursor? = null
    private val state = MutableStateFlow(S())
    private val passes = HashMap<ServerKey, Pass>()
    /** What asking for a pass came to; [says]: why there is none, where the server said. */
    private class Asked(val pass: Pass?, val says: String? = null)
    private val fetching = HashMap<ServerKey, kotlinx.coroutines.Deferred<Asked>>()
    /** Moves whenever anything here did: draw [on] again. */
    val changed: StateFlow<Any> get() = state
    private val clock get() = platform.clock

    init {
        // Left or locked, nobody sees that it listens: it stops, and the words are kept.
        scope.launch(start = CoroutineStart.UNDISPATCHED) { platform.device.onScreen.collect { if (!it) stop() } }
        scope.launch(start = CoroutineStart.UNDISPATCHED) { platform.device.locked.collect { if (it) stop() } }
        scope.launch(start = CoroutineStart.UNDISPATCHED) { platform.microphone.state.collect { poke() } }
    }

    private fun poke() = synchronized(lock) { state.value = state.value.copy(turn = state.value.turn + 1) }
    private fun set(f: (S) -> S) = synchronized(lock) { state.value = f(state.value).let { it.copy(turn = it.turn + 1) } }
    private fun view(key: ServerKey?): ServerView? = key?.let { connections.view(it)?.value }
    private fun name(key: ServerKey?) = view(key)?.name ?: nebrio.manage.WordsCommon.theServer
    internal fun status(key: ServerKey?): SpeechStatus? = view(key)?.picture?.speech

    // ---- who can listen

    /** Why [c] can't listen for [server]; null: it can. */
    private fun cannot(c: SpeechChoice, server: ServerKey?): String? = when (c) {
        SpeechChoice.SessionServer -> when { server == null -> WordsSpeaking.pickServer; view(server)?.live != true -> WordsSpeaking.cantReach(name(server)); status(server)?.canListen != true -> WordsSpeaking.cannot(status(server), name(server)); else -> null }
        SpeechChoice.PhoneListener -> if (platform.device.desktop) WordsSpeaking.onlyPhone else if (platform.listener.can(false, language()) != PhoneListener.Can.Yes) WordsSpeaking.noPhoneListener(platform.device.desktop) else null
        SpeechChoice.PhoneOffline -> if (platform.device.desktop) WordsSpeaking.onlyPhone else if (platform.listener.can(true, language()) != PhoneListener.Can.Yes) WordsSpeaking.noOffline(platform.device.desktop) else null
    }
    /** The phone's listener that goes on for a computer: the one without the internet first, so the sound goes no further than it must. */
    private fun phone(server: ServerKey?): SpeechChoice? = listOf(SpeechChoice.PhoneOffline, SpeechChoice.PhoneListener).firstOrNull { cannot(it, server) == null }
    /** Why nothing here can listen for [server], neither who was chosen nor who would go on in its place; null: somebody can, or can be chosen. */
    private fun nobody(server: ServerKey?): String? {
        val c = prefs.now().choice ?: return if (SpeechChoice.entries.any { cannot(it, server) == null }) null else cannot(SpeechChoice.SessionServer, server)
        return cannot(c, server)?.takeUnless { c == SpeechChoice.SessionServer && phone(server) != null }
    }
    /** The three choices with where the sound goes; the computer's stays choosable where one session's computer can't listen now. */
    fun choices(): List<ListenerChoice> = listOf(SpeechChoice.PhoneListener, SpeechChoice.PhoneOffline, SpeechChoice.SessionServer).map { c ->
        ListenerChoice(c, WordsSpeaking.choice(c, desktop = platform.device.desktop), WordsSpeaking.goes(c, desktop = platform.device.desktop) + if (c == SpeechChoice.SessionServer && phone(null) != null) " " + WordsSpeaking.hands(platform.device.desktop) else "", prefs.now().choice == c, if (c == SpeechChoice.SessionServer) Offer.Yes else cannot(c, null)?.let(Offer::no) ?: Offer.Yes)
    }
    fun choose(c: SpeechChoice) {
        if (choices().first { it.choice == c }.offer.can.not()) return
        prefs.set(prefs.now().copy(choice = c))
        val box = state.value.asking; set { it.copy(asking = null) }
        if (box != null) press(box, held = false)
    }
    /** What holding Send does on this device, and choosing it. */
    val holdSend: HoldSend get() = prefs.now().holdSend
    fun chooseHold(h: HoldSend) { prefs.set(prefs.now().copy(holdSend = h)); poke() }
    fun closeQuestions() = set { it.copy(asking = null, language = null) }

    // ---- the pass, asked for when a box is opened for writing, so that the recogniser is loaded by the first word

    /** Call when [box] gets the cursor. */
    fun opened(box: SpokenBox) { val key = box.server ?: return; if (prefs.now().choice == SpeechChoice.SessionServer && cannot(SpeechChoice.SessionServer, key) == null) scope.launch { fetch(key) } }
    private fun fetch(key: ServerKey): kotlinx.coroutines.Deferred<Asked> = synchronized(lock) {
        passes[key]?.takeIf { it.until > clock.now() }?.let { return CompletableDeferred(Asked(it)) }
        fetching[key]?.let { return it }
        val d = CompletableDeferred<Asked>(); fetching[key] = d
        scope.launch {
            val got = when (val o = runCatching { connections.server(key)?.request(SpeechPass(RequestIds.next())) }.getOrNull()) {
                is Outcome.Succeeded -> Asked(Pass(o.value.pass, (view(key)?.local(o.value.expiresAt) ?: o.value.expiresAt) - PASS_MARGIN))
                is Outcome.Refused -> Asked(null, WordsSpeaking.failed(if (o.refusal.cause == Refusal.Cause.Busy) SpeechFrame.Failed.Why.TooMany else SpeechFrame.Failed.Why.CannotListen, name(key)))
                else -> Asked(null)
            }
            synchronized(lock) { fetching.remove(key); if (got.pass != null) passes[key] = got.pass else passes.remove(key) }
            d.complete(got)
        }
        d
    }
    private fun takePass(key: ServerKey, p: Pass) = synchronized(lock) { if (passes[key] === p) passes.remove(key) }

    // ---- pressing

    /** The person put the cursor at [place] in [box], or selected so much of it: words spoken from now on go there. */
    fun cursor(box: SpokenBox, place: TextPlace) { val text = box.read(); synchronized(lock) { if (run?.let { it.box.key == box.key && !it.byHand } != true) cursor = Cursor(box.key, text, place.within(text.length)) } }
    private fun placeIn(box: SpokenBox, text: String): TextPlace? = synchronized(lock) { cursor?.takeIf { it.key == box.key && it.text == text }?.place }

    /**
     * Send was held in [box]: does what the device is set to, or says in a line at the box why it can't be done. It never does the other thing in its
     * place, and nothing is sent. An empty box has nothing that could go later, so there holding always speaks. [later]: null where what is written can't wait.
     */
    fun hold(box: SpokenBox, later: LaterWay? = null) {
        if (platform.device.locked.value || holds(box.key)) return
        when (holding(box)) {
            HoldSend.SEND_LATER -> { val why = if (later == null) WordsSpeaking.notLater else later.why(); if (why != null) say(box, why) else { say(box, null); later!!.open() } }
            HoldSend.SPEAK -> begin(box, held = true)
        }
    }
    /** The microphone's own key was pressed in [box]: it listens, whatever holding Send does on this device. */
    fun speak(box: SpokenBox) { if (!platform.device.locked.value && !holds(box.key)) begin(box, held = false) }
    private fun begin(box: SpokenBox, held: Boolean) {
        if (synchronized(lock) { run != null || starting != null }) say(box, WordsSpeaking.elsewhere)
        else if (platform.microphone.state.value == Microphone.State.None) say(box, WordsSpeaking.noMicrophone) else press(box, held)
    }
    /** What holding Send does in [box] as it is now. */
    private fun holding(box: SpokenBox): HoldSend = if (box.empty) HoldSend.SPEAK else prefs.now().holdSend
    /** Send was pressed in an empty box: nothing goes, and a line says what the key does when it is held. */
    fun pressedEmpty(box: SpokenBox) { if (synchronized(lock) { run == null && starting == null }) say(box, WordsSpeaking.pressedEmpty) }
    private fun say(box: SpokenBox, says: String?) = set { it.copy(says = says?.let { w -> box.key to w }) }

    /** Begins, or asks first what has to be known. [held]: the key is still down, so nothing is shown until it listens. */
    private fun press(box: SpokenBox, held: Boolean) {
        if (platform.device.locked.value || synchronized(lock) { run != null }) return
        nobody(box.server)?.let { say(box, it); return }
        val choice = prefs.now().choice ?: return set { it.copy(asking = box, says = null) }
        // What isn't there, or not in this language, isn't begun and then given up: the phone's listener begins at once, and that is said.
        val why = cannot(choice, box.server)
        if (why != null) {
            val other = if (choice == SpeechChoice.SessionServer) phone(box.server) else null
            if (other != null) begin(box, other, SpeechChoice.SessionServer, WordsSpeaking.took(why, WordsSpeaking.listens(other, "", desktop = platform.device.desktop)), held = held)
            return
        }
        if (choice == SpeechChoice.SessionServer && unknownLanguage(box.server) != null) { set { it.copy(language = box, says = null) }; return }
        begin(box, choice, held = held)
    }
    private fun unknownLanguage(server: ServerKey?): String? {
        val mine = language() ?: return null; val known = status(server)?.languages.orEmpty()
        return if (known.isEmpty() || known.any { it.substringBefore('-').equals(mine.substringBefore('-'), true) }) null else java.util.Locale.forLanguageTag(mine).getDisplayLanguage(java.util.Locale.ENGLISH)
    }
    fun languagePhone() { val box = state.value.language ?: return; val c = phone(box.server) ?: return; set { it.copy(language = null) }; begin(box, c) }
    fun languageGoOn() { val box = state.value.language ?: return; set { it.copy(language = null) }; begin(box, SpeechChoice.SessionServer) }

    /** No more is said: the finished text follows. */
    fun stop() {
        val r = synchronized(lock) { run?.also { r -> if (r.stop.isCompleted) return; r.take = r.take.copy(state = Take.State.Finishing); r.timing.stopped = clock.now() } } ?: return
        endMic(r); r.stop.complete(Unit); poke()
    }
    /** Every word of this take goes, and what was selected comes back; earlier takes, files and what the person typed stay. */
    fun drop() {
        val r = synchronized(lock) { run?.takeIf { !it.closing }?.also { run = null } } ?: return
        r.stop.complete(Unit); endMic(r); r.channel?.stop(r.take.takeId, false); r.phone?.drop(); r.job?.cancel()
        if (!r.byHand) { if (r.box.read() == r.take.before) put(r.box, r.take.before, r.at) }
        else standing(r, r.box.read())?.let { p -> val left = InTheBox.without(r.box.read(), p, r.take.replaces, r.lead, r.trail); r.box.write(left.text); put(r.box, left.text, TextPlace(left.start, left.end)) }
        poke()
    }
    private fun put(box: SpokenBox, text: String, place: TextPlace) = synchronized(lock) { cursor = Cursor(box.key, text, place) }
    /** Where the words stand in a box changed by hand, if they still stand there as they were. */
    private fun standing(r: Run, now: String): TextPlace? {
        r.piece?.let { p -> if (p.end <= now.length && now.substring(p.start, p.end) == r.guess) return p }
        if (r.piece == null || r.guess.isEmpty()) return null
        val at = now.indexOf(r.guess); return if (at >= 0 && now.indexOf(r.guess, at + 1) < 0) TextPlace(at, at + r.guess.length) else null
    }
    /** The person changed the box's text by hand. True: it was taken in here, and the box has it. */
    fun edited(box: SpokenBox, text: String): Boolean {
        // "Nothing is written yet" is over with the first letter.
        if (text.isNotBlank()) set { s -> if (s.says == box.key to WordsSpeaking.pressedEmpty) s.copy(says = null) else s }
        val was = box.read()
        val (r, now) = synchronized(lock) {
            val r = run?.takeIf { it.box.key == box.key && !it.closing } ?: return false
            val c = if (r.byHand) r.piece?.let { InTheBox.changed(was, it, text) } ?: InTheBox.Changed(text, null)
            else { val p = InTheBox.put(r.take.before, r.at, said(r.take)); r.byHand = true; r.guess = p.text.substring(p.start, p.end); r.lead = p.lead; r.trail = p.trail; InTheBox.changed(p.text, TextPlace(p.start, p.end), text) }
            r.piece = c.piece; r to c.text
        }
        r.box.write(now)   // never under the lock: a box has a lock of its own, and draws this
        stop(); poke(); return true
    }
    /** The box is being spoken to, or is about to be: nothing of it may be sent. */
    fun holds(boxKey: String): Boolean = holding() == boxKey
    /** The box that is being spoken to, or is about to be. */
    internal fun holding(): String? = synchronized(lock) { run?.box?.key ?: starting }

    // ---- a take

    private fun said(t: Take) = t.heard + t.guess
    /** Text from a recogniser is words for a box and nothing else: what hides or turns it goes, and it is cut (TS-23). */
    private fun clean(s: String): String {
        // The marks that vowels of many scripts are written with stay.
        return nebrio.isolated.Drafts.clean(s.take(MOST).replace('\n', ' ').replace('\r', ' ').replace('\t', ' ')).text
    }

    /** [alone]: for the test: no other listener goes on, and [ended] hears how it went. */
    internal fun begin(box: SpokenBox, by: SpeechChoice, from: SpeechChoice? = null, says: String? = null, alone: Boolean = false, held: Boolean = false, ended: ((Timing) -> Unit)? = null) {
        synchronized(lock) { if (run != null || starting != null) return; starting = box.key }
        set { it.copy(says = says?.let { w -> box.key to w }, asking = null, language = null) }
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            var why: String? = null
            try {
                var st = platform.microphone.state.value
                if (st == Microphone.State.Unasked) st = platform.microphone.ask()
                why = when (st) { Microphone.State.Granted -> null; Microphone.State.None -> WordsSpeaking.noMicrophone; else -> WordsSpeaking.microphoneRefused }
                if (why == null) {
                    val text = box.read(); val at = placeIn(box, text) ?: TextPlace(text.length)
                    val r = Run(box, Take(RequestIds.next().value, by, from, text, at.start, text.substring(at.start, at.end), "", "", Take.State.Starting), box.server, Timing(clock.now()), alone, held, ended)
                    synchronized(lock) { run = r; starting = null; r.job = scope.launch(start = CoroutineStart.LAZY) { go(r) } }
                    poke(); r.job!!.start()
                }
            } finally { synchronized(lock) { if (starting == box.key) starting = null } }
            if (why != null) { set { it.copy(says = box.key to why) }; ended?.invoke(Timing(clock.now()).also { it.failed = why }) }
        }
    }

    private suspend fun go(r: Run) {
        try { if (r.take.by == SpeechChoice.SessionServer) server(r) else phone(r, null) }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { finish(r, null, WordsSpeaking.stopped(WordsSpeaking.phoneFailed(platform.device.desktop))) }   // no words of it in any log
        finally { endMic(r); r.channel?.close() }
    }

    private fun startMic(r: Run): Boolean {
        val m = platform.microphone.listen({ b ->
            val tooMuch = synchronized(lock) { if (r.micEnded || run !== r) return@listen; r.heard += b.size; r.fresh.trySend(b); r.heard >= SpeechFrame.MaxSeconds * 2L * SpeechFrame.Rate }
            if (tooMuch) { r.tooLong = true; stop() }
        }, { if (synchronized(lock) { run === r && !r.micEnded }) stop() }) ?: return false
        val late = synchronized(lock) { r.mic = m; r.micEnded || run !== r }
        if (late) m.stop()
        return true
    }
    private fun endMic(r: Run) { val m = synchronized(lock) { r.micEnded = true; r.mic.also { r.mic = null } }; runCatching { m?.stop() }; r.fresh.close() }

    private suspend fun server(r: Run) {
        lastN = 0
        val key = r.server!!; val name = name(key); val id = r.take.takeId
        if (!startMic(r)) return finish(r, null, WordsSpeaking.couldNotBegin)
        val ch = try { clock.deadline(clock.now() + SpeechFrame.ReadyWithinMs) { open(key) } } catch (e: ClockTimeoutException) { Opened(null, null) }.let { it.channel ?: return handOver(r, it.says ?: WordsSpeaking.unreadable(name)) }
        synchronized(lock) { r.channel = ch }
        ch.start(id, language())
        var until: LocalAt? = clock.now() + SpeechFrame.ReadyWithinMs
        var ready = false; var stopped = false
        while (true) {
            // One thing at a time, so what was said before the stop is on its way before it.
            val x: Any = try {
                val wait: suspend () -> Any = { select<Any> {
                    ch.frames.onReceiveCatching { it.getOrNull() ?: End }
                    if (!stopped) r.fresh.onReceiveCatching { it.getOrNull() ?: NoMoreSound }
                } }
                until?.let { clock.deadline(it) { wait() } } ?: wait()
            } catch (e: ClockTimeoutException) { Late }
            when (x) {
                is ByteArray -> { synchronized(lock) { r.waiting += x }; ch.sound(x) }
                NoMoreSound -> { stopped = true; stop(); ch.stop(id, true); until = clock.now() + SpeechFrame.DoneWithinMs }
                Late -> return if (stopped) { if (nothing(r)) handOver(r, WordsSpeaking.unreadable(name)) else finish(r, null, WordsSpeaking.unfinished) } else handOver(r, WordsSpeaking.unreadable(name))
                End -> { val e = ch.ended.await(); return handOver(r, if (e is SpeechEnd.Closed && e.code == nebrio.connection.CloseCodes.Removed) WordsSpeaking.removed(platform.device.desktop) else WordsSpeaking.lost(name)) }
                is SpeechFrame.Ready -> if (x.takeId == id) { if (!ready && !stopped) until = null; ready = true; listening(r) }
                is SpeechFrame.Words -> if (x.takeId == id) { if (!ready && !stopped) until = null; ready = true; synchronized(lock) { r.waiting.clear() }; words(r, x.n, x.heard, x.guess) }
                is SpeechFrame.Done -> if (x.takeId == id) return finish(r, x.text, null)
                is SpeechFrame.Failed -> if (x.takeId == id) return if (x.why == SpeechFrame.Failed.Why.TooLong) { r.tooLong = true; finish(r, null, null) } else handOver(r, WordsSpeaking.failed(x.why, name))
                else -> Unit
            }
        }
    }
    private class Opened(val channel: SpeechChannel?, val says: String?)
    private suspend fun open(key: ServerKey): Opened {
        // A pass kept since the box was opened may have been used or lapsed on the way: one more is asked for, never a third.
        repeat(2) {
            val a = fetch(key).await(); val p = a.pass ?: return Opened(null, a.says)
            takePass(key, p)
            when (val o = connections.server(key)?.routes?.openSpeech(p.pass)) { is RouteResult.Ok -> return Opened(o.value, null); is RouteResult.TurnedDown -> Unit; else -> return Opened(null, null) }
        }
        return Opened(null, null)
    }
    private var lastN = 0
    private fun listening(r: Run) { synchronized(lock) { r.begun = true; if (r.take.state == Take.State.Starting) r.take = r.take.copy(state = Take.State.Listening) }; poke() }
    private fun words(r: Run, n: Int, heard: String, guess: String) {
        synchronized(lock) {
            if (n > 1 && n <= lastN && r.timing.first != null) return; lastN = n   // an older reading, come late
            val s = InTheBox.joined(r.earlier, clean(heard)); val c = clean(guess); r.begun = true
            if ((heard + guess).isNotBlank() && r.timing.first == null) r.timing.first = clock.now()
            if (!r.byHand) r.take = r.take.copy(heard = s, guess = if (s.isEmpty() || c.isEmpty() || s.last().isWhitespace() || c.first().isWhitespace()) c else " $c", state = if (r.take.state == Take.State.Starting) Take.State.Listening else r.take.state)
        }
        poke()
    }
    /** Nothing of the whole take became words, by whoever listened. */
    private fun nothing(r: Run) = synchronized(lock) { (r.take.heard + r.take.guess).isBlank() }

    /** The computer can't go on. What was said stays; the phone's listener goes on from there, with the sound that hadn't become words where it takes any. */
    private suspend fun handOver(r: Run, why: String) {
        runCatching { r.channel?.close() }
        val by = if (r.alone) null else phone(r.server)
        val (stopped, sound) = synchronized(lock) {
            while (true) r.waiting += r.fresh.tryReceive().getOrNull() ?: break
            r.stop.isCompleted to r.waiting.toList().also { r.waiting.clear() }
        }
        val gives = platform.listener.takesSound && sound.isNotEmpty()
        if (by == null || stopped && !gives) return finish(r, null, if (sound.isNotEmpty() && !nothing(r)) WordsSpeaking.stopped(why) + " " + WordsSpeaking.maybeMissing else if (nothing(r)) WordsSpeaking.cutBeforeAnything(why) else WordsSpeaking.stopped(why), failed = why)
        set { it.copy(says = r.box.key to WordsSpeaking.took(why, WordsSpeaking.listens(by, "", desktop = platform.device.desktop)) + if (gives || sound.isEmpty()) "" else " " + WordsSpeaking.maybeMissing) }
        synchronized(lock) { r.take = r.take.copy(by = by, handedOverFrom = SpeechChoice.SessionServer, heard = said(r.take).trim(), guess = ""); r.earlier = r.take.heard }
        phone(r, if (gives) join(sound) else null)
    }
    private fun join(l: List<ByteArray>): ByteArray { val o = ByteArray(l.sumOf { it.size }); var at = 0; for (b in l) { b.copyInto(o, at); at += b.size }; return o }

    private suspend fun phone(r: Run, before: ByteArray?) {
        // Given sound, it hears through our microphone, which goes on; otherwise it needs the microphone for itself.
        if (before == null) synchronized(lock) { r.mic.also { r.mic = null } }?.let { m -> runCatching { m.stop() } }
        val heard = Channel<PhoneListener.Heard>(Channel.UNLIMITED)
        val t = platform.listener.listen(r.take.by == SpeechChoice.PhoneOffline, language(), before) { heard.trySend(it) } ?: return finish(r, null, if (nothing(r)) WordsSpeaking.couldNotBegin else WordsSpeaking.stopped(WordsSpeaking.phoneFailed(platform.device.desktop)), failed = WordsSpeaking.couldNotBegin)
        val gone = synchronized(lock) { r.phone = t; run !== r }
        if (gone) { t.drop(); return }
        listening(r)
        var stopped = false; var until: LocalAt? = null; var n = 0
        lastN = 0
        while (true) {
            val x: Any = try {
                val wait: suspend () -> Any = { select<Any> {
                    if (!stopped) { if (before != null) r.fresh.onReceiveCatching { it.getOrNull() ?: NoMoreSound } else r.stop.onAwait { NoMoreSound } }
                    heard.onReceive { it }
                } }
                until?.let { clock.deadline(it) { wait() } } ?: wait()
            } catch (e: ClockTimeoutException) { Late }
            when (x) {
                is ByteArray -> t.sound(x)
                NoMoreSound -> { stopped = true; until = clock.now() + SpeechFrame.DoneWithinMs; t.stop() }
                Late -> { t.drop(); return finish(r, null, if (nothing(r)) WordsSpeaking.nothingHeard else WordsSpeaking.unfinished) }
                is PhoneListener.Heard.Words -> words(r, ++n, "", x.text)
                is PhoneListener.Heard.Done -> return finish(r, x.text, null)
                PhoneListener.Heard.Failed -> return finish(r, null, if (nothing(r)) WordsSpeaking.phoneFailed(platform.device.desktop) else WordsSpeaking.stopped(WordsSpeaking.phoneFailed(platform.device.desktop)), failed = WordsSpeaking.phoneFailed(platform.device.desktop))
            }
        }
    }

    /** The take is over. [text]: finished, in place of what was shown; null: what is shown stays. */
    private fun finish(r: Run, text: String?, says: String?, failed: String? = null) {
        endMic(r)
        synchronized(lock) { if (run !== r || r.closing) return; r.closing = true }
        val t = r.take; val done = text?.let { InTheBox.joined(r.earlier, clean(it).trim()) }; val was = r.box.read()
        if (!r.byHand) {
            // Words that came back to the box meanwhile stay: ours go where the cursor stood beside them.
            val at = if (was == t.before) InTheBox.Changed(was, r.at) else InTheBox.changed(t.before, r.at, was)
            val p = InTheBox.put(at.text, at.piece ?: TextPlace(at.text.length), done ?: said(t))
            if (p.text != was) r.box.write(p.text)
            put(r.box, p.text, if (p.start == p.end) at.piece ?: TextPlace(p.end) else TextPlace(p.end))
        }
        // Changed by hand while it finished: the finished words go in only where the guesses still stand as they were.
        else if (!done.isNullOrEmpty()) standing(r, was)?.let { at -> val p = InTheBox.put(was, at, done); r.box.write(p.text); put(r.box, p.text, TextPlace(p.end)) }
        if (done != null) { r.timing.done = clock.now(); if (done.isNotEmpty() && r.timing.first == null) r.timing.first = r.timing.done }
        r.timing.failed = failed ?: says.takeIf { done == null }
        val none = (done ?: said(t)).isBlank()
        val note = if (r.tooLong) WordsSpeaking.tooLong(!none) else says ?: if (done != null && none) WordsSpeaking.nothingHeard else null
        synchronized(lock) { run = null; set { it.copy(says = note?.let { w -> r.box.key to w } ?: it.says?.takeIf { p -> p.first == r.box.key }) } }
        r.ended?.invoke(r.timing)
    }

    // ---- drawn

    /** What stands beside [box] now; draw it again when [changed] moves. */
    fun on(box: SpokenBox): SpeakingBox { val text = box.read(); return synchronized(lock) {
        val s = state.value; val r = run?.takeIf { it.box.key == box.key }; val t = r?.take
        val other = run != null && r == null
        val mic = when { platform.microphone.state.value == Microphone.State.None -> Offer.no(WordsSpeaking.noMicrophone); other -> Offer.no(WordsSpeaking.elsewhere)
            t?.state == Take.State.Finishing -> Offer.no(WordsSpeaking.finishing)
            r == null -> nobody(box.server)?.let(Offer::no) ?: Offer.Yes; else -> Offer.Yes }
        val listens = t?.let { x -> if (x.by == SpeechChoice.SessionServer && (status(box.server)?.state as? SpeechStatus.State.Ready)?.by == SpeechStatus.State.Ready.By.Found) WordsSpeaking.found(name(box.server)) else WordsSpeaking.listens(x.by, name(box.server), desktop = platform.device.desktop) }
        val put = t?.let { if (r.byHand) null else InTheBox.put(it.before, r.at, said(it)) }; val beginning = r != null && r.held && !r.begun
        val says = s.says?.takeIf { it.first == box.key }?.second
        val st = when (t?.state) { Take.State.Starting -> WordsSpeaking.starting; Take.State.Listening -> WordsSpeaking.listening; Take.State.Finishing -> WordsSpeaking.finishing; else -> null }
        SpeakingBox(mic, if (t != null) WordsSpeaking.stop else WordsSpeaking.speak, t != null && !beginning, t, put?.text, if (put == null) 0 else t.guess.trimEnd().length.coerceAtMost(put.end - put.start), listens, says,
            if (s.asking?.key == box.key) ListenerQuestion(WordsSpeaking.ask, WordsSpeaking.askSays, choices()) else null,
            if (s.language?.key == box.key) LanguageQuestion(WordsSpeaking.language(unknownLanguage(box.server) ?: "this language", name(box.server)), phone(box.server)?.let { Offer.Yes } ?: Offer(false, null), WordsSpeaking.usePhone(platform.device.desktop), WordsSpeaking.goOn) else null,
            listOfNotNull(st, listens, says, mic.why).joinToString(". ").ifEmpty { WordsSpeaking.speak },
            if (put == null) placeIn(box, text) else if (put.start == put.end) r.at else TextPlace(put.end), if (box.empty) WordsSpeaking.speak else WordsSpeaking.hold(prefs.now().holdSend), beginning, t?.takeId?.takeIf { r.held && r.begun }, holding(box) == HoldSend.SPEAK)
    } }

    /** Only while the app is told to: everything of a take goes when the app closes. */
    fun close() = drop()

    private object End; private object NoMoreSound; private object Late
    private companion object {
        /** Characters of one take: more than fifteen minutes of the fastest speaker (300 words a minute, 6 letters and a blank each, make 31,500). */
        const val MOST = 40_000
        /** A pass is used no later than this before it lapses: the way there takes time. */
        const val PASS_MARGIN = 2_000L
    }
}
