/** A session's details, in a sheet or beside it. */
package nebrio.screens.talk
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.FullPane
import atlas.KeysAndMain
import atlas.TopBar
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeKind
import atlas.CommandBox
import atlas.Confirm
import atlas.ContentRow
import atlas.Dialog
import atlas.FactList
import atlas.FactPair
import atlas.InputKind
import atlas.LinkRow
import atlas.Meter
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Segments
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import atlas.pressable
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.model.accounts.Caution
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.device.PaneContent
import nebrio.screens.parts.Blocks
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.lastOf
import nebrio.model.wire.MoveAgent.Tell
import nebrio.talk.CautionLine
import nebrio.talk.ChangePart.Change
import nebrio.talk.ChatRow
import nebrio.talk.HelperLine
import nebrio.talk.ModelsView
import nebrio.talk.Offer
import nebrio.talk.Press
import nebrio.talk.SessionPage
import nebrio.talk.SessionPart
import nebrio.talk.ViewedPicture
import nebrio.talk.SidePicture
import nebrio.talk.StopAction
import nebrio.talk.StoppedPicture
import nebrio.talk.MemoryPicture
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages

/**
 * A session's details: what it is set to and how long it runs, each a press that leads to where that is changed; then its parts as keys,
 * the open one filled, in as many rows as they need. Overview: the context and what it used, what it is at, what it changed. BTW: a
 * question beside the work. Permissions: the mode, what was denied, the rules. Agents, MCP, Commands. Session: how long, where, and all that
 * can be done to it. Where there is room a column beside the session (the joint lays that out); else a page over the session's own, of its size
 * whatever part is shown: its name, what it is set to and the parts stay at the top, and a question aside is written at the foot.
 */
@Composable
internal fun DetailsSheet(p: ViewedPicture, does: SessionDoes, ui: PaneState, where: nebrio.screens.Surroundings, docked: Boolean, over: atlas.PaneBounds) {
    if (docked) return
    val h = p.header
    val close = { ui.details = false }
    FullPane(ui.details, close, over, title = WordsTalkFrame.aboutSession, part = ui.detailsPart, head = {
        TopBar(Modifier.testTag(DetailsTags.head), title = (h.pendingName ?: WordsTalkFrame.shown(h.name)).ifBlank { h.server }, subtitle = h.where.ifBlank { null }, onBack = close)
        Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) { Head(p, ui) }
    }, foot = if (ui.detailsPart == DetailsPart.Side && p.box.side.field != null) ({ SideAsk(p, does) }) else null) { Part(p, does, ui, where) }
}

/** What the column beside the session holds. */
@Composable
fun DetailsBody(p: ViewedPicture, does: SessionDoes, ui: PaneState, where: nebrio.screens.Surroundings) = Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
    Head(p, ui)
    Part(p, does, ui, where)
    if (ui.detailsPart == DetailsPart.Side) SideAsk(p, does)
}

/** What it is set to, and the parts there are. */
@Composable
private fun Head(p: ViewedPicture, ui: PaneState) {
    if (p.header.gone == null) SetTo(p, ui)
    if (p.parts.isNotEmpty()) atlas.Tabs(p.parts.map { it.short }, p.parts.indexOfFirst { it.part == ui.detailsPart.tab }.takeIf { it >= 0 }, { i -> ui.detailsPart = DetailsPart.entries.first { it.tab == p.parts[i].part } },
        Modifier.testTag(DetailsTags.parts), marked = { i -> yoursNow(p.parts[i].part, p) })
}

/** The part that is open. */
@Composable
private fun Part(p: ViewedPicture, does: SessionDoes, ui: PaneState, where: nebrio.screens.Surroundings) {
    val h = p.header
    LaunchedEffect(ui.details) { if (ui.details) does.changes.refreshUse() }
    h.pendingWords?.let { Text(it, color = Atlas.colors.yoursNow) }
    h.connection?.let { Note(NoteKind.Warning, it) }
    h.gone?.let { Note(NoteKind.Info, it) }
    when (ui.detailsPart) {
        DetailsPart.Overview -> OverviewPart(p, does, ui)
        DetailsPart.Side -> SidePart(p, does, ui)
        DetailsPart.Permissions -> PermissionsPart(p, does, ui)
        DetailsPart.Agents -> AgentsPart(ui.board, p.work.boxes, p.family?.started.orEmpty().mapNotNull { it.box }, p.work.workflows, does) { o -> if (!ui.wasDocked) ui.details = false; does.openBox(o) }
        DetailsPart.ToolServers -> PageView(SessionPage.ToolServers, p, does, ui)
        DetailsPart.Commands -> PageView(SessionPage.Background, p, does, ui)
        DetailsPart.Session -> SessionItself(p, does, ui)
    }
}

