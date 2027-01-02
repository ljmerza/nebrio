package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.connection.ClockTimeoutException
import nebrio.connection.deadline
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Scope
import nebrio.model.device.Arrival
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.model.sessions.Lookup
import nebrio.model.wire.LookUpSession
import nebrio.sending.RequestIds
import nebrio.talk.LocalFileRef

/** What an arrival from outside is doing while it waits. */
data class ArrivalPicture(val stage: Arrival.Stage, val words: String, val cancel: String)

/** A shortcut on the app's icon: one session, by its name. */
data class Shortcut(val id: String, val label: String, val server: ServerKey, val session: SessionId)

/** One file offered by another app. [offeredBy] is the app offering it; [owner] the app the file belongs to, as the platform tells. */
data class SharedFile(val uri: String, val name: String, val type: String, val offeredBy: String?, val owner: String?,
    /** How it came: shared from another app, pasted, or dropped on the window. */
    val how: How = How.Shared) {
    /** A picture that is [Pasted] or [Dropped] is sent as a picture; one [Shared] stays a file. */
    enum class How { Shared, Pasted, Dropped }
}

/** What a share will put in a message box: a draft, never sent by itself (C-27). */
data class ShareDraft(val text: String?, val files: List<LocalFileRef>)

data class ShareServer(val server: ServerKey, val name: String, val can: Boolean, val why: String?)
data class ShareSession(val sessionId: SessionId, val name: String, val project: String)

/**
 * Something shared into the app looks for its place: a connected server (the one on screen leads), and there a session,
 * or a project for a new one. [refused]: a part of it was sent away at the door (CS-30).
 */
data class SharePicture(
    val title: String,
    val what: String,
    val servers: List<ShareServer>,
    val server: ServerKey?,
    val sessions: List<ShareSession>,
    val projects: List<String>,
    val newSession: String,
    val refused: String?,
    val cancel: String,
)

/**
 * Arriving from outside: notifications, the widget, icon shortcuts, shares and links. Every command arrival is one the
 * app issued itself (CS-29), is bound to its server by key, and is used once: recent apps don't replay it.
 * What was issued lives as long as the process: shortcuts are issued again at start, a notification that outlived the last one is known by [Posted].
 */
class Arrivals internal constructor(private val app: HomeApp) {
    private val clock = app.clock
    private val lock = Any()
    private val byId = HashMap<String, Arrival>()
    private val idOf = HashMap<String, String>()
    private val about = HashMap<String, String>()
    private val random = java.security.SecureRandom()
    private val flow = MutableStateFlow<ArrivalPicture?>(null)
    private val shareFlow = MutableStateFlow<SharePicture?>(null)
    private val shortcutsFlow = MutableStateFlow<List<Shortcut>>(emptyList())
    private var waiting: Job? = null
    private var share: Pair<ShareDraft, ServerKey?>? = null
    /**
     * The share sheet and what it holds change together, and every picture of it is made from both as they are
     * then: otherwise the inputs' watcher could make a picture from a share the person had just sent into a session,
     * and publish it after the sheet had gone: the sheet came back over the session.
     */
    private val shareLock = Any()
    /**
     * The arrival being waited for. Its card is shown, and the app moved, only while it is still the one
     * waited for: after "cancel", or a newer arrival, a wait that was just ending shows and moves nothing.
     */
    private var waitingFor = 0L
    private var refusedNote: String? = null

    val picture: StateFlow<ArrivalPicture?> get() = flow
    val sharing: StateFlow<SharePicture?> get() = shareFlow
    /** The icon's shortcuts now, for the platform to publish. */
    val shortcuts: StateFlow<List<Shortcut>> get() = shortcutsFlow

    internal fun start() {
        app.scope.launch { app.inputs.collect { i ->
            shortcutsFlow.value = shortcuts(i)
            publishShare()
        } }
        app.saved?.let(::keepShare)
    }

