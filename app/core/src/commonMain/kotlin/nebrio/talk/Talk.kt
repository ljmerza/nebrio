package nebrio.talk

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import nebrio.platform.Clock
import nebrio.connection.Connections
import nebrio.platform.FileStore
import nebrio.home.PassingNotes
import nebrio.home.Whereabouts
import nebrio.home.ReadMarks
import nebrio.manage.Standing
import nebrio.model.common.At
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerView
import nebrio.model.wire.Request
import nebrio.sending.RequestPolicies
import nebrio.sending.WhenLost

/**
 * The mind of a session's screens: the chat, asks and terminal menus, writing, starting,
 * changing and the terminal. Everything outside comes in here: the connection piece ([connections]), time ([clock]),
 * disk ([files]), the platform, and the other parts by their interfaces.
 *
 * ```kotlin
 * val talk = Talk(connections, ticker, files, appScope, platform, whereabouts, notes, standing, readMarks, log)
 * talk.askReplies                     // for Home's cards, notifications, the widget, the desktop
 * talk.newSessions.begin(key, null, "fix the importer", emptyList())
 * val screen = talk.session(key, SessionId("6b1f0e2a-orchard"))
 * screen.picture.collect { draw(it) }
 * screen.asks.allowOnce(askId)
 * ```
 */
