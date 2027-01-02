package nebrio.screens


import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.Metrics
import atlas.PaneDivider
import atlas.scrollbar
import java.util.Collections
import java.util.WeakHashMap
import nebrio.app.App
import nebrio.later.ScheduleForm
import nebrio.model.accounts.Caution
import nebrio.model.asks.MenuPress
import nebrio.model.asks.RuleScope
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.model.device.PaneContent
import nebrio.model.sessions.HangingLine
import nebrio.model.sessions.Later
import nebrio.screens.parts.Sizes
import nebrio.screens.talk.AskDoes
import nebrio.screens.talk.BoxDoes
import nebrio.screens.talk.ChangeDoes
import nebrio.screens.talk.ChangedDoes
import nebrio.screens.talk.ChangedPage
import nebrio.screens.talk.ChatDoes
import nebrio.screens.talk.DetailsBody
import nebrio.screens.talk.IsolatedDoes
import nebrio.screens.talk.IsolatedStartDoes
import nebrio.screens.talk.LaterFormDoes
import nebrio.screens.talk.PageDoes
import nebrio.screens.talk.PaneState
import nebrio.screens.talk.PaneTabs
import nebrio.screens.talk.PushDoes
import nebrio.screens.talk.RefusedDoes
import nebrio.screens.talk.SessionDoes
import nebrio.screens.talk.SpeakingDoes
import nebrio.screens.talk.StartDoes
import nebrio.screens.talk.ToolServersDoes
import nebrio.screens.talk.WalkDoes
import nebrio.talk.LocalFileRef
import nebrio.talk.ViewedSession
import nebrio.talk.StartSheet
import nebrio.talk.StopAction
import nebrio.talk.WordsTalkFrame

// The only place a session's screen meets the App. It takes the core's mind, hands the
// screen its picture and its functions, and passes every call on unchanged.

/** A session's screen, for one shown alone or beside the list. */
@Composable
fun SessionPane(app: App, where: Surroundings, server: ServerKey, session: SessionId, modifier: Modifier, dock: PaneEdge? = null, beside: PaneEdge? = null) {
    val ui = remember(server, session) { PaneState() }
    SessionPane(app, where, server, session, modifier, ui, dock, beside)
}

/**
 * The same, with what is open on it held outside (tests open sheets this way). [dock]: its details beside it, when there
 * is room and no pane is open; [beside]: the pane beside it, when the window is wide; null, an open pane takes its place.
 */
