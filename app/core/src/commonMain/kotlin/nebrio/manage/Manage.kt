package nebrio.manage

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.launch
import nebrio.home.NotificationChoices
import nebrio.home.PassingNotes
import nebrio.home.Whereabouts
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.wire.CheckAccount
import nebrio.model.wire.OpenWeb
import nebrio.platform.*
import nebrio.window.OwnerMind

/**
 * Managing: files, accounts, setup, updates and the app's own pages, each screen's mind with nothing drawn. Made once per
 * app by `nebrio.app.App`; each `…Screen` it gives has one picture as a `StateFlow` and functions for all that can be
 * done on it. Time, disk and the platform come in as [platform] and the app's one [ticker]; the other pieces by their
 * interfaces.
 *
 * Home's notices and the phone's notifications are Home's: managing gives what its cards say through [standing] and does what
 * their buttons do ([Standing.act]); notification choices are Home's too ([choices]).
 */
class Manage(
    val link: ServerLink,
    val platform: AppPlatform,
    val ticker: Ticker,
    val scope: CoroutineScope,
    val whereabouts: Whereabouts? = null,
    val notes: PassingNotes? = null,
    val choices: NotificationChoices? = null,
    val owner: OwnerMind = OwnerMind(platform.owner),
) {
    val clock: Clock get() = platform.clock
    val files: FileStore get() = platform.files
    val blobs: Blobs get() = platform.blobs
    val appVersion: String get() = platform.identity.appVersion

    val viewerPrefs = ViewerPrefsStore(files, clock::now)
    /** The app's one debug log: Home and the conversation write their events into it too. */
    val debugLog = AppDebugLog(files, blobs, clock, scope, appVersion)
    /** What others made that is in the app, with its texts. */
    val licences = Licences(platform.notices, scope)
    val downloads = Downloads(link, blobs, files, clock, platform, scope, debugLog)

    // ---- accounts
    private val allowanceAsked = java.util.concurrent.ConcurrentHashMap<String, Asked>()
    /** What the home screen, notifications and session screens read, and what their buttons do. */
    val standing: Standing = StandingSource(link, ticker, platform.device.zone, scope, ::act)

    private val movingNow = MutableStateFlow<MovingSessions?>(null)
    /** The sheet on which sessions are moved to another provider, from the card's press until it is closed. */
    val moving: StateFlow<MovingSessions?> get() = movingNow
    fun closeMoving() { movingNow.value?.close(); movingNow.value = null }

    /**
     * What a trouble card's button does (`Standing.act`), wherever the card is drawn: Home, a session's stop,
     * a notification. False when it can't be done here (no screen to open, a page that isn't https).
     */
    fun act(server: ServerKey, a: TroubleAction): Boolean = when (a.does) {
        TroubleAction.Does.OpenPage -> a.url?.takeIf { it.startsWith("https://") }?.let { platform.outside.openWeb(it); true } ?: false
        TroubleAction.Does.CopyCommand -> a.command?.let { platform.clipboard.copy(it); true } ?: false
        TroubleAction.Does.TryAgain -> {
            val agent = a.agent
            if (agent == null || link.view(server)?.value?.live != true) false
            else { scope.launch { link.act(server) { id, c -> CheckAccount(id, agent, c) } }; true }
        }
        // Where the agent's own sign-in runs in its terminal, that is on the page of accounts; the allowance isn't there.
        TroubleAction.Does.SignIn -> (a.agent ?: AgentKind.ClaudeCode).let { open(if (link.view(server)?.value?.picture?.accounts != null) LastScreen.Screen.AgentAccounts(server, it) else LastScreen.Screen.Accounts(server, it)) }
        TroubleAction.Does.OpenAccounts -> open(LastScreen.Screen.Accounts(server, a.agent ?: AgentKind.ClaudeCode))
        TroubleAction.Does.OpenServerPage, TroubleAction.Does.OpenProviders -> open(LastScreen.Screen.ServerPage(server))
        TroubleAction.Does.OpenSession -> a.session?.let { open(LastScreen.Screen.Session(server, it)) } ?: false
        TroubleAction.Does.MoveSessions -> {
            closeMoving()
            movingNow.value = moveSessions(server, a.agent ?: AgentKind.ClaudeCode, a.sessions)
            true
        }
    }

    private fun open(s: LastScreen.Screen): Boolean { val w = whereabouts ?: return false; w.open(s); return true }

    /** The usage panel: one server, or every server ([server] null). */
    fun usage(server: ServerKey? = null): UsagePanel = UsagePanel(link, server, ticker, platform.device.zone, allowanceAsked, scope)
    fun signIn(server: ServerKey): SignInScreen = SignInScreen(link, server, ticker, platform.device.zone, platform, scope)
    fun agentAccount(server: ServerKey, agent: AgentKind): AgentAccountPage = AgentAccountPage(link, server, agent, ticker, platform.device.zone, platform, scope)
    /** For moving sessions a trouble stopped, or would stop next, to another provider ([sessions]: only those the card named). */
    fun moveSessions(server: ServerKey, agent: AgentKind = AgentKind.ClaudeCode, sessions: List<SessionId> = emptyList()): MovingSessions =
        MovingSessions(link, server, agent, sessions, ticker, whereabouts, scope)
    fun providers(server: ServerKey): ProvidersKept = ProvidersKept(link, server, ticker, platform.device.zone, scope)
    /** The form for a new provider ([id] null) or for changing one. */
    fun providerEntry(server: ServerKey, id: nebrio.model.common.ProviderId? = null, adding: nebrio.model.accounts.EntryKind? = null): ProviderEntry =
        ProviderEntry(link, server, id?.let { i -> link.view(server)?.value?.picture?.providers?.firstOrNull { it.id == i } }, scope, adding)

    // ---- files

    /** A folder: by [path], or the projects folder ([root] "projects"). */
    fun folder(server: ServerKey, path: String? = null, root: String? = null, sessionId: SessionId? = null): FolderScreen =
        FolderScreen(link, server, path, root, sessionId, ticker, platform.device.zone, scope)

    fun file(server: ServerKey, path: String, sessionId: SessionId? = null): FileScreen =
        FileScreen(link, server, path, sessionId, null, viewerPrefs, downloads, blobs, ticker, scope, platform.device.desktop)

    /** An agent's plan: view only. */
    fun plan(server: ServerKey, agent: AgentKind, name: String, sessionId: SessionId? = null): FileScreen =
        FileScreen(link, server, name, sessionId, FileScreen.Private(FileScreen.Private.Kind.Plan, agent, name), viewerPrefs, null, blobs, ticker, scope, platform.device.desktop)

    /** What a session put in its scratch folder for the owner: a picture, or text. View only. */
    fun scratch(server: ServerKey, agent: AgentKind, name: String, sessionId: SessionId): FileScreen =
        FileScreen(link, server, name, sessionId, FileScreen.Private(FileScreen.Private.Kind.Scratch, agent, name), viewerPrefs, null, blobs, ticker, scope, platform.device.desktop)

    // ---- a file named elsewhere (a chat) opens here, in the one viewer

    private val viewingFlow = MutableStateFlow<Viewing?>(null)
    /** The file being looked at, opened from a chat; null when none. Draw it over the screen it came from. */
    val viewing: StateFlow<Viewing?> get() = viewingFlow

    /** Opens [file] on [server] in the viewer: a file on the computer, or an agent's plan (view only). */
    fun view(server: ServerKey, file: nebrio.talk.FileTarget, sessionId: SessionId?) {
        val screen = when (file) {
            is nebrio.talk.FileTarget.OnComputer -> file(server, file.path, sessionId)
            is nebrio.talk.FileTarget.Plan -> plan(server, file.agent, file.name, sessionId)
            is nebrio.talk.FileTarget.Scratch -> scratch(server, file.agent, file.name, sessionId ?: return) // A scratch folder is a session's
        }
        viewingFlow.getAndUpdate { Viewing(server, screen.name, screen) }?.screen?.close()
    }

    /** Closes the viewer. */
    fun closeViewer() { viewingFlow.getAndUpdate { null }?.screen?.close() }

    /** The conversation's way to the viewer (`nebrio.talk.FilePage`). */
    val viewer: nebrio.talk.FilePage = nebrio.talk.FilePage { server, file, session -> view(server, file, session) }

    // ---- the person's own choices

    /** What every screen reads: text size, font, Enter, the line at the top, the desktop's scale. */
    val personal = PersonalChoicesStore(files, clock::now, platform.device.desktop)
    fun personalChoices(): ChoicesScreen = ChoicesScreen(personal, platform.device.desktop, scope)

    fun webPage(server: ServerKey, target: OpenWeb.Target): WebPageScreen = WebPageScreen(link, server, target, platform, ticker, scope)

    // ---- activity report and the agent's setup
    fun report(server: ServerKey? = null): ActivityReportScreen = ActivityReportScreen(link, server, ticker, platform.device.zone, scope)
    fun setup(server: ServerKey, agent: AgentKind, folder: String? = null): AgentSetupScreen = AgentSetupScreen(link, server, agent, folder, standing, ticker, scope)
    fun agentUpdate(server: ServerKey, program: KeptCurrent): AgentUpdateScreen = AgentUpdateScreen(link, server, program, owner, ticker, platform.device.zone, platform, scope)
    // ---- pages that need a feature of the server; their pictures say why not
    /** What a server needs before anything can run isolated there, and the switches for it. Signing in belongs to the page of accounts; a server from before all this is told to update. */
    fun sealed(server: ServerKey) = nebrio.sealing.SealedScreen(link, server, owner, ticker, platform.device.zone, scope)
    fun toolServer(server: ServerKey, agent: AgentKind, name: String, folder: String? = null, session: SessionId? = null) = nebrio.tools.ToolDetailsScreen(link, server, agent, name, folder, session, ticker, scope)
    fun toolSignIn(server: ServerKey, agent: AgentKind, name: String, folder: String? = null) = nebrio.tools.ToolSignInScreen(link, server, agent, name, folder, platform, ticker, scope)
    /** What's new in [server]'s own versions after the one it runs, or ([app]) in the app's after this one, read from that server. */
    fun whatsNew(server: ServerKey, app: Boolean) = nebrio.news.WhatsNewScreen(link, server, app, if (app) appVersion else link.view(server)?.value?.picture?.facts?.version, platform.outside, ticker, platform.device.zone, scope)

    fun health(server: ServerKey): HealthScreen = HealthScreen(link, server, ticker, platform, scope)

    // ---- the app's upkeep; the server's page and the connection log are Home's
    val ownUpdate = OwnUpdate(link, platform, blobs, files, clock, debugLog, scope, notes)
    fun appSettings(): AppSettingsScreen = AppSettingsScreen(link, choices, debugLog, ownUpdate, platform, ticker, platform.device.zone, scope)

    init {
        FileScreen.tidy(blobs)
        // A server forgotten takes what managing kept for it (STORAGE.md): downloads, the debug log's "sent to", open sheets.
        scope.launch {
            var known: Set<ServerKey>? = null
            link.servers.collect { views ->
                val now = views.map { it.record.key }.toSet()
                known?.minus(now)?.forEach(::forget)
                known = now
            }
        }
    }

    /** Everything this piece kept for a server goes when it is forgotten. */
    fun forget(server: ServerKey) {
        downloads.forget(server)
        debugLog.forgotten(server)
        if (movingNow.value?.server == server) closeMoving()
        if (viewingFlow.value?.server == server) closeViewer()
    }
}

/** A file being looked at in the viewer, opened from elsewhere. */
data class Viewing(val server: ServerKey, val name: String, val screen: FileScreen)
