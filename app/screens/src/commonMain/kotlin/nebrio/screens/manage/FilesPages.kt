package nebrio.screens.manage


import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.Divider
import atlas.EmptyState
import atlas.IconKey
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.NumberedLine
import atlas.HowFarLine
import atlas.Tabs
import atlas.Text
import atlas.TopBar
import atlas.Zoom
import atlas.ZoomablePicture
import atlas.codeStyle
import atlas.longestWidth
import kotlin.math.roundToInt
import nebrio.home.WordsHomeFrame
import nebrio.manage.Downloads
import nebrio.manage.FilePicture
import nebrio.manage.ListedFile
import nebrio.manage.FileShown
import nebrio.manage.FolderPicture
import nebrio.manage.WebPicture
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsCommon
import nebrio.manage.WordsFiles
import nebrio.manage.WordsManageFrame
import nebrio.model.common.ServerKey
import nebrio.model.files.Download
import nebrio.model.wire.OpenWeb
import nebrio.screens.PageEnd
import nebrio.screens.Surroundings
import nebrio.screens.parts.BlockView
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.Sizes
import nebrio.talk.Md
import nebrio.talk.WordsTalkFrame

// ---- a folder

/** A folder; [downloads] the downloads under way (a key to them shows while there are any). */
@Composable
internal fun FolderPage(p: FolderPicture, mind: FolderDoes, host: ManageNav, place: Place.Folder, downloads: List<Downloads.Row>) {
    var startDepth by remember(place) { mutableStateOf<Int?>(null) }
    if (startDepth == null && p.crumbs.isNotEmpty()) startDepth = p.crumbs.size
    val depth = rememberUpdatedState(p.crumbs.size)
    remember(place) { host.ownBack(place) { val s = startDepth; s != null && depth.value > s && mind.up() } }
    val here = p.crumbs.lastOrNull()?.path
    PageFrame(
        p.title, subtitle = here ?: p.server, subtitlePath = here != null, onBack = if (host.hasBack(place) || startDepth.let { it != null && p.crumbs.size > it }) host::leave else null, state = host.list(place),
        keys = {
            IconKey(if (p.hidden) AtlasIcon.EyeOff else AtlasIcon.Eye, { mind.showHidden(!p.hidden) }, label = if (p.hidden) WordsManageFrame.hideHidden else WordsManageFrame.showHidden, lit = p.hidden)
            if (here != null) IconKey(AtlasIcon.External, { host.go(Place.Web(place.server, OpenWeb.Target.Folder(here))) }, label = WordsManageFrame.asWebPage)
            if (downloads.isNotEmpty()) IconKey(AtlasIcon.Download, { host.go(Place.Downloads) }, label = WordsManageFrame.downloads, point = downloads.any { it.canStop })
        },
        above = {
            if (p.crumbs.size > 1) Row(Modifier.fillMaxWidth().padding(top = Metrics.rowGap).horizontalScroll(rememberScrollState()).padding(horizontal = Metrics.screenEdge), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                p.crumbs.dropLast(1).forEach { c -> Button(c.name + " /", { mind.goTo(c) }, kind = ButtonKind.Quiet) }
            }
        },
    ) {
        p.old?.let { item("old") { Note(NoteKind.Warning, it) } }
        p.explanation?.let { item("why") { SaidNote(NoteKind.Info, it, onDismiss = mind::putAwayExplanation) } }
        p.note?.let { n ->
            item("note") {
                if (p.rows.isEmpty() && !p.loading && !p.canRetry && p.note == WordsFiles.empty()) EmptyState(n, icon = AtlasIcon.Folder)
                else SaidNote(if (p.canRetry && !p.asks) NoteKind.Error else NoteKind.Info, n, action = if (p.asks) WordsFiles.letIn else if (p.canRetry) WordsCommon.tryAgain else null, onAction = if (p.canRetry) mind::refresh else null)
            }
        }
        if (p.note == null && p.canRetry) item("retry") { Button(WordsCommon.tryAgain, mind::refresh) }
        items(p.rows, key = { it.name }) { r -> FileRowView(r) { opened(host, place, mind, r) } }
        p.countNote?.let { item("count") { Quiet(it) } }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, mind::yes, mind::no)
}

private fun opened(host: ManageNav, place: Place.Folder, mind: FolderDoes, r: ListedFile) {
    mind.open(r)?.let { path -> host.go(Place.File(place.server, path, place.session)) }
}