@Composable
internal fun SessionPane(app: App, where: Surroundings, server: ServerKey, session: SessionId, modifier: Modifier, ui: PaneState, dock: PaneEdge? = null, beside: PaneEdge? = null) {
    val mind = remember(server, session) { app.session(server, session) }
    // An isolated one has a picture of its own beside the session's; the same is behind its details and its page.
    val apart = viewOf(app, server)?.picture?.sessions?.get(session)?.sealed != null
    val iso = remember(server, session, apart) { if (apart) app.isolated(server, session) else null }
    val isoDoes = remember(iso, where) { iso?.let { IsolatedMindDoes(app, where, it) } }
    DisposableEffect(iso, isoDoes) { onDispose { isoDoes?.closePush(); iso?.close() } }
    val does = remember(mind, where, ui, isoDoes) { SessionScreenDoes(app, mind, where, ui, isoDoes) }
    val p by mind.picture.collectAsState()
    val isoNow = iso?.picture?.collectAsState()?.value
    val window by app.window.picture.collectAsState()
    // The window's pane is for the session it stands beside; drawn anywhere else, there is none.
    val pane = window.pane.takeIf { app.screen.collectAsState().value.let { at -> at is LastScreen.Screen.Session && at.server == server && at.sessionId == session } }
    val panes = window.panes.filter { it.offer.can && when (it.pane) { is PaneContent.Files -> p.files.can; PaneContent.Changes -> p.filesAndCommits.can; else -> true } }
    // Everyone at work is asked for while the details show them, and for no longer.
    val boxes = ui.details && ui.detailsPart == nebrio.screens.talk.DetailsPart.Agents
    val board = remember(server, session, boxes) { if (boxes) app.board(server, session) else null }
    DisposableEffect(board) { does.board = board; onDispose { does.board = null; board?.close() } }
    val boardNow = board?.picture?.collectAsState()?.value
    SideEffect { ui.isolated = isoNow; ui.pane = pane; ui.panes = panes; ui.board = boardNow }
    // The whole app's tests and Home find the session drawn by this tag.
    @Suppress("NAME_SHADOWING") val modifier = modifier.testTag("session:" + session.value)
    // Beside the session the details are open at first; the session's Info key hides and shows them.
    val docked = dock != null && pane == null
    // A window made too narrow for them puts them away with the pane they stood in; they don't come up as a sheet unasked.
    remember(docked) { if (!docked && ui.wasDocked) { ui.dockedOpen = ui.details; ui.details = false } else if (docked && !ui.wasDocked) ui.details = ui.dockedOpen; ui.wasDocked = docked }
    if (pane != null && beside != null) Row(modifier) {
        nebrio.screens.talk.SessionPane(p, does, where, Modifier.weight(1f).fillMaxHeight(), ui)
        PaneDivider(beside.drag, nebrio.talk.WordsTalkFrame.paneWidth, onLetGo = beside.setFree)
        Column(Modifier.width(beside.width).fillMaxHeight().background(Atlas.colors.page).testTag("session-pane")) {
            PaneTabs(panes, does)
            SessionPaneOf(app, remember(where) { RoomIn(where, Room.One) }, server, session, pane, p, does, ui, Modifier.weight(1f), null)
        }
    }
    else if (!docked) nebrio.screens.talk.SessionPane(p, does, where, modifier, ui, page = pane?.let { pg -> { m -> SessionPaneOf(app, where, server, session, pg, p, does, ui, m) { does.closePane() } } })
    else Row(modifier) {
        nebrio.screens.talk.SessionPane(p, does, where, Modifier.weight(1f).fillMaxHeight(), ui, docked = true)
        if (ui.details) {
            PaneDivider(dock.drag, WordsTalkFrame.aboutSession)
            Column(Modifier.width(dock.width).fillMaxHeight().background(Atlas.colors.page).testTag("session-details")) {
                val scroll = rememberScrollState()
                Column(Modifier.weight(1f).fillMaxWidth().scrollbar(scroll).verticalScroll(scroll).padding(Metrics.screenEdge)) {
                    DetailsBody(p, does, ui, where)
                }
            }
        }
    }
    if (ui.choices) SessionChoices(app, where, mind.server, mind.sessionId.value) { ui.choices = false }
}

/** The words of a session's box that went into a form for later: once that form is set, they leave the box. */
private class BoxWords(private val server: ServerKey, private val session: SessionId, private val words: String) {
    /** Empties the box they came from, unless something else was written in it since. */
    fun leave(app: App) {
        val s = app.session(server, session)
        if (words.isNotBlank() && s.picture.value.box.text == words) s.box.type("")
    }

    companion object {
        /** By the form they went into, so that one closed without setting takes them along. */
        val of: MutableMap<ScheduleForm, BoxWords> = Collections.synchronizedMap(WeakHashMap())
    }
}

/** What can be done about speaking, from the core's [nebrio.speaking.Speaking]: the app has one microphone, for every box. */
internal class SpeakingMindDoes(private val s: nebrio.speaking.Speaking) : SpeakingDoes {
    override fun stop() = s.stop()
    override fun drop() = s.drop()
    override fun choose(c: nebrio.model.speech.SpeechChoice) = s.choose(c)
    override fun choices() = s.choices()
    override fun closeQuestions() = s.closeQuestions()
    override fun languagePhone() = s.languagePhone()
    override fun languageGoOn() = s.languageGoOn()
}

/** A small box that can be spoken into, from the core's [nebrio.speaking.WordsField]. */
internal class FieldMindDoes(private val f: nebrio.speaking.WordsField) : nebrio.screens.talk.WordsDoes {
    override fun type(text: String) = f.type(text)
    override fun writing() = f.writing()
    override fun cursor(place: nebrio.speaking.TextPlace) = f.cursor(place)
    override fun hold() = f.hold()
    override fun speak() = f.speak()
    override fun pressedEmpty() = f.pressedEmpty()
    override fun leave() = f.leave()
}

