/**
 * Files and folders on a server (`ts/files.ts`), and what the app keeps while downloading or
 * uploading. The server judges every path; the app only shows what it is told.
 */
package nebrio.model.files

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.WontOpen
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId

sealed interface Access {
    data object Open : Access
    /** Shown but locked, with why: it holds secrets, leads outside the permitted folders, or is private to an agent or Nebrio. */
    data class Locked(val why: WontOpen.Why) : Access
}

@Immutable
data class FileEntry(
    val name: String,
    val kind: Kind,
    val link: Boolean,
    /** null = couldn't be read: left out, never shown as zero. */
    val size: Long?,
    /** null = couldn't be read: left out, never shown as 1970. */
    val modifiedAt: At?,
    val access: Access,
) {
    enum class Kind(val wire: String) { File("file"), Folder("folder"), Other("other"), Unknown("") }
}

@Immutable
data class FolderListing(val path: String, val crumbs: List<Pair<String, String>>, val entries: List<FileEntry>, val total: Int) {
    val shownAll: Boolean get() = entries.size >= total
}

sealed interface FileView {
    val etag: String
    data class Text(val size: Long, val text: String, val cut: Boolean, val markdown: Boolean, override val etag: String) : FileView
    data class Picture(val size: Long, val mime: String, override val etag: String) : FileView
    data class OverLimit(val size: Long, val viewLimit: Long, val downloadable: Boolean, val downloadLimit: Long, override val etag: String) : FileView
    data class CantShow(val size: Long, val mime: String?, val downloadable: Boolean, val downloadLimit: Long, override val etag: String) : FileView
    data class Unrecognised(val kind: String, override val etag: String) : FileView
}

@Immutable
data class FolderToStartIn(val path: String, val name: String, val latestUseAt: At?, val repository: String?, val hidden: Boolean, val computerMayAsk: Boolean)

/** How text files are shown; kept for the next file. */
@Immutable
data class ViewerPrefs(val wrap: Boolean, val textScale: Float, val markdownAsPage: Boolean)

/**
 * A download for share, save or open-in. Resumable only while the file on the server is the same ([etag], strong);
 * otherwise it starts over and the partial file is deleted, never joined. It is kept for 7 days (STORAGE.md §4.3).
 */
@Immutable
data class Download(
    val server: ServerKey,
    val path: String,
    val etag: String,
    /** null = size not known; progress then shows bytes only. */
    val size: Long?,
    val received: Long,
    val partialFile: String,
    val purpose: Purpose,
    val state: State,
    val startedAt: LocalAt,
) {
    enum class Purpose { Share, Save, OpenIn }
    enum class State { Running, Paused, Interrupted, Done, Failed, Cancelled }
}

/** An attachment being uploaded for a message. Upload begins when picked; sending waits for all. */
@Immutable
data class Upload(
    val server: ServerKey,
    val uploadId: UploadId,
    /** The name shown before the server's cleaned name comes back. */
    val localName: String,
    val size: Long,
    val sent: Long,
    val picture: Boolean,
    val state: State,
    /** The server's cleaned name, once complete. */
    val serverName: String?,
    val keptUntil: At?,
) {
    sealed interface State {
        data object Uploading : State
        data object Done : State
        /** Can be tried again or removed; the message never goes without it unasked. */
        data class Failed(val why: Why) : State {
            enum class Why { Empty, TooLarge, Unreadable, Interrupted, Refused }
        }
    }
}

/** A file the person picked from the server for a message: mentioned by place, nothing copied. */
@Immutable
data class ServerFilePick(val server: ServerKey, val path: String, val name: String, val forSession: SessionId?)
