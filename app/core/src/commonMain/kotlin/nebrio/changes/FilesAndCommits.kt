package nebrio.changes

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import nebrio.connection.ChangesCopy
import nebrio.connection.RouteResult
import nebrio.connection.TransferCut
import nebrio.manage.Acted
import nebrio.manage.FolderYes
import nebrio.manage.notRead
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.WordsFiles
import nebrio.manage.act
import nebrio.manage.asksFirst
import nebrio.manage.fixed
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.viewOrNull
import nebrio.model.changes.ChangeHow
import nebrio.model.changes.ChangePlace
import nebrio.model.changes.ChangesTarget
import nebrio.model.changes.CommitItem
import nebrio.model.changes.DiffHunk
import nebrio.model.changes.DiffSide
import nebrio.model.changes.DiffView
import nebrio.model.changes.PictureSide
import nebrio.model.changes.RepoFacts
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.ShortText
import nebrio.model.connection.ServerView
import nebrio.model.sessions.Control
import nebrio.model.wire.ReadDiff
import nebrio.platform.Blobs
import nebrio.platform.Ticker
import nebrio.talk.Offer
import nebrio.talk.Visible
import nebrio.talk.WordsTalkPages
import java.time.ZoneId
import java.util.concurrent.atomic.AtomicLong

/** What the changes page needs of the connection: a target followed while a page shows it (the real one: `ChangesHub`). */
interface ChangesSource {
    /** Null: the server was forgotten. */
    fun follow(server: ServerKey, target: ChangesTarget): StateFlow<ChangesCopy>?
    fun unfollow(server: ServerKey, target: ChangesTarget)
    fun tryAgain(server: ServerKey, target: ChangesTarget)
}

/** One changed file. [path] has nothing hidden left in it; [guessed]: from a command, not its own editing. [key] opens it. */
@Immutable data class FileLine(val key: String, val path: String, val name: String, val folder: String, val how: String, val mark: ChangeHow, val from: String?,
    val counts: String?, val added: Int?, val removed: Int?, val guessed: String?, val closed: String?, val notText: String?, val opens: Boolean, val spoken: String)
/** [empty]: why there are no lines (none, or not told: two different things). [more]: a list cut short says so. */
@Immutable data class FileList(val title: String, val lines: List<FileLine>, val empty: String?, val more: String?)
/** A commit. [words] is text from the repository ([whose] says so): drawn in its own style, never as the app's (NS-5). */
@Immutable data class CommitLine(val key: String, val short: String, val words: ShortText, val whose: String, val at: String, val files: String, val counts: String, val spoken: String)
@Immutable data class CommitList(val title: String, val lines: List<CommitLine>, val empty: String?)
/** The branch and how it stands, for a place, and for a session's own details. */
@Immutable data class BranchFacts(val branch: String, val worktree: String?, val upstream: String, val upstreamNote: String?, val uncommitted: String, val spoken: String)
@Immutable data class PlacePicture(val folder: String, val name: String,
    /** Why there is nothing to show: closed, gone, or not a repository. */
    val note: String?, val facts: BranchFacts?, val ofSession: FileList?, val uncommitted: FileList?, val commits: CommitList?,
    /** The look stopped early: always shown with the lists, which are then never the whole (never "nothing changed"). */
    val incomplete: String?,
    /** Under what isn't committed here: fills the session's box ([FilesAndCommitsScreen.askToCommit]); nothing is sent (NS-28). Not shown where [Offer.can] is false without a reason. */
    val ask: Offer = Offer(false, null))
/** A commit opened: the files it may be read for ([CommitLine] tells only how many it has). */
@Immutable data class CommitPicture(val title: String, val words: ShortText, val whose: String, val files: String, val pick: String, val known: List<FileLine>, val pathLabel: String)