class Talk(
    val connections: Connections,
    val ticker: Ticker,
    val files: FileStore,
    parentScope: CoroutineScope,
    val platform: AppPlatform,
    val whereabouts: Whereabouts,
    val notes: PassingNotes,
    val standing: Standing,
    val readMarks: ReadMarks,
    val log: TalkLog = MemoryTalkLog(),
    /** The person's own choices (Enter, the line at the top); the device's defaults when none are given. */
    val personal: StateFlow<nebrio.manage.PersonalChoices> = kotlinx.coroutines.flow.MutableStateFlow(nebrio.manage.PersonalChoices.defaults(platform.device.desktop)),
    /** Where a file named in a chat opens (the app's one viewer); none: such names aren't offered. */
    val viewer: FilePage? = null,
    /** Where the boxes and the sheet are kept while the system may end the app; none: they aren't. */
    val saved: SavedParts? = null,
    /** How the app makes sure of the owner; without one given, in words. */
    val owner: nebrio.window.OwnerMind = nebrio.window.OwnerMind(platform.owner),
    /** Where the choice of who listens is kept; without one given, only while the app runs. */
    speechPrefs: nebrio.speaking.SpeechPrefsStore = object : nebrio.speaking.SpeechPrefsStore {
        @Volatile private var p = nebrio.model.device.SpeechPrefs(null)
        override fun now() = p
        override fun set(p: nebrio.model.device.SpeechPrefs) { this.p = p }
    },
    /** Told of each "Doesn't count" pressed here: a session that rests because of it is news to every other device, and none to this one (PROTOCOL.md §11.18). */
    internal val saidDoesntCount: (ServerKey, SessionId) -> Unit = { _, _ -> },
    /** The starters of a server's sessions that are on its list no more, as Home knows them. */
    internal val starters: (ServerKey) -> Map<SessionId, nebrio.model.sessions.HistoryItem> = { emptyMap() },
) {
    val clock: Clock get() = platform.clock
    internal val scope = CoroutineScope(parentScope.coroutineContext + SupervisorJob(parentScope.coroutineContext[Job]))
    internal val store = TalkStore(files)
    private val screens = HashMap<Pair<ServerKey, SessionId>, ViewedSession>()

    /** The phone's clock, moved on every second: durations and countdowns are worked out against it. */
    val ticks: StateFlow<LocalAt> get() = ticker.now

    internal val answers = Answers(this)
    /** Answering an ask from outside its chat. */
    val askReplies: AskReplies get() = answers

    /** Copies [text] and says so. */
    fun copyText(text: String) { platform.clipboard.copy(text); notes.say(Words.copied()) }

    /** The app's one microphone, for every box that takes words. */
    val speaking = nebrio.speaking.Speaking(connections, platform, speechPrefs, scope)

    /** The sheet for a new session. */
    val sheet: StartSheet = StartSheet(this)
    val newSessions: NewSessions get() = sheet

    /** Opens a session's page from elsewhere (Home's card menu, its note of refused calls). */
    val pages: SessionPages = SessionPages { server, id, page -> session(server, id).show(page) }

    /** Opens a session's screen on its model, its effort or how freely it acts (Home's card menu). */
    val sheets: SessionSheets = SessionSheets { server, id, sheet -> session(server, id).openSheet(sheet) }
    /** The one way to open a session on one of its parts from elsewhere ([SessionOn]). */
    val opener: SessionOpener = SessionOpener { server, id, on ->
        whereabouts.open(nebrio.model.device.LastScreen.Screen.Session(server, id))
        session(server, id).openOn(on)
    }

    /** Drafts of every session's message box, kept while the app runs (STORAGE.md §4.1). */
    internal val drafts = Drafts()

    init {
        answers.start()
        saved?.let { keepDrafts(it) }
        // A server forgotten takes what was kept here for it: choices, commands, chat copies, drafts (STORAGE.md §4.1).
        scope.launch {
            var known: Set<ServerKey>? = null
            connections.views.collect { views ->
                val now = views.map { it.record.key }.toSet()
                known?.minus(now)?.forEach { k ->
                    store.forget(k); drafts.forget(k); sheet.forget(k)
                    synchronized(screens) { screens.keys.filter { it.first == k }.forEach { key -> screens.remove(key)?.close() } }
                }
                known = now
            }
        }
    }

    /**
     * Every box is kept in the saved state whenever it changes (a box sent or cleared is no longer
     * in it); what was given back fills the boxes still empty once the servers kept are known: none of a server no longer
     * paired (CS-61), shared files only while still there to read, uploads only while the outbox still has them unrefused.
     */
    private fun keepDrafts(saved: SavedParts) {
        scope.launch { drafts.all.drop(1).collect { saved.keep(SavedDrafts.Part, SavedDrafts.encode(it)) } }
        // One new-session sheet, for as long as it stands open; what was written in one that was closed waits beside it.
        scope.launch { sheet.picture.drop(1).collect { saved.keep(SheetPart, sheet.savedPart()) } }
        scope.launch { sheet.asideParts.drop(1).collect { saved.keep(AsidePart, it) } }
        scope.launch { saved.restored(AsidePart)?.let { v -> sheet.restoreAside(v, connections.views.first { it.isNotEmpty() }.map { it.record.key }.toSet()) } }
        scope.launch {
            val v = saved.restored(SheetPart) ?: return@launch
            val k = ServerKey((v as? nebrio.model.wire.JsonObject)?.members?.get("server")?.let { (it as? nebrio.model.wire.JsonString)?.value } ?: return@launch)
            // Once its server is back (its agents and models known), or known to be gone.
            val vs = connections.views.first { vs -> vs.isNotEmpty() && vs.none { it.record.key == k && !it.live } }
            if (vs.any { it.record.key == k }) sheet.restore(v) else saved.keep(SheetPart, null)
        }
        scope.launch {
            val back = SavedDrafts.decode(saved.restored(SavedDrafts.Part) ?: return@launch)
            if (back.isEmpty()) return@launch
            val known = connections.views.first { it.isNotEmpty() }.map { it.record.key }.toSet()
            for ((k, b) in back) {
                if (k.first !in known) continue
                val ups = connections.server(k.first)?.outbox?.uploads?.value.orEmpty().associateBy { it.id }
                val kept = b.copy(local = b.local.filter { platform.photos.remains(it) },
                    uploads = b.uploads.filter { u -> ups[u]?.let { it.refusal == null } ?: ups.isEmpty() })
                drafts.update(k.first, k.second) { now -> if (now == Drafts.Box()) kept else now }
            }
        }
    }

    private companion object { const val SheetPart = "talk.sheet"; const val AsidePart = "talk.sheet.aside" }

    /** The screen of one session, made once and kept while the app runs. */
    fun session(server: ServerKey, id: SessionId): ViewedSession = synchronized(screens) {
        screens.getOrPut(server to id) { ViewedSession(this, server, id) }
    }

    /** Shares or pictures handed in for an existing session's box (C-27): they wait in its draft; nothing is sent or uploaded. */
    fun shareInto(server: ServerKey, id: SessionId, files: List<LocalFileRef>, words: String? = null) = drafts.addShared(server, id, files, words)

    /** A no to the agent's question about a folder: the session begun with it ends. Where none is named, none was kept. */
    internal fun endAtTrust(server: ServerKey, q: nebrio.model.common.TrustQuestion) {
        val id = q.sessionId ?: return
        scope.launch { send(server, nebrio.model.wire.EndJob(nebrio.sending.RequestIds.next(), id)) }
    }

    /** Ends everything started here (the app closing). Drafts are lost by design; what must last is on disk. */
    fun close() {
        synchronized(screens) { screens.values.forEach { it.close() }; screens.clear() }
        scope.cancel()
    }

    internal fun markSeen(server: ServerKey, id: SessionId, at: At) = readMarks.shown(server, id, at)

    internal fun view(server: ServerKey): ServerView? = connections.view(server)?.value

    /** True only for a connected server with a fresh picture (CS-62). */
    internal fun live(server: ServerKey): Boolean = connections.canAct(server)

    /**
     * Sends [request] to [server] only (CS-61): a forgotten or unconnected server gets nothing ([Sent.NotSent]). Kinds that
     * are safe to repeat are sent until their outcome is known ([nebrio.sending.Requests.sendUntilKnown]); answers to asks
     * and menu presses are sent once and never repeated by themselves.
     */
    internal suspend fun <T> send(server: ServerKey, request: Request<T>): Sent<T> {
        val s = connections.server(server) ?: return Sent.NotSent(NotSentWhy.Forgotten)
        if (!live(server)) return Sent.NotSent(NotSentWhy.NotConnected)
        log.note("request.${request.type}")
        val policy = RequestPolicies.whenLost(request.type)
        val o = if (policy == WhenLost.RepeatSameId || policy == WhenLost.Reread) s.requests.sendUntilKnown(request) else s.request(request)
        return when (o) {
            is Outcome.Succeeded -> Sent.Ok(o.value, o.repeat)
            is Outcome.Refused -> { log.note("refused.${request.type}"); Sent.Refused(o.refusal) }
            is Outcome.NotKnown -> { log.note("not_known.${request.type}"); Sent.NotKnown(o.why) }
        }
    }

    internal fun notSent(why: NotSentWhy, server: String): String = Words.notSent(why, server, platform.device.desktop)

    /**
     * What a request's [end] leaves on the button that sent it. Only [done] differs everywhere; [lost] where the words for "no word
     * came back" can say what to look at, [refused] where a refusal is a question, or has words of its own there.
     */
    internal inline fun <T> pressOf(end: Sent<T>, server: String, lost: String = Words.notKnownTryAgain(),
                                    refused: (Refusal) -> Press = { Press.Failed(Words.refusal(it)) }, done: (T) -> Press): Press = when (end) {
        is Sent.Ok -> done(end.value)
        is Sent.Refused -> refused(end.refusal)
        is Sent.NotKnown -> Press.NotKnown(lost)
        is Sent.NotSent -> Press.Failed(notSent(end.why, server))
    }
}

