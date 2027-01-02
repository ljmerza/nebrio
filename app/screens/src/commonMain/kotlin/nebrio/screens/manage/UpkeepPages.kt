package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Bar
import atlas.BarChart
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.EmptyState
import atlas.IconKey
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.HowFarLine
import atlas.Section
import atlas.Segments
import atlas.Sheet
import atlas.SwitchRow
import atlas.Text
import nebrio.home.WordsAlerts
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.manage.AppSettingsPicture
import nebrio.manage.ReportPicture
import nebrio.manage.WordsAgentUpdate
import nebrio.manage.WordsChoices
import nebrio.manage.WordsCommon
import nebrio.manage.WordsLicences
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsUpkeep
import nebrio.model.common.ServerKey
import nebrio.model.device.NotificationPrefs
import nebrio.news.WordsNews
import nebrio.screens.Surroundings
import nebrio.screens.parts.BackHold
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.NameNumbers
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.Said
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.SheetTitle
import nebrio.speaking.WordsSpeaking
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages

// ---- the activity report

/** The activity report; [serverName] is the server it is for, or null for every server's. */
@Composable
internal fun ReportPage(p: ReportPicture, mind: ReportDoes, host: ManageNav, place: Place.Report, serverName: String?) {
    var eachOpen by remember(place) { mutableStateOf(false) }
    val sub = serverName ?: WordsHome.allServers
    PageFrame(WordsManageFrame.report, subtitle = sub, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, mind::refresh, label = WordsTalkPages.readAgain, enabled = !p.loading) }) {
        if (p.periods.isNotEmpty()) item("period") {
            Segments(p.periods.map { it.label }, p.periods.indexOfFirst { it.chosen }.takeIf { it >= 0 }, { mind.choose(p.periods[it].key) })
        }
        if (p.loading && p.headline == null) item("loading") { Quiet(WordsManageFrame.opening) }
        // Nothing read and nothing on its way: the core words it; never a blank page.
        p.nothingRead?.let { said -> item("nothing") { SaidNote(NoteKind.Info, said, action = WordsTalkPages.readAgain, onAction = mind::refresh) } }
        p.headline?.let { h ->
            item("head") {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Dp(2f))) {
                    Text(h.first(), style = Atlas.type.heading, heading = true)
                    h.drop(1).forEach { Text(it, style = Atlas.type.strong) }
                }
            }
        }
        if (p.empty) item("empty") { EmptyState(p.headline?.firstOrNull() ?: "", icon = AtlasIcon.Clock) }
        if (p.bars.isNotEmpty()) {
            item("work") {
                BarChart(p.barsTitle, p.bars.map { Bar(it.fill.toFloat(), it.spoken) }, WordsManageFrame.barsSpoken(p.barsTitle, p.bars.size), WordsTalkFrame.next, WordsManageFrame.previous,
                    startLabel = p.bars.first().label, endLabel = p.bars.last().label)
            }
            item("each") { Section(p.barsTitle, trailing = p.bars.size.toString(), folded = !eachOpen, onFold = { eachOpen = !it }) { } }
            if (eachOpen) items(p.bars.size, key = { i -> "bar-" + p.bars[i].from + "-" + i }) { i -> Text(p.bars[i].spoken) }
        }
        p.parts.forEach { part -> item("part-" + part.title) { Section(part.title) { NameNumbers(part.figures); part.says.forEach { Text(it) } } } }
        if (p.notes.isNotEmpty()) item("notes") { Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) { p.notes.forEach { Note(NoteKind.Info, it) } } }
    }
}

// ---- the app's own settings

