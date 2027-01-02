package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChangedLine
import atlas.Code
import atlas.CodeKind
import atlas.DiffEntry
import atlas.DiffKind
import atlas.InputKind
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Text
import atlas.TextInput
import atlas.TopBar
import atlas.Zoom
import atlas.ZoomablePicture
import atlas.codeStyle
import atlas.focusFrame
import atlas.marked
import atlas.pressable
import atlas.rememberPress
import atlas.scrollbar
import nebrio.changes.CommitLine
import nebrio.changes.CommitPicture
import nebrio.changes.DiffLine
import nebrio.changes.DiffPicture
import nebrio.changes.DiffPictureSide
import nebrio.changes.DiffShown
import nebrio.changes.FileLine
import nebrio.changes.PlacePicture
import nebrio.changes.FilesAndCommitsPicture
import nebrio.changes.WordsChanges
import nebrio.home.WordsHome
import nebrio.model.changes.ChangeHow
import nebrio.screens.parts.BackHold
import nebrio.screens.manage.YesDialog
import nebrio.screens.parts.Said
import nebrio.screens.parts.Sizes
import nebrio.talk.WordsTalkFrame

/** What the page of what changed can do (the core's FilesAndCommitsScreen, by the same names). */
interface ChangedDoes {
    fun open(key: String) {}
    fun openCommit(key: String) {}
    fun closeCommit() {}
    fun openInCommit(path: String) {}
    fun readAgain() {}
    fun closeDiff() {}
    fun again() {}
    fun yes() {}
    fun no() {}
    fun askToCommit(folder: String) {}
    /** A picture of a comparison, from where the core keeps it; null when it can't be drawn. */
    suspend fun picture(blob: String): ImageBitmap? = null
}

object ChangedTags {
    const val page = "changed-page"
    const val list = "changed-list"
    const val diff = "changed-diff"
    const val ask = "changed-ask-to-commit"
    const val again = "changed-again"
    const val path = "changed-path"
    const val openPath = "changed-open-path"
    fun file(path: String) = "changed-file-$path"
    fun commit(short: String) = "changed-commit-$short"
}

/**
 * A page that stands in the session's place (what changed, an isolated session's work, the board): its bar with the way
 * back, then its own content. Back goes up inside the page first ([onBack] says where to; null: closed over it, by [PaneTabs]).
 */
@Composable
internal fun TalkPageFrame(title: String, subtitle: String?, onBack: (() -> Unit)?, modifier: Modifier = Modifier, foot: (@Composable ColumnScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    if (onBack != null) BackHold(true, onBack)
    Column(modifier.fillMaxSize()) {
        // Closed over it: the row there says already what this is.
        if (onBack != null) TopBar(title = title, subtitle = subtitle, onBack = onBack)
        Column(Modifier.weight(1f).fillMaxWidth(), content = content)
        if (foot != null) Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = foot)
    }
}

/**
 * What an agent changed: place by place its branch, what this session changed, what isn't committed and the
 * commits; a file opens its comparison, a commit its own words and a way to one of its files. Everything said is the
 * core's; not known, none and "couldn't look at everything" never look alike.
 */
@Composable
fun ChangedPage(p: FilesAndCommitsPicture, does: ChangedDoes, onClose: (() -> Unit)?, modifier: Modifier = Modifier) {
    val d = p.diff
    val cm = p.commit
    when {
        d != null -> DiffPage(d, { does.closeDiff() }, { does.readAgain() }, does::picture, modifier.testTag(ChangedTags.page))
        cm != null -> CommitPage(cm, does, modifier.testTag(ChangedTags.page))
        else -> TalkPageFrame(p.title, p.serverName, onClose, modifier.testTag(ChangedTags.page)) { Places(p, does, onClose) }
    }
    YesDialog(p.question, does::yes, does::no)
}

