package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.Code
import atlas.CodeKind
import atlas.FootedColumn
import atlas.InputKind
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.QuoteBar
import atlas.Section
import atlas.Segments
import atlas.Sheet
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import atlas.scrollbar
import nebrio.screens.parts.Answers
import nebrio.changes.CommitLine
import nebrio.changes.CommitPicture
import nebrio.changes.FileLine
import nebrio.changes.WordsChanges
import nebrio.isolated.BringWay
import nebrio.isolated.IsolatedPicture
import nebrio.isolated.PushingPicture
import nebrio.isolated.WordsIsolated
import nebrio.isolated.WorkCommitLine
import nebrio.isolated.WorkLine
import nebrio.isolated.WorkMarkLine
import nebrio.isolated.WorkPicture
import nebrio.manage.Press
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.model.changes.ChangeHow
import nebrio.model.sealed.PushCommits
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Question
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.asLine
import nebrio.talk.WordsTalkFrame

/** What an isolated session's page can do (the core's IsolatedScreen, by the same names). */
interface IsolatedDoes {
    fun moreTime() {}
    /** Goes on with one that stands for a helper nobody waits for any more; and ends its turn. */
    fun keepRunning() {}
    fun stop() {}
    fun read() {}
    fun leaveOut(key: String, out: Boolean) {}
    fun way(w: BringWay) {}
    fun branchName(name: String) {}
    fun bring() {}
    fun discard() {}
    /** Another size of disk for one that runs short. */
    fun moreRoom(size: nebrio.model.sealed.RoomSize) {}
    /** The copy of one whose work was brought over just now: away, or kept for now. */
    fun throwCopy() {}
    fun keepCopy() {}
    fun patch() {}
    fun open(key: String, commit: String? = null) {}
    fun closeDiff() {}
    fun yes() {}
    fun no() {}
    /** Opens the form for pushing it, and puts it away. */
    fun openPush() {}
    fun closePush() {}
    val push: PushDoes get() = object : PushDoes {}
    suspend fun picture(blob: String): ImageBitmap? = null
}

/** What the form for pushing can do (the core's PushScreen, by the same names). */
interface PushDoes {
    fun read() {}
    fun branch(s: String) {}
    fun title(s: String) {}
    fun text(s: String) {}
    fun commits(c: PushCommits) {}
    fun leaveOut(key: String, out: Boolean) {}
    fun pull(on: Boolean) {}
    fun base(s: String) {}
    fun draftPull(on: Boolean) {}
    fun push() {}
    fun yes() {}
    fun no() {}
    fun openPull() {}
}

/** The page of an isolated session's work, by the name its pane has too, so it isn't taken for "Its changes" above it. */
internal val workTitle = nebrio.window.WordsWindow.pane(nebrio.model.device.PaneContent.IsolatedWork)

/** What stays behind, by name; [closed]: files that are kept private. */
@Composable
private fun StaysBehind(names: List<String>, closed: Boolean, color: Color) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(WordsIsolated.staysBehind, color = color)
    for (n in names) Code(n, CodeKind.Path, color = color)
    if (closed) Text(WordsChanges.closedFile, color = color)
}

object WorkPageTags {
    const val page = "work-page"
    const val again = "work-again"
    const val bringOpen = "work-bring-open"
    const val bring = "work-bring"
    const val way = "work-way"
    const val branch = "work-branch"
    const val discard = "work-discard"
    const val throwCopy = "work-throw-copy"
    const val keepCopy = "work-keep-copy"
    const val pushOpen = "work-push-open"
    const val push = "work-push"
    const val pushTitle = "work-push-title"
    const val pushText = "work-push-text"
    const val pushBranch = "work-push-branch"
    const val pushBase = "work-push-base"
    const val pull = "work-push-pull"
    const val draft = "work-push-draft"
    const val differs = "work-differs"
    fun pushCommits(c: PushCommits) = "work-push-commits-" + c.name
    fun take(path: String) = "work-take-$path"
    fun pushTake(path: String) = "work-push-take-$path"
}

