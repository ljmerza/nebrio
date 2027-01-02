package nebrio.screens.manage

import androidx.compose.ui.graphics.ImageBitmap
import nebrio.manage.Crumb
import nebrio.manage.ListedFile
import nebrio.manage.TroubleAction
import nebrio.model.accounts.HealthReport
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderPicks
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.device.NotificationPrefs
import nebrio.model.files.Download
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange

// What each of the managing pages' pages can do, and nothing else: "functions out". A page draws its picture and calls these; the
// names are the core's own (the minds of managing), so the joint in nebrio.screens only passes each call on. Each does
// nothing by default: a test or a preview gives only those it watches.

/** One agent's account (the core's AgentAccountPage), and managing's `act` for its trouble's buttons. */
interface AgentAccountDoes {
    fun yes() {}
    fun no() {}
    fun copyCommand() {}
    fun checkAgain() {}
    fun signOut() {}
    fun setSwitch(id: String, on: Boolean) {}
    fun act(a: TroubleAction) {}
}

/** The usage panel (the core's UsagePanel). */
interface UsageDoes {
    fun refresh() {}
}

/** Signing in (the core's SignInScreen); [pasteFromClipboard] reads the clipboard and hands its characters on. */
interface SignInDoes {
    fun start(forPlan: Boolean) {}
    /** After one that ended: another of its kind, with a page of its own. */
    fun again() {}
    fun yes() {}
    fun no() {}
    fun openPage() {}
    fun paste(code: CharArray) {}
    fun pasteFromClipboard() {}
    fun cancel() {}
    fun onComputer() {}
}

/** The providers (the core's ProvidersScreen). */
interface ProvidersDoes {
    fun readCredit() {}
    fun yes() {}
    fun no() {}
    fun remove(id: ProviderId) {}
}

/** A provider's form (the core's ProviderForm). */
interface ProviderFormDoes {
    fun setKind(k: ProviderKind) {}
    fun setName(n: String) {}
    fun setAddress(a: String) {}
    fun setModels(m: ProviderPicks) {}
    fun setKey(typed: CharArray) {}
    fun check() {}
    fun save() {}
    fun listModels() {}
    /** Which of the server's services it is; and another after all. */
    fun chooseService(serviceId: String) {}
    fun chooseAgain() {}
}

/** A folder (the core's FolderScreen). [open] says whether a file was opened (the page then goes to it). */
interface FolderDoes {
    fun yes() {}
    fun no() {}
    fun open(row: ListedFile): String? = null
    fun goTo(crumb: Crumb) {}
    fun up(): Boolean = false
    fun showHidden(on: Boolean) {}
    fun refresh() {}
    fun putAwayExplanation() {}
}

/** A file (the core's FileScreen). */
interface FileDoes {
    fun yes() {}
    fun no() {}
    fun retry() {}
    fun setWrap(on: Boolean) {}
    fun setTextScale(scale: Float) {}
    fun readAsPage(on: Boolean) {}
    /** Copies a diagram's text. */
    fun copyText(text: String) {}
    /** Hands the file on; the words of why it didn't start, or null. */
    fun handOn(purpose: Download.Purpose): String? = null
    /** The picture kept as [blob], read and decoded for drawing (null when it can't be drawn). */
    suspend fun picture(blob: String): ImageBitmap? = null
}

/** A page of a server's inside the app (the core's WebPageScreen). */
interface WebPageDoes {
    fun yes() {}
    fun no() {}
    fun open() {}
    fun closeInBrowser() {}
    fun openPendingOutside() {}
    fun couldntShow(certificate: Boolean) {}
    fun dropPending() {}
}

/** Downloads under way (the core's Downloads). */
interface DownloadsDoes {
    fun stop(id: String) {}
    fun resume(id: String) {}
    fun remove(id: String) {}
    fun handAgain(id: String) {}
}

/** An agent's setup (the core's AgentSetupScreen). */
interface SetupDoes {
    fun read() {}
    fun yes() {}
    fun no() {}
    fun search(q: String) {}
    fun change(level: Level, change: SetupChange) {}
    fun setEveryday(key: String, value: String?, model: String? = null) {}
    fun undo() {}
    fun showText(level: Level) {}
    fun replaceText(level: Level, text: String) {}
    fun findPlugins(query: String) {}
    /** Sees the setup from [path]; null is the home folder. */
    fun chooseFolder(path: String?) {}
    fun switchSkill(name: String, state: String) {}
    fun switchToolServer(name: String, on: Boolean, scope: nebrio.tools.ToolScope) {}
    fun signOutToolServer(name: String) {}
    fun installPlugin(id: String, marketplace: String, forProject: Boolean) {}
    /** One marketplace, or all ([name] null). */
    fun updateMarketplace(name: String?) {}
    /** Lets a project's MCP server run in the folder chosen, or not. */
    fun approveToolServer(name: String, approve: Boolean) {}
    fun switchEnv(name: String, level: Level, on: Boolean) {}
    fun forgetApprovals() {}
    fun setPluginOption(plugin: String, key: String, text: CharArray) {}
}