object DetailsTags {
    const val parts = "details-parts"
    const val head = "details-head"
    const val mode = "details-mode"
    const val model = "details-model"
    const val runs = "details-runs"
    const val projectFiles = "details-project-files"
    fun private(name: String) = "details-private-$name"
    fun relative(id: String) = "details-relative-$id"
    /** What can be done to the session. */
    const val actions = "details-actions"
}

/** The first line: the permission mode with its sign, the model in a thin box, how long it runs; each leads to where it is changed. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SetTo(p: ViewedPicture, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val h = p.header
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        h.mode?.let { m -> Set({ ui.sheet = ChangeSheet.Mode }, WordsTalkFrame.pickSpoken(WordsTalkFrame.sheetFreedom, h.caution ?: ""), DetailsTags.mode) { nebrio.screens.parts.ModeNamed(m, h.caution ?: "") } }
        val model = listOfNotNull(h.model, h.effortShort ?: WordsHome.effortOf(null, h.model)).joinToString(" / ").ifEmpty { WordsTalkFrame.modelEffort }
        Set({ ui.sheet = ChangeSheet.Model }, WordsTalkFrame.pickSpoken(WordsTalkFrame.modelEffort, model), DetailsTags.model) {
            Text(model, Modifier.border(1.dp, c.outline).padding(horizontal = 8.dp, vertical = 5.dp), style = t.input)
        }
        h.runsFor?.let { r -> Set({ ui.detailsPart = DetailsPart.Session }, WordsTalkFrame.runsFor(r), DetailsTags.runs) { Text(r, style = t.input, color = c.second) } }
    }
}

@Composable
private fun Set(onClick: () -> Unit, spoken: String, tag: String, content: @Composable () -> Unit) {
    val (source, press) = atlas.rememberPress()
    Box(Modifier.heightIn(min = Atlas.target).widthIn(min = Atlas.target).testTag(tag).pressable(source, press, onClick = onClick).semantics(mergeDescendants = true) { contentDescription = spoken }, contentAlignment = Alignment.CenterStart) {
        Box(Modifier.clearAndSetSemantics { }) { content() }
    }
}

/** What needs the person, marked on its part. */
internal fun yoursNow(part: SessionPart, p: ViewedPicture): Boolean = when (part) {
    SessionPart.Permissions -> p.pages.firstOrNull { it.page == SessionPage.Refused }?.note != null
    SessionPart.Agents -> p.work.boxes.any { it.mark == nebrio.isolated.BoardLine.Mark.YoursNow }
    else -> false
}

/** The context and what it used, what it is at, what needs a look, what it changed. */
@Composable
private fun OverviewPart(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val h = p.header
    val ch = p.changes
    h.control?.let { Note(NoteKind.Warning, it) }
    ch.use?.let { UseSection(it, does) } ?: Text(WordsTalkFrame.used + " · " + Words.loading(), color = c.second)
    val w = p.work
    val doing = (w.todo?.now ?: w.doing)?.let(WordsTalkFrame::shown)?.ifBlank { null }
    if (w.working && (doing != null || w.todo?.next?.isNotEmpty() == true)) Section(WordsTalkFrame.workTitle, trailing = w.turn) {
        doing?.let { Text(it, style = t.input) }
        w.todo?.let { l ->
            for (n in l.next) Text(WordsTalkFrame.shown(n), style = t.body, color = c.second)
            l.more?.let { Text(it, style = t.body, color = c.quiet) }
        }
    }
    PageNotes(p, ui)
    p.look?.let { l -> LookSection(l, if (l.findings.any { it.toDealWith }) ch.presses[Change.PutBack] ?: Press.Idle else Press.Idle) { does.changes.dealtWith(it) } }
    ui.isolated?.let { IsolatedNow(it, does.isolated, ch.pickUp, ch.presses[Change.PickUp] ?: Press.Idle) { does.changes.pickUp() } }
    PageRows(p, does, ui)
}