    /**
     * A share waiting in its sheet outlives the system ending the app: what it holds and the server
     * chosen are kept in the saved state while the sheet is up, and come back once the servers kept are known (the server
     * only if still paired; files only while still there to read). Sent or cancelled, it is no longer kept.
     */
    private fun keepShare(saved: SavedParts) {
        app.scope.launch {
            var last: nebrio.model.wire.JsonValue? = null
            shareFlow.collect {
                val s = synchronized(shareLock) { share }
                val part = s?.let { (d, k) -> nebrio.talk.J.obj("text" to d.text, "server" to k?.value,
                    "files" to d.files.map { f -> nebrio.talk.J.obj("ref" to f.ref, "name" to f.name, "type" to f.contentType, "kind" to f.kind.name) }) }
                if (part != last) { last = part; saved.keep(SharePart, part) }
            }
        }
        app.scope.launch {
            val v = saved.restored(SharePart) as? nebrio.model.wire.JsonObject ?: return@launch
            val views = app.connections.views.first { it.isNotEmpty() }
            with(nebrio.talk.J) {
                val files = v.list("files").mapNotNull { it as? nebrio.model.wire.JsonObject }.mapNotNull { f ->
                    LocalFileRef(f.s("ref") ?: return@mapNotNull null, f.s("name") ?: "", f.s("type") ?: "",
                        LocalFileRef.Kind.entries.firstOrNull { it.name == f.s("kind") } ?: LocalFileRef.Kind.File)
                }.filter { app.platform.photos.remains(it) }
                val text = v.s("text")?.takeIf { it.isNotBlank() }
                if (files.isEmpty() && text == null) { saved.keep(SharePart, null); return@launch }
                val server = v.s("server")?.let(::ServerKey)?.takeIf { k -> views.any { it.record.key == k } }
                synchronized(shareLock) { if (share == null) share = ShareDraft(text, files) to server }
            }
            publishShare()
        }
    }

    // =================================================================================================================
    // Issuing and looking up

    /** An id for something the app puts outside itself; the same [key] gets the same id until it is used. */
    internal fun issued(key: String, kind: Arrival.Kind, server: ServerKey?, sessionId: SessionId?): String = synchronized(lock) {
        idOf[key]?.let { id -> if (byId[id]?.consumed == false) return id }
        val id = "a-" + random.hex(9)
        byId[id] = Arrival(id, server, sessionId, kind, false, Arrival.Stage.WaitingForServer)
        idOf[key] = id
        about[id] = key
        id
    }

    // ---- Notifications outlive the process that posted them, so their ids do too

    /**
     * A notification this app posted, as it was shown: kept on the device (`home-arrivals.json`, never in backups) so a
     * press after the system ended the app is still one the app issued, answers only what was shown ([ask] and its
     * [digest]) with a button that was on it ([presses]), and is used once. The newest [MaxPosted] are kept.
     */
    internal data class Posted(val arrival: String, val key: String, val server: ServerKey, val sessionId: SessionId?, val ask: String?,
        val digest: String?, val presses: List<String>, val title: String, val text: String, val covered: Boolean, val consumed: Boolean = false,
        /** The agent's last words this notification showed (server time), when it takes a reply (NS-13). */
        val readableAt: Long? = null)

    private val posted = LinkedHashMap<String, Posted>()
    /** Arrivals an earlier process posted and this one hasn't posted again: only these are pressed through [Alerts]' wait. */
    private val fromBefore = HashSet<String>()

    init { loadPosted() }

    private fun loadPosted(): Unit = synchronized(lock) {
        val root = try { app.platform.files.read(PostedFile)?.let { nebrio.model.wire.Json.parse(String(it, Charsets.UTF_8), nebrio.model.wire.JsonLimits.HttpBody) } as? nebrio.model.wire.JsonObject }
            catch (_: Exception) { app.platform.files.setAside(PostedFile, clock.now()); null } ?: return
        with(nebrio.talk.J) {
            for (o in root.list("posted").mapNotNull { it as? nebrio.model.wire.JsonObject }) {
                val p = Posted(o.s("arrival") ?: continue, o.s("key") ?: continue, ServerKey(o.s("server") ?: continue), o.s("session")?.let(::SessionId),
                    o.s("ask"), o.s("digest"), o.strings("presses"), o.s("title") ?: "", o.s("text") ?: "", o.b("covered") ?: false, o.b("consumed") ?: false, o.n("readableAt"))
                posted[p.arrival] = p
                fromBefore += p.arrival
                byId[p.arrival] = Arrival(p.arrival, p.server, p.sessionId, Arrival.Kind.Notification, p.consumed, Arrival.Stage.WaitingForServer)
                about[p.arrival] = p.key
                if (!p.consumed) idOf[p.key] = p.arrival
            }
        }
    }