/**
 * What an isolated session did on its copy: read first, the marked files on top; then brought into
 * the real folder, pushed to where the project is kept, or thrown away, each only after the server's own question. What
 * can't be told is never drawn as fine. [push]: the form for pushing it, while it is open; [ownerAsks]: whether this
 * device can make sure of its owner, without which pushing isn't offered.
 */
@Composable
fun WorkPage(p: IsolatedPicture, does: IsolatedDoes, push: PushingPicture?, ownerAsks: Boolean, onClose: (() -> Unit)?, modifier: Modifier = Modifier) {
    val w = p.work
    var bringing by remember { mutableStateOf(false) }
    var commitId by remember { mutableStateOf<String?>(null) }
    val commit = commitId?.let { id -> w?.commits?.firstOrNull { it.id == id } }
    val base = modifier.testTag(WorkPageTags.page)
    val d = p.diff
    when {
        d != null -> DiffPage(d, { does.closeDiff() }, { does.closeDiff(); does.read() }, does::picture, base)
        commit != null && w != null -> CommitPage(commitPage(commit, w.files), object : ChangedDoes {
            override fun closeCommit() { commitId = null }
            override fun open(key: String) { does.open(key, commit.id) }
            override fun openInCommit(path: String) { does.open(path.trim(), commit.id) }
        }, base)
        else -> TalkPageFrame(workTitle, p.serverName, onClose, base, foot = if (w != null && w.none == null && w.bringPress !is Press.Done) ({
            // Once it is brought it isn't offered again: reading it anew does. The way is chosen in the sheet, so a reason that is about the choice doesn't shut the way to it.
            Button(w.bringLabel, { bringing = true }, Modifier.fillMaxWidth().testTag(WorkPageTags.bringOpen), kind = ButtonKind.Main, icon = AtlasIcon.Folder,
                enabled = p.read.can && !w.bringPress.busy && (w.onTop.can || w.branch.can))
        }) else null) { WorkBody(p, does) { commitId = it } }
    }
    // Decided on what was read: when it changed meanwhile, or is brought, the sheet goes and the person looks anew.
    if (bringing && (w == null || w.bringPress is Press.Done || p.differs.isNotEmpty())) bringing = false
    BringSheet(w, does, bringing && w != null) { bringing = false }
    PushSheet(push, does, ownerAsks)
    val q = p.question
    Question(q != null, q?.title ?: "", q?.yes ?: "", q?.no ?: "", { does.yes() }, { does.no() }, body = q?.says, command = q?.command, warning = q?.warning,
        outline = if (q?.yes == WordsIsolated.discardYes) Atlas.colors.stop else Atlas.colors.yoursNow)
}