/** What it may do: the mode, what an isolated one may reach, what was denied while nobody looked, and the rules in force. */
@Composable
private fun PermissionsPart(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val h = p.header
    val ch = p.changes
    LinkRow(WordsTalkFrame.sheetFreedom, { ui.sheet = ChangeSheet.Mode }, subtitle = ch.caution.why, enabled = ch.caution.can, shown = h.mode?.let { m -> { nebrio.screens.parts.ModeNamed(m, h.caution ?: "") } })
    ch.presses[Change.Caution]?.let { PressNote(it) }
    val iso = ui.isolated
    if (iso != null) IsolatedReach(iso, ui) else h.sealed?.let { FactList(listOf(FactPair(nebrio.isolated.WordsIsolated.reachTitle, it))) }
    // A computer too old for what was denied has nothing to say of it here.
    if (p.pages.any { it.page == SessionPage.Refused && it.offer.can }) Section(WordsTalkPages.refusedTitle) { PageView(SessionPage.Refused, p, does, ui) }
    Section(WordsTalkPages.rulesTitle) { PageView(SessionPage.Rules, p, does, ui) }
}

/** How long it runs, where, whose it is, its files, whom it belongs with, and all that can be done to it. */
@Composable
private fun SessionItself(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val h = p.header
    val ch = p.changes
    FactList(listOfNotNull(
        h.runsFor?.let { FactPair(WordsTalkFrame.runningFor, it) },
        h.lastActive?.let { FactPair(WordsTalkFrame.lastActivity, it) },
        h.waitsSince?.let { FactPair(WordsTalkFrame.waitsSince, it) },
        FactPair(WordsTalkFrame.bandProject, h.project).takeIf { h.project.isNotBlank() },
        FactPair(WordsTalkFrame.bandFolder, h.folder, code = true).takeIf { h.folder.isNotBlank() },
        FactPair(WordsTalkFrame.bandComputer, h.server).takeIf { h.server.isNotBlank() },
        FactPair(WordsTalkFrame.id, h.shortId, code = true).takeIf { h.shortId.isNotBlank() },
        h.agent?.let { FactPair(WordsTalkFrame.bandAgent, it) },
        h.runsOn?.let { FactPair(nebrio.manage.WordsRunsOn.pick, it) } ?: h.provider?.let { FactPair(WordsTalkFrame.bandProvider, it) },
    ))
    p.facts?.let { MoreFacts(it) }
    ui.isolated?.let { IsolatedRoom(it, does.isolated, ui) }
    ch.continuedAs?.let { LinkRow(it, { does.openContinued() }, Modifier.testTag("details-continued")) }
    ch.cameFrom?.let { Text(it, color = c.second) }
    FilesPart(p, does)
    // The session that started this one, and those it started, each leading there.
    p.family?.let { f -> FamilyPart(f, does) }
    if (ch.setAside.isNotEmpty()) Section(WordsTalkFrame.setAside) {
        for (f in ch.setAside) ContentRow {
            Column(Modifier.weight(1f)) {
                Text(f.path, style = codeStyle(CodeKind.Path, big = true))
                Text("${f.why} · ${f.at}", color = c.second)
            }
            Button(WordsTalkFrame.putBackFile, { ui.putBack = f.id }, kind = ButtonKind.Outline)
        }
        PressNote(ch.presses[Change.PutBack] ?: Press.Idle)
    }
    Section(WordsTalkFrame.actions, Modifier.testTag(DetailsTags.actions)) {
        val offers = mapOf(Change.Rename to ch.rename, Change.Stop to ch.stop, Change.Clear to ch.clear, Change.GoBack to ch.goBack, Change.Restart to ch.restart, Change.MoveAgent to ch.moveAgent,
            Change.MoveProvider to ch.moveProvider, Change.PickUp to ch.pickUp, Change.End to ch.end, Change.TakeOff to ch.takeOff)
        // The first action a reason holds for says it, and those after it only what is another reason.
        val whys = offers.keys.zip(atlas.saidOnce(offers.values.map { it.why })).toMap()
        @Composable fun act(title: String, change: Change, value: String? = null, onClick: () -> Unit) {
            val o = offers.getValue(change)
            if (!o.can && o.why == null) return
            LinkRow(title, onClick, subtitle = whys[change], value = value, enabled = o.can)
            ch.presses[change]?.let { PressNote(it) }
        }
        act(WordsTalkFrame.sheetRename, Change.Rename) { ui.sheet = ChangeSheet.Rename }
        act(WordsTalkFrame.stopTurn, Change.Stop) { does.changes.stop() }
        if (ch.goBack.can || ch.goBack.why != null) {
            Text(WordsTalkFrame.goBack, style = t.strong)
            (if (ch.goBack.why == null) WordsTalkFrame.goBackHow else whys[Change.GoBack])?.let { Text(it, color = c.second) }
            PressNote(ch.presses[Change.GoBack] ?: Press.Idle)
        }
        act(WordsTalkFrame.clear, Change.Clear) { ui.confirmHere = Change.Clear }
        act(WordsTalkFrame.restart, Change.Restart) { does.changes.restart() }
        act(WordsTalkFrame.sheetMoveAgent, Change.MoveAgent) { ui.sheet = ChangeSheet.MoveAgent }
        act(if (ch.entries != null) nebrio.manage.WordsRunsOn.moveTitle else WordsTalkFrame.sheetMoveProvider, Change.MoveProvider, h.runsOn ?: h.provider) { ui.sheet = ChangeSheet.MoveProvider }
        act(WordsTalkFrame.pickUp, Change.PickUp) { does.changes.pickUp() }
        ch.goWithout?.let { g -> LinkRow(g.label, { does.changes.goWithoutInternet() }, Modifier.testTag(ChangeTags.goWithout), subtitle = g.says) }
        // Its agent's account is a page of the settings.
        h.agent?.let { LinkRow(WordsHomeFrame.openAccount, { does.openAccount() }, value = it) }
        act(WordsTalkFrame.endJob, Change.End) { ui.confirmHere = Change.End }
        act(WordsHome.takeOff, Change.TakeOff) { ui.confirmHere = Change.TakeOff }
    }
}