/** An isolated session's functions, from the core's [nebrio.isolated.IsolatedScreen]; [pushing]: the form for pushing, while it is open. */
internal class IsolatedMindDoes(private val app: App, private val where: Surroundings, private val m: nebrio.isolated.IsolatedScreen) : IsolatedDoes {
    var pushing by mutableStateOf<nebrio.isolated.PushScreen?>(null)
        private set
    override fun moreTime() = m.moreTime()
    override fun keepRunning() = m.keepRunning()
    override fun stop() = m.stop()
    override fun read() = m.read()
    override fun leaveOut(key: String, out: Boolean) = m.leaveOut(key, out)
    override fun way(w: nebrio.isolated.BringWay) = m.way(w)
    override fun branchName(name: String) = m.branchName(name)
    override fun bring() = m.bring()
    override fun discard() = m.discard()
    override fun moreRoom(size: nebrio.model.sealed.RoomSize) = m.moreRoom(size)
    override fun throwCopy() = m.throwCopy()
    override fun keepCopy() = m.keepCopy()
    override fun patch() = m.patch()
    override fun open(key: String, commit: String?) = m.open(key, commit)
    override fun closeDiff() = m.closeDiff()
    override fun yes() = m.yes()
    override fun no() = m.no()
    override fun openPush() { if (pushing == null) pushing = app.push(m.server, m.session) }
    override fun closePush() { pushing?.close(); pushing = null }
    override suspend fun picture(blob: String) = app.platform.blobs.read(blob)?.let { where.picture(it, PictureLongest) }
    override val push = object : PushDoes {
        override fun read() { pushing?.read() }
        override fun branch(s: String) { pushing?.branch(s) }
        override fun title(s: String) { pushing?.title(s) }
        override fun text(s: String) { pushing?.text(s) }
        override fun commits(c: nebrio.model.sealed.PushCommits) { pushing?.commits(c) }
        override fun leaveOut(key: String, out: Boolean) { pushing?.leaveOut(key, out) }
        override fun pull(on: Boolean) { pushing?.pull(on) }
        override fun base(s: String) { pushing?.base(s) }
        override fun draftPull(on: Boolean) { pushing?.draftPull(on) }
        override fun push() { pushing?.push() }
        override fun yes() { pushing?.yes() }
        override fun no() { pushing?.no() }
        override fun openPull() { pushing?.openPull() }
    }
}

