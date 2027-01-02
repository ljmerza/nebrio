package nebrio.manage

import nebrio.platform.*
import nebrio.connection.RouteResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.platform.FileStore
import nebrio.connection.Persist.bool
import nebrio.connection.Persist.long
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.WontOpen
import nebrio.model.connection.ServerView
import nebrio.model.files.Access
import nebrio.model.files.Download
import nebrio.model.files.FileEntry
import nebrio.model.files.FileView
import nebrio.model.files.FolderListing
import nebrio.model.files.ViewerPrefs
import nebrio.model.wire.ListFolder
import nebrio.model.wire.OpenFile
import nebrio.model.wire.ViewPrivate
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.ZoneId
import nebrio.connection.News
import nebrio.model.wire.ServerEvent

/** How text files are shown, kept for the next file (`ViewerPrefs`). */
class ViewerPrefsStore internal constructor(files: FileStore, now: () -> LocalAt) {
    private val kept = Kept(files, "manage-viewer.json", now)
    private val flow = MutableStateFlow(kept.load { o -> ViewerPrefs(o.bool("wrap"), o.long("scaleTenths") / 10f, o.bool("asPage")) } ?: ViewerPrefs(true, 1.0f, true))
    val prefs: StateFlow<ViewerPrefs> get() = flow
    fun set(p: ViewerPrefs) {
        val clean = p.copy(textScale = p.textScale.coerceIn(0.5f, 3.0f))
        flow.value = clean
        kept.write("wrap" to clean.wrap, "scaleTenths" to Math.round(clean.textScale * 10).toLong(), "asPage" to clean.markdownAsPage)
    }
}

/** Stands for [s] where [s] itself may not be written (a log, CS-57): the same for the same, and nobody reads it back. */
internal fun shortHash(s: String): String = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).take(6).joinToString("") { "%02x".format(it.toInt() and 0xff) }

// =====================================================================================================================
// A folder

data class Crumb(val name: String, val path: String)

data class ListedFile(
    val name: String,
    val kind: String,
    /** "4.1 KB · 3 h ago"; what couldn't be read is left out. */
    val detail: String,
    val locked: Boolean,
    /** Why it is locked, or that a press asks first: shown on the row. */
    val lockedWhy: String?,
    val leadsTo: LeadsTo,
    val spoken: String,
) {
    /** Clear before a press: into a folder, to a file, or to an explanation. */
    enum class LeadsTo { Folder, File, Explanation }
}

data class FolderPicture(
    val server: String,
    val title: String,
    val crumbs: List<Crumb>,
    val rows: List<ListedFile>,
    /** "These are the first 1,000 of 6,310." */
    val countNote: String?,
    /** Opening, empty, or why it can't be listed. */
    val note: String?,
    val loading: Boolean,
    val canRetry: Boolean,
    /** The server isn't connected: what is shown is as it was, and nothing can be opened. */
    val old: String?,
    val hidden: Boolean,
    /** Shown after tapping a locked row or a refusal, until put away. */
    val explanation: String?,
    val spoken: String,
    /** The folder waits for its yes: a press asks for it once more. */
    val asks: Boolean = false,
    val question: YesQuestion? = null,
)

/**
 * A folder on a server: folders first then files by name, size and age, the first thousand with the total, crumbs, locked
 * entries shown with why. A folder that has no yes yet is asked about; one that gets it, or loses it, is read anew at once (C-35).
 */