@Composable
private fun FileRowView(r: ListedFile, onClick: () -> Unit) {
    val c = Atlas.colors
    LinkRow(
        title = if (r.leadsTo == ListedFile.LeadsTo.Folder) r.name + "/" else r.name,
        onClick = onClick,
        subtitle = r.lockedWhy ?: r.detail.ifEmpty { null },
        icon = when { r.locked -> AtlasIcon.EyeOff; r.leadsTo == ListedFile.LeadsTo.Folder -> AtlasIcon.Folder; else -> AtlasIcon.File },
        iconTint = if (r.locked) c.quiet else null,
        titleColor = if (r.locked) c.second else null,
        chevron = r.leadsTo != ListedFile.LeadsTo.Explanation,
    )
}

// ---- a file

/**
 * One file (also a plan or a session's scratch file): its text, its formatted page, or its picture, and handing it on.
 * [path] and [server] are where it is; [downloads] are its downloads under way.
 */
@Composable
fun FilePage(p: FilePicture, mind: FileDoes, host: ManageNav, server: ServerKey, path: String, downloads: List<Downloads.Row>, downloadsDoes: DownloadsDoes, onBack: () -> Unit) {
    var handNote by remember(path) { mutableStateOf<String?>(null) }
    val zoom = remember(path) { Zoom() }
    val shown = p.shown
    val folder = path.substringBeforeLast('/', "")
    YesDialog(p.question, mind::yes, mind::no)
    Column(Modifier.fillMaxSize().imePadding()) {
        TopBar(title = p.name, subtitle = folder.ifEmpty { p.server }, subtitlePath = folder.isNotEmpty(), onBack = onBack, keys = {
            // The same two keys as over a diagram drawn large.
            if (shown is FileShown.Picture && shown.blob != null) {
                IconKey(AtlasIcon.Plus, { zoom.by(Sizes.ZoomStep) }, label = WordsManageFrame.zoomIn)
                IconKey(AtlasIcon.Image, { zoom.whole() }, label = WordsManageFrame.wholePicture, enabled = zoom.scale > 1f)
            }
        })
        FileBetween(
            head = {
                p.old?.let { Note(NoteKind.Warning, it) }
                p.viewOnlyNote?.let { Note(NoteKind.Info, it) }
                handNote?.let { SaidNote(NoteKind.Info, it, onDismiss = { handNote = null }) }
                if (shown is FileShown.Text) HowRead(shown, mind)
            },
            file = { FileItself(shown, p.name, zoom, mind) },
            foot = {
                if (p.canHandOn) {
                    if (downloads.isNotEmpty()) Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                        downloads.forEach { DownloadRow(downloadsDoes, it) }
                    }
                    Divider()
                    HandOn { handNote = mind.handOn(it) }
                }
                // By its name alone: the two endings RFC 2854 registers for a web page, in whatever letters.
                if (path.substringAfterLast('.').lowercase() in setOf("htm", "html")) Box(Modifier.padding(horizontal = Metrics.screenEdge)) {
                    Button(WordsManageFrame.asWebPage, { host.go(Place.Web(server, OpenWeb.Target.Folder(folder.ifEmpty { "/" }))) }, kind = ButtonKind.Quiet)
                }
            },
        )
    }
}

/**
 * The file between what is said of it and the ways out of the app. In a short window, or with the keyboard up, those two
 * would leave the file no room: then the whole viewer scrolls, and the file keeps the full height that is seen.
 */
@Composable
private fun ColumnScope.FileBetween(head: @Composable ColumnScope.() -> Unit, file: @Composable () -> Unit, foot: @Composable ColumnScope.() -> Unit) =
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val seen = maxHeight
        val scrolls = seen < Sizes.ShortWindow
        Column(if (scrolls) Modifier.fillMaxSize().verticalScroll(rememberScrollState()) else Modifier.fillMaxSize()) {
            Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap), content = head)
            Box((if (scrolls) Modifier.height(seen) else Modifier.weight(1f)).fillMaxWidth()) { file() }
            foot()
        }
    }