@Immutable data class DiffLine(val kind: Kind, val old: Int?, val new: Int?, val text: String, val spoken: String) { enum class Kind { Same, Added, Removed, Gap, Note } }
@Immutable data class DiffPictureSide(val label: String, /** The blob with the picture, once here. */ val blob: String?, val says: String?, val mime: String?)
sealed interface DiffShown {
    data class Opening(val words: String) : DiffShown
    data class Text(val lines: List<DiffLine>, val counts: String, val cut: String?, val none: String?) : DiffShown
    data class Pictures(val before: DiffPictureSide, val after: DiffPictureSide) : DiffShown
    /** Not text, too large, closed, the same: said in [words], with nothing of its content. */
    data class Says(val words: String) : DiffShown
    data class Refused(val words: String, val canRetry: Boolean) : DiffShown
}
@Immutable data class DiffPicture(val path: String, val how: String?, val from: String?, val against: String, val shown: DiffShown,
    /** The file changed again after this was read; [FilesAndCommitsScreen.readAgain]. */
    val stale: String?, val spoken: String,
    /** Whose picture it is, when a session's own browser took it: always drawn above it, also when it fills the screen. */
    val whose: String? = null)

@Immutable data class FilesAndCommitsPicture(val title: String, val serverName: String,
    /** Looking, couldn't, resting, or not on this server. */
    val state: String?, val again: String?, val asOf: String?, val old: String?, val places: List<PlacePicture>,
    val commit: CommitPicture?, val diff: DiffPicture?,
    val askToCommitLabel: String, val spoken: String,
    /** The folder has no yes yet: whether it gets one. */ val question: nebrio.manage.YesQuestion? = null)

/**
 * What a session, or a project folder, changed: followed while this mind lives ([close] lets go),
 * each new view in its place by itself. One file's comparison at a time ([open]), read when opened.
 */