    /** Under [lock]. Written before anything is done with it, so a press is never used twice, across restarts too. */
    private fun savePosted() {
        while (posted.size > MaxPosted) posted.remove(posted.keys.first())
        val root = nebrio.talk.J.obj("format" to 1, "posted" to posted.values.map { p ->
            nebrio.talk.J.obj("arrival" to p.arrival, "key" to p.key, "server" to p.server.value, "session" to p.sessionId?.value, "ask" to p.ask,
                "digest" to p.digest, "presses" to p.presses, "title" to p.title, "text" to p.text, "covered" to p.covered, "consumed" to p.consumed, "readableAt" to p.readableAt)
        })
        try { app.platform.files.write(PostedFile, nebrio.model.wire.Json.write(root).toByteArray(Charsets.UTF_8)) } catch (_: Exception) { }
    }

    /** A notification as it is posted now (Alerts): kept when it differs from what was kept. */
    internal fun posting(p: Posted): Unit = synchronized(lock) {
        fromBefore -= p.arrival
        if (posted[p.arrival] == p) return
        posted.remove(p.arrival); posted[p.arrival] = p
        savePosted()
    }

    /** Whether [arrival] was posted by an earlier process of the app, and not posted again by this one. */
    internal fun fromBefore(arrival: String): Boolean = synchronized(lock) { arrival in fromBefore }

    /** What a notification of [arrival] showed, if this app posted it (in this process or an earlier one). */
    internal fun posted(arrival: String): Posted? = synchronized(lock) { posted[arrival] }

    /** Uses [arrival] for a press on what an earlier process posted: false if it was used already. Written first. */
    internal fun usePosted(arrival: String): Boolean = synchronized(lock) {
        val p = posted[arrival] ?: return false
        if (p.consumed || byId[arrival]?.consumed == true) return false
        posted[arrival] = p.copy(consumed = true)
        byId[arrival]?.let { byId[arrival] = it.copy(consumed = true) }
        about[arrival]?.let { if (idOf[it] == arrival) idOf.remove(it) }
        savePosted()
        true
    }

    /** A server forgotten: what was posted for it goes from the device too (CS-61). */
    internal fun forgetPosted(k: ServerKey): Unit = synchronized(lock) {
        if (posted.values.none { it.server == k }) return
        posted.values.removeAll { it.server == k }
        savePosted()
    }

    internal fun lookup(id: String): Arrival? = synchronized(lock) { byId[id] }
    /** The notification an arrival belongs to (its key), if it is one. */
    internal fun notificationOf(id: String): String? = synchronized(lock) { about[id] }

    private fun consume(id: String): Arrival? = synchronized(lock) {
        val a = byId[id] ?: return null
        if (a.consumed) return null
        val used = a.copy(consumed = true)
        byId[id] = used
        about[id]?.let { idOf.remove(it) }
        // Used is used across restarts too.
        posted[id]?.let { p -> posted[id] = p.copy(consumed = true); savePosted() }
        used
    }

    // =================================================================================================================
    // Arriving

