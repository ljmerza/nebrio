package nebrio.screens.talk
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeKind
import atlas.Dialog
import atlas.FootedColumn
import atlas.IconKey
import atlas.InputKind
import atlas.KeysAndMain
import atlas.LinkRow
import atlas.Note
import atlas.NoteKind
import atlas.PickButton
import atlas.PickPairs
import atlas.wholeRow
import atlas.Segments
import atlas.Sheet
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import nebrio.home.WordsPairing
import nebrio.model.accounts.Caution
import nebrio.model.accounts.EntryKind
import nebrio.model.common.AgentKind
import nebrio.model.common.Limits
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.screens.Surroundings
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.drawn
import nebrio.screens.parts.lastOf
import nebrio.sealing.WordsSealing
import nebrio.talk.LocalFileRef
import nebrio.talk.Press
import nebrio.talk.SheetPicture
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame

/**
 * The lines of the box for a new session's task. Above the keyboard of a phone of 800 dp some 465 are left (see [atlas.BoxLines]), and a sheet takes nine
 * tenths of them, 419: its title 48, the folder 48, the keys at its foot 64 and the gaps between them 40 leave 219; without its edges of 28, ten lines of 19.
 * Empty it has half of that: room that asks for more than a word, and the agent and the freedom are in sight under it once the keyboard is gone.
 */
private const val TaskMost = 10
private const val TaskLeast = TaskMost / 2

object StartTags {
    const val attach = "start-attach"
    const val withoutInternet = "start-without-internet"
    const val start = "start-session"
    const val ownQuestions = "start-own-questions"
    const val task = "start-task"
    const val folder = "start-folder"
    const val search = "start-folder-search"
    const val agent = "start-agent"
    const val provider = "start-provider"
    const val runsOn = "start-runs-on"
    const val model = "start-model"
    const val effort = "start-effort"
    const val caution = "start-caution"
    const val foot = "start-foot"
    const val later = "start-later"
    const val addWrite = "start-add-write-folder"
    const val walk = "start-walk"
    const val projectName = "start-project-name"
    const val modelSearch = "start-model-search"
}

/** What the new-session sheet can do (the core's StartSheet, by the same names); each does nothing by default. */
interface StartDoes {
    fun close() {}
    fun pickServer(key: ServerKey) {}
    fun suggest(query: String?) {}
    fun takeFolder(path: String) {}
    fun createProject(name: String) {}
    fun pickAgent(a: AgentKind) {}
    fun pickProvider(p: ProviderId?) {}
    /** What it runs on, of the one list. */
    fun pickRunsOn(entryId: String) {}
    fun takeModel(id: String?) {}
    fun pickEffort(e: String?) {}
    fun pickCaution(c: Caution) {}
    fun sealed(on: Boolean) {}
    fun homeNetwork(on: Boolean) {}
    fun addReadFolder(path: String) {}
    fun removeReadFolder(path: String) {}
    fun type(text: String) {}
    fun attach(file: LocalFileRef) {}
    fun removeFile(index: Int) {}
    fun start() {}
    /** When to start it: its files go up, then the form asks (the core's App.startLater). */
    fun startLater() {}
    fun addWriteFolder(path: String) {}
    fun removeWriteFolder(path: String) {}
    fun removeKept(index: Int) {}
    /** Less at stake in place of a yes: isolated, or isolated on a copy. */
    fun saferInstead(way: nebrio.model.common.AtStake.Safer) {}
    /** As chosen, but without the internet, which is off for isolated sessions there. */
    fun startWithoutInternet() {}
    fun confirm() {}
    fun decline() {}
    fun trust(yes: Boolean) {}
    fun trustLater() {}
    fun typeProjectName(text: String) {}
    fun searchModels(query: String) {}
    fun useCommand(name: String) {}
    fun keepSweeping() {}
    /** The first words' box got the cursor; where the cursor is; and Start held. */
    fun writing() {}
    fun cursor(place: nebrio.speaking.TextPlace) {}
    fun hold() {}
    val speaking: SpeakingDoes get() = object : SpeakingDoes {}
    /** The isolated part of the form. */
    val isolated: IsolatedStartDoes get() = object : IsolatedStartDoes {}
    /** What [agent] asks before its first isolated session. */
    fun ownQuestions(agent: nebrio.model.common.AgentKind) {}
    /** Walking to the folder, or typing its path. */
    val walk: WalkDoes get() = object : WalkDoes {}
}

