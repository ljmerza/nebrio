/**
 * The person's words on their way. Words are never
 * silently lost: a message lives in the outbox from the moment it is sent until the server has it, and comes back to its
 * session's box if it can't go. Owned by the device until the server confirms; then by the server.
 */
package nebrio.model.sending

import nebrio.model.common.Limits
import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId
import nebrio.model.sessions.Later

/**
 * Words that left the box and aren't yet known to be with the server. They outlive the app and a restart of the phone
 * (STORAGE.md §4.1), stand in their session's line in the order they were written (DESIGN.md §4.6), and keep their
 * requestId until something about them changes, so that a repeat is told from a second message. In the chat they stand
 * at the end, with what holds them.
 */
@Immutable
data class OutboxMessage(
    val server: ServerKey,
    val sessionId: SessionId,
    val messageId: MessageId,
    val requestId: RequestId,
    val text: String,
    /** Uploads already made for it (their ids), and server files named by place. */
    val uploads: List<UploadId>,
    val serverFiles: List<String>,
    val dictated: Boolean,
    val later: Later?,
    val writtenAt: LocalAt,
    /** Its place in the session's order. */
    val ordinal: Long,
    val state: State,
) {
    sealed interface State {
        /** No connection: waits; can be changed, copied or thrown away. */
        data object Waiting : State
        /**
         * It could go now, but was written so long ago that the person is asked first (DESIGN.md §4.6). Nothing of it has
         * left this device; those written after it in the same session wait behind it.
         */
        data object Overslept : State
        data object Sending : State
        /** Sent; the connection dropped before the answer. Resent with the same requestId when back. */
        data object NotKnown : State
        /**
         * The server took it and keeps it until it may be typed (`delivered: kept` or `later`). The device keeps its copy
         * until the message is in the chat, or comes back with `message_returned`; if it leaves the session's queue
         * without either (the server lost it), it returns to the box with a note. Never resent by itself.
         */
        data object KeptByServer : State
        /** The server keeps refusing: stays with the reason. */
        data class Refused(val refusal: Refusal) : State
        /** The session is gone: offer a new session with the same words in the same folder. */
        data class SessionGone(val folder: String?) : State
        /** The session moved (e.g. to the other agent): offer the new conversation. */
        data class Moved(val to: SessionId) : State
        /** Someone left words in the terminal: replace, go to the terminal, or leave. */
        data class TerminalHasWords(val words: String, val digest: String) : State
    }
}

/** Folder, agent and provider of the last session begun on one server. Most people begin the next one with the same three. */
@Immutable
data class LastStart(
    val folder: String?,
    val agent: AgentKind?,
    val providerId: ProviderId?,
    // Model and effort are never remembered: a new session opens at the server's standard ones (DESIGN.md §10.7).
    // Nor is the caution: it opens on the agent's usual one if safe, else on Ask.
)

/** Words sent often, kept on the device, at most [Limits.SAVED_PROMPTS]; reachable from the message box. */
@Immutable
data class SavedPrompt(val id: String, val title: String, val text: String, val order: Int)

/** Slash commands kept at hand and used recently, per server and agent. */
@Immutable
data class CommandMemory(val server: ServerKey, val agent: AgentKind, val kept: List<String>, val recent: List<String>)