class FilesAndCommitsScreen internal constructor(
    private val link: ServerLink, private val source: ChangesSource, val server: ServerKey, val target: ChangesTarget, private val ticker: Ticker,
    private val zone: ZoneId, private val blobs: Blobs, private val fillBox: (String) -> Unit, parent: CoroutineScope,
) : ScreenMind(parent) {
    private data class Key(val folder: String, val path: String, val side: DiffSide)
    private data class Side(val blob: String? = null, val failed: Boolean = false)
    private data class Open(val n: Long, val key: Key, val view: DiffView? = null, val refused: String? = null, val canRetry: Boolean = false, val before: Side = Side(), val after: Side = Side(),
        val readAt: Long = 0, val seen: Pair<Int?, Int?>? = null)
    private data class Local(val open: Open? = null, val commit: Pair<String, CommitItem>? = null, val question: nebrio.manage.YesQuestion? = null, val cantAsk: nebrio.manage.NotRead? = null)

    private val local = MutableStateFlow(Local())
    private val turns = AtomicLong()
    private val view = link.viewOrNull(server)
    private val copy: StateFlow<ChangesCopy> = source.follow(server, target) ?: fixed(ChangesCopy(target, null, false, ChangesCopy.State.CouldNot))
    private val keys = java.util.concurrent.ConcurrentHashMap<String, Key>()
    private var reading: Job? = null
    @Volatile private var closed = false

    private val folderYes = FolderYes(link, server, (target as? ChangesTarget.Session)?.sessionId)
    /** Asked once by itself, since somebody opened this page to look; after that when it is pressed for. */
    @Volatile private var asked = false

    init {
        scope.launch { folderYes.question.collect { q -> local.update { it.copy(question = q) } } }
        scope.launch { copy.collect { c -> if (!asked && waits(c)) askFor() } }
    }

    val picture: StateFlow<FilesAndCommitsPicture> = scope.picture(view, copy, local, ticker.now) { v, c, l, now -> draw(v, c, l, now) }

    // ---- drawing

    private fun draw(v: ServerView?, c: ChangesCopy, l: Local, now: LocalAt): FilesAndCommitsPicture {
        val name = v?.name ?: WordsCommon.theServer
        val state = when {
            v == null -> WordsCommon.forgotten()
            c.state == ChangesCopy.State.Reading && c.view == null -> if (v.live) WordsChanges.reading else null
            c.state == ChangesCopy.State.Resting -> WordsChanges.resting
            l.cantAsk != null -> l.cantAsk.says
            waits(c) -> WordsFiles.notLetIn
            c.state == ChangesCopy.State.CouldNot -> refused(c.refusal, name)
            else -> null
        }
        val again = when {
            v?.live != true -> null
            c.state == ChangesCopy.State.Resting -> WordsChanges.showAgain
            waits(c) -> WordsFiles.letIn
            c.state == ChangesCopy.State.CouldNot && c.refusal?.retry != Refusal.Retry.No -> WordsChanges.tryAgain
            else -> null
        }
        val places = c.view?.places.orEmpty().map { place(it, v, now) }
        val notLive = v != null && !v.live
        val asOf = if (c.view != null && !c.live && v != null) WordsChanges.asOf(WordsCommon.ago(v.local(c.view.readAt), now)) else null
        val spoken = listOfNotNull(WordsChanges.title, state, asOf, places.joinToString(". ") { p -> listOfNotNull(p.name, p.note, p.incomplete, p.facts?.spoken,
            p.ofSession?.let { it.title + ": " + (it.empty ?: WordsCommon.plural(it.lines.size.toLong(), "file")) }, p.uncommitted?.let { it.title + ": " + (it.empty ?: WordsCommon.plural(it.lines.size.toLong(), "file")) }).joinToString(". ") }.ifBlank { null }).joinToString(". ")
        return FilesAndCommitsPicture(WordsChanges.title, name, state, again, asOf, if (notLive) WordsCommon.notConnected(name) else null, places,
            l.commit?.let { (folder, item) -> commit(folder, item, c) }, l.open?.let { diff(it, c) }, WordsChanges.askToCommit, spoken, l.question)
    }

    private fun refused(r: Refusal?, name: String): String = when (r?.cause) {
        null -> WordsTalkPages.notRead
        Refusal.Cause.Gone -> if (target is ChangesTarget.Session) WordsChanges.sessionGone else WordsChanges.folderAway
        Refusal.Cause.FileRefused -> r.says.ifBlank { WordsChanges.folderClosed }
        else -> WordsCommon.refusal(r, name)
    }

    private fun place(p: ChangePlace, v: ServerView?, now: LocalAt): PlacePicture {
        val note = WordsChanges.place(p.access) ?: if (p.repoKnown && p.repo == null) WordsChanges.notRepository else null
        val open = p.access == ChangePlace.Access.Open
        val session = target is ChangesTarget.Session
        // "None" only where the look was whole: cut short, an empty list says there may be more.
        fun empty(size: Int, none: String): String? = if (size > 0) null else if (p.incomplete != null) null else none
        /** [of] null: the computer didn't say, which is not "none". */
        fun <T> files(title: String, of: List<T>?, total: Int?, none: String, line: (T) -> FileLine) =
            if (of == null) FileList(title, emptyList(), WordsChanges.notTold, null)
            else FileList(title, of.map(line), empty(of.size, none), total?.takeIf { it > of.size }?.let { WordsChanges.partShown(of.size, it) })
        val by = if (!open || !session) null else files(WordsChanges.bySession, p.whoChanged, p.bySessionTotal, WordsChanges.nothingBySession) { f ->
            line(p.folder, f.path, DiffSide.Session, f.how, f.from, f.added, f.removed, !f.certain, f.closed, false)
        }
        val repo = p.repo
        val noGit = !open || p.repoKnown && repo == null
        val un = if (noGit) null else files(WordsChanges.uncommitted, p.uncommitted, p.uncommittedTotal, WordsChanges.nothingUncommitted) { f ->
            line(p.folder, f.path, DiffSide.Uncommitted, f.how, f.from, f.added, f.removed, false, f.closed, f.binary)
        }
        val title = if (session) WordsChanges.commits else WordsChanges.latestCommits
        val commits = if (noGit) null else p.commits.let { cs ->
            if (cs == null) CommitList(title, emptyList(), WordsChanges.notTold)
            else CommitList(title, cs.map { commitLine(p.folder, it, v, now) }, empty(cs.size, if (session) WordsChanges.noCommits else WordsChanges.noLatest))
        }
        return PlacePicture(p.folder, Visible.line(p.folder.trimEnd('/').substringAfterLast('/').ifEmpty { p.folder }), note, if (open) repo?.let(::facts) else null, by, un, commits, p.incomplete?.let(WordsChanges::incomplete), commitOffer(v, p))
    }

    private fun line(folder: String, path: String, side: DiffSide, how: ChangeHow, from: String?, added: Int?, removed: Int?, guessed: Boolean, closed: Boolean, binary: Boolean): FileLine {
        val k = key(Key(folder, path, side))
        val shown = Visible.line(path)
        val n = shown.substringAfterLast('/')
        return FileLine(k, shown, n, shown.removeSuffix(n).trimEnd('/'), WordsChanges.how(how), how, from?.let(WordsChanges::from), if (closed) null else WordsChanges.counts(added, removed), if (closed) null else added, if (closed) null else removed,
            if (guessed) WordsChanges.guessed else null, if (closed) WordsChanges.closedFile else null, if (binary) WordsChanges.notText else null, !closed,
            listOfNotNull(shown, WordsChanges.how(how), from?.let(WordsChanges::from), if (closed) WordsChanges.closedFile else WordsChanges.countsSpoken(added, removed), if (guessed) WordsChanges.guessed else null).joinToString(", "))
    }

    private fun key(k: Key): String {
        val s = when (val d = k.side) { DiffSide.Session -> "s"; DiffSide.Uncommitted -> "u"; is DiffSide.Commit -> "c" + d.commit } + "|" + k.folder + "|" + k.path
        keys[s] = k
        return s
    }

    private fun commitLine(folder: String, c: CommitItem, v: ServerView?, now: LocalAt): CommitLine {
        val at = WordsCommon.moment(v?.local(c.at) ?: c.at, now, zone)
        return CommitLine(folder + "|" + c.id, c.short, c.firstLine, WordsChanges.commitWhose, at, WordsChanges.commitFiles(c.files), WordsChanges.counts(c.added, c.removed)!!,
            "${WordsChanges.commitTitle(c.short)}, $at. ${WordsChanges.commitWhose}: ${c.firstLine.text}. ${WordsChanges.commitFiles(c.files)}, ${WordsChanges.countsSpoken(c.added, c.removed)}")
    }

    /** The files of this place that a commit may be read for: those the session changed and those not committed. */
    private fun commit(folder: String, c: CommitItem, copy: ChangesCopy): CommitPicture {
        val p = copy.view?.places?.firstOrNull { it.folder == folder }
        // A newer server names the commit's own files. How each changed in it, nobody says: the list's word is about now, not about the commit.
        val paths = c.paths ?: (p?.whoChanged.orEmpty().filter { !it.closed }.map { it.path } + p?.uncommitted.orEmpty().filter { !it.closed }.map { it.path })
        return CommitPicture(WordsChanges.commitTitle(c.short), c.firstLine, WordsChanges.commitWhose, WordsChanges.commitFiles(c.files) + ", " + WordsChanges.counts(c.added, c.removed), WordsChanges.commitPick,
            paths.distinct().map { line(folder, it, DiffSide.Commit(c.id), ChangeHow.Unknown, null, null, null, false, false, false) }, WordsChanges.commitPath)
    }

    private fun diff(o: Open, c: ChangesCopy): DiffPicture {
        val d = o.view
        val shown: DiffShown = when {
            o.refused != null -> DiffShown.Refused(o.refused, o.canRetry)
            d == null -> DiffShown.Opening(WordsChanges.opening)
            else -> Diffs.shown(d, o.key.side is DiffSide.Commit, o.before.blob, o.before.failed, o.after.blob, o.after.failed)
        }
        val how = when (d) { is DiffView.Text -> d.how; is DiffView.Picture -> d.how; is DiffView.Binary -> d.how; is DiffView.Closed -> d.how; is DiffView.OverLimit -> d.how; else -> null }
        val from = (d as? DiffView.Text)?.from?.let(WordsChanges::from)
        val stale = if (d != null && o.key.side !is DiffSide.Commit && c.view != null && c.view.readAt > o.readAt && counted(c, o.key) != o.seen) WordsChanges.changedSince else null
        val path = Visible.line(o.key.path); val against = WordsChanges.side(o.key.side)
        val said = when (shown) { is DiffShown.Opening -> shown.words; is DiffShown.Says -> shown.words; is DiffShown.Refused -> shown.words; is DiffShown.Pictures -> WordsChanges.before + ", " + WordsChanges.after
            is DiffShown.Text -> listOfNotNull((d as DiffView.Text).let { WordsChanges.countsSpoken(it.added, it.removed) }, shown.cut, shown.none).joinToString(". ") }
        return DiffPicture(path, how?.let(WordsChanges::how), from, against, shown, stale, listOfNotNull(path, how?.let(WordsChanges::how), against, said, stale).joinToString(". "))
    }

    /** The numbers the list says of a file now: another pair means it changed again. */
    private fun counted(c: ChangesCopy, k: Key): Pair<Int?, Int?>? {
        val p = c.view?.places?.firstOrNull { it.folder == k.folder } ?: return null
        return if (k.side == DiffSide.Session) p.whoChanged?.firstOrNull { it.path == k.path }?.let { it.added to it.removed } else p.uncommitted?.firstOrNull { it.path == k.path }?.let { it.added to it.removed }
    }

    private fun commitOffer(v: ServerView?, p: ChangePlace): Offer {
        val t = target as? ChangesTarget.Session ?: return Offer(false, null)
        val s = v?.picture?.sessions?.get(t.sessionId) ?: return Offer(false, null)
        // Only a whole look can say there is nothing, and then the list says so itself: cut short or not told, asking stays possible.
        if (p.access != ChangePlace.Access.Open || p.repo == null || p.uncommitted?.isEmpty() == true && p.incomplete == null) return Offer(false, null)
        return if (s.control == Control.Watches) Offer.no(WordsChanges.commitWatched) else Offer.Yes
    }

    // ---- doing

    fun again() {
        folderYes.no(); local.update { it.copy(cantAsk = null) }
        // What is followed goes on being followed: there only the yes is missing.
        if (copy.value.view != null && waits(copy.value)) askFor() else { asked = false; source.tryAgain(server, target) }
    }
    fun yes() { scope.launch { folderYes.yes() } }
    fun no() = folderYes.no()

    /** Whether the folder waits for its yes: the server refuses to follow a folder then, and shows a session's as closed. */
    private fun waits(c: ChangesCopy): Boolean = c.refusal?.asksFirst() == true ||
        c.view?.places?.any { it.access == ChangePlace.Access.Closed && it.folder == ownFolder() } == true

    /** The session's own folder while that asks first; null otherwise. A refusal says so sooner than the session's own record may. */
    private fun ownFolder(): String? = (target as? ChangesTarget.Session)?.let { t -> view.value?.picture?.sessions?.get(t.sessionId) }
        ?.takeIf { it.folderAccess == nebrio.model.sessions.FolderAccess.AskFirst || copy.value.refusal?.asksFirst() == true }?.projectFolder

    private fun askFor() {
        asked = true
        val path = (target as? ChangesTarget.Folder)?.folder ?: ownFolder() ?: return
        scope.launch { folderYes.ask(path, says = { n -> local.update { it.copy(cantAsk = n) } }) { source.tryAgain(server, target) } }
    }

    /** Opens the comparison of one line ([FileLine.key]); a closed file isn't asked for. */
    fun open(key: String) { keys[key]?.let { k -> if (!isClosed(k)) read(k) } }
    private fun isClosed(k: Key): Boolean { val p = copy.value.view?.places?.firstOrNull { it.folder == k.folder } ?: return false
        return p.whoChanged.orEmpty().any { it.path == k.path && it.closed } || p.uncommitted.orEmpty().any { it.path == k.path && it.closed } }

    fun openCommit(key: String) {
        val id = key.substringAfterLast('|'); val folder = key.substringBeforeLast('|')
        val c = copy.value.view?.places?.firstOrNull { it.folder == folder }?.commits?.firstOrNull { it.id == id } ?: return
        local.update { it.copy(commit = folder to c) }
    }
    fun closeCommit() { closeDiff(); local.update { it.copy(commit = null) } }
    /** A path the person wrote, inside the open commit's folder. */
    fun openInCommit(path: String) { val (folder, c) = local.value.commit ?: return; val p = path.trim().removePrefix("./"); if (p.isNotEmpty()) read(Key(folder, p, DiffSide.Commit(c.id))) }

    fun readAgain() { local.value.open?.let { read(it.key) } }
    fun closeDiff() { reading?.cancel(); drop(local.value.open); local.update { it.copy(open = null) } }

    /** Writes the wish to commit into the session's box; the person changes and sends it, or not (NS-28). */
    /**
     * The request names what the page shows of [folder] as this session's own and not committed yet, so that the agent and the person mean the same files. A name
     * that could be read as more than a name (something hidden in it, a line's end, a backtick) is only counted.
     */
    fun askToCommit(folder: String) {
        if (picture.value.places.firstOrNull { it.folder == folder }?.ask?.can != true) return
        val p = copy.value.view?.places?.firstOrNull { it.folder == folder } ?: return
        val still = p.uncommitted.orEmpty().filter { !it.closed }.map { it.path }.toSet()
        val own = p.whoChanged.orEmpty().filter { it.certain && !it.closed && it.path in still }.map { it.path }
        val plain = own.filter { Visible.line(it) == it && '`' !in it }.take(NAMED)
        fillBox(WordsChanges.commitRequest(plain, own.size - plain.size))
    }

    private fun drop(o: Open?) { o?.before?.blob?.let(blobs::delete); o?.after?.blob?.let(blobs::delete) }

    @Synchronized private fun read(k: Key) {
        reading?.cancel(); drop(local.value.open)
        val n = turns.incrementAndGet()
        val c = copy.value
        local.update { it.copy(open = Open(n, k, readAt = c.view?.readAt ?: 0, seen = counted(c, k))) }
        reading = scope.launch {
            val name = link.view(server)?.value?.name ?: WordsCommon.theServer
            fun put(f: (Open) -> Open) = local.update { l -> if (l.open?.n == n) l.copy(open = f(l.open)) else l }   // a later one opened: this answer is nobody's
            when (val a = link.act(server) { id, yes -> ReadDiff(id, target, k.folder, k.path, k.side, yes) }) {
                is Acted.Ok -> {
                    put { it.copy(view = a.value) }
                    (a.value as? DiffView.Picture)?.let { p ->
                        // Both tickets last a minute and serve once: fetched now, one after the other.
                        try {
                            p.before?.let { s -> val b = fetch(n, "before", s); put { it.copy(before = b) } }
                            p.after?.let { s -> val b = fetch(n, "after", s); put { it.copy(after = b) } }
                        } finally {
                            // Closed or another opened meanwhile, also in the middle of a picture: nothing of it stays.
                            if (!kotlin.coroutines.coroutineContext.isActive || local.value.open?.n != n) { blobs.delete(blobName(n, "before")); blobs.delete(blobName(n, "after")) }
                        }
                    }
                }
                else -> {
                    val why = a.notRead(name)
                    // Of a file that is gone, or one that isn't shown, the server's own words say more.
                    val own = (a as? Acted.Refused)?.refusal?.takeIf { it.cause == Refusal.Cause.Gone || it.cause == Refusal.Cause.FileRefused }?.says?.ifBlank { null }
                    put { it.copy(refused = own ?: why?.says, canRetry = why?.canRetry == true) }
                }
            }
        }
    }

    private fun blobName(n: Long, side: String) = "diff-${System.identityHashCode(this)}-$n-$side"

    private suspend fun fetch(n: Long, which: String, s: PictureSide): Side {
        val blob = blobName(n, which)
        val ok = Diffs.fetch(link, server, blobs, blob, s.ticket)
        if (!ok || closed) { blobs.delete(blob); return Side(failed = true) }
        return Side(blob)
    }

    override fun close() {
        if (closed) return
        closed = true
        source.unfollow(server, target)
        drop(local.value.open)
        super.close()
    }

    companion object {
        /** As many names as stay in sight in the box with the sentence around them, on a small phone. */
        private const val NAMED = 5

        /** The branch in words, for a place here and a session's details. */
        fun facts(r: RepoFacts): BranchFacts {
            val b = WordsChanges.branch(r); val w = WordsChanges.worktree(r); val u = WordsChanges.upstream(r.upstream); val l = WordsChanges.uncommittedLines(r)
            return BranchFacts(b, w, u, r.upstream?.let { WordsChanges.upstreamAsOf }, l, listOfNotNull(WordsChanges.onBranch(b), w, u, l).joinToString(". "))
        }
    }
}