/** A session's functions, from the core's [ViewedSession]. */
internal class SessionScreenDoes(private val app: App, private val s: ViewedSession, where: Surroundings, private val ui: PaneState, private val iso: IsolatedMindDoes? = null) : SessionDoes {
    override val speaking: SpeakingDoes = SpeakingMindDoes(app.talk.speaking)
    override val isolated: IsolatedDoes get() = iso ?: super.isolated
    override val chat = object : ChatDoes {
        override fun openHelper(helper: HelperId) { app.openHelper(s.server, s.sessionId.value, helper) }
        override fun closeHelper() { if (s.about == null) s.chat.closeHelper() else app.window.closePane() }
        override fun openFold(first: EntryId) { s.chat.openFold(first) }
        override fun closeFold(first: EntryId) { s.chat.closeFold(first) }
        override fun scrolled(atEnd: Boolean) { s.chat.scrolled(atEnd) }
        override fun jumpToEnd() { s.chat.jumpToEnd() }
        override fun older() { s.chat.older() }
        override fun copy(entry: EntryId) { s.chat.copy(entry) }
        override fun copyBlock(entry: EntryId, index: Int) { s.chat.copyBlock(entry, index) }
        override fun copyText(text: String) { s.chat.copyText(text) }
        override fun link(url: String) { s.chat.link(url) }
        override fun cancelLink() { s.chat.cancelLink() }
        override fun openLink() { s.chat.openLink() }
        override fun tryAgain() { s.chat.tryAgain() }
        override fun openFile(link: nebrio.talk.FileLink) { s.chat.openFile(link) }
    }
    override val asks = object : AskDoes {
        override fun allowOnce(id: AskId) { s.asks.allowOnce(id) }
        override fun refuse(id: AskId) { s.asks.refuse(id) }
        override fun refuseWithNote(id: AskId) { s.asks.refuseWithNote(id) }
        override fun allowAlways(id: AskId, rule: String, scope: RuleScope) { s.asks.allowAlways(id, rule, scope) }
        override fun allowLookups(id: AskId) { s.asks.allowLookups(id) }
        override fun decline(id: AskId) { s.asks.decline(id) }
        override fun acceptPlan(id: AskId) { s.asks.acceptPlan(id) }
        override fun keepPlanningWithNote(id: AskId) { s.asks.keepPlanningWithNote(id) }
        override fun note(id: AskId) = FieldMindDoes(s.asks.note(id))
        override fun own(id: AskId, questionId: String) = FieldMindDoes(s.asks.own(id, questionId))
        override fun pick(id: AskId, questionId: String, option: Int) { s.asks.pick(id, questionId, option) }
        override fun sendAnswers(id: AskId) { s.asks.sendAnswers(id) }
        override fun allowMany() { s.asks.allowMany() }
        override fun press(p: MenuPress) { s.asks.press(p) }
        override fun allowBlocked(choice: nebrio.model.asks.TerminalMenu.AllowBlocked.Choice) { s.asks.allowBlocked(choice) }
    }
    override val box = object : BoxDoes {
        override fun type(text: String) { s.box.type(text) }
        override fun dictated(text: String) { s.box.dictated(text) }
        override fun writing() { s.box.writing() }
        override fun cursor(place: nebrio.speaking.TextPlace) { s.box.cursor(place) }
        override fun hold() { s.box.hold() }
        override fun pressedEmpty() { s.box.pressedEmpty() }
        override val aside = FieldMindDoes(s.box.asideField)
        override fun openLaterChoices() { s.box.openLaterChoices() }
        override fun closeLaterChoices() { s.box.closeLaterChoices() }
        override fun attach(file: LocalFileRef) { s.box.attach(file) }
        override fun attachServerFile(path: String) { s.box.attachServerFile(path) }
        override fun removeAttachment(key: String) { s.box.removeAttachment(key) }
        override fun retryAttachment(key: String) { s.box.retryAttachment(key) }
        override fun send(later: Later?) { s.box.send(later) }
        override fun enter(shift: Boolean, command: Boolean): Boolean = s.box.keyEnter(shift, command) == nebrio.talk.EnterResult.Sent
        override fun openLater() { s.box.openLater() }
        override fun pickLater(day: Int, hour: Int, minute: Int) { s.box.pickLater(day, hour, minute) }
        override fun sendLater() { s.box.sendLater() }
        override fun closeLater() { s.box.closeLater() }
        override fun laterAgain() {
            val words = s.picture.value.box.text
            app.sendLater(s.server, s.sessionId.value, words)
            app.scheduleForm.value?.let { BoxWords.of[it] = BoxWords(s.server, s.sessionId.value, words) }
        }
        override fun keepSweeping() { s.box.keepSweeping() }
        override val computerFiles: WalkDoes = WalkMindDoes(s.box.computerFiles)
        override fun useCommand(name: String) { s.box.useCommand(name) }
        override fun keepCommand(name: String, keep: Boolean) { s.box.keepCommand(name, keep) }
        override fun putBack(messageId: MessageId) { s.box.putBack(messageId) }
        override fun retry(messageId: MessageId) { s.box.retry(messageId) }
        override fun recall(messageId: MessageId) { s.box.recall(messageId) }
        override fun replaceTerminalWords(messageId: MessageId) { s.box.replaceTerminalWords(messageId) }
        override fun sendWhereMoved(messageId: MessageId) { s.box.sendWhereMoved(messageId) }
        override fun startNewWith(messageId: MessageId) { s.box.startNewWith(messageId) }
        override fun startNewWithBox() { s.box.startNewWithBox() }
        override fun openTerminal() { s.box.openTerminal() }
        override fun changeQueued(messageId: MessageId) { s.box.changeQueued(messageId) }
        override fun editQueued(text: String) { s.box.editQueued(text) }
        override fun saveQueued() { s.box.saveQueued() }
        override fun cancelQueued() { s.box.cancelQueued() }
        override fun removeQueued(messageId: MessageId) { s.box.removeQueued(messageId) }
        override fun askAside() { s.box.askAside() }
        override fun closeAside() { s.box.closeAside() }
        override fun usePrompt(promptId: String) { s.box.usePrompt(promptId) }
        override fun savePrompt(title: String) { s.box.savePrompt(title) }
        override fun removePrompt(promptId: String) { s.box.removePrompt(promptId) }
        override fun changePrompt(promptId: String, title: String, text: String) { s.box.changePrompt(promptId, title, text) }
        override fun sendPrompt(promptId: String) { s.box.sendPrompt(promptId) }
    }
    override val changes = object : ChangeDoes {
        override fun saferInstead(way: nebrio.model.common.AtStake.Safer) { s.changes.saferInstead(way) }
        override fun trust(yes: Boolean) { s.changes.trust(yes) }
        override fun trustLater() { s.changes.trustLater() }
        override fun chooseAccount(accountId: String) { s.changes.chooseAccount(accountId) }
        override fun accountYes(drawn: nebrio.talk.AccountQuestion) { s.changes.accountYes(drawn) }
        override fun accountNo() { s.changes.accountNo() }
        override fun confirm() { s.changes.confirm() }
        override fun decline() { s.changes.decline() }
        override fun rename(name: String) { s.changes.rename(name) }
        override fun loadModels() { s.changes.loadModels() }
        override fun searchModels(query: String) { s.changes.searchModels(query) }
        override fun setModel(model: String?) { s.changes.setModel(model) }
        override fun setEffort(effort: String?) { s.changes.setEffort(effort) }
        override fun setCaution(caution: Caution) { s.changes.setCaution(caution) }
        override fun clear() { s.changes.clear() }
        override fun goBackPreview(entry: EntryId) { s.changes.goBackPreview(entry) }
        override fun cancelGoBack() { s.changes.cancelGoBack() }
        override fun goBack() { s.changes.goBack() }
        override fun openHandOver() { s.changes.openHandOver() }
        override fun closeHandOver() { s.changes.closeHandOver() }
        override fun moveAgent(tell: nebrio.model.wire.MoveAgent.Tell, model: String?, caution: Caution?) { s.changes.moveAgent(tell, model, caution) }
        override fun moveProvider(provider: ProviderId) { s.changes.moveProvider(provider) }
        override fun moveTo(entryId: String) { s.changes.moveTo(entryId) }
        override fun stop() { s.changes.stop() }
        override fun end() { s.changes.end() }
        override fun pickUp() { s.changes.pickUp() }
        override fun goWithoutInternet() { s.changes.goWithoutInternet() }
        override fun restart() { s.changes.restart() }
        override fun takeOff() { s.changes.takeOff() }
        override fun putBack(fileId: String) { s.changes.putBack(fileId) }
        override fun dealtWith(fileId: String) { s.changes.dealtWith(fileId) }
        override fun stopAction(a: StopAction) { s.changes.stopAction(a) }
        override fun refreshUse() { s.changes.refreshUse() }
    }
    override val terminal = SessionTerminalDoes(app, where, s.terminal)
    override val rules = object : PageDoes {
        override fun open() { s.rules.open() }
        override fun close() { s.rules.close() }
        override fun readAgain() { s.rules.readAgain() }
    }
    override val toolServers = object : ToolServersDoes {
        override fun open() { s.toolServers.open() }
        override fun close() { s.toolServers.close() }
        override fun readAgain() { s.toolServers.readAgain() }
        override fun reconnect(name: String) { s.toolServers.reconnect(name) }
        override fun switch(name: String, on: Boolean, keep: Boolean) { s.toolServers.switch(name, on, keep) }
        override fun yes() { s.toolServers.yes() }
        override fun no() { s.toolServers.no() }
    }
    override val background = object : PageDoes {
        override fun open() { s.background.open() }
        override fun close() { s.background.close() }
        override fun readAgain() { s.background.readAgain() }
    }
    override val awaited = object : nebrio.screens.talk.AwaitedDoes {
        override fun fold(thingId: String) { s.awaited.fold(thingId) }
        override fun go(thingId: String) { s.awaited.go(thingId) }
        override fun stop(callId: String) { s.runningCalls.stop(callId) }
        override fun say(thingId: String, choice: nebrio.talk.AwaitedChoice) { s.awaited.say(thingId, choice) }
    }
    override val refused = object : RefusedDoes {
        override fun open() { s.refused.open() }
        override fun close() { s.refused.close() }
        override fun readAgain() { s.refused.readAgain() }
        override fun letThrough(id: String) { s.refused.letThrough(id) }
        override fun putAway(id: String) { s.refused.putAway(id) }
    }
    override fun show(page: nebrio.talk.SessionPage) { s.show(page) }
    override fun back() { app.home.nav.back() }
    override fun choices() { ui.choices = true }
    override fun openPane(p: PaneContent) = app.window.openPane(p)
    override fun closePane() = app.window.closePane()
    /** Beside the session where the window has room; else the screen of its own the core has for them. */
    override fun openFiles() { if (app.window.picture.value.narrow || app.window.picture.value.panes.isEmpty()) s.openFiles() else openPane(PaneContent.Files(null)) }
    override fun closeSheet() { s.closeSheet() }
    override fun openOn(on: nebrio.talk.SessionOn) { s.openOn(on) }
    override fun openPrivate(line: nebrio.talk.PrivateFileLine) { s.openPrivate(line) }
    override fun openRelative(id: SessionId) { s.openRelative(id) }
    override fun openContinued() { s.openContinued() }
    /** Everyone at work, while the details show them. */
    var board: nebrio.isolated.BoardScreen? = null
    override fun boardAgain() { board?.tryAgain() }
    override fun openBox(o: HangingLine.Opens) = when (o) {
        is HangingLine.Opens.HelperPage -> chat.openHelper(o.helper)
        is HangingLine.Opens.SessionPage -> openRelative(o.session)
        is HangingLine.Opens.LineEntry -> app.home.nav.openWaiting(s.server)
    }
    override fun openAccount() {
        val agent = app.connections.server(s.server)?.view?.value?.picture?.sessions?.get(s.sessionId.value)?.agent ?: return
        app.home.nav.open(LastScreen.Screen.Accounts(s.server, agent))
    }
    override fun now(): Long = app.clock.now()
}