@Composable
private fun ColumnScope.Places(p: FilesAndCommitsPicture, does: ChangedDoes, onClose: (() -> Unit)?) {
    val c = Atlas.colors
    val scroll = rememberScrollState()
    Column(
        Modifier.weight(1f).fillMaxWidth().testTag(ChangedTags.list).scrollbar(scroll).verticalScroll(scroll).padding(horizontal = Metrics.screenEdge, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (p.old != null || p.state != null || p.asOf != null) Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            p.old?.let { Note(NoteKind.Warning, it) }
            p.state?.let { st -> if (p.again != null) Note(NoteKind.Info, st) else Said { Text(st, color = c.second) } }
            p.again?.let { Button(it, { does.again() }, Modifier.testTag(ChangedTags.again), icon = AtlasIcon.Restart) }
            p.asOf?.let { Text(it, color = c.quiet) }
        }
        for (pl in p.places) Place(pl, does, named = p.places.size > 1, p.askToCommitLabel) { does.askToCommit(pl.folder); onClose?.invoke() }
    }
}

@Composable
private fun Place(pl: PlacePicture, does: ChangedDoes, named: Boolean, askLabel: String, onAsk: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (named) Text(pl.name, style = t.title, heading = true)
            Code(pl.folder, CodeKind.Path, color = c.second)
            pl.facts?.let { f ->
                Column(Modifier.semantics(mergeDescendants = true) { contentDescription = f.spoken }) {
                    Text(listOfNotNull(f.branch, f.worktree).joinToString(" · "), style = t.strong)
                    Text(f.upstream, color = c.second)
                    f.upstreamNote?.let { Text(it, color = c.quiet) }
                    Text(f.uncommitted, color = c.second)
                }
            }
        }
        pl.note?.let { Note(NoteKind.Info, it) }
        pl.incomplete?.let { Note(NoteKind.Warning, it) }
        // Not told at all (a look that stopped early, said above): no heading over nothing.
        for (l in listOfNotNull(pl.ofSession, pl.uncommitted).filter { it.lines.isNotEmpty() || it.empty != null || it.more != null }) Section(l.title, trailing = l.lines.size.takeIf { it > 0 }?.toString()) {
            l.empty?.let { Text(it, color = c.second) }
            Column { for (f in l.lines) ListedFile(f) { does.open(f.key) } }
            l.more?.let { Text(it, color = c.quiet) }
            // Asked for where the person sees what isn't committed, and for this folder alone.
            if (l === pl.uncommitted) {
                pl.ask.why?.let { Text(it, color = c.second) }
                if (pl.ask.can) Button(askLabel, onAsk, Modifier.fillMaxWidth().testTag(ChangedTags.ask), kind = ButtonKind.Main)
            }
        }
        pl.commits?.takeIf { it.lines.isNotEmpty() || it.empty != null }?.let { l ->
            Section(l.title, trailing = l.lines.size.takeIf { it > 0 }?.toString()) {
                l.empty?.let { Text(it, color = c.second) }
                Column { for (x in l.lines) CommitRow(x) { does.openCommit(x.key) } }
            }
        }
    }
}

/** What happened to a file, its colour: made, changed or moved, removed. */
@Composable
internal fun howColor(how: ChangeHow): Color {
    val c = Atlas.colors
    return when (how) { ChangeHow.Made -> c.go; ChangeHow.Removed -> c.stop; ChangeHow.Unknown -> c.quiet; else -> c.yoursNow }
}

/** A file that changed: its name, its folder under it, what happened and how many lines. A closed one opens nothing. */
@Composable
internal fun ListedFile(f: FileLine, onOpen: () -> Unit) {
    val c = Atlas.colors
    val t = Atlas.type
    val (source, press) = rememberPress()
    val base = Modifier.fillMaxWidth().heightIn(min = Atlas.target).testTag(ChangedTags.file(f.path))
    val open = if (f.opens) base.focusFrame(press.focused).pressable(source, press, onClickLabel = WordsHome.open) { onOpen() } else base
    Row(open.semantics(mergeDescendants = true) { contentDescription = f.spoken }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f)) {
            Code(f.name, CodeKind.Path, big = true, color = if (f.opens) c.words else c.second)
            if (f.folder.isNotBlank()) Code(f.folder, CodeKind.Path, color = c.quiet)
            for (l in listOfNotNull(f.from, f.guessed, f.closed, f.notText)) Text(l, color = c.quiet)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(f.how, style = t.strong, color = howColor(f.mark))
            f.counts?.let { Code(it, CodeKind.Table, color = c.second) }
        }
        // One that can't be opened keeps the arrow's room, so what became of the files stands in one line.
        OpensMark(f.opens)
    }
}