@Composable
private fun ColumnScope.WorkBody(p: IsolatedPicture, does: IsolatedDoes, onCommit: (String) -> Unit) {
    val c = Atlas.colors
    val w = p.work
    val scroll = rememberScrollState()
    Column(Modifier.weight(1f).fillMaxWidth().scrollbar(scroll).verticalScroll(scroll).padding(horizontal = Metrics.screenEdge, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        p.state?.let { Note(NoteKind.Info, it) }
        // What became of it, first: done things are said at the top and stay there.
        w?.let { PressNote(it.bringPress) }
        p.copyDone?.takeIf { p.discardPress !is Press.Done }?.let { said ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(said)
                Answers(no = { Button(WordsIsolated.keepCopy, { does.keepCopy() }, Modifier.fillMaxWidth().testTag(WorkPageTags.keepCopy)) },
                    yes = { Button(WordsIsolated.throwCopy, { does.throwCopy() }, Modifier.fillMaxWidth().testTag(WorkPageTags.throwCopy), icon = AtlasIcon.Trash, enabled = p.discard.can, busy = p.discardPress.busy) })
            }
        }
        PressNote(p.discardPress)
        listOfNotNull(p.brought, p.pushed).takeIf { it.isNotEmpty() }?.let { done -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { for (x in done) Text(x, color = c.go) } }
        if (p.differs.isNotEmpty()) Note(NoteKind.Warning, p.differs.first(), Modifier.testTag(WorkPageTags.differs), body = p.differs.drop(1).joinToString("\n").ifBlank { null })
        PressNote(p.readPress)
        p.read.why?.let { Note(NoteKind.Warning, it) }
        if (p.readPress.busy && w == null) Said { Text(WordsChanges.reading, color = c.second) }
        if (w != null || p.read.can) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(w?.asOf ?: "", Modifier.weight(1f), color = c.quiet)
            if (p.read.can || p.readPress.busy) Button(p.readLabel, { does.read() }, Modifier.testTag(WorkPageTags.again), kind = ButtonKind.Quiet, icon = AtlasIcon.Restart, enabled = p.read.can, busy = p.readPress.busy)
        }
        if (w != null) WorkRead(w, does, onCommit)
        // Elsewhere with it, and away with it: last, as they are asked for seldom.
        // Thrown away, there is nothing left to push or to throw away; the server's next word takes the rest.
        if (p.discardPress is Press.Done) return@Column
        if (p.push.can || p.push.why != null) LinkRow(p.pushLabel, { does.openPush() }, Modifier.testTag(WorkPageTags.pushOpen), subtitle = p.push.why, icon = AtlasIcon.ArrowUp, enabled = p.push.can)
        if (p.copyDone == null && (p.discard.can || p.discard.why != null))
            LinkRow(p.discardLabel, { does.discard() }, Modifier.testTag(WorkPageTags.discard), subtitle = p.discard.why, icon = AtlasIcon.Trash, iconTint = c.stop, titleColor = c.stop, chevron = false, enabled = p.discard.can)
    }
}

/** What was read of it: how the real folder stands, the marked files first, then the rest, and its commits. */
@Composable
private fun WorkRead(w: WorkPicture, does: IsolatedDoes, onCommit: (String) -> Unit) {
    val c = Atlas.colors
    w.incomplete?.let { Note(NoteKind.Warning, it) }
    w.none?.let { Text(it); return }
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(w.real, color = if (w.onTop.can) c.second else c.yoursNow)
        for (f in w.sameFiles) Code(f, CodeKind.Path, color = c.yoursNow)
        Text(w.protection, color = c.second)
    }
    val (marked, plain) = w.files.partition { it.marks.isNotEmpty() }
    if (marked.isNotEmpty()) Section(WordsIsolated.workFirst, trailing = marked.size.toString()) { for (f in marked) WorkFileRow(f, does) }
    if (plain.isNotEmpty() || w.moreFiles != null) Section(WordsManageFrame.files, trailing = plain.size.takeIf { it > 0 }?.toString()) {
        for (f in plain) WorkFileRow(f, does)
        w.moreFiles?.let { Text(it, color = c.quiet) }
    }
    if (w.commits.isNotEmpty()) Section(WordsChanges.commits, trailing = w.commits.size.toString()) {
        Column { for (x in w.commits) CommitRow(commitLine(x)) { onCommit(x.id) } }
        w.moreCommits?.let { Text(it, color = c.quiet) }
    }
}

/** A file, and under it whatever it is marked with, with the server's own words about that. */
@Composable
private fun WorkFileRow(f: WorkLine, does: IsolatedDoes) {
    Column {
        ListedFile(fileLine(f)) { does.open(f.key) }
        for (w in f.marks.flatMap(::marked)) Text(w, Modifier.padding(bottom = 4.dp), color = Atlas.colors.yoursNow)
    }
}

/** What a file is marked with, and what the server says about that where it says more. */
private fun marked(m: WorkMarkLine) = listOfNotNull(asLine(m.words), m.says?.takeIf { it != m.words })