/** What a folder is looked for: the session's own, or one more that an isolated session may read, or change. */
private enum class FolderFor(val title: String) { Session(WordsTalkFrame.takeFolder), Reading(WordsTalkFrame.addReadFolder), Changing(WordsSealing.writeFolders) }

/** What is being chosen over the form. */
private enum class StartSub(val folder: FolderFor? = null) {
    Folder(FolderFor.Session), ReadFolder(FolderFor.Reading), WriteFolder(FolderFor.Changing), Agent, Provider, RunsOn, Model, Effort, Mode
}

/**
 * The sheet for a new session, over any screen while the core says it is open: what to do, where, which agent, provider, model, effort and caution, sealed or
 * not, files; the agent's trust question and the server's confirmations. The words stay when anything fails.
 */
@Composable
fun StartingSheet(pic: SheetPicture?, sheet: StartDoes, where: Surroundings) {
    var pick by remember(pic == null) { mutableStateOf<StartPick?>(null) }
    var sub by remember { mutableStateOf<StartSub?>(null) }
    var attaching by remember(pic == null) { mutableStateOf(false) }
    val typed = remember { Typed() }
    val c = Atlas.colors
    val t = Atlas.type
    val taskFocus = remember { FocusRequester() }
    LaunchedEffect(pic?.text) { pic?.let { typed.core(it.text) } }
    // The room the sheet has: the look's sheet takes at most 90% of the window above the keyboard, less its own frame.
    val room = sheetRoom()
    Sheet(pic != null, { sheet.close() }, title = WordsTalkFrame.sheetNewSession, initialFocus = taskFocus, wide = true) {
        val p = pic ?: return@Sheet
        val b = p.speaking
        val listening = b?.speaking == true
        LaunchedEffect(listening) { if (!listening) { typed.outside(); typed.core(p.text) } }
        FootedColumn(room, body = {
            SheetTitle(WordsTalkFrame.sheetNewSession)
            if (p.servers.size > 1) Segments(p.servers.map { it.name }, p.servers.indexOfFirst { it.chosen }.takeIf { it >= 0 }, { sheet.pickServer(p.servers[it].key) }, enabled = { p.servers[it].offer.can })
            p.servers.firstOrNull { it.chosen }?.offer?.why?.let { Text(it, color = c.yoursNow) }
            // Where it works comes first: it decides what the rest can be. Then what is to be done.
            val folder = p.folder?.trimEnd('/')?.substringAfterLast('/')?.ifBlank { p.folder } ?: WordsTalkFrame.takeFolder
            PickButton(folder, { sub = StartSub.Folder }, Modifier.fillMaxWidth().testTag(StartTags.folder), icon = AtlasIcon.Place,
                spoken = WordsTalkFrame.pickSpoken(WordsTalkFrame.bandFolder, p.folder ?: WordsTalkFrame.takeFolder))
            val first = b.over(typed.text)
            Knock(b)
            TextInput(first, { typed.typed(it); sheet.type(it) },
                Modifier.testTag(StartTags.task).onFocusChanged { if (it.hasFocus) sheet.writing() }.focusRequester(taskFocus).tabLeaves().holdsByKey { typed.outside(); sheet.hold() }, guessed = b?.guessed ?: 0,
                placeholder = b.grey(WordsTalkFrame.task, if (p.changesScheduled) nebrio.later.WordsLater.when_ else WordsTalkFrame.start), kind = InputKind.Lines(TaskLeast, TaskMost), cursor = b.placed, onCursor = { sheet.cursor(nebrio.speaking.TextPlace(it.start, it.end)) })
            SpeakPanel(b, sheet.speaking)
            // The `/` list while the first message begins with a command, as the box has it.
            p.commands?.let { cp -> CommandsList(cp, { typed.outside(); sheet.useCommand(it) }, null) }
            p.sweeping?.let { Note(NoteKind.Warning, it, action = WordsPairing.cancel, onAction = { sheet.keepSweeping() }) }
            p.files.forEachIndexed { i, f -> RemovableRow(f, path = false) { sheet.removeFile(i) } }
            p.keptFiles.forEachIndexed { i, f -> RemovableRow(f, path = false) { sheet.removeKept(i) } }
            // Each says the present choice and opens its picker: agent and model, effort and mode, and what it runs on across both columns.
            PickPairs {
                // Which agent, where there is more than one to choose from; what isn't there leaves no gap.
                if (p.agents.count { it.offer.can } > 1) PickButton(p.agents.firstOrNull { it.chosen }?.label ?: WordsTalkFrame.bandAgent, { sub = StartSub.Agent },
                    Modifier.testTag(StartTags.agent), icon = AtlasIcon.Computer, spoken = WordsTalkFrame.pickSpoken(WordsTalkFrame.bandAgent, p.agents.firstOrNull { it.chosen }?.label ?: ""))
                // The name alone, so that it stands whole; that it is the default is said where one chooses, and to the ear.
                val model = p.models?.models?.firstOrNull { it.id == p.model }?.label ?: p.model
                val modelLabel = model ?: p.models?.usual ?: WordsTalkFrame.defaultEffort
                PickButton(modelLabel, { sub = StartSub.Model }, Modifier.testTag(StartTags.model), icon = AtlasIcon.Sizes, spoken = WordsTalkFrame.pickSpoken(WordsTalkFrame.bandModel, model ?: p.models?.defaultMeans ?: modelLabel))
                if (p.models?.efforts.orEmpty().isNotEmpty()) {
                    val effort = p.effort?.let(Words::effort) ?: WordsTalkFrame.defaultEffort
                    PickButton(effort, { sub = StartSub.Effort }, Modifier.testTag(StartTags.effort), label = WordsTalkFrame.bandEffort + ":", icon = AtlasIcon.Gauge, spoken = WordsTalkFrame.pickSpoken(WordsTalkFrame.bandEffort, effort))
                }
                val caution = p.cautions.firstOrNull { it.current }?.label ?: ""
                PickButton(caution, { sub = StartSub.Mode }, Modifier.testTag(StartTags.caution), icon = p.cautions.firstOrNull { it.current }?.let { nebrio.screens.parts.modeIcon(it.caution) } ?: AtlasIcon.ModeUnknown,
                    iconTint = if (p.cautionWarning != null) c.yoursNow else null, spoken = WordsTalkFrame.pickSpoken(WordsTalkFrame.sheetFreedom, caution))
                @Composable fun across(sort: String?, name: String, title: String, opens: StartSub, tag: String) =
                    PickButton(name, { sub = opens }, Modifier.wholeRow().testTag(tag), label = sort?.let { "$it:" }, icon = AtlasIcon.Link, spoken = WordsTalkFrame.pickSpoken(title, listOfNotNull(sort, name).joinToString(": ")))
                // One alone is no choice; an isolated session has its own sign-in beside it.
                if (p.runsOn.size > 1) p.runsOn.firstOrNull { it.chosen }.let { across(it?.sort, it?.name ?: nebrio.manage.WordsRunsOn.pick, nebrio.manage.WordsRunsOn.pick, StartSub.RunsOn, StartTags.runsOn) }
                if (p.providers.size > 1) p.providers.firstOrNull { it.chosen }.let {
                    across(nebrio.manage.WordsRunsOn.sort(if (it == null) EntryKind.Subscription else EntryKind.Service), it?.name ?: WordsTalkFrame.subscription, WordsTalkFrame.bandProvider, StartSub.Provider, StartTags.provider)
                }
            }
            p.cautionWarning?.let { Text(it, color = c.yoursNow) }
            SwitchRow(nebrio.isolated.WordsIsolated.session, p.sealed, { sheet.sealed(it) }, subtitle = p.sealedOffer.why, enabled = p.sealedOffer.can || p.sealed)
            if (p.sealed) {
                val iso = p.isolated
                if (iso != null) IsolatedStart(iso, sheet.isolated, p.wrongAt, { pick = it }) { SealedFolders(p, sheet) { sub = it } }
                else {
                    SwitchRow(WordsTalkFrame.homeNetwork, p.homeNetworkOn, { sheet.homeNetwork(it) }, subtitle = p.homeNetwork.why, enabled = p.homeNetwork.can)
                    SealedFolders(p, sheet) { sub = it }
                }
                // The note is for the short form: the lines of the long one say the same, each in its place.
                if (iso == null) p.sealedNote?.let { Text(it, color = c.second) }
            }
            if (!p.sealed || p.isolated == null) p.staysAsSet?.let { Note(NoteKind.Info, it) }
        }, foot = {
            // What became of the press, said once (a live region), above the keys that stay in reach.
            p.failed?.let { Note(NoteKind.Error, it) }
            if (p.failed == null) PressNote(p.press)
            p.ownQuestions?.let { q -> Button(q.label, { sheet.ownQuestions(q.agent) }, Modifier.fillMaxWidth().testTag(StartTags.ownQuestions)) }
            if (!p.start.can && p.press != Press.OnItsWay) p.start.why?.let { Text(it, color = c.second) }
            // What goes along, when, and the start itself, in one row. A start that is set already is only ever set again.
            p.withoutInternet?.let { Button(it, { sheet.startWithoutInternet() }, Modifier.fillMaxWidth().testTag(StartTags.withoutInternet), enabled = p.press != Press.OnItsWay) }
            KeysAndMain(Modifier.fillMaxWidth().testTag(StartTags.foot), keys = {
                if (attaches(where)) IconKey(AtlasIcon.Attach, { attaching = true }, Modifier.testTag(StartTags.attach), label = WordsTalkFrame.more, enabled = !p.sealed, fills = true)
                if (!p.changesScheduled && (p.later.can || p.later.why != null)) IconKey(AtlasIcon.Clock, { sheet.startLater() }, Modifier.testTag(StartTags.later), label = nebrio.later.WordsLater.startTitle, enabled = p.later.can, fills = true)
            }, main = {
                // While somebody speaks, the bar over the words, with its two ends, is in the place of the key that starts.
                val hold = if (b != null && p.press != Press.OnItsWay) ({ typed.outside(); sheet.hold() }) else null
                Box(propagateMinConstraints = true) { if (listening) Unit
                else if (p.changesScheduled) Button(nebrio.later.WordsLater.when_, { sheet.startLater() }, Modifier.testTag(StartTags.later), kind = ButtonKind.Main, icon = AtlasIcon.Clock, enabled = p.later.can, busy = p.press == Press.OnItsWay, onLongClick = hold, holdLabel = b?.hold)
                else Button(WordsTalkFrame.start, { sheet.start() }, Modifier.testTag(StartTags.start), kind = ButtonKind.Main, icon = AtlasIcon.Begin,
                    enabled = p.start.can, busy = p.press == Press.OnItsWay, onLongClick = hold, holdLabel = b?.hold) }
            })
        })
    }
    val p = pic
    val done = { sub = null }
    FolderSheet(p, sheet, sub?.folder, done)
    Picker(p.takeIf { sub == StartSub.Agent }, WordsTalkFrame.bandAgent, done) { now ->
        for (a in now.agents) OneOfRow(a.label, a.chosen, { sheet.pickAgent(a.agent); done() }, subtitle = listOfNotNull(a.offer.why, a.command).joinToString(" · ").ifEmpty { null }, enabled = a.offer.can)
    }
    Picker(p.takeIf { sub == StartSub.Provider }, WordsTalkFrame.bandProvider, done) { now ->
        OneOfRow(WordsTalkFrame.subscription, now.providers.none { it.chosen }, { sheet.pickProvider(null); done() })
        for (pr in now.providers) OneOfRow(pr.name, pr.chosen, { sheet.pickProvider(pr.id); done() }, subtitle = pr.trouble)
    }
    Picker(p.takeIf { sub == StartSub.RunsOn }, nebrio.manage.WordsRunsOn.pick, done) { now ->
        for (e in now.runsOn) OneOfRow(e.name, e.chosen, { sheet.pickRunsOn(e.entryId); done() }, subtitle = listOfNotNull(e.says, e.offer.why).joinToString(" "), enabled = e.offer.can)
    }
    ModelSheet(p, sheet, sub == StartSub.Model, done)
    Picker(p.takeIf { sub == StartSub.Effort }, WordsTalkFrame.bandEffort, done) { now ->
        OneOfRow(WordsTalkFrame.defaultEffort, now.effort == null, { sheet.pickEffort(null); done() })
        for (e in now.models?.efforts.orEmpty()) OneOfRow(Words.effort(e), now.effort == e, { sheet.pickEffort(e); done() })
    }
    FreedomSheet(sub == StartSub.Mode && p != null, p?.cautions.orEmpty(), true, { sheet.pickCaution(it); done() }, done)
    IsolatedPicks(p?.isolated?.takeIf { p.sealed }, sheet.isolated, pick) { pick = null }
    Sheet(attaching && p != null, { attaching = false }, title = WordsTalkFrame.more) {
        SheetTitle(WordsTalkFrame.more)
        AttachRows(where, true, sheet::attach) { attaching = false }
    }
    WalkSheet(p?.walk, sheet.walk)
    // The server's question, in its own words; no sends nothing and the sheet stays.
    ServerConfirm(p?.confirmation, { sheet.confirm() }, { sheet.decline() }, { sheet.saferInstead(it) })
    // The agent's trust question: its own words, the folder, and the decision.
    TrustDialog(p?.trust, p?.agents?.firstOrNull { it.chosen }?.label, { sheet.trust(it) }, { sheet.trustLater() })
}