/** A commit: the words are the commit's, drawn as a quotation and never as the app's own (NS-5). */
@Composable
internal fun CommitRow(x: CommitLine, onOpen: () -> Unit) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    Row(
        Modifier.fillMaxWidth().heightIn(min = Atlas.target).testTag(ChangedTags.commit(x.short)).focusFrame(press.focused)
            .pressable(source, press, onClickLabel = WordsHome.open) { onOpen() }.semantics(mergeDescendants = true) { contentDescription = x.spoken }.padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            atlas.QuoteBar { Text(WordsTalkFrame.shown(x.words), style = Atlas.type.input) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Code(x.short, CodeKind.Id, color = c.quiet)
                Text(x.at, Modifier.weight(1f), color = c.quiet)
            }
        }
        Column(horizontalAlignment = Alignment.End) { Text(x.files, color = c.second); Code(x.counts, CodeKind.Table, color = c.second) }
        OpensMark(true)
    }
}

/** A commit's own words, marked as such, and one of its files to compare: known here, or by its path. */
@Composable
internal fun CommitPage(cm: CommitPicture, does: ChangedDoes, modifier: Modifier) {
    val c = Atlas.colors
    var path by remember(cm.title) { mutableStateOf("") }
    TalkPageFrame(cm.title, cm.files, { does.closeCommit() }, modifier) {
        val scroll = rememberScrollState()
        Column(Modifier.weight(1f).fillMaxWidth().scrollbar(scroll).verticalScroll(scroll).padding(horizontal = Metrics.screenEdge, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Panel {
                Text(cm.whose, color = c.quiet)
                atlas.QuoteBar { Text(WordsTalkFrame.shown(cm.words), style = Atlas.type.input) }
            }
            Text(cm.pick, color = c.second)
            Column { for (f in cm.known) ListedFile(f) { does.open(f.key) } }
            TextInput(path, { path = it }, Modifier.testTag(ChangedTags.path), label = cm.pathLabel, kind = InputKind.Line, code = true)
            Button(WordsHome.open, { does.openInCommit(path) }, Modifier.fillMaxWidth().testTag(ChangedTags.openPath), enabled = path.isNotBlank())
        }
    }
}

/** One file's comparison, whatever kind it is. Long ones are drawn line by line as they come into view. */
@Composable
internal fun DiffPage(d: DiffPicture, onBack: () -> Unit, readAgain: () -> Unit, picture: suspend (String) -> ImageBitmap?, modifier: Modifier = Modifier) {
    val state = rememberLazyListState()
    val drawn = remember(d.shown) { (d.shown as? DiffShown.Text)?.lines?.drawn().orEmpty() }
    TalkPageFrame(d.path.substringAfterLast('/'), null, onBack, modifier) {
        // Whose picture it is, said over it however far it is scrolled (TS-84).
        d.whose?.let { Note(NoteKind.Warning, it, Modifier.padding(horizontal = Metrics.screenEdge).padding(bottom = 8.dp)) }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag(ChangedTags.diff).scrollbar(state), state = state, contentPadding = PaddingValues(bottom = 12.dp)) {
            item(key = "head") { DiffHead(d, readAgain) }
            diffBody(d.shown, drawn, readAgain, picture)
        }
    }
}

@Composable
private fun DiffHead(d: DiffPicture, readAgain: () -> Unit) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge).padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(Modifier.semantics(mergeDescendants = true) { contentDescription = d.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Code(d.path, CodeKind.Path, color = c.second)
            val facts = listOfNotNull(d.how, d.from, (d.shown as? DiffShown.Text)?.counts)
            if (facts.isNotEmpty()) Text(facts.joinToString(" · "), style = Atlas.type.strong)
            Text(d.against, color = c.quiet)
        }
        d.stale?.let { Note(NoteKind.Warning, it, action = WordsChanges.readAgain, onAction = readAgain) }
    }
}

