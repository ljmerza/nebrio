/**
 * A conversation as the app holds it (`ts/chat.ts`). The agent owns the
 * conversation; the server derives entries; the app caches what it has fetched (STORAGE.md §4.1) so a chat can be read
 * offline, marked as not live.
 */
package nebrio.model.chat

import androidx.compose.runtime.Immutable
import nebrio.model.common.AskSettlement
import nebrio.model.common.At
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.Money
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.sessions.AttachmentRef

@Immutable
data class ConversationRef(val sessionId: SessionId, val helperId: HelperId?)

@Immutable
data class Output(val text: String, val cutAtStart: Boolean, val totalChars: Long?)

@Immutable
data class FileChange(val path: String, val cut: Boolean, val hunks: List<Hunk>, val added: Int, val removed: Int) {
    @Immutable data class Hunk(val header: String, val lines: List<String>)
}

enum class WorkKind(val wire: String) { Edit("edit"), Fetch("fetch"), Helper("helper"), Read("read"), Run("run"), Search("search"), Todo("todo"), ToolServer("tool_server"), Write("write"), Other("other"), Unknown("") }

enum class StepState(val wire: String) { Failed("failed"), Running("running"), Stopped("stopped"), Succeeded("succeeded"), Unknown("unknown") }

/** One entry. [order] is the same every time; entries are sorted by it and merged by [id]. */
sealed interface ChatEntry {
    val id: EntryId
    val order: Long
    val at: At?

    data class AskRecord(override val id: EntryId, override val order: Long, override val at: At?, val askId: String, val askKind: String, val short: ShortText, val settled: AskSettlement?, val stillOpen: Boolean) : ChatEntry
    /** [spec] is the agent's JSON as text; if it can't be drawn, [fallback] is shown as a plain line. */
    data class Chart(override val id: EntryId, override val order: Long, override val at: At?, val spec: String, val fallback: String) : ChatEntry
    data class Command(override val id: EntryId, override val order: Long, override val at: At?, val name: String, val args: String?, val output: Output?) : ChatEntry
    /** Something that happened to the conversation; never shown as the agent speaking. [by] null = nobody recorded who. */
    data class Event(override val id: EntryId, override val order: Long, override val at: At?, val what: String, val by: String?, val says: String?) : ChatEntry
    data class Helper(override val id: EntryId, override val order: Long, override val at: At?, val helperId: HelperId, val purpose: ShortText, val state: String, /** null: the agent's files don't say. */ val startedAt: At?, val endedAt: At?, val report: ShortText?, /** Its work was done by an isolated session: a tap opens that one. */ val turnedInto: nebrio.model.sealed.TurnedInto? = null,
        /** What kind of sub-agent, in the agent's own word; null: it named none. */ val helperType: String? = null, /** In all, once it is over and the agent said so. */ val tokens: Long? = null, val toolUses: Long? = null) : ChatEntry
    data class Person(override val id: EntryId, override val order: Long, override val at: At?, val text: String, val attachments: List<AttachmentRef>, val messageId: MessageId?, val from: String, val dictated: Boolean?) : ChatEntry
    data class Reply(override val id: EntryId, override val order: Long, override val at: At?, val markdown: String, val writing: Boolean) : ChatEntry
    data class Shell(override val id: EntryId, override val order: Long, override val at: At?, val line: String, val output: Output?) : ChatEntry
    data class Thinking(override val id: EntryId, override val order: Long, override val at: At?, val seconds: Int?) : ChatEntry
    data class Tool(
        override val id: EntryId, override val order: Long, override val at: At?,
        val change: FileChange?, val exitCode: Int?, val failure: ShortText?, val helperId: HelperId?, val output: Output?,
        /** The file it was about; null: none. */
        val path: String?,
        val readBytes: Long?, val readLines: Long?, val seconds: Int?, val state: StepState, val summary: ShortText, val tool: String, val work: WorkKind,
    ) : ChatEntry {
        /** Never folded away: a failure, a change to a file. */
        val neverFolded: Boolean get() = state == StepState.Failed || change != null
    }
    data class TurnOver(override val id: EntryId, override val order: Long, override val at: At?, val seconds: Int?, val cost: Money?, /** The agent named the sum; false: reckoned from its tokens, an estimate. null: no sum. */ val costSaidByAgent: Boolean?) : ChatEntry
    data class Workflow(override val id: EntryId, override val order: Long, override val at: At?, val runId: String, val name: String, val stage: String, val running: Int, val done: Int, val failed: Int) : ChatEntry
    /** From a newer server; the chat goes on without it. */
    data class Unrecognised(override val id: EntryId, override val order: Long, override val at: At?, val kind: String) : ChatEntry
}

/** Where the app's copy of a followed conversation stands (PROTOCOL.md §3.4). */
@Immutable
data class ChatCursor(val epoch: String, val revision: Long, val lastOrder: Long)

/** The app's copy of one conversation. */
@Immutable
data class ChatCopy(
    val server: ServerKey,
    val ref: ConversationRef,
    /** Ascending by order. */
    val entries: List<ChatEntry>,
    val reachedStart: Boolean,
    val cursor: ChatCursor?,
    /** Being followed now. False: shown as "not live". */
    val live: Boolean,
    val state: State,
) {
    enum class State { Fetching, CouldNotFetch, Ready }
    /** Says whether an empty chat is still being fetched, couldn't be, or really is empty. */
    val reallyEmpty: Boolean get() = state == State.Ready && entries.isEmpty() && reachedStart
}

/** A run of tool entries folded into one line by the app ("read 12 files, ran 3 commands"); never includes [ChatEntry.Tool.neverFolded] or charts. */
@Immutable
data class Fold(val first: EntryId, val last: EntryId, val counts: Map<WorkKind, Int>, val seconds: Long?)