/** The session that started this one, and those it started, each a press that goes there. Its isolated ones stand under Agents in boxes of their own, and not here a second time. */
@Composable
private fun FamilyPart(f: nebrio.talk.Family, does: SessionDoes) {
    f.startedBy?.let { r ->
        LinkRow(WordsHome.startedBySpoken(r.name), { does.openRelative(r.session) },
            Modifier.testTag(DetailsTags.relative(r.session.value)).semantics(mergeDescendants = true) { contentDescription = r.spoken },
            subtitle = r.state, icon = AtlasIcon.Branch)
    }
    val started = f.started.filter { it.box == null }
    if (started.isNotEmpty()) {
        Text(WordsHome.startedSpoken(started.size), style = Atlas.type.strong)
        for (r in started) atlas.Nested(lineBelow = r != started.last(), gapAbove = 0.dp) {
            LinkRow(r.name, { does.openRelative(r.session) },
                Modifier.testTag(DetailsTags.relative(r.session.value)).semantics(mergeDescendants = true) { contentDescription = r.spoken }, subtitle = r.state)
        }
    }
}

/** The files' part: the project's files (in the app's folder screen, or why not), and the plans and scratch files its chat names. */
@Composable
private fun FilesPart(p: ViewedPicture, does: SessionDoes) {
    val c = Atlas.colors
    val h = p.header
    val label = WordsTalkFrame.projectFiles
    LinkRow(label, { does.openFiles() }, Modifier.testTag(DetailsTags.projectFiles), subtitle = p.files.why, icon = AtlasIcon.Folder, enabled = p.files.can)
    val pf = p.privateFiles
    if (pf.plans.isNotEmpty()) Section(WordsTalkFrame.plansHeading) { PrivateLines(pf.plans, does) }
    if (pf.scratch.isNotEmpty()) Section(WordsTalkFrame.scratchHeading) { PrivateLines(pf.scratch, does) }
    if (pf.note.isNotBlank() && (pf.plans.isNotEmpty() || pf.scratch.isNotEmpty())) Text(pf.note, color = c.quiet)
}