/** A walk through the computer's folders, from the core's [nebrio.talk.FolderWalk]. */
internal class WalkMindDoes(private val w: nebrio.talk.FolderWalk) : WalkDoes {
    override fun open(path: String?) { w.open(path) }
    override fun into(name: String) { w.into(name) }
    override fun up() { w.up() }
    override fun goTo(path: String) { w.goTo(path) }
    override fun type(path: String) { w.type(path) }
    override fun go() { w.go() }
    override fun showHidden(on: Boolean) { w.showHidden(on) }
    override fun pick(name: String) { w.pick(name) }
    override fun choose() { w.choose() }
    override fun close() { w.close() }
}

/** The sheet for a new session, over any screen while the core says it is open. */
@Composable
fun StartingSheet(app: App, where: Surroundings, /** Opens a server's page of isolated sessions, over this sheet's screen. */ isolatedPage: (ServerKey) -> Unit = {}) {
    val sheet = app.talk.sheet
    val pic by sheet.picture.collectAsState()
    val does = remember(sheet) { StartSheetDoes(app, sheet, isolatedPage) }
    nebrio.screens.talk.StartingSheet(pic, does, where)
    LaterSheetOf(app)
    OwnQuestionsOf(app)
}

/** The agent's own questions before its first isolated session, over whatever screen asked for them. */
@Composable
private fun OwnQuestionsOf(app: App) {
    val sheet by app.askingOwn.collectAsState()
    val s = sheet
    val p = s?.picture?.collectAsState()?.value
    LaunchedEffect(s, p?.closed) { if (s != null && p?.closed == true) app.closeOwn() }
    nebrio.screens.talk.OwnQuestionsSheetView(p, remember(s) { object : nebrio.screens.talk.OwnQuestionsDoes {
        override fun choose(id: String) { s?.choose(id) }
        override fun yes(drawn: nebrio.isolated.OwnQuestionCard) { s?.yes(drawn) }
        override fun notNow() { s?.notNow() }
        override fun close() { app.closeOwn() }
    } })
}