class FolderScreen internal constructor(
    private val link: ServerLink,
    val server: ServerKey,
    startPath: String?,
    startRoot: String?,
    private val sessionId: SessionId?,
    private val ticker: Ticker,
    private val zone: ZoneId,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private data class Local(
        val path: String?, val root: String?, val listing: FolderListing? = null, val listedAt: LocalAt? = null,
        val loading: Boolean = false, val note: String? = null, val canRetry: Boolean = false, val explanation: String? = null, val hidden: Boolean = false,
        val asks: Boolean = false,
    )

    private val local = MutableStateFlow(Local(startPath, startRoot))
    private val view = link.viewOrNull(server)
    private var job: Job? = null
    private val folderYes = FolderYes(link, server, sessionId)

    /** Each listing asked for is numbered: only the newest is drawn, never one of a folder left meanwhile. */
    private val listings = java.util.concurrent.atomic.AtomicLong()
    val picture: StateFlow<FolderPicture> = scope.picture(view, local, ticker.now, folderYes.question) { v, l, now, q -> draw(v, l, now, q) }

    init {
        list()
        scope.launch {
            link.news(server).collect { n ->
                // A folder may have got its yes, or lost it, on another device (C-35); a fresh picture may follow a restart.
                if (n is News.Replaced || (n as? News.Event)?.event is ServerEvent.SettingsChanged) list(asking = false)
            }
        }
    }

    private fun draw(v: ServerView?, l: Local, now: LocalAt, q: YesQuestion?): FolderPicture {
        val name = v?.name ?: WordsCommon.theServer
        val listing = l.listing
        val rows = listing?.entries?.map { row(it, v, now) } ?: emptyList()
        val title = listing?.crumbs?.lastOrNull()?.first ?: l.path?.substringAfterLast('/')?.ifEmpty { "/" } ?: WordsFiles.projectsFolder
        val old = if (v?.live == true) null else if (v == null) WordsCommon.forgotten() else WordsFiles.old(name, l.listedAt, now)
        val note = l.note ?: when {
            l.loading && listing == null -> WordsFiles.listing()
            listing != null && listing.entries.isEmpty() -> WordsFiles.empty()
            else -> null
        }
        val count = listing?.let { WordsFiles.firstOnes(it.entries.size, it.total) }
        val spoken = listOfNotNull("$title, on $name", count, note, old, WordsFiles.entries(rows.size)).joinToString(". ")
        return FolderPicture(name, title, listing?.crumbs?.map { Crumb(it.first, it.second) } ?: emptyList(), rows, count, note, l.loading,
            l.canRetry, old, l.hidden, l.explanation, spoken, l.asks, q)
    }

    private fun row(e: FileEntry, v: ServerView?, now: LocalAt): ListedFile {
        val detail = WordsFiles.detail(e, e.modifiedAt?.let { at -> v?.local(at) ?: at }, now)
        val locked = e.access as? Access.Locked
        val why = locked?.let { WordsFiles.lockedWhy(it.why) }
        val closed = locked != null && locked.why != WontOpen.Why.AskFirst
        val leads = when {
            closed -> ListedFile.LeadsTo.Explanation
            e.kind == FileEntry.Kind.Folder -> ListedFile.LeadsTo.Folder
            e.kind == FileEntry.Kind.File -> ListedFile.LeadsTo.File
            else -> ListedFile.LeadsTo.Explanation
        }
        return ListedFile(e.name, WordsFiles.kind(e), detail, closed, why, leads, WordsFiles.spokenRow(e, detail, why, closed))
    }

    /** What a press on a row came to. */
    sealed interface Opened {
        /** This screen now shows the folder. */
        data object Folder : Opened
        /** Open the file viewer on this path. */
        data class File(val path: String) : Opened
        /** The explanation is in the picture. */
        data object Explained : Opened
        /** Nothing: the server isn't connected (the picture says so). */
        data object CantNow : Opened
    }

    fun open(row: ListedFile): Opened {
        val l = local.value
        val listing = l.listing ?: return Opened.CantNow
        val entry = listing.entries.firstOrNull { it.name == row.name } ?: return Opened.CantNow
        val path = join(listing.path, entry.name)
        return when (row.leadsTo) {
            ListedFile.LeadsTo.Explanation -> {
                local.update { it.copy(explanation = row.lockedWhy ?: WordsFiles.cantOpenHere) }
                Opened.Explained
            }
            ListedFile.LeadsTo.Folder -> {
                if (!link.canAct(server)) return Opened.CantNow
                local.update { it.copy(path = path, root = null, explanation = null) }
                list(); Opened.Folder
            }
            ListedFile.LeadsTo.File -> if (link.canAct(server)) Opened.File(path) else Opened.CantNow
        }
    }

    fun goTo(crumb: Crumb) {
        local.update { it.copy(path = crumb.path, root = null, explanation = null) }
        list()
    }

    /** One step up; false at the top. */
    fun up(): Boolean {
        val crumbs = local.value.listing?.crumbs ?: return false
        if (crumbs.size < 2) return false
        goTo(Crumb(crumbs[crumbs.size - 2].first, crumbs[crumbs.size - 2].second))
        return true
    }

    fun showHidden(on: Boolean) { local.update { it.copy(hidden = on) }; list() }
    fun refresh() = list()
    fun putAwayExplanation() = local.update { it.copy(explanation = null) }

    fun yes() { scope.launch { folderYes.yes() } }
    fun no() = folderYes.no()

    /** [asking]: somebody wants to see it, so that a folder without a yes is asked about. */
    private fun list(asking: Boolean = true) {
        val mine = listings.incrementAndGet()
        if (asking) folderYes.no()
        local.update { it.copy(loading = true, note = null, canRetry = false, asks = false) }
        val l = local.value
        val next = scope.launch {
            val name = link.view(server)?.value?.name ?: WordsCommon.theServer
            val a = link.act(server) { id, c -> ListFolder(id, l.path, if (l.path == null) (l.root ?: "projects") else null, sessionId, l.hidden, false, c) }
            local.update { cur -> if (listings.get() != mine) cur else when (a) {
                is Acted.Ok -> cur.copy(listing = a.value, listedAt = ticker.read(), loading = false, note = null)
                is Acted.Refused -> if (a.refusal.asksFirst()) cur.copy(loading = false, note = WordsFiles.notLetIn, canRetry = true, asks = true, listing = null) else {
                    val words = if (a.refusal.cause == Refusal.Cause.FileRefused) WordsFiles.problem(a.refusal.file, a.refusal.says) else WordsCommon.refusal(a.refusal, name)
                    cur.copy(loading = false, note = words, canRetry = a.refusal.offersRetry, listing = if (a.refusal.cause == Refusal.Cause.FileRefused) null else cur.listing)
                }
                is Acted.NotKnown -> cur.copy(loading = false, note = WordsCommon.notKnownWhy(a.why), canRetry = true)
                Acted.NotConnected -> cur.copy(loading = false, canRetry = true)
                Acted.Forgotten -> cur.copy(loading = false, note = WordsCommon.forgotten())
                is Acted.NeedsYes -> cur.copy(loading = false)
            } }
            if (asking && l.path != null && a is Acted.Refused && a.refusal.asksFirst() && listings.get() == mine)
                folderYes.ask(l.path, says = { n -> local.update { cur -> if (listings.get() != mine) cur else cur.copy(note = n.says, canRetry = n.canRetry, asks = false) } }) { list() }
        }
        synchronized(listings) { if (listings.get() == mine) { job?.cancel(); job = next } else next.cancel() }
    }

    companion object {
        fun join(folder: String, name: String): String = if (folder.endsWith("/")) folder + name else "$folder/$name"
    }
}

