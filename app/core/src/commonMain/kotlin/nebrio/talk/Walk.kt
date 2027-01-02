package nebrio.talk

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.manage.WordsFiles
import nebrio.manage.local
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.files.Access
import nebrio.model.files.FileEntry
import nebrio.model.files.FolderListing
import nebrio.model.wire.ListFolder
import nebrio.sending.RequestIds
import java.util.concurrent.atomic.AtomicLong

/**
 * Walking through the computer's folders (`files.list`), or typing a path:
 * a folder for a new session ([Mode.Folder], folders only), or files of the computer's to attach, several at once
 * ([Mode.Files]). Hidden ones are shown when asked for. Locked entries are listed with why and can't be chosen; nothing
 * leads outside what the server lets this device see, and a refusal says whether a yes to that folder would open it. Each listing
 * is numbered: only the newest lands. Nothing is asked of a server that isn't connected (CS-62).
 */
class FolderWalk internal constructor(
    private val talk: Talk,
    val mode: Mode,
    private val server: () -> ServerKey?,
    private val session: () -> SessionId?,
    /** Where the walk begins when no path is given: the session's folder, or the projects folder. */
    private val start: () -> String?,
    /** How many more files may be added (the box's room); folders ignore it. */
    private val room: () -> Int,
    private val chosen: (List<String>) -> Unit,
    private val changed: () -> Unit,
) {
    enum class Mode { Folder, Files }

    private data class St(
        val open: Boolean = false,
        val path: String? = null,
        val listing: FolderListing? = null,
        val hidden: Boolean = false,
        val typed: String = "",
        val press: Press = Press.Idle,
        val note: String? = null,
        val picked: List<String> = emptyList(),
    )

    private val st = MutableStateFlow(St())
    private val flow = MutableStateFlow<WalkPicture?>(null)
    private val listings = AtomicLong()
    private val lock = Any()
    /** What the walk shows; null while it isn't open. */
    val picture: StateFlow<WalkPicture?> get() = flow

    /** Opens the walk at [path], or where it begins. */
    fun open(path: String? = null) {
        edit { St(open = true, hidden = it.hidden) }
        list(path ?: start())
    }

    fun close() { listings.incrementAndGet(); edit { St() } }

    /** Into a folder of the listing, by its name. */
    fun into(name: String) {
        val l = st.value.listing ?: return
        val e = l.entries.firstOrNull { it.name == name } ?: return
        if (e.kind != FileEntry.Kind.Folder || e.access is Access.Locked) { edit { it.copy(note = why(e)) }; return }
        list(join(l.path, name))
    }

    /** One step up; false at the top of what may be walked. */
    fun up(): Boolean {
        val crumbs = st.value.listing?.crumbs ?: return false
        if (crumbs.size < 2) return false
        list(crumbs[crumbs.size - 2].second); return true
    }

    fun goTo(path: String) = list(path)

    /** The path typed so far; [go] walks there. */
    fun type(path: String) = edit { it.copy(typed = path) }
    fun go() { val p = st.value.typed.trim(); if (p.isNotEmpty()) list(p) }

    fun showHidden(on: Boolean) { edit { it.copy(hidden = on) }; list(st.value.listing?.path ?: st.value.path ?: start()) }

    /** Files: picks a file of the listing, or lets it go again. Folders, locked files and names that can't be written safely can't be picked. */
    fun pick(name: String) {
        if (mode != Mode.Files) return
        val l = st.value.listing ?: return
        val e = l.entries.firstOrNull { it.name == name } ?: return
        val path = join(l.path, name)
        if (offer(e, path).can.not() && path !in st.value.picked) return
        edit { s -> s.copy(picked = if (path in s.picked) s.picked - path else if (s.picked.size >= room()) s.picked else s.picked + path) }
    }

    /** Folder: uses the folder shown. Files: adds those picked. Then the walk closes. */
    fun choose() {
        val s = st.value
        if (!s.open) return
        val out = when (mode) {
            Mode.Folder -> listOfNotNull(s.listing?.path)
            Mode.Files -> s.picked
        }
        if (out.isEmpty()) return
        close()
        chosen(out)
    }

    /** Reads the folder at [path]; null: the folder that holds the projects. */
    private fun list(path: String?) {
        val key = server() ?: return
        val mine = listings.incrementAndGet()
        if (!talk.live(key)) { edit { it.copy(press = Press.Failed(Words.notConnectedNothingSent(talk.view(key)?.name ?: ""))) }; return }
        edit { it.copy(press = Press.OnItsWay, note = null, path = path) }
        val hidden = st.value.hidden
        talk.scope.launch {
            val r = talk.send(key, ListFolder(RequestIds.next(), path, if (path == null) "projects" else null, session(), hidden, mode == Mode.Folder))
            val name = talk.view(key)?.name ?: ""
            synchronized(lock) {
                if (listings.get() != mine || !st.value.open) return@launch
                st.value = when (r) {
                    is Sent.Ok -> st.value.copy(listing = r.value, path = r.value.path, press = Press.Idle, note = null, typed = "")
                    is Sent.Refused -> st.value.copy(press = Press.Idle, note = if (r.refusal.cause == Refusal.Cause.FileRefused) WordsFiles.problem(r.refusal.file, r.refusal.says) else Words.refusal(r.refusal))
                    else -> st.value.copy(press = talk.pressOf(r, name, lost = WordsTalkPages.notRead) { Press.Idle })
                }
                draw()
            }
        }
    }

    private fun edit(f: (St) -> St) = synchronized(lock) { st.value = f(st.value); draw() }

    private fun why(e: FileEntry): String = (e.access as? Access.Locked)?.let { WordsFiles.lockedWhy(it.why) }
        ?: if (e.kind == FileEntry.Kind.Folder) WordsWalk.notAFile else WordsWalk.notAFolder

    private fun offer(e: FileEntry, path: String): Offer = when {
        e.access is Access.Locked -> Offer.no(why(e))
        mode == Mode.Folder && e.kind != FileEntry.Kind.Folder -> Offer.no(WordsWalk.notAFolder)
        mode == Mode.Files && e.kind == FileEntry.Kind.Folder -> Offer.Yes
        mode == Mode.Files && e.kind != FileEntry.Kind.File -> Offer.no(WordsWalk.notAFile)
        mode == Mode.Files && !safeName(e.name) -> Offer.no(WordsWalk.unsafeName)
        mode == Mode.Files && path !in st.value.picked && st.value.picked.size >= room() -> Offer.no(Words.tooManyFiles(BoxPart.MaxAttachments))
        else -> Offer.Yes
    }

    /** Under [lock]: one picture from the state as it is now. */
    private fun draw() {
        val s = st.value
        if (!s.open) { flow.value = null; changed(); return }
        val l = s.listing
        val entries = l?.entries.orEmpty().filter { mode == Mode.Files || it.kind == FileEntry.Kind.Folder }
        val now = talk.clock.now()
        val key = server()
        val rows = entries.map { e ->
            val path = l!!.path.let { join(it, e.name) }
            val o = offer(e, path)
            val folder = e.kind == FileEntry.Kind.Folder
            val detail = WordsFiles.detail(e, e.modifiedAt?.let { at -> key?.let { k -> talk.view(k) }?.local(at) ?: at }, now).ifBlank { null }
            WalkRow(e.name, path, folder, o, path in s.picked, detail, WordsWalk.rowSpoken(e.name, folder, path in s.picked, o.why))
        }
        val live = key != null && talk.live(key)
        val choose = when {
            !live -> Offer.no(Words.notConnectedNothingSent(key?.let { talk.view(it)?.name } ?: ""))
            s.press == Press.OnItsWay -> Offer(false, null)
            mode == Mode.Folder && l == null -> Offer(false, null)
            mode == Mode.Files && s.picked.isEmpty() -> Offer.no(WordsWalk.pickFirst)
            else -> Offer.Yes
        }
        val title = if (mode == Mode.Folder) WordsTalkFrame.walkTitleFolder else WordsTalkFrame.walkTitleFiles
        flow.value = WalkPicture(
            title = title, path = l?.path ?: s.path, crumbs = l?.crumbs.orEmpty().map { WalkCrumb(it.first, it.second) }, rows = rows,
            countNote = l?.let { WordsFiles.firstOnes(it.entries.size, it.total) }, typed = s.typed, hidden = s.hidden, press = s.press, note = s.note,
            choose = choose, chooseLabel = if (mode == Mode.Folder) WordsTalkFrame.walkChooseFolder else WordsTalkFrame.walkAttach(s.picked.size),
            picked = s.picked.size,
            spoken = listOfNotNull(title, l?.path, s.note, WordsWalk.entries(rows.size)).joinToString(". "),
        )
        changed()
    }

    companion object {
        fun join(folder: String, name: String): String = if (folder.endsWith("/")) folder + name else "$folder/$name"
        /** A name that can be written into a message as it is: one line, no control characters. */
        fun safeName(n: String): Boolean = n.isNotEmpty() && n.none { it.isISOControl() }
    }
}