/** The agent's question about a folder, in its own words. Closed without an answer it waits on. */
@Composable
internal fun TrustDialog(tr: nebrio.talk.TrustView?, agent: String?, onAnswer: (Boolean) -> Unit, onLater: () -> Unit) {
    val c = Atlas.colors; val t = Atlas.type
    Dialog(tr != null, onLater, title = WordsTalkFrame.trustTitle, outline = c.yoursNow) {
        if (tr != null) {
            Text(agent?.let(WordsTalkFrame::asksFirst) ?: WordsTalkFrame.trustTag, style = t.strong, color = c.yoursNow)
            Text(WordsTalkFrame.trustTitle, style = t.title, heading = true)
            Text(tr.folder, style = codeStyle(CodeKind.Path, big = true))
            Text(tr.words, style = t.body.copy(fontSize = t.input.fontSize, lineHeight = t.input.lineHeight))
            Text(WordsTalkFrame.trustNote, color = c.second)
            tr.note?.let { Text(it, color = c.second) }
            nebrio.screens.parts.Answers(
                no = { Button(tr.no, { onAnswer(false) }, Modifier.fillMaxWidth()) },
                yes = { Button(tr.yes, { onAnswer(true) }, Modifier.fillMaxWidth(), kind = ButtonKind.Danger) },
            )
        }
    }
}

