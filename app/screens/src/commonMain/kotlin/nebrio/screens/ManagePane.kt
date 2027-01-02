package nebrio.screens

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import nebrio.app.App
import nebrio.manage.ActivityReportScreen
import nebrio.manage.AgentAccountPage
import nebrio.manage.AgentSetupScreen
import nebrio.manage.AgentUpdateScreen
import nebrio.manage.AppSettingsScreen
import nebrio.manage.BandPart
import nebrio.manage.ChoicesScreen
import nebrio.manage.Crumb
import nebrio.manage.Downloads
import nebrio.manage.EnterKey
import nebrio.manage.ListedFile
import nebrio.manage.FileScreen
import nebrio.manage.FolderScreen
import nebrio.manage.HealthScreen
import nebrio.manage.ProviderEntry
import nebrio.manage.ProvidersKept
import nebrio.manage.SignInScreen
import nebrio.manage.TextSize
import nebrio.manage.TroubleAction
import nebrio.manage.WebPageScreen
import nebrio.manage.WordsFont
import nebrio.manage.shownAgents
import nebrio.model.accounts.HealthReport
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderPicks
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.device.LastScreen
import nebrio.model.device.NotificationPrefs
import nebrio.model.files.Download
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.screens.manage.AgentAccountDoes
import nebrio.screens.manage.AgentUpdateDoes
import nebrio.screens.manage.AgentsPage
import nebrio.screens.manage.MovingDoes
import nebrio.screens.manage.MovingSheet
import nebrio.screens.manage.ChoicesDoes
import nebrio.screens.manage.ChoicesPage
import nebrio.screens.manage.DownloadsDoes
import nebrio.screens.manage.DownloadsPage
import nebrio.screens.manage.FileDoes
import nebrio.screens.manage.FilePage
import nebrio.screens.manage.FolderDoes
import nebrio.screens.manage.FolderPage
import nebrio.screens.manage.HealthDoes
import nebrio.screens.manage.HealthPage
import nebrio.screens.manage.LicenceTextPage
import nebrio.screens.manage.LicencesPage
import nebrio.screens.manage.ManageHost
import nebrio.screens.manage.Place
import nebrio.screens.manage.ProviderFormDoes
import nebrio.screens.manage.ProviderFormPage
import nebrio.screens.manage.ProvidersDoes
import nebrio.screens.manage.ProvidersPage
import nebrio.screens.manage.ReportDoes
import nebrio.screens.manage.ReportPage
import nebrio.screens.manage.SettingsDoes
import nebrio.screens.manage.SettingsMore
import nebrio.screens.manage.AppSettingsPage
import nebrio.screens.manage.SetupDoes
import nebrio.screens.manage.SetupPage
import nebrio.screens.manage.SignInDoes
import nebrio.screens.manage.SignInPage
import nebrio.screens.manage.UpdatePage
import nebrio.screens.manage.UsageDoes
import nebrio.screens.manage.UsageView
import nebrio.screens.manage.WebPage
import nebrio.screens.manage.WebPageDoes
import nebrio.screens.manage.startOf
import nebrio.screens.parts.Sizes

// The joint of the managing pages: the only place its pages meet the App. It keeps each page's mind (the pane's host closes it when
// its place is left for good), hands the page its picture and its functions, and passes every call on unchanged.

/** The managing pages: a folder, a file, accounts, the app's settings, an agent's pages, starting at [screen] (or [start]). */
@Composable
fun ManagePane(app: App, where: Surroundings, screen: LastScreen.Screen, modifier: Modifier, panes: Panes = remember { Panes() }, start: Place? = null,
    onLeave: (() -> Unit)? = null, /** False: closed over it, so its first page has no way back of its own. */ closable: Boolean = true) {
    val first = start ?: startOf(screen) ?: return
    val leave = rememberUpdatedState(onLeave)
    val host = remember(app, screen, first) {
        ManageHost(first, closable = closable, onLeave = { leave.value?.invoke() ?: app.home.nav.back() }, onLog = { app.home.servers.openLog(it) }, onServer = { leave.value?.invoke(); app.home.servers.openPage(it) },
            onAccounts = { k, a -> leave.value?.invoke(); app.home.nav.open(LastScreen.Screen.AgentAccounts(k, a)) })
            .also { Hosts.last = it; Hosts.lastApp = app }
    }
    DisposableEffect(host) {
        // Opened over another screen: Back at its first page closes it alone, as the arrow does, and not the screen under it.
        val held = app.home.nav.holdBack { host.back() || leave.value?.let { it(); true } ?: false }
        onDispose { held.close(); host.closeAll() }
    }
    // The whole app's tests find the pane by what it was opened on: "manage:Settings", "manage:Folder"…
    BoxWithConstraints(modifier.testTag("manage:" + screen::class.simpleName)) {
        val aside = panes.aside(where.room, maxWidth, LocalDensity.current.fontScale)?.let { w -> PaneEdge(w) { panes.dragAside(it, w) } }
        nebrio.screens.manage.ManagePane(host, aside, Modifier.fillMaxSize()) { place -> PlaceShown(app, where, host, place) }
    }
}