@Composable
internal fun AppSettingsPage(p: AppSettingsPicture, mind: SettingsDoes, host: ManageNav, where: Surroundings, more: SettingsMore = SettingsMore()) {
    LaunchedEffect(Unit) { mind.looked() }
    PageFrame(WordsHomeFrame.preferences, onBack = host::leave, state = host.list(Place.Settings)) {
        pressed(p.press)
        // What the system holds back, each with the press that takes the person to the system's own page.
        if (p.holds.isNotEmpty()) item("holds") { HoldsPart(p.holds, mind::mend) }
        item("choices") {
            ChoiceGroup {
                LinkRow(WordsChoices.title, { host.go(Place.Choices) }, icon = AtlasIcon.Sliders)
                if (more.speaking) LinkRow(WordsSpeaking.speaking, { host.go(Place.Speaking) }, icon = AtlasIcon.Mic)
            }
        }
        if (more.servers.isNotEmpty()) item("servers") {
            Section(WordsManageFrame.servers) { more.servers.forEach { (k, name) -> LinkRow(name, { host.go(Place.OnServer(k)) }, icon = AtlasIcon.Computer) } }
        }
        more.hanging?.let { s -> item("lists") { Section(nebrio.home.WordsHomeFrame.inLists) { SwitchRow(s.label, s.on, mind::hanging, subtitle = s.says) } } }
        // On a computer the app's own section also holds what closing the window does and starting with the computer
        // (the core's words for this computer); on a phone, staying connected is among the notifications, in the phone's words.
        item("update") {
            AppUpdatePart(p.update, mind, p.appVersion, p.device.updatesItself, news = { host.go(Place.WhatsNew(it, true)) }) { if (!p.device.notifications) ComputerPart(p, mind) }
        }
        if (p.device.notifications) item("notifications") { NotificationsPart(p.prefs, p.stay, mind::setPrefs) }
        item("log") { DebugLogSection(p, mind, where) }
        item("links") {
            Section(WordsHomeFrame.iconMore) {
                LinkRow(WordsManageFrame.usage, { host.go(Place.Usage(null)) }, icon = AtlasIcon.Gauge)
                LinkRow(WordsManageFrame.reportPage, { host.go(Place.Report(null)) }, icon = AtlasIcon.Clock)
                LinkRow(WordsManageFrame.connectionLogPage, { host.connectionLog(null) }, icon = AtlasIcon.Link)
                if (p.device.notifications) LinkRow(WordsManageFrame.downloads, { host.go(Place.Downloads) }, icon = AtlasIcon.Download)
            }
        }
        // That this program isn't the agents' makers' (TS-96).
        item("about") { Section(p.about.label, Modifier.testTag("settings:about")) {
            Text(p.about.sub, color = Atlas.colors.second)
            LinkRow(WordsLicences.title, { host.go(Place.Licences) }, subtitle = WordsLicences.sub, icon = AtlasIcon.File)
        } }
    }
}

/**
 * The app's own debug log, drawn once for Home's settings side and the settings page: on or off and
 * when it ends, its kinds, the last crash; sending it to a server (asked which when there are several), sharing (or,
 * on a desktop, opening its folder), clearing after a question; where it went, and copying that place.
 */
@Composable
fun DebugLogSection(p: AppSettingsPicture, mind: SettingsDoes, where: Surroundings, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    var choosing by remember { mutableStateOf(false) }
    Section(WordsHomeFrame.debugLogTitle, modifier) {
        SwitchRow(WordsHomeFrame.debugLogOn, p.logOn, { on -> if (on) mind.logOn() else mind.logOff() }, subtitle = p.log)
        Panel {
            p.logKinds?.let { Quiet(it) }
            Text(p.crash, color = c.second)
            Buttons {
                Button(WordsManageFrame.sendLog, { if (p.servers.size == 1) mind.sendLog(p.servers.single().first) else choosing = true },
                    kind = ButtonKind.Main, enabled = p.canSend && p.servers.isNotEmpty(), busy = p.press.busy)
                Button(if (p.device.logInFolder) WordsManageFrame.openFolder else WordsManageFrame.shareLog, { mind.shareLog() },
                    icon = if (p.device.logInFolder) AtlasIcon.Folder else AtlasIcon.External, enabled = p.canSend)
                Button(WordsCommon.clear, mind::clearLog, kind = ButtonKind.Danger, enabled = p.canSend)
            }
            if (p.device.logInFolder) Quiet(WordsUpkeep.logDesktopPlace())
            p.sent?.let { s ->
                Said { Text(s, color = c.go) }
                val place = p.sentPlace
                if (place != null) Button(WordsManageFrame.copyPlace, { if (mind.copyLogPlace()) where.copy(WordsManageFrame.copyPlace, place) }, icon = AtlasIcon.Copy)
            }
        }
    }
    BackHold(choosing) { choosing = false }
    Sheet(choosing, { choosing = false }, title = WordsManageFrame.chooseServer) {
        SheetTitle(WordsManageFrame.chooseServer)
        ChoiceGroup { p.servers.forEach { (k, name) -> LinkRow(name, { choosing = false; mind.sendLog(k) }, icon = AtlasIcon.Computer) } }
    }
    YesDialog(p.question, mind::yes, mind::no)
}

/** What the system holds back (notifications, battery…), each said in Home's words, with the press that mends it. */
@Composable
internal fun HoldsPart(holds: List<nebrio.manage.HoldLine>, mend: (nebrio.platform.SystemHold) -> Unit) {
    Column(Modifier.fillMaxWidth().testTag("holds"), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        holds.forEach { h -> Note(NoteKind.Warning, h.title, body = h.line, action = h.mend, onAction = { mend(h.hold) }) }
    }
}