    /**
     * The platform opened the app with an arrival id (a notification's tap, a widget row, a shortcut). Unknown or used
     * ids do nothing beyond opening the app (CS-29). Returns whether it was taken.
     */
    fun arrive(id: String): Boolean {
        val a = consume(id) ?: run { app.debug?.event(nebrio.manage.AppDebugLog.Kind.Arrival, "ignored"); return false }
        app.debug?.event(nebrio.manage.AppDebugLog.Kind.Arrival, a.kind.name.lowercase())
        val key = notificationOf(id) ?: ""
        val k = a.server
        if (k == null) return false
        if (app.connections.server(k) == null) { stage(a, Arrival.Stage.ServerForgotten); app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); app.nav.arrive(LastScreen.Screen.Home); return true }
        show(k)
        app.home.restore(k, key)
        when (a.kind) {
            Arrival.Kind.Notification, Arrival.Kind.Shortcut, Arrival.Kind.Widget -> if (a.sessionId != null) go(a, k, a.sessionId) else app.nav.arrive(LastScreen.Screen.ServerPage(k))
            Arrival.Kind.AccountNotice -> {
                val agent = if (key.endsWith("|" + AgentKind.Codex.wire)) AgentKind.Codex else AgentKind.ClaudeCode
                app.nav.arrive(LastScreen.Screen.Accounts(k, agent))
            }
            Arrival.Kind.UpdateNotice -> app.nav.arrive(LastScreen.Screen.Settings)
            Arrival.Kind.ServerUpdateNotice -> app.nav.arrive(LastScreen.Screen.ServerPage(k))
            Arrival.Kind.Share, Arrival.Kind.PairingLink -> app.nav.arrive(LastScreen.Screen.Home)
        }
        return true
    }

    /** The last screen was a session (Android closed the app): the same wait as an arrival, without an id. */
    internal fun resume(s: LastScreen.Screen.Session) {
        val a = Arrival("resume", s.server, s.sessionId, Arrival.Kind.Notification, true, Arrival.Stage.WaitingForServer)
        show(s.server)
        go(a, s.server, s.sessionId)
    }

    /** The server must be on screen: chosen, or visited from the combined view. */
    private fun show(k: ServerKey) = app.store.update { st ->
        val ar = st.arrangement ?: return@update st
        val sc = ar.scope
        st.copy(arrangement = ar.copy(scope = when (sc) {
            is Scope.OneServer -> Scope.OneServer(k)
            is Scope.AllServers -> sc
        }))
    }

    /** Waits for the server ([SERVER_MILLIS]) and then the session ([SESSION_MILLIS]), and ends at the session, "gone" or "not answering". */
    private fun go(a: Arrival, k: ServerKey, sessionId: SessionId) {
        val mine = synchronized(lock) { waiting?.cancel(); waiting = null; ++waitingFor }
        app.nav.arrive(LastScreen.Screen.Home)
        val name = app.connections.server(k)?.view?.value?.name ?: ""
        val job = app.scope.launch {
            stage(a, Arrival.Stage.WaitingForServer, WordsArrivals.reaching(name), mine)
            // Live in the connection itself, not only in the latest inputs (which may lag a drop by a moment).
            val live = waitUntil(clock.now() + SERVER_MILLIS) { i -> i.view(k)?.live == true && app.connections.server(k)?.view?.value?.live == true }
            if (app.connections.server(k) == null) { end(a, Arrival.Stage.ServerForgotten, WordsHome.serverGone(app.platform.device.desktop), mine); return@launch }
            if (!live) { end(a, Arrival.Stage.ServerNotAnswering, WordsArrivals.notAnswering(name), mine); return@launch }
            stage(a, Arrival.Stage.WaitingForSession, WordsArrivals.findingSession, mine)
            // On the connection's own list as well, as above: the inputs may lag, and opened one that had just gone.
            val listed = waitUntil(clock.now() + SESSION_MILLIS) { i -> i.view(k)?.picture?.sessions?.containsKey(sessionId) == true &&
                app.connections.server(k)?.view?.value?.picture?.sessions?.containsKey(sessionId) == true }
            if (listed) { open(a, k, sessionId, mine); return@launch }
            when (val o = app.connections.request(k, LookUpSession(RequestIds.next(), sessionId))) {
                is Outcome.Succeeded -> when (val l = o.value) {
                    is Lookup.Listed -> open(a, k, l.session.id, mine)
                    is Lookup.Moved -> { if (current(mine)) app.notes.say(WordsArrivals.moved); open(a, k, l.moved.to, mine) }
                    is Lookup.History -> open(a, k, sessionId, mine)
                    Lookup.Gone, is Lookup.Unrecognised -> end(a, Arrival.Stage.SessionGone, WordsHome.sessionGone, mine)
                }
                null -> end(a, Arrival.Stage.ServerForgotten, WordsHome.serverGone(app.platform.device.desktop), mine)
                else -> end(a, Arrival.Stage.ServerNotAnswering, WordsArrivals.notAnswering(name), mine)
            }
        }
        synchronized(lock) { if (waitingFor == mine) waiting = job else job.cancel() }
    }

    private fun current(mine: Long) = synchronized(lock) { waitingFor == mine }

    /** Ends the wait at the session, if this wait is still the one on screen. */
    private fun open(a: Arrival, k: ServerKey, sessionId: SessionId, mine: Long) {
        val still = synchronized(lock) { (waitingFor == mine).also { if (it) { record(a, Arrival.Stage.Arrived); flow.value = null; waiting = null; waitingFor++ } } }
        if (still) app.nav.arrive(LastScreen.Screen.Session(k, sessionId))
    }

    /** Ends the wait on Home with [words], if this wait is still the one on screen. */
    private fun end(a: Arrival, stage: Arrival.Stage, words: String, mine: Long) {
        val still = synchronized(lock) { (waitingFor == mine).also { if (it) { record(a, stage); flow.value = null; waiting = null; waitingFor++ } } }
        if (!still) return
        app.notes.say(words)
        app.nav.arrive(LastScreen.Screen.Home)
    }

    /** Shows the wait's card, if this wait is still the one on screen. */
    private fun stage(a: Arrival, s: Arrival.Stage, words: String, mine: Long) = synchronized(lock) {
        if (waitingFor != mine) return@synchronized
        record(a, s)
        flow.value = ArrivalPicture(s, words, WordsArrivals.cancel)
    }

    private fun stage(a: Arrival, s: Arrival.Stage) = synchronized(lock) { record(a, s) }
    private fun record(a: Arrival, s: Arrival.Stage) { byId[a.id]?.let { byId[a.id] = it.copy(stage = s) } }

    /** Stops waiting; the person stays on Home. A wait that was just ending shows and moves nothing. */
    fun cancel() = synchronized(lock) { waiting?.cancel(); waiting = null; waitingFor++; flow.value = null }

    private suspend fun waitUntil(deadline: LocalAt, cond: (Inputs) -> Boolean): Boolean =
        try { clock.deadline(deadline) { app.inputs.first(cond) }; true } catch (_: ClockTimeoutException) { false }

    /** Somebody is looking at the app again, so no connection sits out its pause: each tries now. */
    fun appOpened() = app.connections.appOpened()

    // =================================================================================================================
    // Links, shortcuts, shares

    /** Another app offered a link: only ever a pairing link, which asks before anything happens (C-6). */
    fun link(text: String) = app.welcome.outsideLink(text)

    /**
     * The four sessions somebody most likely opens the app for: whoever waits for the person, the longest wait first, then those something
     * last happened in, whichever computer they are on. A new session isn't among them: its key is on Home, one press after the icon's own.
     */
    private fun shortcuts(i: Inputs): List<Shortcut> {
        val all = i.views.flatMap { v ->
            // Whoever waits for the person is one press away also where it stands under another.
            val tree = HangingTree(v, i.ended(v.record.key))
            val tops = tree.tops().toSet()
            v.picture?.sessions?.values.orEmpty().filter { it.id in tops || it.group == Group.Waiting }.map { v.record.key to it }
        }
        val (waiting, rest) = all.partition { it.second.group == Group.Waiting }
        return (waiting.sortedBy { (_, s) -> s.asks.minOfOrNull { it.openedAt } ?: s.lastReadableAt ?: s.stirredAt } + rest.sortedByDescending { it.second.stirredAt })
            .take(app.config.shortcuts)
            .map { (k, s) -> Shortcut(issued("shortcut|${k.value}|${s.id.value}", Arrival.Kind.Shortcut, k, s.id), s.name.text, k, s.id) }
    }

    /**
     * Content shared from another app. A file is accepted only if it belongs to the app offering it, and never one of
     * this app's own (CS-30). Nothing in the share picks a server, session or option (CS-31): the sheet asks.
     */
    fun share(text: String?, files: List<SharedFile>) {
        val (ok, refused) = files.partition { f -> !app.platform.device.ownFile(f.uri) && (f.owner == null || f.owner == f.offeredBy) && f.offeredBy != null }
        refusedNote = if (refused.isNotEmpty()) WordsArrivals.refused(refused.size) else null
        if (ok.isEmpty() && text.isNullOrBlank()) {
            refusedNote?.let { app.notes.say(it) }
            return
        }
        val i = app.inputs.value
        if (i.views.isEmpty()) { app.notes.say(WordsArrivals.nothingPaired); return }
        synchronized(shareLock) { share = ShareDraft(text?.takeIf { it.isNotBlank() }, ok.map { LocalFileRef(it.uri, it.name, it.type, fileKind(it)) }) to null }
        app.nav.arrive(LastScreen.Screen.Home)
        publishShare()
    }

    /**
     * What a file that came in is: a picture pasted is [LocalFileRef.Kind.Pasted]; one dropped on the window is a
     * photo (JPEG, HEIC) or else a screenshot, so a photo is made smaller and anything else is left sharp; one shared from
     * another app, and anything that isn't a picture, is a file.
     */
    private fun fileKind(f: SharedFile): LocalFileRef.Kind {
        val type = f.type.lowercase().substringBefore(';').trim()
        if (!type.startsWith("image/") || f.how == SharedFile.How.Shared) return LocalFileRef.Kind.File
        return when {
            f.how == SharedFile.How.Pasted -> LocalFileRef.Kind.Pasted
            type == "image/jpeg" || type == "image/jpg" || type == "image/heic" || type == "image/heif" -> LocalFileRef.Kind.Photo
            else -> LocalFileRef.Kind.Screenshot
        }
    }

    private fun publishShare() = synchronized(shareLock) { shareFlow.value = sharePicture(app.inputs.value) }

    private fun sharePicture(i: Inputs): SharePicture? {
        val (draft, chosen) = share ?: return null
        val onScreen = i.chosen ?: (i.state.arrangement?.scope as? Scope.AllServers)?.lastChosen
        val servers = i.views.sortedWith(compareBy({ it.record.key != onScreen }, { it.record.ordinal })).map { v ->
            ShareServer(v.record.key, v.name, v.live, if (v.live) null else WordsHome.notConnectedNow(v.name))
        }
        val v = chosen?.let { i.view(it) }
        val sessions = v?.picture?.sessions?.values?.sortedByDescending { it.stirredAt }?.map { ShareSession(it.id, it.name.text, it.projectName) } ?: emptyList()
        val projects = v?.picture?.sessions?.values?.sortedByDescending { it.stirredAt }?.map { it.projectFolder }?.distinct() ?: emptyList()
        return SharePicture(WordsArrivals.shareTitle, WordsArrivals.shareWhat(draft.files.size, draft.text != null), servers, chosen, sessions, projects,
            WordsArrivals.newSession, refusedNote, WordsArrivals.cancel)
    }

    /** The person picks the server in the share sheet (connected ones only). */
    fun shareServer(k: ServerKey) {
        val s = share ?: return
        val v = app.inputs.value.view(k)
        if (v == null || !v.live) { app.notes.say(WordsHome.notConnectedNow(v?.name ?: "")); return }
        synchronized(shareLock) { if (share !== s) return; share = s.first to k }
        publishShare()
    }

    /** For a session: the draft lands in its message box; nothing is sent (C-27). */
    fun shareToSession(sessionId: SessionId) {
        val (draft, k) = synchronized(shareLock) { share?.takeIf { it.second != null }?.also { share = null; shareFlow.value = null } } ?: return
        if (k == null) return
        if (app.connections.server(k) == null) { cancelShare(); app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return }
        // The box of that session takes it (NewSessions.into): a draft, nothing sent or uploaded (C-27).
        app.newSessions.into(k, sessionId, draft.text, draft.files)
        app.nav.open(LastScreen.Screen.Session(k, sessionId))
    }

    /** For a new session in a project folder (or none): the new-session sheet gets the words and files. */
    fun shareToNew(folder: String?) {
        val (draft, k) = synchronized(shareLock) { share?.takeIf { it.second != null }?.also { share = null; shareFlow.value = null } } ?: return
        if (k == null) return
        app.newSessions.begin(k, folder, draft.text, draft.files)
    }

    fun cancelShare() = synchronized(shareLock) { share = null; shareFlow.value = null }

    internal fun forgotten(k: ServerKey) {
        synchronized(lock) {
            byId.values.filter { it.server == k && !it.consumed }.forEach { a -> byId[a.id] = a.copy(consumed = true, stage = Arrival.Stage.ServerForgotten) }
            idOf.entries.removeIf { byId[it.value]?.server == k }
        }
        synchronized(shareLock) { if (share?.second == k) share = share?.first?.let { it to null } }
    }

    companion object {
        /** The saved-state part of a share waiting in its sheet. */
        private const val SharePart = "home.share"
        /** Where the notifications posted are kept (never in backups). */
        const val PostedFile = "home-arrivals.json"
        /** More notifications than a phone shows of one app (Android keeps 50), so none that still stands is forgotten. */
        const val MaxPosted = 64
        const val SERVER_MILLIS = nebrio.model.common.Limits.ARRIVE_SERVER_MS
        const val SESSION_MILLIS = nebrio.model.common.Limits.ARRIVE_SESSION_MS
    }
}

object WordsArrivals {
    fun reaching(server: String) = "Connecting to $server…"
    const val findingSession = "Opening the session…"
    fun notAnswering(server: String) = "Can't reach $server. This is what was last seen."
    const val moved = "It continues in this session."
    const val cancel = "Cancel"
    const val newSession = "New session"
    fun newIn(project: String) = "New session in $project"
    const val shareTitle = "Share to"
    fun shareWhat(files: Int, words: Boolean) = listOfNotNull(
        when (files) { 0 -> null; 1 -> "1 file"; else -> "$files files" }, if (words) "the text" else null,
    ).joinToString(" and ").ifEmpty { "Nothing" } + ", into the message box. You can add to it before you send."
    fun refused(n: Int) = if (n == 1) "1 file was left out: the app that shared it has no right to it." else "$n files were left out: the app that shared them has no right to them."
    const val nothingPaired = "First pair with a computer. Then share this again."
}