/** The last pane's host, for tests that open a place directly. */
internal object Hosts { @Volatile var last: ManageHost? = null; @Volatile var lastApp: App? = null }

/** The mind behind [place], made as the page is first drawn and kept by the host for as long as the place is in the pane; [key]: shared by every place that names it. */
@Composable
internal fun <T : AutoCloseable> ManageHost.mindOf(place: Place, key: Any = place, make: () -> T): T = remember(place) { mind(place, key, make) }

/** What a flow holds now, drawn anew as it changes. */
@Composable
internal fun <T> StateFlow<T>.now(): T = collectAsState().value

/** The downloads of [file] under way. */
@Composable
internal fun downloadsOf(d: Downloads, file: FileScreen): List<Downloads.Row> {
    val its = d.all.now().filter { it.download.server == file.server && it.download.path == file.path }.mapTo(HashSet()) { it.id }
    return d.rows.now().filter { it.id in its }
}

@Composable
internal fun PlaceShown(app: App, where: Surroundings, host: ManageHost, place: Place) {
    val m = app.manage
    when (place) {
        is Place.Folder -> {
            val mind = host.mindOf(place) { m.folder(place.server, place.path, place.root, place.session) }
            val rows by m.downloads.rows.collectAsState()
            FolderPage(mind.picture.now(), remember(mind) { FolderMindDoes(mind) }, host, place, rows)
        }
        is Place.File, is Place.Private -> {
            val mind = host.mindOf(place) {
                when (place) {
                    is Place.File -> m.file(place.server, place.path, place.session)
                    is Place.Private -> if (place.plan || place.session == null) m.plan(place.server, place.agent, place.name, place.session)
                        else m.scratch(place.server, place.agent, place.name, place.session)
                }
            }
            FilePage(mind.picture.now(), remember(mind) { FileMindDoes(app, where, mind) }, host, mind.server, mind.path, downloadsOf(m.downloads, mind), remember { DownloadsMindDoes(m.downloads) }, host::leave)
        }
        is Place.Web -> {
            val mind = host.mindOf(place) { m.webPage(place.server, place.target) }
            WebPage(mind.picture.now(), remember(mind) { WebMindDoes(mind) }, host, where)
        }
        Place.Downloads -> {
            val rows by m.downloads.rows.collectAsState()
            DownloadsPage(rows, remember { DownloadsMindDoes(m.downloads) }, host, place)
        }
        is Place.Agents -> {
            val mind = host.mindOf(place) { m.agentAccount(place.server, place.agent) }
            val view = viewOf(app, place.server)
            val agents = view?.shownAgents()?.map { it.agent }.orEmpty()
            AgentsPage(mind.picture.now(), remember(mind) { AgentMindDoes(app, place.server, mind) }, host, place, agents, onServer = hasSettings(view))
        }
        is Place.Accounts -> {
            val mind = host.mindOf(place) { app.agentAccounts(place.server, place.agent) }
            val term = remember(mind, where) { SignInTerminalDoes(app, where, mind.terminal) }
            val view = viewOf(app, place.server)
            val agents = view?.picture?.accounts?.map { it.agent }.orEmpty().filter { it != nebrio.model.common.AgentKind.Unknown }
            nebrio.screens.manage.AgentAccountsPage(mind.picture.now(), remember(mind, term) { AgentAccountsMindDoes(mind, term) }, term.around(app, where), host, place, agents)
        }
        is Place.Usage -> {
            val mind = host.mindOf(place) { m.usage(place.server) }
            UsageView(mind.picture.now(), remember(mind) { object : UsageDoes { override fun refresh() { mind.refresh() } } }, host::leave, host.list(place))
        }
        is Place.SigningIn -> {
            val mind = host.mindOf(place) { m.signIn(place.server) }
            SignInPage(mind.picture.now(), remember(mind) { SignInMindDoes(mind) }, host, place)
        }
        is Place.Providers -> {
            val mind = host.mindOf(place) { m.providers(place.server) }
            ProvidersPage(mind.picture.now(), remember(mind) { ProvidersMindDoes(mind) }, host, place)
        }
        is Place.ProviderEntry -> {
            val mind = host.mindOf(place) { m.providerEntry(place.server, place.id, place.adding) }
            ProviderFormPage(mind.picture.now(), remember(mind) { ProviderFormMindDoes(mind) }, host, place)
        }
        is Place.Setup -> {
            val mind = setupOf(app, host, place, place.server, place.agent)
            SetupPage(mind.picture.now(), remember(mind) { SetupMindDoes(mind) }, host, place)
        }
        is Place.OfServer -> ServerPageOf(app, host, place)
        is Place.Update -> {
            val mind = host.mindOf(place) { m.agentUpdate(place.server, place.program) }
            UpdatePage(mind.picture.now(), remember(mind) { AgentUpdateMindDoes(mind) }, host, place)
        }
        is Place.Health -> {
            val mind = host.mindOf(place) { m.health(place.server) }
            HealthPage(mind.picture.now(), remember(mind) { HealthMindDoes(mind) }, host, place)
        }
        is Place.Report -> {
            val mind = host.mindOf(place) { m.report(place.server) }
            val servers by app.connections.views.collectAsState()
            val name = place.server?.let { k -> servers.firstOrNull { it.record.key == k }?.name }
            ReportPage(mind.picture.now(), remember(mind) { ReportMindDoes(mind) }, host, place, name)
        }
        Place.Settings -> {
            val mind = host.mindOf(place) { m.appSettings() }
            val views by app.connections.views.collectAsState()
            val hanging = app.home.home.picture.collectAsState().value.arranging.hanging
            AppSettingsPage(mind.picture.now(), remember(mind) { SettingsMindDoes(app, mind) }, host, where,
                SettingsMore(views.filter(::hasSettings).map { it.record.key to it.name }, views.any(::hasSpeech), hanging))
        }
        Place.Licences -> LicencesPage(m.licences.picture.collectAsState().value, host)
        is Place.LicenceText -> LicenceTextPage(remember(place) { m.licences.text(place.part) }.collectAsState().value, host, place)
        Place.Choices -> {
            val mind = host.mindOf(place) { app.personalChoices() }
            val p by mind.picture.collectAsState()
            // The everything-larger part is a fact of the device (null on a phone): the joint hands it in.
            ChoicesPage(p, remember(mind) { ChoicesMindDoes(mind) }, host, scaling = p.desktop)
        }
    }
}