/** What was set for later, over whatever screen it was opened from: the core keeps its form while it is open. */
@Composable
private fun LaterSheetOf(app: App) {
    val form by app.scheduleForm.collectAsState()
    val f = form
    val p = f?.picture?.collectAsState()?.value
    // Set: it says so in passing and goes. Words that came from the session's box have gone with it, so they leave the box.
    LaunchedEffect(f, p?.saved) {
        if (f == null || p?.saved != true) return@LaunchedEffect
        app.home.notes.say(nebrio.later.WordsLater.wasSet)
        BoxWords.of.remove(f)?.leave(app)
        app.closeSchedule()
    }
    val does = remember(f) { if (f == null) object : LaterFormDoes {} else LaterMindDoes(app, f) }
    nebrio.screens.talk.LaterFormSheet(p, does)
}

/** The form's functions, from the core's [ScheduleForm]. */
internal class LaterMindDoes(private val app: App, private val f: ScheduleForm) : LaterFormDoes {
    override fun close() { app.closeSchedule() }
    override fun type(text: String) = f.type(text)
    override fun removeFile(index: Int) = f.removeFile(index)
    override fun kind(k: nebrio.later.Occasion) = f.kind(k)
    override fun date(d: java.time.LocalDate) = f.date(d)
    override fun time(t: String) = f.time(t)
    override fun day(d: Int, on: Boolean) = f.day(d, on)
    override fun save() = f.save()
    override fun yes() = f.yes()
    override fun no() = f.no()
    override fun takeNew() = f.takeNew()
    override fun wayOut() = f.wayOut()
    private val zone get() = app.platform.device.zone
    override fun today(): java.time.LocalDate = java.time.Instant.ofEpochMilli(app.clock.now()).atZone(zone).toLocalDate()
    override fun dayLabel(d: java.time.LocalDate): String = listOf(nebrio.later.WordsLater.day(d.dayOfWeek.value), nebrio.manage.WordsCommon.date(d.atStartOfDay(zone).toInstant().toEpochMilli(), zone, app.clock.now())).joinToString(" · ")
}

