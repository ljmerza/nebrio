package nebrio.talk

import nebrio.model.sessions.AttachmentRef
import nebrio.platform.*
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AskId
import nebrio.model.common.ServerKey
import nebrio.model.common.AgentKind
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId

// What the rest of the app may ask of the sessions' minds, without knowing them.

/** Answering an ask from outside its chat: Home's card, a notification, the widget, the desktop. One way for all. */
interface AskReplies {
    /** What the person was shown, with its digest; sent only while it still stands. Follows through to the end. */
    suspend fun answer(server: ServerKey, shown: Ask, reply: AskReply, from: AnsweredVia): AnswerEnd
    /** Presses on their way, for whoever draws the same ask. */
    val onTheWay: StateFlow<Map<AskId, AnswerState>>
}

sealed interface AnswerEnd {
    data object Done : AnswerEnd
    data object SettledElsewhere : AnswerEnd
    data class NotKnown(val says: String) : AnswerEnd
    data class Refused(val says: String) : AnswerEnd
}

enum class AnswerState { OnItsWay, DidntGetThrough }

/**
 * Opens the sheet for a new session, with what is known already; what was shared to the app comes in here. [agent] and [provider]
 * choose them on the sheet when given; [kept] are files the computer has already. With neither words nor files, what was left unsent for that
 * folder stands there again. [into] puts a share in an open session's box instead (C-27): nothing is sent or uploaded before the
 * person sends.
 */
interface NewSessions {
    fun begin(server: ServerKey?, folder: String?, words: String?, files: List<LocalFileRef>, agent: AgentKind? = null, provider: ProviderId? = null, kept: List<AttachmentRef> = emptyList())
    fun into(server: ServerKey, session: SessionId, words: String?, files: List<LocalFileRef>)
}

/**
 * A session's pages that are opened from elsewhere too: Home's card menu leads to the tool servers, its
 * note of refused calls to those calls. [show] opens the page on that session's screen (reading it if connected); the
 * caller moves the app to the session itself.
 */
fun interface SessionPages {
    fun show(server: ServerKey, session: SessionId, page: SessionPage)
}

/** The pages a session's screen has besides the chat. */
enum class SessionPage {
    /** The permission rules in force, where each comes from and which wins (`session.rules`). */
    Rules,
    /** The session's tool servers as they are in it now, and connecting one again (`session.tool_servers`). */
    ToolServers,
    /** Commands left running in the background (`session.background_commands`). */
    Background,
    /** Calls refused while nobody looked (`refused.list`), let through or put away. */
    Refused,
}

/**
 * A file on this device the person picked or shared. [ref] is the platform's handle, read through [nebrio.platform.LocalFiles]; nothing in it chooses a server
 * or a session (CS-31).
 */
data class LocalFileRef(val ref: String, val name: String, val contentType: String, val kind: Kind) {
    /** Photos are made smaller before upload; screenshots and pasted pictures are left sharp. */
    enum class Kind { Photo, Screenshot, Pasted, File }
}

/**
 * A file named in a chat, opened in the app's one viewer (`nebrio.manage.Manage.view`): a file on the
 * computer (`files.open`) or an agent's plan (`files.view_private`, view only).
 */
fun interface FilePage {
    fun open(server: ServerKey, file: FileTarget, session: SessionId?)
}

/** What a name in a chat leads to. */
sealed interface FileTarget {
    /** A file on the computer, by its whole path. */
    data class OnComputer(val path: String) : FileTarget
    /** An agent's plan, by its file's name in the agent's plans folder. */
    data class Plan(val agent: AgentKind, val name: String) : FileTarget
    /** A file in a background session's scratch folder (`~/.claude/jobs/<id>/tmp/`), view only. */
    data class Scratch(val agent: AgentKind, val name: String) : FileTarget
}

/**
 * A session opened from elsewhere on one of its sheets: Home's card menu leads to its model, its effort, or
 * how freely it acts. [open] shows the sheet on that session's screen; the caller moves the app to the session itself.
 */
fun interface SessionSheets {
    fun open(server: ServerKey, session: SessionId, sheet: SessionSheet)
}

/**
 * The one way to open a session on one of its parts from elsewhere (Home's card menu, its notes): moves the
 * app to the session and opens [SessionOn] there (a sheet, or a page that is then read).
 */
fun interface SessionOpener {
    fun open(server: ServerKey, session: SessionId, on: SessionOn)
}

/** What of a session can be opened from elsewhere: its sheets and its pages. */
enum class SessionOn { Model, Effort, Freedom, Rules, ToolServers, Refused, Background, /** All that is asked in it and under it. */ Asks }

/** The sheets a session's screen can be opened on from elsewhere. */
enum class SessionSheet { Model, Effort, Freedom, Asks }

/** The parts of a session's screen, as a row of tabs names them (each has a short name). */
enum class SessionPart { Overview, Side, Permissions, Agents, ToolServers, Commands, Session }