internal class ChoicesMindDoes(private val m: ChoicesScreen) : ChoicesDoes {
    override fun textSize(t: TextSize) { m.textSize(t) }
    override fun font(f: WordsFont) { m.font(f) }
    override fun enter(e: EnterKey) { m.enter(e) }
    override fun showInBand(part: BandPart, on: Boolean) { m.showInBand(part, on) }
    override fun moveInBand(part: BandPart, earlier: Boolean) { m.moveInBand(part, earlier) }
    override fun resetBand() { m.resetBand() }
    override fun larger() { m.larger() }
    override fun smaller() { m.smaller() }
    override fun actualSize() { m.actualSize() }
}

/** The sheet for moving sessions to another provider, drawn once over the whole app; with no provider set up it opens adding one. */
@Composable
internal fun MovingLayer(app: App, openPlace: (Place) -> Unit) {
    val sheet by app.manage.moving.collectAsState()
    val s = sheet
    val p = s?.picture?.collectAsState()?.value
    val does = remember(s) {
        object : MovingDoes {
            override fun pick(id: nebrio.model.common.SessionId, on: Boolean) { s?.pick(id, on) }
            override fun choose(id: ProviderId) { s?.choose(id) }
            override fun yes() { s?.yes() }
            override fun no() { s?.no() }
            override fun close() { app.manage.closeMoving() }
        }
    }
    MovingSheet(p, does, onAddProvider = s?.let { c -> {
        // With the one list it is added there, where it is asked first what it is.
        if (app.connections.view(c.server)?.value?.picture?.runsOn != null) app.home.nav.open(LastScreen.Screen.AgentAccounts(c.server, nebrio.model.common.AgentKind.ClaudeCode)) else openPlace(Place.ProviderEntry(c.server, null))
    } })
}

