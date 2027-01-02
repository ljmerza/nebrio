/**
 * What an agent changed (`ts/changes.ts`; PROTOCOL.md §10.1). Read by the server from the repository's
 * own files without running anything; a look cut short says so ([Incomplete]) and is never shown as "nothing changed".
 * Absent (null) is "not known", an empty list is "none", [ChangePlace.repoKnown] with a null [ChangePlace.repo] is "not a
 * repository".
 */
package nebrio.model.changes

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.WontOpen
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText

/** Whose changes. */
sealed interface ChangesTarget {
    data class Session(val sessionId: SessionId) : ChangesTarget
    data class Folder(val folder: String) : ChangesTarget
    data class Unrecognised(val kind: String) : ChangesTarget
}

enum class ChangeHow(val wire: String) { Changed("changed"), Made("made"), Moved("moved"), Removed("removed"), Unknown("") }

@Immutable
data class RepoFacts(
    /** null: a detached head ([head] says where). */
    val branch: String?,
    val head: String,
    /** The session card shows the branch only when this is false. */
    val isMain: Boolean,
    val worktree: Boolean,
    /** null: no upstream. */
    val upstream: Upstream?,
    /** null: not counted (the look was cut short). */
    val uncommittedAdded: Int?,
    val uncommittedRemoved: Int?,
) {
    @Immutable data class Upstream(val name: String, val ahead: Int, val behind: Int)
}

/** A file the session itself changed. [added]/[removed] null: not known. [certain] false: inferred from a command. */
@Immutable
data class SessionFileChange(val path: String, val how: ChangeHow, val from: String?, val added: Int?, val removed: Int?, val closed: Boolean, val certain: Boolean)

@Immutable
data class UncommittedFile(val path: String, val how: ChangeHow, val from: String?, val added: Int?, val removed: Int?, val binary: Boolean, val closed: Boolean)

/** [firstLine] is the commit's words, guarded as any agent text. [paths]: files to open, at most 100; null: not said. */
@Immutable
data class CommitItem(val id: String, val short: String, val firstLine: ShortText, val at: At, val files: Int, val added: Int, val removed: Int, val paths: List<String>? = null)

@Immutable
data class Incomplete(val why: Why, val says: String, val leftOut: Int?) {
    enum class Why(val wire: String) {
        IndexUnreadable("index_unreadable"), RepositoryUnsupported("repository_unsupported"), Time("time"), TooLarge("too_large"),
        TooManyFiles("too_many_files"), Unknown("")
    }
}

@Immutable
data class ChangePlace(
    val folder: String,
    val access: Access,
    /** False: the server didn't say (closed or gone places). True with [repo] null: not a repository. */
    val repoKnown: Boolean,
    val repo: RepoFacts?,
    val whoChanged: List<SessionFileChange>?,
    val bySessionTotal: Int?,
    val uncommitted: List<UncommittedFile>?,
    val uncommittedTotal: Int?,
    val commits: List<CommitItem>?,
    val incomplete: Incomplete?,
) {
    enum class Access(val wire: String) { Closed("closed"), Gone("gone"), Open("open"), Unknown("") }
}

@Immutable
data class ChangesView(val target: ChangesTarget, val readAt: At, val places: List<ChangePlace>)

/** Against what one file is compared. */
sealed interface DiffSide {
    data object Session : DiffSide
    data object Uncommitted : DiffSide
    data class Commit(val commit: String) : DiffSide
}

/** Lines begin with " ", "-" or "+"; the app colours and numbers them from [oldStart]/[newStart]. */
@Immutable
data class DiffHunk(val oldStart: Int, val newStart: Int, val lines: List<String>)

/** A one-use ticket for `GET /v1/view/<ticket>`. */
@Immutable
data class PictureSide(val ticket: String, val mime: String, val size: Long)

sealed interface DiffView {
    val path: String
    data class Text(val how: ChangeHow, override val path: String, val from: String?, val cut: Boolean, val totalLines: Int?, val hunks: List<DiffHunk>, val added: Int, val removed: Int) : DiffView
    data class Picture(override val path: String, val how: ChangeHow, val before: PictureSide?, val after: PictureSide?) : DiffView
    data class Binary(override val path: String, val how: ChangeHow, val mime: String?, val sizeBefore: Long?, val sizeAfter: Long?) : DiffView
    /** Nothing of its content left the server. */
    data class Closed(override val path: String, val how: ChangeHow, val why: WontOpen.Why) : DiffView
    data class OverLimit(override val path: String, val how: ChangeHow, val sizeBefore: Long?, val sizeAfter: Long?, val limit: Long) : DiffView
    data class Unchanged(override val path: String) : DiffView
    data class Unrecognised(val kind: String, override val path: String) : DiffView
}