/** How a text is read: as written or as a page (only a formatted one has both), its long lines, and its letters' size. */
@Composable
private fun HowRead(t: FileShown.Text, mind: FileDoes) {
    if (t.markdown) Tabs(listOf(WordsManageFrame.source, WordsManageFrame.reading), if (t.asPage) 1 else 0, { mind.readAsPage(it == 1) }, Modifier.fillMaxWidth())
    // Whole tenths: adding a tenth again and again drifts off them, and the ends would then be missed by a hair.
    val tenths = (t.textScale * 10).roundToInt()
    val step = (Sizes.LetterStep * 10).roundToInt()
    fun letters(to: Int) = mind.setTextScale(to / 10f)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!t.asPage) Button(WordsManageFrame.wrap(t.wrap), { mind.setWrap(!t.wrap) }, kind = ButtonKind.Quiet)
        Button(WordsManageFrame.smaller, { letters(tenths - step) }, kind = ButtonKind.Quiet, enabled = tenths > (Sizes.LettersLeast * 10).roundToInt())
        Button(WordsManageFrame.larger, { letters(tenths + step) }, kind = ButtonKind.Quiet, enabled = tenths < (Sizes.LettersMost * 10).roundToInt())
    }
    t.cutNote?.let { Note(NoteKind.Info, it) }
}

/** What there is of the file: itself, or in words why not. */
@Composable
private fun FileItself(shown: FileShown, name: String, zoom: Zoom, mind: FileDoes) {
    @Composable fun words(says: @Composable () -> Unit) = Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Metrics.screenEdge)) { says() }
    when (shown) {
        is FileShown.Text -> if (shown.asPage) MarkdownView(shown.lines, shown.textScale, mind) else TextLines(shown.lines, shown.wrap, shown.textScale)
        is FileShown.Picture -> PictureView(shown, name, zoom, mind)
        is FileShown.Opening -> words { Quiet(shown.words) }
        is FileShown.OverSize -> words { EmptyState(shown.words, icon = AtlasIcon.File) }
        is FileShown.CantShow -> words { EmptyState(shown.words, icon = AtlasIcon.File) }
        is FileShown.Refused -> words {
            SaidNote(if (shown.asks) NoteKind.Info else NoteKind.Error, shown.words, action = if (shown.asks) WordsFiles.letIn else if (shown.canRetry) WordsCommon.tryAgain else null, onAction = if (shown.canRetry) mind::retry else null)
        }
    }
}

/**
 * The ways out of the app, in the order of how much leaves it: looked at by another app, handed to somebody, left lying
 * as a copy. Every one in sight, whatever the size of the letters.
 */
@Composable
private fun HandOn(hand: (Download.Purpose) -> Unit) = Buttons(Modifier.padding(horizontal = Metrics.screenEdge, vertical = 4.dp)) {
    for ((label, purpose) in listOf(WordsManageFrame.openIn to Download.Purpose.OpenIn, WordsManageFrame.sendTo to Download.Purpose.Share, WordsManageFrame.saveCopy to Download.Purpose.Save))
        Button(label, { hand(purpose) }, Modifier.testTag("hand-on"), kind = ButtonKind.Quiet)
}

/** The lines numbered as an editor numbers them. Unwrapped they scroll sideways as one, as wide as the longest beside its number. */
@Composable
private fun TextLines(lines: List<String>, wrap: Boolean, scale: Float) {
    val base = codeStyle(CodeKind.Source)
    val style = base.copy(fontSize = base.fontSize * scale, lineHeight = base.lineHeight * scale)
    val digits = lines.size.toString().length
    val list = @Composable { m: Modifier ->
        LazyColumn(m, contentPadding = PaddingValues(horizontal = Metrics.screenEdge, vertical = 8.dp)) {
            items(lines.size, key = { it }) { i -> NumberedLine(i + 1, digits, lines[i], style, wrap, Modifier.fillMaxWidth()) }
        }
    }
    if (wrap) return list(Modifier.fillMaxSize())
    // Both measured, so that large letters aren't cut; each comes with a little room to spare, which is the gap between them.
    val wide = longestWidth(lines, style) + longestWidth(listOf("0".repeat(digits)), style) + Metrics.screenEdge * 2
    Box(Modifier.fillMaxSize().horizontalScroll(rememberScrollState())) { list(Modifier.width(wide)) }
}

@Composable
private fun MarkdownView(lines: List<String>, scale: Float, mind: FileDoes) {
    // Links in a file aren't followed.
    val actions = remember(mind) { MdActions({}, null, mind::copyText) }
    val blocks = remember(lines) { Md.parse(lines.joinToString("\n")) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = Metrics.screenEdge, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(blocks.size, key = { i -> "block-$i" }) { i -> BlockView(blocks[i], i, actions, scale) }
    }
}