/** A comparison's hunks as numbered lines: the app counts from where each hunk starts, and says where lines were left out. */
object Diffs {
    /** What came of a file's comparison, drawn: the same for a session's changes and an isolated one's work. */
    internal fun shown(d: DiffView, inCommit: Boolean, before: String?, beforeFailed: Boolean, after: String?, afterFailed: Boolean): DiffShown = when (d) {
        is DiffView.Text -> lines(d.hunks).let { ls ->
            DiffShown.Text(ls, WordsChanges.counts(d.added, d.removed)!!, if (d.cut) WordsChanges.cut(ls.count { it.kind != DiffLine.Kind.Gap }, d.totalLines) else null, if (ls.isEmpty()) WordsChanges.noLines else null)
        }
        is DiffView.Picture -> DiffShown.Pictures(side(WordsChanges.before, d.before, before, beforeFailed, WordsChanges.noBefore), side(WordsChanges.after, d.after, after, afterFailed, WordsChanges.noAfter))
        is DiffView.Binary -> DiffShown.Says(WordsChanges.binary(d.mime?.let(Visible::line), d.sizeBefore, d.sizeAfter))
        is DiffView.Closed -> DiffShown.Says(WordsChanges.closed(d.why))
        is DiffView.OverLimit -> DiffShown.Says(WordsChanges.pastComparing(d.sizeBefore, d.sizeAfter, d.limit))
        is DiffView.Unchanged -> DiffShown.Says(if (inCommit) WordsChanges.unchangedInCommit else WordsChanges.unchanged)
        is DiffView.Unrecognised -> DiffShown.Says(WordsChanges.unknownDiff)
    }
    private fun side(label: String, s: PictureSide?, blob: String?, failed: Boolean, none: String) = DiffPictureSide(label, blob,
        if (s == null) none else if (failed) WordsChanges.pictureFailed else if (blob == null) WordsChanges.pictureFetching else null, s?.mime)