enum class NotSentWhy { Forgotten, NotConnected }

/** What became of a request this piece sent: the design's [Outcome], plus "nothing was sent" (CS-61, CS-62). */
sealed interface Sent<out T> {
    data class Ok<T>(val value: T, val repeat: Boolean) : Sent<T>
    data class Refused(val refusal: Refusal) : Sent<Nothing>
    data class NotKnown(val why: Outcome.NotKnown.Why) : Sent<Nothing>
    data class NotSent(val why: NotSentWhy) : Sent<Nothing>
}

/**
 * A button's press as the picture shows it ("a press that is on its way, failed or isn't known to have worked is in
 * the picture too").
 */
sealed interface Press {
    data object Idle : Press
    data object OnItsWay : Press
    /**
     * [restart]: restarting the session is what helps; the button stands beside the sentence ([ChangePart.restart]).
     * [offInternet]: what stands in the way is the internet it had ([ChangesPicture.goWithout]).
     */
    data class Failed(val says: String, val restart: Boolean = false, val offInternet: Boolean = false) : Press
    data class NotKnown(val says: String) : Press
    data class Done(val says: String?) : Press
}

/** Marks the press of [key] as on its way, in one step with looking. False: it already was, so nothing is to be sent a second time. */
internal fun <K> MutableStateFlow<Map<K, Press>>.take(key: K): Boolean {
    while (true) {
        val now = value
        if (now[key] == Press.OnItsWay) return false
        if (compareAndSet(now, now + (key to Press.OnItsWay))) return true
    }
}

/** Something a screen offers, or doesn't now, with why ("what can't be done now is in the picture, with why"). */
data class Offer(val can: Boolean, val why: String?) {
    companion object {
        val Yes = Offer(true, null)
        fun no(why: String) = Offer(false, why)
    }
}