/** The plans, or the scratch files, that the chat names: each opens in the one viewer. */
@Composable
private fun PrivateLines(lines: List<nebrio.talk.PrivateFileLine>, does: SessionDoes) = Column {
    for (l in lines) LinkRow(l.name, { does.openPrivate(l) },
        Modifier.testTag(DetailsTags.private(l.name)).semantics(mergeDescendants = true) { contentDescription = l.spoken },
        subtitle = l.offer.why, icon = if (l.kind == nebrio.talk.PrivateKind.Plan) AtlasIcon.ListBullets else if (l.picture) AtlasIcon.Image else AtlasIcon.File,
        enabled = l.offer.can)
}

/** A quick question aside: its answer. */
@Composable
private fun SidePart(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val side = p.box.side
    Text(WordsTalkFrame.sideHint, color = Atlas.colors.second)
    // Beside the session the answer stands over the box as well, which says it.
    SideAnswer(side, does, titled = false, said = !ui.wasDocked)
    side.offer.why?.let { Text(it, color = Atlas.colors.second) }
}

/** The question aside that is being written, and under it the microphone, where somebody could listen, and the key that asks. Nothing is asked before that is pressed. */
@Composable
private fun SideAsk(p: ViewedPicture, does: SessionDoes) {
    val side = p.box.side
    PressNote(side.press)
    val f = side.field ?: return
    SpokenInput(f, does.box.aside, does.speaking, sends = null, Modifier.testTag(SideTags.field), placeholder = WordsTalkFrame.sideWrite)
    KeysAndMain(Modifier.fillMaxWidth(), atEnd = true, keys = { if (f.speaking.hasKey) MicKey(f.speaking, does.box.aside, does.speaking) }) {
        Button(WordsTalkFrame.sideAsk, { does.box.askAside() }, Modifier.testTag(SideTags.ask), kind = ButtonKind.Main, icon = AtlasIcon.ArrowUp,
            enabled = side.offer.can && f.text.isNotBlank() && !f.speaking.speaking, busy = side.press == Press.OnItsWay)
    }
}

/** A question asked aside and its answer, apart from the conversation. [titled]: nothing over it says yet what it is; [said]: a screen reader hears it as it comes. */
@Composable
internal fun SideAnswer(side: SidePicture, does: SessionDoes, titled: Boolean, said: Boolean) {
    val question = side.question ?: return
    val c = Atlas.colors
    val t = Atlas.type
    @Composable fun heard(what: @Composable () -> Unit) = if (said) Said { what() } else what()
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (titled) Text(WordsTalkFrame.sheetAskAside, Modifier.weight(1f), style = t.strong, heading = true) else Text(question, Modifier.weight(1f), style = t.input)
            atlas.IconKey(AtlasIcon.Close, { does.box.closeAside() }, label = WordsTalkFrame.iconClose, small = true, bare = true, iconSize = 16.dp)
        }
        if (titled) Text(question, style = t.input)
        side.state?.let { heard { Text(it, style = t.body, color = c.second) } }
        side.answer?.let { heard { Column { Blocks(it, MdActions({ u -> does.chat.link(u) }, null, does.chat::copyText)) } } }
        if (side.maybeCut) Text(WordsTalkFrame.sideMaybeCut, color = c.yoursNow)
    }
}

/** The context and its meter, the tokens, the cost. */
@Composable
private fun UseSection(u: MemoryPicture, does: SessionDoes) {
    val c = Atlas.colors
    Section(WordsTalkFrame.used, trailing = WordsTalkFrame.readAt(u.readAt)) {
        // The meter says the share ("Context 58%"), so the sentence that says it again is drawn only without one.
        if (u.percent != null) Meter(WordsTalkFrame.bandMemory, u.percent!! / 100f, figure = memoryBrief(u)!!)
        else Text(u.memory, color = when (u.level) { MemoryPicture.Level.Strong -> c.stop; MemoryPicture.Level.Warn -> c.yoursNow; else -> c.second })
        if (u.condense) Text(WordsTalkFrame.condense, color = c.yoursNow)
        FactList(listOfNotNull(u.tokens?.let { FactPair(WordsTalkFrame.bandTokens, it) }, u.cost?.let { FactPair(WordsTalkFrame.bandCost, it) }))
        u.planWindows?.let { Text(it, color = c.second) }
        Button(WordsTalkPages.readAgain, { does.changes.refreshUse() }, kind = ButtonKind.Quiet, icon = AtlasIcon.Restart)
    }
}