internal class FolderMindDoes(private val m: FolderScreen) : FolderDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun open(row: ListedFile): String? = (m.open(row) as? FolderScreen.Opened.File)?.path
    override fun goTo(crumb: Crumb) { m.goTo(crumb) }
    override fun up(): Boolean = m.up()
    override fun showHidden(on: Boolean) { m.showHidden(on) }
    override fun refresh() { m.refresh() }
    override fun putAwayExplanation() { m.putAwayExplanation() }
}

internal class FileMindDoes(private val app: App, private val where: Surroundings, private val m: FileScreen) : FileDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun retry() { m.retry() }
    override fun setWrap(on: Boolean) { m.setWrap(on) }
    override fun setTextScale(scale: Float) { m.setTextScale(scale) }
    override fun readAsPage(on: Boolean) { m.readAsPage(on) }
    override fun copyText(text: String) { app.talk.copyText(text) }
    override fun handOn(purpose: Download.Purpose): String? = when (val s = m.handOn(purpose)) {
        is Downloads.Started.NotStarted -> s.words
        is Downloads.Started.AlreadyGoing -> s.words
        else -> null
    }
    override suspend fun picture(blob: String): ImageBitmap? {
        val bytes = withContext(Dispatchers.Default) { app.platform.blobs.read(blob) } ?: return null
        return where.picture(bytes, Sizes.PictureAlone)
    }
}

internal class WebMindDoes(private val m: WebPageScreen) : WebPageDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun open() { m.open() }
    override fun closeInBrowser() { m.closeInBrowser() }
    override fun openPendingOutside() { m.openPendingOutside() }
    override fun couldntShow(certificate: Boolean) { m.couldntShow(certificate) }
    override fun dropPending() { m.dropPending() }
}

internal class DownloadsMindDoes(private val d: Downloads) : DownloadsDoes {
    override fun stop(id: String) { d.stop(id) }
    override fun resume(id: String) { d.resume(id) }
    override fun remove(id: String) { d.remove(id) }
    override fun handAgain(id: String) { d.handAgain(id) }
}

internal class AgentMindDoes(private val app: App, private val server: ServerKey, private val m: AgentAccountPage) : AgentAccountDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun copyCommand() { m.copyCommand() }
    override fun checkAgain() { m.checkAgain() }
    override fun signOut() { m.signOut() }
    override fun setSwitch(id: String, on: Boolean) { m.setSwitch(id, on) }
    override fun act(a: TroubleAction) { app.manage.act(server, a) }
}

internal class AgentAccountsMindDoes(private val m: nebrio.manage.AgentAccountsScreen, override val terminal: nebrio.screens.parts.TerminalDoes) : nebrio.screens.manage.AgentAccountsDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun startAdding() { m.startAdding() }
    override fun choose(kind: nebrio.model.accounts.EntryKind): Boolean = m.choose(kind)
    override fun cancelChoosing() { m.cancelChoosing() }
    override fun addName(text: String) { m.addName(text) }
    override fun share(part: nebrio.model.accounts.SharedPart, on: Boolean) { m.share(part, on) }
    override fun cancelAdding() { m.cancelAdding() }
    override fun add() { m.add() }
    override fun signIn(id: String) { m.signIn(id) }
    override fun signInIsolated() { m.signInIsolated() }
    override fun showTerminal(attemptId: String) { m.showTerminal(attemptId) }
    override fun openPage(page: nebrio.manage.SignInPage) { m.openPage(page) }
    override fun stop(attemptId: String) { m.stop(attemptId) }
    override fun use(id: String) { m.use(id) }
    override fun rename(id: String, name: String) { m.rename(id, name) }
    override fun nameWrong(id: String, name: String): String? = m.nameWrong(name, id)
    override fun makeMain(id: String) { m.makeMain(id) }
    override fun remove(id: String) { m.remove(id) }
}

internal class SignInMindDoes(private val m: SignInScreen) : SignInDoes {
    override fun again() { m.again() }
    override fun start(forPlan: Boolean) { m.start(forPlan) }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun openPage() { m.openPage() }
    override fun paste(code: CharArray) { m.paste(code) }
    override fun pasteFromClipboard() { m.pasteFromClipboard() }
    override fun cancel() { m.cancel() }
    override fun onComputer() { m.onComputer() }
}

internal class ProvidersMindDoes(private val m: ProvidersKept) : ProvidersDoes {
    override fun readCredit() { m.readCredit() }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun remove(id: ProviderId) { m.remove(id) }
}