/** One choice of the form's, over it: its name and what there is to choose, as long as [p] is there. */
@Composable
private fun Picker(p: SheetPicture?, title: String, onDone: () -> Unit, choices: @Composable (SheetPicture) -> Unit) {
    val last = lastOf(p)
    Sheet(p != null, onDone, title = title) {
        if (last == null) return@Sheet
        SheetTitle(title)
        ChoiceGroup { choices(last) }
    }
}

/** Whether this device has anything to attach from. */
private fun attaches(where: Surroundings) = where.takePhoto != null || where.choosePictures != null || where.chooseFiles != null

/** What the device can attach, from what lies nearest in the hand to what must be looked for (DESIGN §10.36): a photo just taken, pictures, files. */
@Composable
internal fun AttachRows(where: Surroundings, enabled: Boolean, attach: (LocalFileRef) -> Unit, done: () -> Unit) {
    val scope = rememberCoroutineScope()
    where.takePhoto?.let { take -> LinkRow(WordsTalkFrame.photo, { done(); scope.launch { take()?.let(attach) } }, icon = AtlasIcon.Camera, enabled = enabled) }
    where.choosePictures?.let { pick -> LinkRow(WordsTalkFrame.pictures, { done(); scope.launch { pick().forEach(attach) } }, icon = AtlasIcon.Image, enabled = enabled) }
    where.chooseFiles?.let { pick -> LinkRow(WordsTalkFrame.files, { done(); scope.launch { pick().forEach(attach) } }, icon = AtlasIcon.File, enabled = enabled) }
}

