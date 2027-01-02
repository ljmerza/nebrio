/**
 * Isolated sessions that are easier to live with (`ts/isolated.ts`; PROTOCOL.md §11.13): presets and lists of
 * places, more time, pushing a session's work, old copies and packages.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText

/** A list of places the person can read and change. [setBy] null: as the program brought it. */
@Immutable
data class PlaceList(
    val listId: String, val name: String, val kind: Kind, val forFolder: String?, val places: List<Place>, val agentsMay: Boolean, val setBy: StartedBy?, val at: At?,
) {
    enum class Kind(val wire: String) { Own("own"), Packages("packages"), ProjectCode("project_code"), Unknown("") }
    @Immutable data class Place(val name: String, val how: How, val warns: List<Warns>)
    enum class How(val wire: String) { FetchOnly("fetch_only"), Open("open"), Unknown("") }
    enum class Warns(val wire: String) { AnybodyCanPut("anybody_can_put"), ManyNames("many_names"), SharedAddress("shared_address"), Unknown("") }
}

/** A start's choices without write folders. [network]: the wire's word, as in a start. */
@Immutable
data class PresetWhat(
    val network: String, val readFolders: List<String>, val onCopy: Boolean = false, val less: SealedLess? = null, val minutes: Int? = null,
    val finish: SealedFinish? = null, val browser: Boolean? = null, val image: SealedImage? = null,
)

/** [broken]: it can't be used as it is, and why. */
@Immutable
data class IsolatedPreset(
    val presetId: String, val name: String, val forFolder: String?, val what: PresetWhat, val agentsMay: Boolean, val setBy: StartedBy, val at: At, val broken: String?,
)

/** [oldCopiesAfterDays] null: no copy is thrown away by itself. */
@Immutable
data class IsolatedChoices(val revision: String, val presets: List<IsolatedPreset>, val lists: List<PlaceList>, val agentsMostMinutes: Int, val oldCopiesAfterDays: Int?)

sealed interface ChoicesChange {
    data class PutPreset(val presetId: String, val name: String, val forFolder: String?, val what: PresetWhat, val agentsMay: Boolean) : ChoicesChange
    data class RemovePreset(val presetId: String) : ChoicesChange
    data class PutList(val listId: String, val name: String, val forFolder: String?, val places: List<String>, val agentsMay: Boolean) : ChoicesChange
    data class RemoveList(val listId: String) : ChoicesChange
    data class AgentsMostMinutes(val minutes: Int) : ChoicesChange
    /** [days] null: never by itself. */
    data class OldCopies(val days: Int?) : ChoicesChange
}

@Immutable
data class MoreTime(val endsAt: At, val moreMinutes: Int)

/** Where the project's code is kept, as the real folder says. */
sealed interface PushPlace {
    data class Can(val host: String, val path: String, val over: Over, val base: String, val changedSince: Boolean, val mark: String, val pull: Pull) : PushPlace {
        enum class Over(val wire: String) { Https("https"), Ssh("ssh"), Unknown("") }
    }
    data class Cannot(val why: Why, val says: String) : PushPlace {
        enum class Why(val wire: String) { AddressNotAllowed("address_not_allowed"), CannotTell("cannot_tell"), NoGit("no_git"), NoPlace("no_place"), Unknown("") }
    }
    /** Shown as "can't be pushed from this app". */
    data class Unrecognised(val kind: String) : PushPlace

    sealed interface Pull {
        data class Can(val with: String) : Pull
        data class Cannot(val why: Why, val says: String) : Pull {
            enum class Why(val wire: String) { HostNotKnown("host_not_known"), NoTool("no_tool"), NotSignedIn("not_signed_in"), Unknown("") }
        }
        data class Unrecognised(val kind: String) : Pull
    }
}

/** A draft made from the session's words, shown as such. Nothing of it leaves unless the person sends it. */
@Immutable
data class PushProposal(
    val sessionId: SessionId, val digest: String, val place: PushPlace, val branch: String, val title: String, val text: String, val author: String?,
    val messages: List<Message>, val files: Int, val marked: List<String>, val closed: List<String>,
) {
    @Immutable data class Message(val id: String, val message: ShortText)
}

enum class PushCommits(val wire: String) { AsTheyAre("as_they_are"), One("one") }

@Immutable
data class PullRequest(val number: Int, val url: String)

/** The branch is there; [pull] and [pullFailed] say apart whether the pull request is. */
@Immutable
data class Pushed(val at: At, val host: String, val path: String, val branch: String, val commit: String, val pull: PullRequest?, val pullFailed: PullFailed?) {
    @Immutable data class PullFailed(val why: Why, val says: String)
    enum class Why(val wire: String) { NoAnswer("no_answer"), Refused("refused"), Other("other"), Unknown("") }
}

/** Whether a copy's work is back in the project. */
sealed interface CopyWork {
    data object Running : CopyWork
    data object NothingChanged : CopyWork
    data class Back(val how: How) : CopyWork { enum class How(val wire: String) { Committed("committed"), InFiles("in_files"), Unknown("") } }
    data class NotBack(val files: Int, val commits: Int, val pushed: Boolean) : CopyWork
    data class CannotTell(val says: String) : CopyWork
    data class Unrecognised(val kind: String) : CopyWork
}

@Immutable
data class KeptCopy(val sessionId: SessionId, val name: ShortText, val real: String, val bytes: Long, val endedAt: At?, val work: CopyWork) {
    /** May go together with others, with one yes. Everything else, and what only a newer server knows, only by itself. */
    val mayGoTogether: Boolean get() = work == CopyWork.NothingChanged || (work is CopyWork.Back && work.how != CopyWork.Back.How.Unknown)
}

@Immutable
data class KeptRoom(val readAt: At, val revision: String, val copies: List<KeptCopy>, val copiesTotal: Int, val copiesBytes: Long, val packages: Packages) {
    @Immutable data class Packages(val count: Int, val bytes: Long, val mostBytes: Long)
}

sealed interface KeptDiscard {
    data class Copies(val sessionIds: List<SessionId>) : KeptDiscard
    data object Packages : KeptDiscard
}
@Immutable
data class KeptDiscarded(val freedBytes: Long, val left: Int)
