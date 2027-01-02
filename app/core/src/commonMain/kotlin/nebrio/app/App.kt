package nebrio.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import nebrio.connection.Connections
import nebrio.connection.Environment
import nebrio.connection.Timings
import nebrio.home.HomeApp
import nebrio.home.HomeConfig
import nebrio.home.NotificationChoices
import nebrio.home.PassingNotes
import nebrio.home.ReadMarks
import nebrio.home.SharedFile
import nebrio.home.Whereabouts
import nebrio.manage.AppDebugLog
import nebrio.manage.ConnectionsLink
import nebrio.manage.Manage
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.device.NotificationPrefs
import nebrio.platform.AppPlatform
import nebrio.platform.Ticker
import nebrio.talk.LocalFileRef
import nebrio.talk.NewSessions
import nebrio.talk.Talk
import nebrio.talk.TalkLog
import kotlin.random.Random

/** What differs per build and isn't a platform part. */
data class AppConfig(
    val home: HomeConfig = HomeConfig(),
    val timings: Timings = Timings(),
    val random: Random = Random.Default,
)

/**
 * Everything the app knows and does, without a screen. It needs only an [AppPlatform], and
 * `nebrio.platform.InMemoryParts` has one made of plain memory, so all of this runs in a test.
 *
 * Four parts, each with what the others may ask of it:
 * - [connections] holds the pinned connection to each server and what travels on it: pairing, requests, outbox, files,
 * terminals;
 * - [home] tells what goes on: Home, the servers, notifications, widget, arrivals. Lends [Whereabouts], [PassingNotes],
 * [NotificationChoices] and [ReadMarks];
 * - [talk] is a session, open or about to be started. Lends `AskReplies` and [NewSessions];
 * - [manage] looks after the rest: files, accounts, providers, setup, updates, settings, debug log. Lends `Standing`.
 *
 * What there must be one of (a ticker, a store for each fact) is made here and handed to all. Making the app only
 * reads the disk. [start] connects, shows Home and then returns to the [LastScreen], if that was left within the hour.
 * Arrivals come from ([platform].device). After [close] nothing runs, and nothing is lost, since what matters is on
 * disk the moment it happens.
 *
 * ```kotlin
 * val app = App(platform).start()
 * app.session(key, id).picture.collect { draw(it) }          // one session
 * app.home.home.picture.collect { draw(it) }                 // all of them
 * app.arrive(notificationArrivalId)                          // somebody tapped a notification
 * app.close()
 * ```
 */