/** An isolated session's files and commits as the same lines the page of what changed draws. */
private fun fileLine(f: WorkLine): FileLine {
    val n = f.path.substringAfterLast('/')
    return FileLine(f.key, f.path, n, f.path.removeSuffix(n).trimEnd('/'), f.how, ChangeHow.entries.firstOrNull { WordsChanges.how(it) == f.how } ?: ChangeHow.Unknown, f.from, f.counts, null, null, null,
        f.note.takeIf { !f.opens }, f.note.takeIf { f.opens }, f.opens, f.spoken)
}
private fun commitLine(x: WorkCommitLine) = CommitLine(x.id, x.short, x.words, x.whose, x.at, x.files, x.counts, WordsCommon.sentences(WordsChanges.commitTitle(x.short), x.at, x.whose, x.words.text, x.files))
private fun commitPage(x: WorkCommitLine, files: List<WorkLine>) = CommitPicture(WordsChanges.commitTitle(x.short), x.words, x.whose, listOf(x.files, x.counts).filter { it.isNotBlank() }.joinToString(" · "), WordsChanges.commitPick,
    files.filter { it.committed && it.opens }.map { fileLine(it).copy(how = "", mark = ChangeHow.Unknown, from = null, counts = null, notText = null, spoken = it.path) }, WordsChanges.commitPath)

/** How to bring it: on top, with what stays behind; or as a branch, which takes everything. */
@Composable
private fun BringSheet(w: WorkPicture?, does: IsolatedDoes, visible: Boolean, onDone: () -> Unit) {
    val c = Atlas.colors
    var folded by remember(visible) { mutableStateOf(true) }
    val room = sheetRoom()
    Sheet(visible, onDone, title = WordsIsolated.bringAsk, wide = true) {
        if (w == null) return@Sheet
        val branch = w.way == BringWay.Branch
        FootedColumn(room, body = {
            SheetTitle(WordsIsolated.bringAsk)
            Segments(listOf(WordsIsolated.onTop, WordsIsolated.branch), if (branch) 1 else 0, { does.way(if (it == 1) BringWay.Branch else BringWay.OnTop) }, Modifier.testTag(WorkPageTags.way), enabled = { if (it == 1) w.branch.can else w.onTop.can })
            listOfNotNull(w.onTop.why, w.branch.why).distinct().forEach { Text(it, color = c.yoursNow) }
            Text(if (branch) w.branchSays else w.onTopSays, color = c.second)
            if (branch) TextInput(w.branchName, { does.branchName(it) }, Modifier.testTag(WorkPageTags.branch), label = WordsIsolated.branchLabel, error = w.branchWrong, code = true)
            else {
                val open = w.files.filter { it.choice.can }
                Section(WordsManageFrame.files, trailing = "${open.count { !it.leftOut }}/${open.size}", folded = folded, onFold = { folded = it }) {
                    for (f in open) TickRow(f.path, !f.leftOut, { does.leaveOut(f.key, !it) }, Modifier.testTag(WorkPageTags.take(f.key)), subtitle = WordsCommon.sentences(f.marks.flatMap(::marked)).ifBlank { null })
                }
                val out = open.filter { it.leftOut }
                if (folded && out.isNotEmpty()) StaysBehind(out.map { it.path }, closed = false, c.yoursNow)
            }
            w.files.filter { !it.opens }.takeIf { it.isNotEmpty() }?.let { shut -> StaysBehind(shut.map { it.path }, closed = true, c.quiet) }
        }, foot = {
            PressNote(w.bringPress)
            w.bring.why?.takeIf { it != w.branchWrong }?.let { Text(it, color = c.yoursNow) }
            Button(w.bringLabel, { does.bring() }, Modifier.fillMaxWidth().testTag(WorkPageTags.bring), kind = ButtonKind.Main, enabled = w.bring.can, busy = w.bringPress.busy)
        })
    }
}