@Composable
private fun PictureView(shown: FileShown.Picture, name: String, zoom: Zoom, mind: FileDoes) {
    var bitmap by remember(shown.blob) { mutableStateOf<ImageBitmap?>(null) }
    var undrawable by remember(shown.blob) { mutableStateOf(false) }
    LaunchedEffect(shown.blob) {
        val b = shown.blob ?: return@LaunchedEffect
        bitmap = mind.picture(b)
        undrawable = bitmap == null
    }
    Column(Modifier.fillMaxSize().padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        shown.progress?.let { Quiet(it) }
        shown.failed?.let { SaidNote(NoteKind.Error, it, action = WordsCommon.tryAgain, onAction = mind::retry) }
        val bmp = bitmap
        if (bmp != null) ZoomablePicture(bmp, name, zoom, Modifier.weight(1f))
        else if (undrawable) Note(NoteKind.Info, WordsManageFrame.pictureNotDrawn)
    }
}

@Composable
internal fun DownloadRow(d: DownloadsDoes, r: Downloads.Row) {
    atlas.Panel {
        Text(r.name, style = Atlas.type.strong)
        Quiet("${r.purpose} · ${r.server} · ${r.state}")
        HowFarLine(r.fraction, spoken = r.progress)
        Quiet(r.progress)
        r.note?.let { Text(it) }
        Buttons {
            if (r.canStop) Button(WordsTalkFrame.iconStop, { d.stop(r.id) })
            if (r.canGoOn) Button(WordsManageFrame.goOnFetching, { d.resume(r.id) }, kind = ButtonKind.Main)
            r.again?.let { Button(it, { d.handAgain(r.id) }) }
            if (r.canRemove) Button(WordsAccounts.remove, { d.remove(r.id) }, kind = ButtonKind.Danger)
        }
    }
}

// ---- downloads under way

@Composable
internal fun DownloadsPage(rows: List<Downloads.Row>, d: DownloadsDoes, host: ManageNav, place: Place) {
    PageFrame(WordsManageFrame.downloads, onBack = host::leave, state = host.list(place)) {
        if (rows.isEmpty()) item("none") { EmptyState(WordsManageFrame.noDownloads, icon = AtlasIcon.Download) }
        items(rows, key = { it.id }) { r -> DownloadRow(d, r) }
    }
}

// ---- a page of a server's inside the app (CS-37)

/** A page of the server's, drawn by the system ([Surroundings.page]) or opened outside where none can be drawn. */
@Composable
internal fun WebPage(p: WebPicture, mind: WebPageDoes, host: ManageNav, where: Surroundings) {
    val page = where.page
    Column(Modifier.fillMaxSize()) {
        TopBar(title = WordsManageFrame.webPage, subtitle = p.server, onBack = host::leave)
        Column(Modifier.padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            p.note?.let { SaidNote(if (p.expired) NoteKind.Warning else NoteKind.Info, it, action = if (p.asks) WordsFiles.letIn else if (p.canReopen) WordsCommon.tryAgain else null, onAction = if (p.canReopen) mind::open else null) }
            if (p.note == null && p.canReopen) Button(WordsCommon.tryAgain, mind::open)
            p.inBrowser?.let { b -> SaidNote(NoteKind.Info, b.words); Text(b.sub, style = Atlas.type.body, color = Atlas.colors.second); Button(b.close, mind::closeInBrowser) }
        }
        val url = p.url
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (url != null && page != null) page(url, Modifier.fillMaxSize()) { end -> if (end == PageEnd.WentElsewhere) host.leave() else mind.couldntShow(certificate = end == PageEnd.WrongCertificate) }
        }
    }
    YesDialog(p.folderQuestion, mind::yes, mind::no)
    val pending = p.pendingLink
    atlas.Dialog(visible = pending != null, onDismiss = mind::dropPending, title = pending?.site) {
        if (pending != null) {
            Text(pending.whole, style = codeStyle(CodeKind.Path))
            pending.warning?.let { Note(NoteKind.Warning, it) }
            Buttons {
                Button(WordsManageFrame.keepHere, mind::dropPending)
                Button(WordsHomeFrame.iconExternal, mind::openPendingOutside, kind = ButtonKind.Main, icon = AtlasIcon.External)
            }
        }
    }
}
