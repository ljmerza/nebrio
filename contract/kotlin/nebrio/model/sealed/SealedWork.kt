/**
 * Isolated ("sealed") sessions, more of them (`ts/sealed-work.ts`; PROTOCOL.md §11.1–§11.3): places and
 * the line, the work one leaves, reading what one on a copy did, and bringing it into the real folder.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.changes.ChangeHow
import nebrio.model.changes.CommitItem
import nebrio.model.changes.Incomplete
import nebrio.model.common.At
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText

/** How many a command may have running. The slider stops at [Places], then at [NoLimit]. */
sealed interface SealedLimit {
    data class UpTo(val count: Int) : SealedLimit
    data object NoLimit : SealedLimit
    /** Shown as "set by a newer app"; the slider stands nowhere. */
    data class Unrecognised(val kind: String) : SealedLimit

    companion object { val Places = listOf(1, 3, 5, 10) }
}

/** One start that waits. [place] 1 is next; null: it couldn't start. [minutes] null: it has no end by time. [name] is its task's first words, never the program's. */
@Immutable
data class SealedWaiting(
    val waitId: String, val place: Int?, val name: ShortText, val folder: String, val minutes: Int?, val onCopy: Boolean,
    val startedBy: StartedBy, val joinedAt: At, val state: State,
    /** null: nothing was taken away. */
    val less: SealedLess? = null,
) {
    sealed interface State {
        /** For a place. */
        data object Waiting : State
        /** For something else (`isolated_room`, `isolated_internet`). One that waits for the internet has no [place]. */
        data class WaitingFor(val what: WaitsFor) : State
        data class Starting(val since: At, val sessionId: SessionId?) : State
        data class CouldNotStart(val why: Why, val says: String, val at: At) : State {
            enum class Why(val wire: String) { AnswerInApp("answer_in_app"), AskerGone("asker_gone"), ChoiceGone("choice_gone"), FolderGone("folder_gone"), InternetOff("internet_off"), NotReady("not_ready"), NotShut("not_shut"), TurnedOff("turned_off"), Other("other"), Unknown("") }
        }
        data class Unrecognised(val kind: String) : State
    }
}

/** [running] may be more than the limit: lowering it ends nothing. */
@Immutable
data class SealedLineState(val running: Int, val waiting: List<SealedWaiting>)

/** The copy a session works on. [keptUntil] null: it still runs, or it is kept until somebody throws it away (`isolated_kept`). */
@Immutable
data class SealedCopy(val real: String, val beganAtCommit: String, val beganOnBranch: String?, val keptUntil: At?, val brought: Brought?, val pushed: Pushed? = null) {
    @Immutable data class Pushed(val at: At, val host: String, val branch: String, val commit: String, val pull: PullRequest?)
    @Immutable data class Brought(val at: At, val how: BroughtHow, val branch: String?)
}
enum class BroughtHow(val wire: String) { Branch("branch"), OnTop("on_top"), Unknown("") }

/** What became of work not committed at the end. */
sealed interface LeftWork {
    data object NothingLeft : LeftWork
    data class Kept(val files: Int, val bytes: Long, val at: At, val keptUntil: At, /** Closed files that aren't in it. */ val leftOut: List<String> = emptyList()) : LeftWork
    data class InFolder(val files: Int) : LeftWork
    /** Never shown as nothing left. */
    data class NotKept(val why: Why, val says: String) : LeftWork {
        enum class Why(val wire: String) { DiskFull("disk_full"), TooLarge("too_large"), Unreadable("unreadable"), Unknown("") }
    }
    /** Shown as "what it left can't be shown here", never as nothing left. */
    data class Unrecognised(val kind: String) : LeftWork
}

@Immutable
data class AnsweredAlone(val question: ShortText, val choice: ShortText, val at: At, val how: How) {
    enum class How(val wire: String) { AfterWaiting("after_waiting"), Beforehand("beforehand"), Unknown("") }
}

/** [says] is the server's fixed words; [rule] the project's own line. */
@Immutable
data class WorkMark(val kind: Kind, val says: String, val rule: String?) {
    enum class Kind(val wire: String) { AgentsRead("agents_read"), LinkOut("link_out"), MoreRights("more_rights"), PictureTaken("picture_taken"), Protected("protected"), RunsAtThePlace("runs_at_the_place"), RunsByItself("runs_by_itself"), Unknown("") }
}

@Immutable
data class WorkFile(
    val path: String, val how: ChangeHow, val from: String?, val added: Int?, val removed: Int?, val binary: Boolean, val closed: Boolean,
    val committed: Boolean, val marks: List<WorkMark>,
) {
    /** Marked files, of whatever kind (a newer server's too), come first and start left out when laying on top. */
    val startsLeftOut: Boolean get() = marks.isNotEmpty()
}

sealed interface ProtectedList {
    data class Read(val rules: Int) : ProtectedList
    data object None : ProtectedList
    /** Every file is then marked. Never shown as none. */
    data class Unreadable(val says: String) : ProtectedList
    data class Unrecognised(val kind: String) : ProtectedList
}

@Immutable
data class RealFolderNow(val folder: String, val state: State, val branch: String?, val commitsSince: Int?, val sameFiles: List<String>, val sameFilesTotal: Int, val mark: String) {
    enum class State(val wire: String) { AsItWas("as_it_was"), CannotTell("cannot_tell"), Gone("gone"), MovedOn("moved_on"), SameFiles("same_files"), Unknown("") }
    /** Laying on top is offered only then; a state only a newer server knows counts as "can't tell". */
    val canLayOnTop: Boolean get() = state == State.AsItWas || state == State.MovedOn
}

@Immutable
data class SealedWork(
    val sessionId: SessionId, val readAt: At, val copy: SealedCopy, val commits: List<CommitItem>, val commitsTotal: Int,
    val files: List<WorkFile>, val filesTotal: Int, val protectedList: ProtectedList, val real: RealFolderNow, val digest: String,
    val incomplete: Incomplete?,
) {
    /** Laying on top needs a look that came to its end. */
    val canLayOnTop: Boolean get() = incomplete == null && filesTotal > 0 && real.canLayOnTop
    /** As a branch: also when the look stopped only because there were too many files to list (PROTOCOL.md §11.2, §11.17). */
    val canBranch: Boolean get() = (incomplete == null || incomplete.why == Incomplete.Why.TooManyFiles) && filesTotal > 0 && real.state != RealFolderNow.State.Gone
}

sealed interface BringHow {
    data class OnTop(val leaveOut: List<String>) : BringHow
    data class Branch(val name: String) : BringHow
}

@Immutable
data class Brought(val how: BroughtHow, val branch: String?, val files: Int, val commits: Int, val notBrought: List<String>, val at: At)

/** The one-use ticket a kept patch is fetched with (`GET /v1/view/<ticket>`); [sha256] is checked after. */
@Immutable
data class PatchTicket(val ticket: String, val name: String, val bytes: Long, val sha256: String) {
    /** The ticket is good once: never in a log. */
    override fun toString() = "PatchTicket(bytes=$bytes)"
}

/** What new sessions are told about isolated ones. */
enum class IsolatedNote(val wire: String) { Always("always"), MayOffer("may_offer"), NotTold("not_told"), Unknown("") }