/** Pushing it: exactly what stands in these boxes goes, after the owner's hand and the server's question. */
@Composable
private fun PushSheet(f: PushingPicture?, work: IsolatedDoes, ownerAsks: Boolean) {
    val c = Atlas.colors
    val does = work.push
    val room = sheetRoom()
    Sheet(f != null, { work.closePush() }, title = WordsIsolated.pushTitle, wide = true) {
        if (f == null) return@Sheet
        val done = f.press is Press.Done
        FootedColumn(room, body = {
            SheetTitle(f.pageTitle)
            if (done) {
                PressNote(f.press)
                f.pullAddress?.let { Code(it, CodeKind.Path, color = c.second); Button(WordsIsolated.pullShow, { does.openPull() }, Modifier.fillMaxWidth(), icon = AtlasIcon.External) }
            } else {
                f.state?.let { if (f.again != null) Note(NoteKind.Error, it, action = f.again, onAction = { does.read() }) else Said { Text(it, color = c.second) } }
                f.cannot?.let { Note(NoteKind.Info, it, body = f.cannotSays) }
                if (f.place != null) PushBody(f, does)
            }
        }, foot = {
            if (!done && f.place != null) {
                PressNote(f.press)
                f.leave?.let { Said { Text(it, color = c.second) } }
                if (!ownerAsks) Note(NoteKind.Info, WordsIsolated.ownerCannot)
                else {
                    f.push.why?.let { Text(it, color = c.yoursNow) }
                    Button(f.pushLabel, { does.push() }, Modifier.fillMaxWidth().testTag(WorkPageTags.push), kind = ButtonKind.Main, icon = AtlasIcon.ArrowUp, enabled = f.push.can, busy = f.press.busy)
                }
            }
        })
    }
    val q = f?.question
    Question(q != null, q?.title ?: "", q?.yes ?: "", q?.no ?: "", { does.yes() }, { does.no() }, body = q?.says, command = q?.command, warning = q?.warning)
}

@Composable
private fun PushBody(f: PushingPicture, does: PushDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val free = !f.press.busy
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(f.place ?: "", style = t.strong)
        f.author?.let { Text(it, color = c.second) }
    }
    f.placeNote?.let { Note(NoteKind.Warning, it) }
    // The session wrote these: said before them, and what works at the place as if typed is named under them.
    Note(NoteKind.Info, f.draft, body = f.hidden)
    TextInput(f.title, { does.title(it) }, Modifier.testTag(WorkPageTags.pushTitle), label = WordsIsolated.pushTitleLabel, enabled = free, error = f.titleWrong)
    TextInput(f.text, { does.text(it) }, Modifier.testTag(WorkPageTags.pushText).tabLeaves(), label = WordsIsolated.pushTextLabel, kind = InputKind.Lines(3, 10), enabled = free)
    f.namesSays?.let { Column { Text(it, color = c.yoursNow); Text(f.names.joinToString(" · "), color = c.yoursNow) } }
    TextInput(f.branch, { does.branch(it) }, Modifier.testTag(WorkPageTags.pushBranch), label = WordsIsolated.branchLabel, code = true, enabled = free)
    if (f.pull.can) {
        SwitchRow(f.pullLabel, f.pullOn, { does.pull(it) }, Modifier.testTag(WorkPageTags.pull), enabled = free)
        if (f.pullOn) {
            TextInput(f.base, { does.base(it) }, Modifier.testTag(WorkPageTags.pushBase), label = WordsIsolated.pullInto, code = true, enabled = free)
            SwitchRow(WordsIsolated.pushDraft, f.draftPull, { does.draftPull(it) }, Modifier.testTag(WorkPageTags.draft), enabled = free)
        }
    } else f.pull.why?.let { Text(it, color = c.second) }
    ChoiceGroup { for (w in listOf(PushCommits.One, PushCommits.AsTheyAre)) OneOfRow(f.commitsSays[w] ?: "", f.commits == w, { does.commits(w) }, Modifier.testTag(WorkPageTags.pushCommits(w)), enabled = free) }
    if (f.commits == PushCommits.AsTheyAre) for (m in f.messages) QuoteBar { Text(WordsTalkFrame.shown(m.message), style = t.input) }
    if (f.marked.isNotEmpty()) {
        Text(WordsIsolated.workFirst, style = t.strong)
        for (m in f.marked) TickRow(m.path, !m.leftOut, { does.leaveOut(m.key, !it) }, Modifier.testTag(WorkPageTags.pushTake(m.key)), subtitle = m.choice.why, enabled = free && m.choice.can)
    }
    f.runsThere?.let { Note(NoteKind.Warning, it) }
    Text(f.files, color = c.second)
    if (f.closed.isNotEmpty()) StaysBehind(f.closed, closed = true, c.quiet)
}