@Immutable
data class WalkPicture(
    val title: String,
    val path: String?,
    val crumbs: List<WalkCrumb>,
    val rows: List<WalkRow>,
    /** "Showing the first 1,000 of 6,310." */
    val countNote: String?,
    /** The path being typed. */
    val typed: String,
    val hidden: Boolean,
    /** A listing on its way, or why it couldn't be had. */
    val press: Press,
    /** Why the folder asked for can't be listed (in the app's words), or why a row can't be opened. */
    val note: String?,
    /** "Use this folder", or "Add 2 files": can, or why not. */
    val choose: Offer,
    val chooseLabel: String,
    val picked: Int,
    val spoken: String,
)

@Immutable data class WalkCrumb(val name: String, val path: String)
/** One entry: a folder leads into it; a file can be picked (files only). [offer] says why one can't. */
@Immutable data class WalkRow(val name: String, val path: String, val folder: Boolean, val offer: Offer, val picked: Boolean, val detail: String?, val spoken: String)

/** Going through the computer's folders. */
object WordsWalk {
    const val notAFolder = "This is a file. A folder is wanted."
    const val notAFile = "Only files can be attached."
    const val unsafeName = "Rename it first: its name has characters that don't work in a message."
    const val pickFirst = "No file chosen."
    fun entries(n: Int): String = if (n == 1) "1 item" else "$n items"
    fun rowSpoken(name: String, folder: Boolean, picked: Boolean, why: String?): String =
        listOfNotNull(name, if (folder) "folder" else "file", if (picked) "chosen" else null, why).joinToString(", ")
}