/** One of the panes for a session, with its mind: what changed is the core's, followed only while it is open. [onClose] null: closed over it, by [PaneTabs]. */
@Composable
private fun SessionPaneOf(app: App, where: Surroundings, server: ServerKey, session: SessionId, pane: PaneContent, p: nebrio.talk.ViewedPicture, does: SessionDoes, ui: PaneState, modifier: Modifier, onClose: (() -> Unit)?) {
    when (pane) {
        PaneContent.Changes -> {
            val mind = remember(server, session) { app.changes(server, session) }
            FilesAndCommitsPage(app, where, mind, onClose, modifier)
        }
        PaneContent.IsolatedWork -> {
            // Read as the page opens; one that was read already is shown as it is, with reading it again beside it.
            LaunchedEffect(does.isolated) { if (ui.isolated?.work == null) does.isolated.read() }
            val push = (does.isolated as? IsolatedMindDoes)?.pushing?.picture?.collectAsState()?.value
            ui.isolated?.let { nebrio.screens.talk.WorkPage(it, does.isolated, push, where.ownerAsks, onClose, modifier) }
        }
        // Kept by an app from before: everyone at work stands in the session's details now.
        PaneContent.Board -> Unit
        is PaneContent.Files -> {
            val folder = app.connections.view(server)?.collectAsState()?.value?.picture?.sessions?.get(session)?.projectFolder ?: return
            val path = pane.path ?: folder
            ManagePane(app, where, LastScreen.Screen.Folder(server, folder), modifier, start = nebrio.screens.manage.Place.Folder(server, path, null, session), onLeave = { does.closePane() }, closable = onClose != null)
        }
        PaneContent.Terminal -> {
            // Open while it is looked at; closing the pane stops watching, never the session.
            DisposableEffect(server, session) { does.terminal.open(); onDispose { does.terminal.close() } }
            (does.terminal as? SessionTerminalDoes)?.let { nebrio.screens.talk.TerminalPane(p, it.around(app, where), does, modifier, onClose) }
        }
        // Its own conversation beside the session's, read only: neither moves when the other is scrolled.
        is PaneContent.Helper -> {
            val mind = remember(server, session, pane.helperId) { app.helper(server, session, pane.helperId) }
            DisposableEffect(mind) { onDispose { mind.close() } }
            val hp by mind.picture.collectAsState()
            val hui = remember(mind) { PaneState() }
            val hdoes = remember(mind, where) { SessionScreenDoes(app, mind, where, hui) }
            nebrio.screens.talk.HelperPane(hp, hdoes, where, hui, modifier)
        }
    }
}
private const val PictureLongest = Sizes.PictureInChat