/** The app's own update, from offer to installed. */
@Composable
internal fun AppUpdatePart(u: nebrio.manage.AppUpdatePicture, mind: SettingsDoes, appVersion: String, updatesInside: Boolean, /** Opens what's new in the offered version, as that server tells it. */ news: ((ServerKey) -> Unit)? = null, more: @Composable () -> Unit = {}) {
    Section(WordsHomeFrame.thisApp, subtitle = appVersion) {
        u.offer?.let { Text(it, color = Atlas.colors.go) }
        u.words?.let { Said { Text(it) } }
        if (u.progress != null || u.stage is nebrio.model.updates.AppUpdate.Stage.Downloading) HowFarLine(u.progress, spoken = u.words)
        u.warning?.let { Note(NoteKind.Warning, it) }
        u.whatsNewFrom?.let { from -> if (news != null) Button(WordsNews.open, { news(from) }, icon = AtlasIcon.Info) }
        if (updatesInside) Buttons {
            if (u.canStart) Button(WordsAgentUpdate.yes, mind::startUpdate, kind = ButtonKind.Main, icon = AtlasIcon.Download)
            if (u.canInstall) Button(WordsManageFrame.install, mind::startUpdate, kind = ButtonKind.Main)
            if (u.canCancel) Button(WordsPairing.cancel, mind::cancelUpdate)
        }
        more()
    }
}

/**
 * On a computer: keeping the app in the tray when its window closes (absent without a tray), what closing
 * does now as chosen, and starting with the computer (absent where the platform can't), with why a change wasn't taken.
 */
@Composable
internal fun ComputerPart(p: AppSettingsPicture, mind: SettingsDoes) {
    Column(Modifier.fillMaxWidth().testTag(SettingsTags.computer), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        p.stay?.let { w -> SwitchRow(w.label, p.prefs.holdsLine, { mind.setPrefs(p.prefs.copy(holdsLine = it)) }, subtitle = w.sub) }
        p.closing?.let { Quiet(it) }
        p.startWithComputer?.let { s ->
            SwitchRow(s.label, s.on, { mind.startWithComputer(it) }, subtitle = s.sub)
            s.note?.let { Note(NoteKind.Warning, it) }
        }
    }
}

/** What the settings page has besides the core's picture: the servers with settings of their own, and this area's own pages. */
internal data class SettingsMore(val servers: List<Pair<ServerKey, String>> = emptyList(), val speaking: Boolean = false, /** null: nothing hangs under a session on any server. */ val hanging: nebrio.home.HangingSwitch? = null)

object SettingsTags {
    const val computer = "settings:computer"
}

/** The one switch for everything and one per kind, kept on this phone for every server. */
@Composable
internal fun NotificationsPart(prefs: NotificationPrefs, stay: nebrio.manage.SettingWords?, set: (NotificationPrefs) -> Unit) {
    Section(WordsHomeFrame.iconNotifications) {
        SwitchRow(WordsHomeFrame.iconNotifications, prefs.all, { set(prefs.copy(all = it)) }, subtitle = WordsManageFrame.prefAllSub)
        val on = prefs.all
        SwitchRow(WordsManageFrame.prefQuestions, prefs.questions, { set(prefs.copy(questions = it)) }, subtitle = WordsManageFrame.prefQuestionsSub, enabled = on)
        SwitchRow(WordsAlerts.finishedTitle, prefs.finished, { set(prefs.copy(finished = it)) }, subtitle = WordsManageFrame.prefFinishedSub, enabled = on)
        SwitchRow(WordsHome.waitingForYou, prefs.waitingForWords, { set(prefs.copy(waitingForWords = it)) }, subtitle = WordsManageFrame.prefWaitingSub, enabled = on)
        SwitchRow(nebrio.home.WordsAlerts.waitsForYou, prefs.waitingForYou, { set(prefs.copy(waitingForYou = it)) }, subtitle = nebrio.home.WordsAlerts.waitsForYouSub, enabled = on)
        SwitchRow(WordsManageFrame.prefFailed, prefs.failed, { set(prefs.copy(failed = it)) }, subtitle = WordsManageFrame.prefFailedSub, enabled = on)
        SwitchRow(WordsManageFrame.prefAccount, prefs.accountAndLimits, { set(prefs.copy(accountAndLimits = it)) }, subtitle = WordsManageFrame.prefAccountSub, enabled = on)
        SwitchRow(WordsManageFrame.prefUpdates, prefs.updates, { set(prefs.copy(updates = it)) }, subtitle = WordsManageFrame.prefUpdatesSub, enabled = on)
        stay?.let { w -> SwitchRow(w.label, prefs.holdsLine, { set(prefs.copy(holdsLine = it)) }, subtitle = w.sub) }
    }
}