class App(
    val platform: AppPlatform,
    parentScope: CoroutineScope = CoroutineScope(Dispatchers.Default),
    val config: AppConfig = AppConfig(),
    /** The scope Home's minds run in (tests hand in one they can hold back); the app's own by default. */
    homeScope: CoroutineScope? = null,
) : AutoCloseable {
    val scope: CoroutineScope = CoroutineScope(parentScope.coroutineContext + SupervisorJob(parentScope.coroutineContext[Job]))
    val clock get() = platform.clock

    /** The app's one ticker: every countdown and age on every screen moves with it. */
    val ticker = Ticker(platform.clock, scope)

    val connections = Connections(
        Environment(platform.clock, platform.network, platform.keys, platform.files, platform.identity, platform.resolver,
            config.random, config.timings),
        scope, platform.localFiles)

    // The pieces offer each other interfaces; Home's are made last, so the others reach them through these (used only
    // after the app is made).
    private val homeApp: HomeApp
    private val whereabouts = object : Whereabouts {
        override val now: StateFlow<LastScreen.Screen> get() = homeApp.nav.now
        override fun open(screen: LastScreen.Screen) = homeApp.nav.open(screen)
        override fun back(): Boolean = homeApp.nav.back()
    }
    private val notes = object : PassingNotes {
        override fun say(words: String) = homeApp.notes.say(words)
        override fun offer(words: String, action: String, then: () -> Unit) = homeApp.notes.offer(words, action, then)
    }
    private val choices = object : NotificationChoices {
        override val prefs: StateFlow<NotificationPrefs> get() = homeApp.choices.prefs
        override fun set(prefs: NotificationPrefs) = homeApp.choices.set(prefs)
    }
    private val readMarks = ReadMarks { server, session, upTo: At -> homeApp.readMarks.shown(server, session, upTo) }
    private val talkPiece: Talk
    private val newSessions = object : NewSessions {
        override fun begin(server: ServerKey?, folder: String?, words: String?, files: List<LocalFileRef>, agent: AgentKind?, provider: ProviderId?, kept: List<nebrio.model.sessions.AttachmentRef>) =
            talkPiece.newSessions.begin(server, folder, words, files, agent, provider, kept)
        override fun into(server: ServerKey, session: SessionId, words: String?, files: List<LocalFileRef>) = talkPiece.newSessions.into(server, session, words, files)
    }

    /** The one way the app makes sure of the owner: draw [nebrio.window.OwnerMind.question] over everything while there is one. */
    val owner = nebrio.window.OwnerMind(platform.owner)

    val manage = Manage(ConnectionsLink(connections), platform, ticker, scope, whereabouts, notes, choices, owner)

    /** The app's one debug log; the sessions' events go there as kind `talk`. */
    val debugLog: AppDebugLog get() = manage.debugLog

    /** Kept through the process's end where the system gives it back: what stands in the boxes, the new-session sheet, a share under way. */
    private val savedParts = nebrio.platform.SavedParts(platform.savedState)

    val talk = Talk(connections, ticker, platform.files, scope, platform, whereabouts, notes, manage.standing, readMarks,
        TalkLog { kind, numbers -> manage.debugLog.event(AppDebugLog.Kind.Talk, kind, *numbers) }, manage.personal.now, manage.viewer, savedParts, owner,
        object : nebrio.speaking.SpeechPrefsStore {
            override fun now() = homeApp.store.value.speech
            override fun set(p: nebrio.model.device.SpeechPrefs) { homeApp.store.update { it.copy(speech = p) } }
        }, { server, id -> homeApp.alerts.saidDoesntCount(server, id) }, { server -> homeApp.inputs.value.ended(server) }).also { talkPiece = it }

    val home: HomeApp = HomeApp(connections, platform, ticker, talk.askReplies, talk.newSessions, manage.standing, homeScope ?: scope, config.home, manage.debugLog, talk.pages, talk.sheets, talk.opener, savedParts,
        ::openHelper)
        .also { homeApp = it }

    /** The desktop's window: its parts and widths, the way back, the tray, drops, links handed over. */
    val window: nebrio.window.WindowMind by lazy { nebrio.window.WindowMind(home, talk, scope) }

    @Volatile private var started = false
    private val inFrontFlow = kotlinx.coroutines.flow.MutableStateFlow(false)
    /** The app in front, as last taken in (after what coming to the front or leaving does was done). */
    val inFront: StateFlow<Boolean> get() = inFrontFlow

    /**
     * Starts the app: the connection hub loads the servers kept and connects; Home starts watching; the last screen comes
     * back if Android closed the app less than an hour ago. Twice is once.
     */
    fun start(): App {
        synchronized(this) { if (started) return this; started = true }
        connections.start()
        home.start()
        home.nav.backAgain()
        // The phone's own moments: coming to the front tries every server at once; leaving keeps the screen an hour.
        // On a phone with "stay connected" off, the connections end a short while after leaving
        // (Timings.leaveMillis); back sooner, nothing ends; coming back opens them again (appOpened).
        // Subscribed before start returns, so that coming to the front right after it isn't taken for the value it began with.
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
            var leaving: kotlinx.coroutines.Job? = null
            platform.device.onScreen.drop(1).collect { front ->
                leaving?.cancel(); leaving = null
                if (front) { home.nav.cameToFront(); connections.appOpened() } else {
                    home.nav.leftApp()
                    if (!platform.device.desktop && !home.choices.prefs.value.holdsLine) {
                        val until = platform.clock.now() + config.timings.leaveMillis
                        leaving = scope.launch {
                            platform.clock.delayUntil(until)
                            if (!platform.device.onScreen.value && !home.choices.prefs.value.holdsLine) connections.leave()
                        }
                    }
                }
                inFrontFlow.value = front
            }
        }
        // Home or a chat opened: what is connected the long way round may be nearer by now.
        scope.launch { home.nav.now.collect { if (platform.device.onScreen.value && (it is LastScreen.Screen.Home || it is LastScreen.Screen.Session)) connections.pageOpened() } }
        // Unlocking may open the keychain (a phone's protected store, a desktop's keychain): what waits for it goes on.
        // Subscribed before start returns, so an unlock that comes soon after isn't taken for the value it began with.
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { platform.device.locked.drop(1).collect { locked -> if (!locked) { connections.screenLit(); connections.keychainOpened() } } }
        return this
    }

    // ---- arrivals from outside

    /** A notification's tap, a widget row, an icon shortcut: the id the app issued. Unknown or used ids only open the app. */
    fun arrive(id: String): Boolean = home.arrivals.arrive(id)
    /** Words or files shared from another app: the share sheet asks where they go; nothing is sent by itself. */
    fun share(text: String?, files: List<SharedFile>) = home.arrivals.share(text, files)
    /** A link handed to the app: only ever a pairing link, which asks first. */
    fun link(text: String) = home.arrivals.link(text)
    /** The process is going down with an uncaught exception: its class and frames are kept, never its message. */
    fun crashed(t: Throwable) {
        try { manage.debugLog.recordCrash(t) } finally { home.nav.crashed() }
    }

    // ---- the screens (each mind has one picture as a StateFlow and functions for all that can be done on it)

    /** Where the app is now; the drawer shows this screen. */
    val screen: StateFlow<LastScreen.Screen> get() = home.nav.now
    fun session(server: ServerKey, id: SessionId) = talk.session(server, id)
    /** Opens a helper's own conversation: on a computer in the pane beside its session, on a phone in the session's place. */
    fun openHelper(server: ServerKey, session: SessionId, helper: nebrio.model.common.HelperId) {
        if (platform.device.desktop) window.openPane(nebrio.model.device.PaneContent.Helper(helper)) else talk.session(server, session).chat.openHelper(helper)
    }
    /** A helper's conversation for the pane, beside the session's own. Close it with the pane. */
    fun helper(server: ServerKey, session: SessionId, helper: nebrio.model.common.HelperId) = nebrio.talk.ViewedSession(talk, server, session, helper)
    fun folder(server: ServerKey, path: String? = null, root: String? = null) = manage.folder(server, path, root)
    fun accounts(server: ServerKey, agent: AgentKind) = manage.agentAccount(server, agent)
    fun settings() = manage.appSettings()

    // ---- what a session changed, and sealed sessions

    private val changesSource = object : nebrio.changes.ChangesSource {
        override fun follow(server: ServerKey, target: nebrio.model.changes.ChangesTarget) = connections.server(server)?.changes?.follow(target)
        override fun unfollow(server: ServerKey, target: nebrio.model.changes.ChangesTarget) { connections.server(server)?.changes?.unfollow(target) }
        override fun tryAgain(server: ServerKey, target: nebrio.model.changes.ChangesTarget) { connections.server(server)?.changes?.tryAgain(target) }
    }
    /** What a session changed; followed until closed. "Ask to commit" writes into its box and opens it; nothing is sent (NS-28). */
    fun changes(server: ServerKey, session: SessionId) = changes(server, nebrio.model.changes.ChangesTarget.Session(session)) { words ->
        talk.drafts.update(server, session) { b -> if (b.text.contains(words)) b else b.and(nebrio.talk.Drafts.Box(text = words)) }
        home.nav.open(LastScreen.Screen.Session(server, session))
    }
    /** The same for a project's folder. */
    fun changes(server: ServerKey, folder: String) = changes(server, nebrio.model.changes.ChangesTarget.Folder(folder)) {}
    private fun changes(server: ServerKey, target: nebrio.model.changes.ChangesTarget, box: (String) -> Unit) =
        nebrio.changes.FilesAndCommitsScreen(manage.link, changesSource, server, target, ticker, platform.device.zone, platform.blobs, box, scope)

    fun sealed(server: ServerKey) = manage.sealed(server)

    // ---- isolated sessions and what leads out of them

    private val pushes = nebrio.isolated.Pushes(scope)
    private val shelf = nebrio.isolated.PatchShelf(platform.blobs)
    /** An isolated session's own page: its end, more time, what it reached, its work and what becomes of it. */
    fun isolated(server: ServerKey, session: SessionId) = nebrio.isolated.IsolatedScreen(manage.link, server, session, platform, ticker, shelf, scope)
    /** Pushing its work, with the words that go. A push on its way goes on when this page is closed. */
    fun push(server: ServerKey, session: SessionId) = nebrio.isolated.PushScreen(manage.link, server, session, pushes, owner, platform.outside, scope)
    /** Who listens on this device, which servers can, and the test. */
    fun speech() = nebrio.speaking.SpeechSettings(connections, talk.speaking, platform.device.desktop, java.util.Locale.getDefault().toLanguageTag(), scope)
    /** One server's recogniser: looking, fetching, stopping, taking away. */
    fun speech(server: ServerKey) = nebrio.speaking.ServerSpeechScreen(manage.link, server, scope)
    /** One server's settings about isolated sessions: how many, what agents know, presets, lists of places, old copies, packages. */
    fun isolatedSettings(server: ServerKey) = nebrio.isolated.IsolatedSettings(manage.link, server, ticker, { java.util.UUID.randomUUID().toString().take(13) }, scope)
    /** The sheet before the first isolated session of [agent] there: its own questions, each answered by the person or not at all. */
    fun ownQuestions(server: ServerKey, agent: AgentKind) = nebrio.isolated.OwnQuestionsSheet(manage.link, server, agent, owner, scope)
    private val ownFlow = kotlinx.coroutines.flow.MutableStateFlow<nebrio.isolated.OwnQuestionsSheet?>(null)
    /** That sheet, while open: draw it over the screen it came from. */
    val askingOwn: StateFlow<nebrio.isolated.OwnQuestionsSheet?> get() = ownFlow
    fun askOwn(server: ServerKey, agent: AgentKind) = showOwn(ownQuestions(server, agent))
    fun closeOwn() = showOwn(null)
    private fun showOwn(s: nebrio.isolated.OwnQuestionsSheet?) { val old = synchronized(ownFlow) { ownFlow.value.also { ownFlow.value = s } }; old?.close() }
    /** What helps when something for later was refused. */
    private val ways = nebrio.later.OpensWayOut { way, server, agent -> when (way) {
        nebrio.later.WayOut.OwnQuestions -> askOwn(server, agent)
        nebrio.later.WayOut.Providers -> { closeSchedule(); home.nav.open(LastScreen.Screen.Accounts(server, agent)) }
    } }
    /** Every answer given there for isolated sessions, with "Ask me again". */
    fun ownAnswers(server: ServerKey) = nebrio.isolated.OwnAnswersScreen(manage.link, server, ticker, platform.device.zone, scope)
    /** One agent's accounts on one server, the isolated sessions' own sign-in, and the terminal a sign-in runs in. */
    fun agentAccounts(server: ServerKey, agent: AgentKind) = nebrio.manage.AgentAccountsScreen(manage.link, server, agent, owner, ticker, platform.device.zone, platform.outside, scope, platform.device.desktop)
    /** Whether restarted sessions move to the newest model. */
    fun newestModel(server: ServerKey) = nebrio.manage.NewestModelScreen(manage.link, server, scope)
    /** Everything a session started, on one page. */
    fun board(server: ServerKey, session: SessionId) = nebrio.isolated.BoardScreen(manage.link, server, session, ticker, platform.clock, scope)
    /** What's new in the server's or ([app]) the app's versions, before updating. */
    fun whatsNew(server: ServerKey, app: Boolean) = manage.whatsNew(server, app)

    private val formFlow = kotlinx.coroutines.flow.MutableStateFlow<nebrio.later.ScheduleForm?>(null)
    /** The form for something set to go later, while open: draw it over the screen it came from. */
    val scheduleForm: StateFlow<nebrio.later.ScheduleForm?> get() = formFlow
    fun closeSchedule() { show(null) }
    private fun show(f: nebrio.later.ScheduleForm?) { val old = synchronized(formFlow) { formFlow.value.also { formFlow.value = f } }; old?.close() }
    private fun form(server: ServerKey, what: nebrio.model.schedules.ScheduleWhat, existing: nebrio.model.schedules.Schedule?, saved: () -> Unit = {}) =
        show(nebrio.later.ScheduleForm(manage.link, server, what, existing, existing?.id ?: nebrio.sending.RequestIds.next().value, ticker, platform.device.zone, scope, ways) { saved() })

    /** Everything that waits to go, of one server or (null) of all. */
    fun waiting(server: ServerKey? = null) = nebrio.later.WaitingScreen(manage.link, server, ticker, platform.device.zone, object : nebrio.later.WaitingMessages {
        override fun change(server: ServerKey, session: SessionId, message: nebrio.model.common.MessageId) { talk.session(server, session).box.changeQueued(message); home.nav.open(LastScreen.Screen.Session(server, session)) }
        override fun recall(server: ServerKey, session: SessionId, message: nebrio.model.common.MessageId) = talk.session(server, session).box.removeQueued(message)
    }, ::changeSchedule, ways, scope)

    /** The form for a message to [session] that goes later or again and again; [text] is what its box holds. */
    fun sendLater(server: ServerKey, session: SessionId, text: String = "") = form(server, nebrio.model.schedules.ScheduleWhat.Message(session, text, emptyList()), null)
    /** The new-session sheet as it stands, to start later: its files go up, then the form asks when. The sheet closes once it is set. */
    fun startLater() = talk.sheet.forLater { l -> form(l.server, l.what, l.changing) { talk.sheet.laterSet(l) } }
    /** A message opens in the form; a start in the new-session sheet (all of it can be changed there), then the form ([startLater]). */
    fun changeSchedule(server: ServerKey, s: nebrio.model.schedules.Schedule) = if (s.what is nebrio.model.schedules.ScheduleWhat.Start) talk.sheet.change(server, s) else form(server, s.what, s)
    /** Only when a start set for later goes: the form alone, without the sheet. */
    fun changeScheduleTime(server: ServerKey, s: nebrio.model.schedules.Schedule) = form(server, s.what, s)

    // ---- the person's own choices

    /** Text size, font, Enter, the line at the top, the desktop's scale: every screen draws by these, at once. */
    val personal: StateFlow<nebrio.manage.PersonalChoices> get() = manage.personal.now
    fun personalChoices() = manage.personalChoices()

    /** The widths the person dragged the list and the details to, in dp (null = the screen's own), kept on this device. */
    fun paneWidths(list: Int?, details: Int?) = manage.personal.widths(list, details)

    /**
     * A key pressed on the desktop with Ctrl (⌘ on a Mac): `=` or `+` larger, `-` smaller, `0` its own size; `1`…`8` the
     * nth server, `9` the last, as browsers' tabs are chosen. True when the app took it; false on a phone, without Ctrl
     * or ⌘, or when there is no such server (the key is then the screen's own).
     */
    fun key(k: nebrio.manage.DesktopKey): Boolean {
        if (!platform.device.desktop) return false
        // Alt and 1, 2, 3 are Home's sides (live, ended, settings); Ctrl and a number is only ever a server.
        if (k.alt && !k.command) {
            val side = when (k.key) { "1" -> nebrio.model.device.HomeArrangement.Side.Live; "2" -> nebrio.model.device.HomeArrangement.Side.Ended
                "3" -> nebrio.model.device.HomeArrangement.Side.Settings; else -> return false }
            home.home.side(side)
            home.nav.open(LastScreen.Screen.Home)
            return true
        }
        if (!k.command) return false
        when (k.key) {
            "=", "+" -> return manage.personal.zoom(+1)
            "-" -> return manage.personal.zoom(-1)
            "0" -> return manage.personal.zoom(0)
        }
        val n = k.key.toIntOrNull()?.takeIf { it in 1..9 } ?: return false
        val servers = connections.views.value.sortedBy { it.record.ordinal }
        val v = (if (n == 9) servers.lastOrNull() else servers.getOrNull(n - 1)) ?: return false
        home.servers.choose(v.record.key)
        home.nav.open(LastScreen.Screen.Home)
        return true
    }

    /**
     * Stops everything this app started, and returns at once, since the window's own thread may call it. Each server is told now, and what must last is written now
     * (everything else is on disk already); the connections end on their own threads a moment later. [closeAndWait] also
     * waits for that.
     */
    override fun close() {
        home.nav.closing()
        talk.close()
        connections.stopAll()
        scope.cancel()
    }

    /** [close], then waits, without holding a thread, until the connections have ended. Ten seconds at most: a server that has gone doesn't answer the goodbye, and somebody is waiting for the window to close. */
    suspend fun closeAndWait() {
        home.nav.closing()
        talk.close()
        withTimeoutOrNull(10_000) { connections.close() }
        scope.cancel()
    }
}