/** The folders beside its own that an isolated session may read, and those it may change; on a copy it changes none. */
@Composable
private fun SealedFolders(p: SheetPicture, sheet: StartDoes, onPick: (StartSub) -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Text(WordsTalkFrame.readFolders, style = t.strong)
    for (f in p.readFolders) RemovableRow(f) { sheet.removeReadFolder(f) }
    Button(WordsTalkFrame.addReadFolder, { onPick(StartSub.ReadFolder) }, Modifier.fillMaxWidth(), icon = AtlasIcon.Plus)
    if (p.writeOffer.drawn || p.writeFolders.isNotEmpty()) {
        Text(WordsSealing.writeFolders, style = t.strong)
        for (f in p.writeFolders) RemovableRow(f) { sheet.removeWriteFolder(f) }
        (p.writeOffer.why ?: p.writeNote)?.let { Text(it, color = c.second) }
        if (p.writeOffer.can) Button(WordsTalkFrame.takeFolder, { onPick(StartSub.WriteFolder) }, Modifier.fillMaxWidth().testTag(StartTags.addWrite), icon = AtlasIcon.Plus)
    }
}

/**
 * Looking for a folder ([what]; null: closed). Recent ones first, then the projects folder, then elsewhere; typing
 * narrows them, and an empty search has all of them again. For the session's own folder also walking to it, and a new
 * project by its name.
 */