/** The new-session sheet's functions, from the core's [StartSheet]. */
internal class StartSheetDoes(private val app: App, private val s: StartSheet, private val isolatedPage: (ServerKey) -> Unit = {}) : StartDoes {
    override fun writing() { s.writing() }
    override fun cursor(place: nebrio.speaking.TextPlace) { s.cursor(place) }
    /** Kept for later, it goes into the form for later starts. */
    override fun hold() { s.hold { app.startLater() } }
    override val speaking: SpeakingDoes = SpeakingMindDoes(app.talk.speaking)
    override val isolated = object : IsolatedStartDoes {
        override fun reach(r: nebrio.isolated.IsolatedReach) { s.isolatedReach(r) }
        override fun preset(id: String) { s.isolatedPreset(id) }
        override fun noPreset() { s.isolatedNoPreset() }
        override fun image(i: nebrio.model.sealed.SealedImage) { s.isolatedImage(i) }
        override fun minutes(n: Int) { s.isolatedMinutes(n) }
        override fun disk(size: nebrio.model.sealed.RoomSize?) { s.isolatedDisk(size) }
        // What is written stays with the sheet: it is there again when the page is left and the sheet opened anew.
        override fun internetSwitch() { s.picture.value?.server?.let { k -> s.close(); isolatedPage(k) } }
        override fun finish(minutes: Int?) { s.isolatedFinish(minutes) }
        override fun list(id: String, on: Boolean) { s.isolatedList(id, on) }
        override fun place(name: String): String? = s.isolatedPlace(name)
        override fun removePlace(name: String) { s.removeIsolatedPlace(name) }
        override fun copy(on: Boolean) { s.isolatedCopy(on) }
        override fun cleanStart(on: Boolean, withoutProject: Boolean) { s.isolatedCleanStart(on, withoutProject) }
        override fun browser(on: Boolean) { s.isolatedBrowser(on) }
        override fun toolsShow() { s.isolatedToolsShow() }
        override fun tool(name: String, on: Boolean) { s.isolatedTool(name, on) }
        // The form stays as it is with the core, and is drawn again when the accounts are left (WholeApp).
        override fun accounts() { val p = s.picture.value ?: return; val k = p.server ?: return; val a = p.agent ?: return; app.home.nav.open(LastScreen.Screen.AgentAccounts(k, a)) }
    }
    override fun ownQuestions(agent: AgentKind) { s.picture.value?.server?.let { app.askOwn(it, agent) } }
    override fun close() { s.close() }
    override fun pickServer(key: ServerKey) { s.pickServer(key) }
    override fun suggest(query: String?) { s.suggest(query) }
    override fun takeFolder(path: String) { s.takeFolder(path) }
    override fun createProject(name: String) { s.createProject(name) }
    override fun pickAgent(a: AgentKind) { s.pickAgent(a) }
    override fun pickProvider(p: ProviderId?) { s.pickProvider(p) }
    override fun pickRunsOn(entryId: String) { s.pickRunsOn(entryId) }
    override fun takeModel(id: String?) { s.takeModel(id) }
    override fun pickEffort(e: String?) { s.pickEffort(e) }
    override fun pickCaution(c: Caution) { s.pickCaution(c) }
    override fun sealed(on: Boolean) { s.sealed(on) }
    override fun homeNetwork(on: Boolean) { s.homeNetwork(on) }
    override fun addReadFolder(path: String) { s.addReadFolder(path) }
    override fun removeReadFolder(path: String) { s.removeReadFolder(path) }
    override fun type(text: String) { s.type(text) }
    override fun attach(file: LocalFileRef) { s.attach(file) }
    override fun removeFile(index: Int) { s.removeFile(index) }
    override fun start() { s.start() }
    override fun startLater() { app.startLater() }
    override fun addWriteFolder(path: String) { s.addWriteFolder(path) }
    override fun removeWriteFolder(path: String) { s.removeWriteFolder(path) }
    override fun removeKept(index: Int) { s.removeKept(index) }
    override fun saferInstead(way: nebrio.model.common.AtStake.Safer) { s.saferInstead(way) }
    override fun startWithoutInternet() { s.startWithoutInternet() }
    override fun confirm() { s.confirm() }
    override fun decline() { s.decline() }
    override fun trust(yes: Boolean) { s.trust(yes) }
    override fun trustLater() { s.trustLater() }
    override fun typeProjectName(text: String) { s.typeProjectName(text) }
    override fun searchModels(query: String) { s.searchModels(query) }
    override fun useCommand(name: String) { s.useCommand(name) }
    override fun keepSweeping() { s.keepSweeping() }
    override val walk: WalkDoes = WalkMindDoes(s.folderWalk)
}

/** What changed in a project's folder, opened from Home: the same page as a session's. */
@Composable
internal fun FolderChanges(app: App, where: Surroundings, server: ServerKey, folder: String, modifier: Modifier, onClose: () -> Unit) {
    nebrio.screens.parts.BackHold(true, onClose)
    val mind = remember(server, folder) { app.changes(server, folder) }
    FilesAndCommitsPage(app, where, mind, onClose, modifier)
}

@Composable
private fun FilesAndCommitsPage(app: App, where: Surroundings, mind: nebrio.changes.FilesAndCommitsScreen, onClose: (() -> Unit)?, modifier: Modifier) {
    DisposableEffect(mind) { onDispose { mind.close() } }
    val p by mind.picture.collectAsState()
    val d = remember(mind) { object : ChangedDoes {
        override fun open(key: String) { mind.open(key) }
        override fun openCommit(key: String) { mind.openCommit(key) }
        override fun closeCommit() { mind.closeCommit() }
        override fun openInCommit(path: String) { mind.openInCommit(path) }
        override fun readAgain() { mind.readAgain() }
        override fun closeDiff() { mind.closeDiff() }
        override fun again() { mind.again() }
        override fun yes() { mind.yes() }
        override fun no() { mind.no() }
        override fun askToCommit(folder: String) { mind.askToCommit(folder) }
        override suspend fun picture(blob: String) = app.platform.blobs.read(blob)?.let { where.picture(it, PictureLongest) }
    } }
    ChangedPage(p, d, onClose, modifier)
}