internal class ProviderFormMindDoes(private val m: ProviderEntry) : ProviderFormDoes {
    override fun setKind(k: ProviderKind) { m.setKind(k) }
    override fun setName(n: String) { m.setName(n) }
    override fun setAddress(a: String) { m.setAddress(a) }
    override fun setModels(m: ProviderPicks) { this.m.setModels(m) }
    override fun setKey(typed: CharArray) { m.setKey(typed) }
    override fun check() { m.check() }
    override fun save() { m.save() }
    override fun listModels() { m.listModels() }
    override fun chooseService(serviceId: String) { m.chooseService(serviceId) }
    override fun chooseAgain() { m.chooseAgain() }
}

internal class SetupMindDoes(private val m: AgentSetupScreen) : SetupDoes {
    override fun read() { m.read() }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun search(q: String) { m.search(q) }
    override fun change(level: Level, change: SetupChange) { m.change(level, change) }
    override fun setEveryday(key: String, value: String?, model: String?) { m.setEveryday(key, value, model) }
    override fun undo() { m.undo() }
    override fun showText(level: Level) { m.showText(level) }
    override fun replaceText(level: Level, text: String) { m.replaceText(level, text) }
    override fun findPlugins(query: String) { m.findPlugins(query) }
    override fun chooseFolder(path: String?) { m.chooseFolder(path) }
    override fun switchSkill(name: String, state: String) { m.switchSkill(name, state) }
    override fun switchToolServer(name: String, on: Boolean, scope: nebrio.tools.ToolScope) { m.switchToolServer(name, on, scope) }
    override fun signOutToolServer(name: String) { m.signOutToolServer(name) }
    override fun installPlugin(id: String, marketplace: String, forProject: Boolean) { m.installPlugin(id, marketplace, forProject) }
    override fun updateMarketplace(name: String?) { m.updateMarketplace(name) }
    override fun approveToolServer(name: String, approve: Boolean) { m.approveToolServer(name, approve) }
    override fun switchEnv(name: String, level: Level, on: Boolean) { m.switchEnv(name, level, on) }
    override fun forgetApprovals() { m.forgetApprovals() }
    override fun setPluginOption(plugin: String, key: String, text: CharArray) { m.setPluginOption(plugin, key, text) }
}

internal class AgentUpdateMindDoes(private val m: AgentUpdateScreen) : AgentUpdateDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun copyCommand(ofSwitch: Boolean) { m.copyCommand(ofSwitch) }
    override fun check() { m.check() }
    override fun start() { m.start() }
    override fun keep(on: Boolean) { m.keep(on) }
    override fun own(on: Boolean) { m.own(on) }
}

internal class HealthMindDoes(private val m: HealthScreen) : HealthDoes {
    override fun read() { m.read() }
    override fun copyPath(p: HealthReport.Problem) { m.copyPath(p) }
}

internal class ReportMindDoes(private val m: ActivityReportScreen) : ReportDoes {
    override fun choose(period: String) { m.choose(period) }
    override fun refresh() { m.refresh() }
}

internal class SettingsMindDoes(private val app: App, private val m: AppSettingsScreen) : SettingsDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun setPrefs(p: NotificationPrefs) { m.setPrefs(p) }
    override fun logOn() { m.logOn() }
    override fun logOff() { m.logOff() }
    override fun clearLog() { m.clearLog() }
    override fun shareLog() { m.shareLog() }
    override fun sendLog(server: ServerKey) { m.sendLog(server) }
    override fun copyLogPlace(): Boolean = m.copyLogPlace()
    override fun startUpdate() { app.manage.ownUpdate.start() }
    override fun cancelUpdate() { app.manage.ownUpdate.cancel() }
    override fun looked() { app.manage.ownUpdate.permissionMayHaveChanged(); app.manage.ownUpdate.tidy() }
    override fun mend(hold: nebrio.platform.SystemHold) { m.mend(hold) }
    override fun startWithComputer(on: Boolean) { m.startWithComputer(on) }
    override fun hanging(shown: Boolean) { app.home.home.hanging(shown) }
}

/** The app's one debug log (the managing pages'), where Home's settings side shows it. */
@Composable
internal fun DebugLog(app: App, where: Surroundings) {
    val mind = remember(app) { app.manage.appSettings() }
    DisposableEffect(mind) { onDispose { mind.close() } }
    val p by mind.picture.collectAsState()
    nebrio.screens.manage.DebugLogSection(p, remember(mind) { SettingsMindDoes(app, mind) }, where)
}