@Composable
private fun FolderSheet(p: SheetPicture?, sheet: StartDoes, what: FolderFor?, onDone: () -> Unit) {
    val open = what != null
    // Every search starts empty. The core offers all the folders as the form opens; from then on they are asked for as searched.
    var query by remember(open) { mutableStateOf("") }
    var asked by remember(p == null) { mutableStateOf("") }
    LaunchedEffect(open, query) {
        if (!open) return@LaunchedEffect
        if (query.isNotEmpty()) delay(Limits.SEARCH_PAUSE_MS)
        if (query != asked) { asked = query; sheet.suggest(query.ifBlank { null }) }
    }
    // As it closes it is still what it was.
    val purpose = lastOf(what) ?: FolderFor.Session
    Sheet(open && p != null, onDone, title = purpose.title) {
        if (p == null) return@Sheet
        SheetTitle(purpose.title)
        TextInput(query, { query = it }, Modifier.testTag(StartTags.search), placeholder = WordsTalkFrame.searchFolders, kind = InputKind.Search)
        p.folderSays?.let { Note(NoteKind.Warning, it) }
        PressNote(p.folderPress)
        val forSession = purpose == FolderFor.Session
        if (forSession) LinkRow(WordsTalkFrame.walkTitleFolder, { onDone(); sheet.walk.open() }, Modifier.testTag(StartTags.walk), icon = AtlasIcon.Computer,
            subtitle = WordsTalkFrame.walkTypePath)
        for (f in p.folders) LinkRow(f.name, {
            when (purpose) {
                FolderFor.Session -> sheet.takeFolder(f.path)
                FolderFor.Reading -> sheet.addReadFolder(f.path)
                FolderFor.Changing -> sheet.addWriteFolder(f.path)
            }
            onDone()
        }, subtitle = listOfNotNull(f.path, f.repository, WordsTalkFrame.mayAsk.takeIf { f.computerMayAsk }).joinToString(" · "), icon = AtlasIcon.Folder,
            titleColor = if (f.path == p.folder) Atlas.colors.go else null)
        if (forSession) NewProject(p, sheet)
    }
}

/** A new project's folder: its name as typed, and at once what is wrong with it (the core says so). */
@Composable
private fun NewProject(p: SheetPicture, sheet: StartDoes) {
    val name = p.projectName.orEmpty()
    Text(WordsTalkFrame.newProject, style = Atlas.type.strong)
    TextInput(name, sheet::typeProjectName, Modifier.testTag(StartTags.projectName), label = WordsTalkFrame.newProjectName, error = p.projectNameProblem)
    Button(WordsTalkFrame.create, { sheet.createProject(name.trim()); sheet.typeProjectName("") }, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && p.projectNameProblem == null,
        busy = p.folderPress == Press.OnItsWay)
}

@Composable
private fun ModelSheet(p: SheetPicture?, sheet: StartDoes, visible: Boolean, onDone: () -> Unit) {
    val c = Atlas.colors
    Sheet(visible && p != null, onDone, title = WordsTalkFrame.bandModel) {
        if (p == null) return@Sheet
        SheetTitle(WordsTalkFrame.bandModel)
        val m = p.models
        if (m == null) Text(Words.loading(), color = c.second)
        m?.let { ModelsHead(it, sheet::searchModels, StartTags.modelSearch) }
        ChoiceGroup {
            if (m?.query.isNullOrBlank()) OneOfRow(m?.defaultMeans ?: WordsTalkFrame.defaultEffort, p.model == null, { sheet.takeModel(null); onDone() })
            for (ml in m?.models.orEmpty()) OneOfRow(ml.label, ml.current, { sheet.takeModel(ml.id); onDone() }, subtitle = listOfNotNull(ml.purpose, ml.notes).joinToString(" · ").ifEmpty { null })
        }
    }
}