/** What an MCP server offers (the core's ToolDetailsScreen). */
interface ToolDetailsDoes {
    fun read() {}
}

/** Signing an MCP server in (the core's ToolSignInScreen). */
interface ToolSignInDoes {
    fun start() {}
    fun openPage() {}
    fun pasteFromClipboard() {}
    fun paste(address: CharArray) {}
    fun cancel() {}
}

/** The form for a new MCP server (the core's AddToolScreen). */
interface AddToolDoes {
    fun name(t: String) {}
    fun byCommand(on: Boolean) {}
    fun address(t: String) {}
    fun events(on: Boolean) {}
    fun command(t: String) {}
    fun args(list: List<String>) {}
    fun scope(s: nebrio.tools.ToolScope) {}
    fun addField() {}
    fun field(index: Int, name: String) {}
    fun value(index: Int, value: CharArray) {}
    fun removeField(index: Int) {}
    fun add() {}
    fun yes() {}
    fun no() {}
}

/** A server's isolated sessions (the core's SealedScreen). */
interface SealedDoes {
    fun switch(which: nebrio.sealing.SealedSwitchLine.Which, on: Boolean) {}
    fun lookOnceMore() {}
    fun build(image: nebrio.model.sealed.SealedImage) {}
    /** The internet was turned off: those that still have it are ended, all at once, or let run. */
    fun endThem() {}
    fun letThem() {}
    fun yes() {}
    fun no() {}
}

/** What's new (the core's WhatsNewScreen). */
interface WhatsNewDoes {
    fun read() {}
    /** Copies a diagram's text. */
    fun copyText(text: String) {}
    fun pressLink(label: String, url: String) {}
    fun openLink() {}
    fun closeLink() {}
}

/** Keeping one program current (the core's AgentUpdateScreen). */
interface AgentUpdateDoes {
    fun yes() {}
    fun no() {}
    /** [ofSwitch]: the command that stands where the switch would. */
    fun copyCommand(ofSwitch: Boolean) {}
    fun check() {}
    fun start() {}
    /** The switch by which the server keeps it current. */
    fun keep(on: Boolean) {}
    /** Whether the program updates itself. */
    fun own(on: Boolean) {}
}

/** The health check (the core's HealthScreen). */
interface HealthDoes {
    fun read() {}
    fun copyPath(p: HealthReport.Problem) {}
}

/** The activity report (the core's ActivityReportScreen). */
interface ReportDoes {
    fun choose(period: String) {}
    fun refresh() {}
}

/** The app's own settings (the core's AppSettingsScreen) and its update (the core's AppUpdater). */
interface SettingsDoes {
    fun yes() {}
    fun no() {}
    fun setPrefs(p: NotificationPrefs) {}
    fun logOn() {}
    fun logOff() {}
    fun clearLog() {}
    fun shareLog() {}
    fun sendLog(server: ServerKey) {}
    /** Copies where the log went; true when it was copied. */
    fun copyLogPlace(): Boolean = false
    fun startUpdate() {}
    fun cancelUpdate() {}
    /** Asked when the page opens: the system's leave to install may have changed, old downloads can go. */
    fun looked() {}
    /** Opens the system's own page where [hold] is mended. */
    fun mend(hold: nebrio.platform.SystemHold) {}
    /** Starts the app with the computer, or no longer. */
    fun startWithComputer(on: Boolean) {}
    /** Whether lists show helpers and isolated sessions under their session. */
    fun hanging(shown: Boolean) {}
}

/** The person's own choices (the core's ChoicesScreen): each takes effect at once, on every screen. */
interface ChoicesDoes {
    fun textSize(t: nebrio.manage.TextSize) {}
    fun font(f: nebrio.manage.WordsFont) {}
    fun enter(e: nebrio.manage.EnterKey) {}
    fun showInBand(part: nebrio.manage.BandPart, on: Boolean) {}
    fun moveInBand(part: nebrio.manage.BandPart, earlier: Boolean) {}
    fun resetBand() {}
    fun larger() {}
    fun smaller() {}
    fun actualSize() {}
}

/** The sheet for moving sessions to another provider (the core's MovingSessions and Manage.closeMoving). */
interface MovingDoes {
    fun pick(id: nebrio.model.common.SessionId, on: Boolean) {}
    fun choose(id: ProviderId) {}
    fun yes() {}
    fun no() {}
    fun close() {}
}