// =====================================================================================================================
// A file

sealed interface FileShown {
    data class Opening(val words: String) : FileShown
    /** Text with line numbers from 1; [asPage] when a formatted note is read as a page. */
    data class Text(val lines: List<String>, val cutNote: String?, val markdown: Boolean, val asPage: Boolean, val wrap: Boolean, val textScale: Float) : FileShown
    /** [blob] is the picture's bytes once fetched; zoom is the screen's. */
    data class Picture(val blob: String?, val progress: String?, val mime: String, val failed: String?) : FileShown
    data class OverSize(val words: String, val canDownload: Boolean) : FileShown
    data class CantShow(val words: String, val canDownload: Boolean) : FileShown
    /** [asks]: the folder it lies in waits for its yes, and a press asks for it. */
    data class Refused(val words: String, val canRetry: Boolean, val asks: Boolean = false) : FileShown
}

data class FilePicture(
    val server: String,
    val name: String,
    val shown: FileShown,
    /** Share, save and open-in; none for private views (view only). */
    val canHandOn: Boolean,
    val viewOnlyNote: String?,
    val old: String?,
    val spoken: String,
    val question: YesQuestion? = null,
)

/**
 * One file, looked at. The server decides what kind it is and how much of it comes: text (split into lines here, and said to be cut where it was),
 * a formatted note that shows as a page or as its text, a picture (fetched as pieces, so that how far it is can be told), or a word that it is too big or
 * can't be shown, before anything of it is loaded. How it is shown (wrapped, how large, as a page) is kept for the next file. A plan or a session's
 * scratch file is only looked at: [Private] (CS-43).
 */