    /** The bytes behind a ticket into [blob], whole or not at all. */
    internal suspend fun fetch(link: ServerLink, server: ServerKey, blobs: Blobs, blob: String, ticket: String, patch: Boolean = false): Boolean {
        blobs.delete(blob)
        val routes = link.routes(server)
        val r = if (patch) routes?.patch(ticket) else routes?.privateView(ticket)
        val ok = r is RouteResult.Ok && try {
            while (true) blobs.append(blob, r.value.bytes.read() ?: break)
            true
        } catch (_: TransferCut) { false } finally { r.value.bytes.stop() }
        if (!ok) blobs.delete(blob)
        return ok
    }

    fun lines(hunks: List<DiffHunk>): List<DiffLine> {
        val out = ArrayList<DiffLine>()
        var endOld = 0; var endNew = 0
        hunks.forEachIndexed { i, h ->
            val start = maxOf(1, h.oldStart); val startNew = maxOf(1, h.newStart)
            if (i > 0 && (start > endOld || startNew > endNew) || i == 0 && minOf(start, startNew) > 1) out += DiffLine(DiffLine.Kind.Gap, null, null, "", WordsChanges.lineSpoken(DiffLine.Kind.Gap, null, ""))
            var o = start; var n = startNew
            for (raw in h.lines) {
                val t = Visible.reveal(raw.drop(1).trimEnd('\r')).text
                fun add(k: DiffLine.Kind, old: Int?, new: Int?, text: String) { out += DiffLine(k, old, new, text, WordsChanges.lineSpoken(k, new ?: old, text)) }
                when (raw.firstOrNull()) {
                    '+' -> add(DiffLine.Kind.Added, null, n++, t)
                    '-' -> add(DiffLine.Kind.Removed, o++, null, t)
                    '\\' -> add(DiffLine.Kind.Note, null, null, t.trim())
                    ' ', null -> add(DiffLine.Kind.Same, o++, n++, t)
                    // A line with no mark is shown whole and marked as nothing: never taken for added or removed.
                    else -> add(DiffLine.Kind.Note, null, null, Visible.reveal(raw).text)
                }
            }
            endOld = o; endNew = n
        }
        return out
    }
}