private fun LazyListScope.diffBody(s: DiffShown, drawn: List<DiffEntry>, readAgain: () -> Unit, picture: suspend (String) -> ImageBitmap?) {
    fun said(content: @Composable ColumnScope.() -> Unit) = item(key = "said") {
        Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
    when (s) {
        is DiffShown.Opening -> said { Said { Text(s.words, color = Atlas.colors.second) } }
        is DiffShown.Says -> said { Note(NoteKind.Info, s.words) }
        is DiffShown.Refused -> said {
            // What changed since it was read can't be asked again as it was: it is read anew.
            val anew = s.words == WordsChanges.changedSince
            Note(NoteKind.Error, s.words, action = if (anew) WordsChanges.readAgain else if (s.canRetry) WordsTalkFrame.tryAgain else null, onAction = if (anew || s.canRetry) readAgain else null)
        }
        is DiffShown.Pictures -> item(key = "pictures") { BothPictures(s, picture) }
        is DiffShown.Text -> {
            s.none?.let { w -> said { Text(w, color = Atlas.colors.second) } }
            val digits = (s.lines.maxOfOrNull { it.new ?: 0 } ?: 0).toString().length
            itemsIndexed(s.lines, contentType = { _, l -> l.kind }) { n, l -> LineWithNumber(l, drawn[n], digits) }
            // Said where the lines end, so nobody takes the end of what was sent for the end of the change.
            s.cut?.let { w -> item(key = "cut") { Note(NoteKind.Warning, w, Modifier.padding(horizontal = Metrics.screenEdge, vertical = 8.dp)) } }
        }
    }
}

/**
 * One line of a comparison with the number it has in the file as it is now; one that is gone has none, and is heard with the one it had. A place where
 * lines are left out is a row of its own.
 */
@Composable
internal fun LineWithNumber(l: DiffLine, drawn: DiffEntry, digits: Int) = ChangedLine(drawn, number = l.new?.toString(), digits = digits, style = codeStyle(CodeKind.Source))

/** The lines of a comparison as the look draws them. */
internal fun List<DiffLine>.drawn(): List<DiffEntry> = map { l ->
    when (l.kind) {
        DiffLine.Kind.Added -> DiffEntry(DiffKind.Added, l.text, spoken = l.spoken)
        DiffLine.Kind.Removed -> DiffEntry(DiffKind.Removed, l.text, spoken = l.spoken)
        DiffLine.Kind.Same -> DiffEntry(DiffKind.Context, l.text, spoken = l.spoken)
        DiffLine.Kind.Gap -> DiffEntry(DiffKind.Header, "⋯", spoken = l.spoken)
        DiffLine.Kind.Note -> DiffEntry(DiffKind.Header, l.text, spoken = l.spoken)
    }
}.marked()

/** A picture before and after: side by side where both have room, else one under the other; a side without one says so. */
@Composable
private fun BothPictures(s: DiffShown.Pictures, picture: suspend (String) -> ImageBitmap?) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge)) {
        if (maxWidth >= nebrio.screens.parts.Sizes.WideWords) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { for (x in listOf(s.before, s.after)) OneSide(x, picture, Modifier.weight(1f)) }
        else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { for (x in listOf(s.before, s.after)) OneSide(x, picture, Modifier.fillMaxWidth()) }
    }
}

@Composable
private fun OneSide(x: DiffPictureSide, picture: suspend (String) -> ImageBitmap?, modifier: Modifier) {
    val blob = x.blob
    val drawn by produceState<Result<ImageBitmap?>?>(null, blob) { value = if (blob == null) null else Result.success(picture(blob)) }
    val zoom = remember(blob) { Zoom() }
    Panel(modifier) {
        Text(x.label, style = Atlas.type.strong, heading = true)
        val bmp = drawn?.getOrNull()
        when {
            bmp != null -> ZoomablePicture(bmp, x.label, zoom, Modifier.heightIn(max = Sizes.PictureTall))
            x.says != null -> Text(x.says!!, color = Atlas.colors.second)
            drawn != null -> Text(WordsChanges.pictureFailed, color = Atlas.colors.second)
            else -> Text(WordsChanges.pictureFetching, color = Atlas.colors.second)
        }
    }
}