class FileScreen internal constructor(
    private val link: ServerLink,
    val server: ServerKey,
    val path: String,
    private val sessionId: SessionId?,
    private val privateOf: Private?,
    private val prefs: ViewerPrefsStore,
    private val downloads: Downloads?,
    private val blobs: Blobs,
    private val ticker: Ticker,
    parent: CoroutineScope,
    private val desktop: Boolean = false,
) : ScreenMind(parent) {
    /** A private kind of file: a plan or a session's scratch file. */
    data class Private(val kind: Kind, val agent: AgentKind, val name: String) { enum class Kind(val wire: String) { Plan("plan"), Scratch("scratch_picture") } }

    private data class Local(val view: FileView? = null, val refused: String? = null, val canRetry: Boolean = false, val asks: Boolean = false, val picBlob: String? = null,
                             val picReceived: Long = 0, val picFailed: Boolean = false)

    private val local = MutableStateFlow(Local())
    private val v = link.viewOrNull(server)
    val name: String = privateOf?.name ?: path.substringAfterLast('/')
    private val folderYes = FolderYes(link, server, sessionId)

    val picture: StateFlow<FilePicture> = scope.picture(v, local, prefs.prefs, folderYes.question) { sv, l, p, q -> draw(sv, l, p).copy(question = q) }

    /** The picture's file is this view's own: another view of the same picture has another, and neither takes it from the other. */
    private val blob = Leftovers + SecureRandom().hex(6)

    init { load() }

    private fun draw(sv: ServerView?, l: Local, p: ViewerPrefs): FilePicture {
        val serverName = sv?.name ?: WordsCommon.theServer
        val shown: FileShown = when {
            l.refused != null -> FileShown.Refused(l.refused, l.canRetry, l.asks)
            l.view == null -> FileShown.Opening(WordsFiles.opening())
            else -> when (val fv = l.view) {
                is FileView.Text -> FileShown.Text(fv.text.split('\n'), if (fv.cut) WordsFiles.textCut(fv.text.toByteArray().size.toLong(), fv.size) else null,
                    fv.markdown, fv.markdown && p.markdownAsPage, p.wrap, p.textScale)
                is FileView.Picture -> FileShown.Picture(l.picBlob, if (l.picBlob == null && !l.picFailed) WordsFiles.pictureFetching(l.picReceived, fv.size) else null, fv.mime,
                    if (l.picFailed) WordsFiles.pictureFailed() else null)
                is FileView.OverLimit -> FileShown.OverSize(WordsFiles.tooBigToView(fv.size, fv.viewLimit, fv.downloadable, fv.downloadLimit), fv.downloadable && privateOf == null && downloads != null)
                is FileView.CantShow -> FileShown.CantShow(WordsFiles.cantShow(fv.size, fv.downloadable, fv.downloadLimit, desktop), fv.downloadable && privateOf == null && downloads != null)
                is FileView.Unrecognised -> FileShown.CantShow(WordsFiles.unknownView(), privateOf == null && downloads != null)
            }
        }
        val canHand = privateOf == null && downloads != null && l.view != null && l.refused == null &&
            (l.view !is FileView.OverLimit || l.view.downloadable) && (l.view !is FileView.CantShow || l.view.downloadable)
        val old = if (sv?.live == true) null else if (sv == null) WordsCommon.forgotten() else WordsCommon.notConnected(serverName)
        val spoken = listOfNotNull(name, when (shown) {
            is FileShown.Text -> WordsCommon.sentences(WordsFiles.lines(shown.lines.size), shown.cutNote)
            is FileShown.Picture -> shown.progress ?: shown.failed ?: WordsFiles.picture
            is FileShown.OverSize -> shown.words
            is FileShown.CantShow -> shown.words
            is FileShown.Refused -> shown.words
            is FileShown.Opening -> shown.words
        }, if (privateOf != null) WordsFiles.viewOnly() else null, old).joinToString(". ")
        return FilePicture(serverName, name, shown, canHand, if (privateOf != null) WordsFiles.viewOnly() else null, old, spoken)
    }

    fun retry() { folderYes.no(); local.value = Local(); load() }
    fun yes() { scope.launch { folderYes.yes() } }
    fun no() = folderYes.no()

    fun setWrap(on: Boolean) = prefs.set(prefs.prefs.value.copy(wrap = on))
    fun setTextScale(scale: Float) = prefs.set(prefs.prefs.value.copy(textScale = scale))
    fun readAsPage(on: Boolean) = prefs.set(prefs.prefs.value.copy(markdownAsPage = on))

    /** Downloads for share, save or open-in, with progress and a way to stop (in [Downloads]). Null = not offered. */
    fun handOn(purpose: Download.Purpose): Downloads.Started? {
        if (!picture.value.canHandOn || downloads == null) return null
        val fv = local.value.view
        val size = when (fv) { is FileView.Text -> fv.size; is FileView.Picture -> fv.size; is FileView.OverLimit -> fv.size; is FileView.CantShow -> fv.size; else -> null }
        val mime = when (fv) { is FileView.Picture -> fv.mime; is FileView.CantShow -> fv.mime; is FileView.Text -> "text/plain"; else -> null }
        return downloads.start(server, path, purpose, size, mime)
    }

    private fun load() {
        scope.launch {
            val serverName = link.view(server)?.value?.name ?: WordsCommon.theServer
            // A private file's answer brings the ticket for its picture along; a file of the computer is fetched by its path.
            var ticket: String? = null
            val acted: Acted<FileView> = if (privateOf == null) link.act(server) { id, c -> OpenFile(id, path, sessionId, c) }
                else when (val a = link.act(server) { id, c -> ViewPrivate(id, privateOf.kind.wire, privateOf.agent, privateOf.name, sessionId, c) }) {
                    is Acted.Ok -> { ticket = a.value.ticket; Acted.Ok(a.value.view, a.repeat) }
                    is Acted.Refused -> a; is Acted.NeedsYes -> a; is Acted.NotKnown -> a; Acted.NotConnected -> Acted.NotConnected; Acted.Forgotten -> Acted.Forgotten
                }
            when (acted) {
                is Acted.Ok -> {
                    local.update { it.copy(view = acted.value) }
                    if (acted.value is FileView.Picture) fetchPicture(ticket)
                }
                is Acted.Refused -> if (acted.refusal.asksFirst()) {
                    local.update { it.copy(refused = WordsFiles.notLetIn, canRetry = true, asks = true) }
                    folderYes.ask(path, says = { n -> local.update { it.copy(refused = n.says, canRetry = n.canRetry, asks = false) } }) { retry() }
                } else local.update { it.copy(refused = if (acted.refusal.cause == Refusal.Cause.FileRefused) WordsFiles.problem(acted.refusal.file, acted.refusal.says)
                    else WordsCommon.refusal(acted.refusal, serverName), canRetry = acted.refusal.offersRetry) }
                is Acted.NotKnown -> local.update { it.copy(refused = WordsCommon.notKnownWhy(acted.why), canRetry = true) }
                Acted.NotConnected -> local.update { it.copy(refused = WordsCommon.notConnected(serverName), canRetry = true) }
                Acted.Forgotten -> local.update { it.copy(refused = WordsCommon.forgotten()) }
                is Acted.NeedsYes -> local.update { it.copy(refused = acted.confirmation.says) }
            }
        }
    }

    /**
     * A picture comes over the pinned connection: the file's content, or a private view's one-use ticket (PROTOCOL.md §2.4). However it ends without
     * the whole picture (cut, a full disk, the view closed), nothing of it stays on the disk.
     */
    private suspend fun fetchPicture(ticket: String?) {
        var whole = false
        try {
            blobs.delete(blob)
            val routes = link.routes(server)
            val r = if (privateOf == null) routes?.file(path) else ticket?.let { routes?.privateView(it) }
            if (r is RouteResult.Ok) {
                val bytes = r.value.bytes
                try {
                    var got = 0L
                    while (true) {
                        val b = bytes.read() ?: break
                        blobs.append(blob, b); got += b.size
                        local.update { it.copy(picReceived = got) }
                    }
                } finally { bytes.stop() }
                currentCoroutineContext().ensureActive()
                whole = true
            }
        } catch (_: IOException) { // Cut on the way, or a disk that takes no more
        } finally {
            if (!whole) blobs.delete(blob)
            local.update { if (whole) it.copy(picBlob = blob) else it.copy(picFailed = true) }
        }
    }

    override fun close() {
        // First the end, then the file: a fetch that is still going finds itself ended and takes away what it wrote.
        super.close()
        if (local.value.picBlob != null) blobs.delete(blob)
    }

    internal companion object {
        /** What the files of pictures being looked at begin with. None is looked at when the app starts: what is there then was left by one that was killed. */
        const val Leftovers = "view-"
        fun tidy(blobs: Blobs) = blobs.list().filter { it.startsWith(Leftovers) }.forEach(blobs::delete)
    }
}
