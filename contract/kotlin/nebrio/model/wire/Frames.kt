/**
 * The frames of protocol version 1 as the app decodes and encodes them (PROTOCOL.md §3, §4, §6, §8; `ts/frames.ts`).
 * Each class's [type] constant is the frame's `type`. Field names equal the JSON names. Decoding follows PROTOCOL.md
 * §1.6: unknown fields ignored, unknown event types ignored (still counted for `seq`), unknown words → `Unknown`,
 * unknown variants → `Unrecognised`.
 */
package nebrio.model.wire

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.Allowance
import nebrio.model.accounts.AgentOnServer
import nebrio.model.accounts.AgentUpdateState
import nebrio.model.accounts.ActivityReport
import nebrio.model.accounts.Caution
import nebrio.model.accounts.CodeOutcome
import nebrio.model.accounts.Credit
import nebrio.model.accounts.HealthReport
import nebrio.model.accounts.KeptCurrent
import nebrio.model.accounts.KeyCheck
import nebrio.model.accounts.KeyInput
import nebrio.model.accounts.ModelsToPick
import nebrio.model.accounts.ModelRef
import nebrio.model.accounts.Provider
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderPicks
import nebrio.model.accounts.SessionUse
import nebrio.model.accounts.SignIn
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.AskReply
import nebrio.model.asks.MenuPress
import nebrio.model.chat.ChatCursor
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.AskSettlement
import nebrio.model.common.At
import nebrio.model.common.AttemptId
import nebrio.model.common.EntryId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.common.SessionMove
import nebrio.model.common.ShortText
import nebrio.model.common.ShowingId
import nebrio.model.connection.AppOffer
import nebrio.model.connection.DeviceListing
import nebrio.model.connection.ServerFacts
import nebrio.model.connection.ServerLogState
import nebrio.model.connection.ServerNotice
import nebrio.model.connection.ServerSettings
import nebrio.model.connection.ServerUpdate
import nebrio.model.files.FileView
import nebrio.model.files.FolderListing
import nebrio.model.files.FolderToStartIn
import nebrio.model.sessions.AttachmentRef
import nebrio.model.sessions.BackgroundCommand
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.CommandOffer
import nebrio.model.sessions.HistoryItem
import nebrio.model.sessions.Later
import nebrio.model.sessions.Lookup
import nebrio.model.sessions.RefusedCall
import nebrio.model.sessions.RuleInForce
import nebrio.model.sessions.RulesNotRead
import nebrio.model.sessions.SearchHit
import nebrio.model.sessions.SessionActivity
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.SessionToolServer
import nebrio.model.setup.SetupChange
import nebrio.model.setup.SetupView

// =====================================================================================================================
// Server → app events on /v1/live.

sealed interface ServerEvent {
    val seq: Long

    data class Snapshot(
        override val seq: Long, val serverTime: At, val bootId: String, val deviceId: String, val server: ServerFacts,
        val settings: ServerSettings, val devices: List<DeviceListing>, val appOffer: AppOffer?, val serverUpdate: ServerUpdate?,
        val serverLog: ServerLogState?, val sessions: List<SessionSummary>, val activity: Map<SessionId, SessionActivity>,
        val agents: List<AgentOnServer>, val providers: List<Provider>?, val signIn: SignIn?,
        /** null: not said. */
        val schedules: List<nebrio.model.schedules.Schedule>? = null,
        /** null: not said. */
        val sealedStatus: nebrio.model.sealed.SealedStatus? = null,
        /** null: no sign-in under way. */
        val toolServerSignIn: nebrio.model.setup.ToolServerSignIn? = null,
        /** null: not said. */
        val sealedLine: nebrio.model.sealed.SealedLineState? = null,
        val accounts: List<nebrio.model.accounts.AccountsOfAgent>? = null,
        /** null: a server without `runs_on`, or without Claude Code. */
        val runsOn: nebrio.model.accounts.RunsOn? = null,
        val speech: nebrio.model.speech.SpeechStatus? = null,
        /** null: a server without `isolated_choices`. */
        val isolatedChoices: nebrio.model.sealed.IsolatedChoices? = null,
        /** null: not said. */
        val isolatedAnswers: List<nebrio.model.sealed.OwnAnswers>? = null,
        /** Programs only kept current; empty: none is installed; null: a server without the feature. */
        val companions: List<nebrio.model.accounts.CompanionStatus>? = null,
        /** Sessions that are there and couldn't be read: each keeps the row it had, marked old (PROTOCOL.md §1.6), and is never taken for gone. */
        val sessionsUnread: List<SessionId> = emptyList(),
    ) : ServerEvent
    data class ServerChanged(override val seq: Long, val server: ServerFacts, /** Each is shown once. */ val notices: List<ServerNotice> = emptyList()) : ServerEvent
    data class SettingsChanged(override val seq: Long, val settings: ServerSettings, val changedBy: String?) : ServerEvent
    data class DevicesChanged(override val seq: Long, val devices: List<DeviceListing>, val paired: DeviceListing?) : ServerEvent
    data class AppOfferChanged(override val seq: Long, val appOffer: AppOffer?) : ServerEvent
    data class ServerUpdateChanged(override val seq: Long, val serverUpdate: ServerUpdate) : ServerEvent
    data class ServerLogChanged(override val seq: Long, val serverLog: ServerLogState) : ServerEvent
    data class SessionChanged(override val seq: Long, val session: SessionSummary) : ServerEvent
    data class SessionGone(override val seq: Long, val sessionId: SessionId, val why: String, val moved: SessionMove?) : ServerEvent
    data class SessionActivityEvent(override val seq: Long, val sessionId: SessionId, val activity: SessionActivity) : ServerEvent
    data class AskSettled(override val seq: Long, val sessionId: SessionId, val askId: AskId, val settled: AskSettlement) : ServerEvent
    data class MessageReturned(override val seq: Long, val sessionId: SessionId, val messageId: MessageId, val text: String, val attachments: List<AttachmentRef>, val why: String, val says: String) : ServerEvent
    data class AgentChanged(override val seq: Long, val agent: AgentOnServer) : ServerEvent
    data class ProvidersChanged(override val seq: Long, val providers: List<Provider>) : ServerEvent
    data class SignInChanged(override val seq: Long, val signIn: SignIn?) : ServerEvent
    data class SideAnswer(override val seq: Long, val sessionId: SessionId, val questionId: String, val state: String, val text: String?, val maybeCut: Boolean) : ServerEvent
    data class ChatUpdate(override val seq: Long, val conversation: ConversationRef, val epoch: String, val revision: Long, val upserts: List<ChatEntry>, val removed: List<EntryId>, val appends: List<Append>) : ServerEvent {
        @Immutable data class Append(val id: EntryId, val from: Int, val text: String)
    }
    data class SetupFilesChanged(override val seq: Long, val agent: AgentKind, val files: List<nebrio.model.setup.SetupFile>) : ServerEvent
    /** A type only a newer server knows: ignored. */
    data class Unrecognised(override val seq: Long, val type: String) : ServerEvent
}

/** `{type:"answer"}`: exactly one of [ok] and [refused]. */
@Immutable
data class AnswerFrame<T>(val requestId: RequestId, val to: String, val seq: Long, val repeat: Boolean, val ok: T?, val refused: Refusal?)

/** App frames that aren't requests. */
@Immutable data class HelloFrame(val protocol: Int = PROTOCOL_VERSION, val version: String, val versionCode: Long, val platform: String)
@Immutable data class TickFrame(val at: Long)

// =====================================================================================================================
// Requests (app → server). [requestId] is made when the person acts and reused verbatim on a repeat. [confirmed] holds
// confirmation ids the person agreed to for this very request. [T] is the type of `ok` in the answer.

sealed interface Request<T> {
    val requestId: RequestId
    val confirmed: List<String>
    val type: String
}

/** Short names used only to keep the declarations below on one line each. */
typealias ReqId = RequestId
typealias Confirms = List<String>
typealias DoneResult = nebrio.model.common.Done

data class ForgetMe(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "server.forget_me" }
data class ChangeSetting(override val requestId: ReqId, val setting: String, val on: Boolean, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "settings.change" }
data class SwitchServerLog(override val requestId: ReqId, val on: Boolean, override val confirmed: Confirms = emptyList()) : Request<ServerLogState> { override val type = "server_log.switch" }

data class LookUpSession(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<Lookup> { override val type = "session.lookup" }
data class HistoryPage(override val requestId: ReqId, val days: Int, val beforeDay: String?, override val confirmed: Confirms = emptyList()) : Request<HistoryPage.Result> {
    override val type = "history.page"
    @Immutable data class Result(val days: List<Day>, val reachedStart: Boolean)
    /** [day] is a server-calendar day, `YYYY-MM-DD`. */
    @Immutable data class Day(val day: String, val items: List<HistoryItem>, /** How many more ended that day than came; a search finds them. */ val more: Int? = null)
}
data class SearchHistory(override val requestId: ReqId, val query: String, override val confirmed: Confirms = emptyList()) : Request<SearchHistory.Result> {
    override val type = "search.history"
    @Immutable data class Result(val hits: List<SearchHit>, val incomplete: Boolean)
}

data class StartSession(
    override val requestId: ReqId, val folder: String, val agent: AgentKind, val caution: Caution, val providerId: ProviderId?, val model: String?,
    val effort: String?, val firstMessage: FirstMessage?, val trust: Trust?, val sealed: Sealed?, override val confirmed: Confirms = emptyList(),
    /** The entry it runs on; only to servers with `runs_on`, and never beside [providerId]. */
    val runsOn: String? = null,
) : Request<SessionIdResult> {
    override val type = "session.start"
    @Immutable data class FirstMessage(val messageId: MessageId, val text: String, val attachments: List<AttachmentRef>, val dictated: Boolean?)
    @Immutable data class Trust(val questionId: String, val digest: String)
    /** [writeFolders]: each needs its own `sealed_write_folder` yes. */
    @Immutable data class Sealed(val network: String, val readFolders: List<String>, val writeFolders: List<String> = emptyList(), /** On a copy of the repository; never with [writeFolders]. */ val onCopy: Boolean = false, /** With [network] `less`, and only then; to servers with `sealed_less`. */ val less: nebrio.model.sealed.SealedLess? = null, /** To servers with `isolated_choices`. */ val more: nebrio.model.sealed.SealedStartMore? = null)
}
/** [waits]: it hasn't begun; it stands in the line and will have this id. */
@Immutable data class SessionIdResult(val sessionId: SessionId, val waits: nebrio.model.sealed.StartWaits? = null)

data class SendMessage(
    override val requestId: ReqId, val sessionId: SessionId, val messageId: MessageId, val text: String, val attachments: List<AttachmentRef>,
    val dictated: Boolean?, val later: Later?, val replaceTerminalWordsDigest: String?, val allowCopy: Boolean?, override val confirmed: Confirms = emptyList(),
    /** Where it was written (`app`, `notification`, `widget`, `desktop`); null: not said. */
    val via: String? = null,
    /** From a notification's Reply: the `lastReadableAt` it showed; if the agent said more since, `moved_on`. */
    val ifStillLastReadableAt: At? = null,
) : Request<SendMessage.Result> {
    override val type = "message.send"
    @Immutable data class Result(val delivered: String, val sessionId: SessionId, val copy: SessionId?, val missing: List<String>)
}
data class HoldQueued(override val requestId: ReqId, val sessionId: SessionId, val messageId: MessageId, val takeOver: Boolean?, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "queue.hold" }
data class ChangeQueued(override val requestId: ReqId, val sessionId: SessionId, val messageId: MessageId, val text: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "queue.change" }
data class RemoveQueued(override val requestId: ReqId, val sessionId: SessionId, val messageId: MessageId, override val confirmed: Confirms = emptyList()) : Request<RemoveQueued.Result> {
    override val type = "queue.remove"
    @Immutable data class Result(val text: String, val attachments: List<AttachmentRef>)
}
data class ReleaseQueued(override val requestId: ReqId, val sessionId: SessionId, val messageId: MessageId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "queue.release" }

data class AnswerAsk(override val requestId: ReqId, val sessionId: SessionId, val askId: AskId, val digest: String, val reply: AskReply, val via: AnsweredVia, override val confirmed: Confirms = emptyList()) : Request<AnswerAsk.Result> {
    override val type = "ask.answer"
    @Immutable data class Result(val settled: AskSettlement)
}
data class AllowMany(override val requestId: ReqId, val items: List<Item>, override val confirmed: Confirms = emptyList()) : Request<AllowMany.Result> {
    override val type = "ask.allow_many"
    @Immutable data class Item(val sessionId: SessionId, val askId: AskId, val digest: String)
    @Immutable data class Result(val results: List<Each>)
    @Immutable data class Each(val askId: AskId, val result: String, val settled: AskSettlement?)
}
data class ChooseInMenu(override val requestId: ReqId, val sessionId: SessionId, val showingId: ShowingId, val press: MenuPress, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "menu.choose" }

data class StopTurn(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "session.stop" }
data class EndJob(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "session.end" }
data class RestartInPlace(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList(), /** Go on with this account (`accounts`). */ val accountId: String? = null, /** After `needs_trust`. */ val trust: StartSession.Trust? = null, /** Go on with this entry (`runs_on`), never beside [accountId]. */ val runsOn: String? = null) : Request<DoneResult> { override val type = "session.restart" }
data class ClearSession(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<SessionIdResult> { override val type = "session.clear" }
data class RenameSession(override val requestId: ReqId, val sessionId: SessionId, val name: String, override val confirmed: Confirms = emptyList()) : Request<RenameSession.Result> {
    override val type = "session.rename"
    @Immutable data class Result(val taken: Taken)
    /** [Later]: kept as a pending name until the agent can take it (only the newest is kept). */
    enum class Taken(val wire: String) { Later("later"), Now("now"), Unknown("") }
}
data class GoBackPreview(override val requestId: ReqId, val sessionId: SessionId, val entryId: EntryId, override val confirmed: Confirms = emptyList()) : Request<GoBackPreview.Result> {
    override val type = "session.go_back.preview"
    @Immutable data class Result(val willStop: List<String>, val filesKeepChanges: Boolean)
}
data class GoBack(override val requestId: ReqId, val sessionId: SessionId, val entryId: EntryId, override val confirmed: Confirms = emptyList()) : Request<GoBack.Result> {
    override val type = "session.go_back"
    @Immutable data class Result(val sessionId: SessionId, val text: String, val attachments: List<AttachmentRef>, val bothRemain: Boolean)
}
data class TakeOff(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<TakeOff.Result> {
    override val type = "session.take_off"
    @Immutable data class Result(val stillRunsInTerminal: Boolean)
}
data class PickUp(override val requestId: ReqId, val sessionId: SessionId, val caution: Caution?, override val confirmed: Confirms = emptyList(), /** Go on with this account (`accounts`). */ val accountId: String? = null, /** After `needs_trust`. */ val trust: StartSession.Trust? = null, /** From now on without the internet, for good; only to servers with `isolated_internet`. */ val noInternet: Boolean = false, /** Go on with this entry (`runs_on`), never beside [accountId]. */ val runsOn: String? = null) : Request<SessionIdResult> { override val type = "session.pick_up" }
/** [model]/[effort]: absent = unchanged; [ResetToDefault] = the agent's default. */
data class SetModel(override val requestId: ReqId, val sessionId: SessionId, val model: Choice?, val effort: Choice?, override val confirmed: Confirms = emptyList()) : Request<ChangeTaken> {
    override val type = "session.set_model"
    sealed interface Choice
    data class To(val value: String) : Choice
    data object ResetToDefault : Choice
}
data class SetCaution(override val requestId: ReqId, val sessionId: SessionId, val caution: Caution, override val confirmed: Confirms = emptyList()) : Request<ChangeTaken> { override val type = "session.set_caution" }
/** What the change does to the turn that runs now: it follows (or none runs), or ends as it began and the next one has it. */
@Immutable data class ChangeTaken(val turnUnderway: TurnUnderway) {
    enum class TurnUnderway(val wire: String) { Follows("follows"), KeepsOld("keeps_old"), Unknown("") }
}
/** On with the other agent. What it gets to read is said in the server's question (`hand_over`), before anything goes. */
data class MoveAgent(override val requestId: ReqId, val sessionId: SessionId, val tell: Tell, val model: String?, val caution: Caution?, override val confirmed: Confirms = emptyList(), /** To Claude Code: the entry it runs on (`runs_on`). */ val runsOn: String? = null) : Request<SessionIdResult> {
    override val type = "session.move_agent"
    /** How much of the conversation the other agent may read. */
    @Immutable sealed interface Tell {
        data object All : Tell
        /** What was said from this message of the person's on. */
        data class From(val entryId: EntryId) : Tell
        data object Nothing : Tell
    }
}
data class MoveProvider(override val requestId: ReqId, val sessionId: SessionId, val providerId: ProviderId, override val confirmed: Confirms = emptyList()) : Request<MoveProvider.Result> {
    override val type = "session.move_provider"
    @Immutable data class Result(val sessionId: SessionId, val copied: Boolean)
}
data class GoOnChange(override val requestId: ReqId, val sessionId: SessionId, val action: String, override val confirmed: Confirms = emptyList()) : Request<WhatNext> { override val type = "session.go_on" }
data class AskSideQuestion(override val requestId: ReqId, val sessionId: SessionId, val questionId: String, val text: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "session.side_question" }
data class ListRefused(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<ListRefused.Result> {
    override val type = "refused.list"
    @Immutable data class Result(val calls: List<RefusedCall>)
}
data class DismissRefused(override val requestId: ReqId, val sessionId: SessionId, val callId: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "refused.dismiss" }
data class LetThrough(override val requestId: ReqId, val sessionId: SessionId, val callId: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "refused.let_through" }
data class RulesInForce(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<RulesInForce.Result> {
    override val type = "session.rules"
    @Immutable data class Result(val rules: List<RuleInForce>, val managedOnly: Boolean, val looksAllowedIn: List<String>, val notRead: List<RulesNotRead> = emptyList())
}
data class SessionToolServers(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<SessionToolServers.Result> {
    override val type = "session.tool_servers"
    @Immutable data class Result(val servers: List<SessionToolServer>)
}
data class ReconnectToolServer(override val requestId: ReqId, val sessionId: SessionId, val name: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "session.tool_server.reconnect" }
data class SessionUseRequest(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<SessionUse> { override val type = "session.use" }
data class BackgroundCommands(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request<BackgroundCommands.Result> {
    override val type = "session.background_commands"
    @Immutable data class Result(val commands: List<BackgroundCommand>)
}
data class RestartBehindJobs(override val requestId: ReqId, val agent: AgentKind, override val confirmed: Confirms = emptyList()) : Request<RestartBehindJobs.Result> {
    override val type = "jobs.restart_behind"
    @Immutable data class Result(val restarted: Int)
}
data class PutBack(override val requestId: ReqId, val sessionId: SessionId, val fileId: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "sealed.put_back" }
data class ListCommands(override val requestId: ReqId, val agent: AgentKind, val sessionId: SessionId?, val folder: String?, override val confirmed: Confirms = emptyList()) : Request<ListCommands.Result> {
    override val type = "commands.list"
    @Immutable data class Result(val supported: Boolean, val commands: List<CommandOffer>)
}

data class FollowChat(override val requestId: ReqId, val conversation: ConversationRef, val cursor: ChatCursor?, override val confirmed: Confirms = emptyList()) : Request<FollowChat.Result> {
    override val type = "chat.follow"
    @Immutable data class Result(val epoch: String, val revision: Long, val reset: Boolean, val entries: List<ChatEntry>, val removed: List<EntryId>, val reachedStart: Boolean)
}
data class UnfollowChat(override val requestId: ReqId, val conversation: ConversationRef, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "chat.unfollow" }
data class ChatPage(override val requestId: ReqId, val conversation: ConversationRef, val before: Long, val limit: Int, override val confirmed: Confirms = emptyList()) : Request<ChatPage.Result> {
    override val type = "chat.page"
    @Immutable data class Result(val entries: List<ChatEntry>, val reachedStart: Boolean)
}

data class ListFolder(override val requestId: ReqId, val path: String?, val root: String?, val sessionId: SessionId?, val hidden: Boolean, val foldersOnly: Boolean, override val confirmed: Confirms = emptyList()) : Request<FolderListing> { override val type = "files.list" }
data class OpenFile(override val requestId: ReqId, val path: String, val sessionId: SessionId?, override val confirmed: Confirms = emptyList()) : Request<FileView> { override val type = "files.open" }
data class ViewPrivate(override val requestId: ReqId, val kind: String, val agent: AgentKind, val name: String, val sessionId: SessionId?, override val confirmed: Confirms = emptyList()) : Request<ViewPrivate.Result> {
    override val type = "files.view_private"
    @Immutable data class Result(val view: FileView, val ticket: String?)
}
data class SuggestFolders(override val requestId: ReqId, val query: String?, val near: String?, val hidden: Boolean?, override val confirmed: Confirms = emptyList()) : Request<SuggestFolders.Result> {
    override val type = "folders.suggest"
    @Immutable data class Result(val recent: List<FolderToStartIn>, val projects: List<FolderToStartIn>, val elsewhere: List<FolderToStartIn>, val computerAsking: String?)
}
/** Asks for a yes for the folder [path] lies in; the server says which one that is, in the question it sends back. */
data class AllowFolder(override val requestId: ReqId, val path: String, val sessionId: SessionId?, override val confirmed: Confirms = emptyList()) : Request<AllowFolder.Result> {
    override val type = "folders.allow"
    /** [already]: it was open before, and nothing was asked. */
    @Immutable data class Result(val folder: String, val already: Boolean)
}
data class TakeBackFolder(override val requestId: ReqId, val folder: String, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "folders.take_back" }
data class CreateProject(override val requestId: ReqId, val name: String, override val confirmed: Confirms = emptyList()) : Request<CreateProject.Result> {
    override val type = "folders.create_project"
    @Immutable data class Result(val path: String)
}
data class OpenWeb(override val requestId: ReqId, val target: Target, override val confirmed: Confirms = emptyList()) : Request<OpenWeb.Result> {
    override val type = "web.open"
    sealed interface Target {
        data class Folder(val path: String) : Target
        /** A development server on the computer; Nebrio's own ports are refused. */
        data class Site(val port: Int) : Target
    }
    @Immutable data class Result(val url: String, val expiresAt: At)
}

data class StartSignIn(override val requestId: ReqId, val kind: Kind, override val confirmed: Confirms = emptyList()) : Request<SignIn> {
    override val type = "signin.start"
    enum class Kind(val wire: String) { ApiBilling("api_billing"), Plan("plan") }
}
/** The code is held only until this is sent. */
data class SendSignInCode(override val requestId: ReqId, val attemptId: AttemptId, val code: CharArray, override val confirmed: Confirms = emptyList()) : Request<CodeOutcome> { override val type = "signin.code" }
data class CancelSignIn(override val requestId: ReqId, val attemptId: AttemptId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "signin.cancel" }
data class SignInOnComputer(override val requestId: ReqId, val attemptId: AttemptId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "signin.on_computer" }
data class SignOut(override val requestId: ReqId, val agent: AgentKind, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "agent.sign_out" }
data class CheckAccount(override val requestId: ReqId, val agent: AgentKind, override val confirmed: Confirms = emptyList()) : Request<AgentOnServer> { override val type = "account.check" }
data class RefreshAllowance(override val requestId: ReqId, val agent: AgentKind, override val confirmed: Confirms = emptyList()) : Request<Allowance> { override val type = "allowance.refresh" }
data class CheckProvider(override val requestId: ReqId, val kind: ProviderKind, val key: KeyInput, val providerId: ProviderId?, val address: String?, override val confirmed: Confirms = emptyList()) : Request<KeyCheck> { override val type = "provider.check" }
data class SaveProvider(override val requestId: ReqId, val providerId: ProviderId?, val basedOn: String?, val kind: ProviderKind, val name: String, val address: String?, val key: KeyInput, val models: ProviderPicks, override val confirmed: Confirms = emptyList(), /** Of the server's services, the one it was filled in from (`runs_on`). */ val serviceId: String? = null) : Request<SaveProvider.Result> {
    override val type = "provider.save"
    @Immutable data class Result(val provider: Provider, val check: KeyCheck)
}
data class RemoveProvider(override val requestId: ReqId, val providerId: ProviderId, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "provider.remove" }
data class ReadCredit(override val requestId: ReqId, val providerId: ProviderId, override val confirmed: Confirms = emptyList()) : Request<Credit> { override val type = "provider.credit" }
data class ListModels(override val requestId: ReqId, val agent: AgentKind, val providerId: ProviderId?, val query: String?, override val confirmed: Confirms = emptyList()) : Request<ModelsToPick> { override val type = "models.list" }
data class Report(override val requestId: ReqId, val period: String, override val confirmed: Confirms = emptyList()) : Request<ActivityReport> { override val type = "activity.report" }

data class ReadSetup(override val requestId: ReqId, val agent: AgentKind, val folder: String?, override val confirmed: Confirms = emptyList()) : Request<SetupView> { override val type = "setup.read" }
data class ReadSetupText(override val requestId: ReqId, val agent: AgentKind, val level: String, val folder: String?, override val confirmed: Confirms = emptyList()) : Request<ReadSetupText.Result> {
    override val type = "setup.text"
    @Immutable data class Result(val level: String, val path: String, val revision: String, val text: String)
}
data class ChangeSetup(override val requestId: ReqId, val agent: AgentKind, val level: String, val folder: String?, val basedOn: String, val change: SetupChange, override val confirmed: Confirms = emptyList()) : Request<SetupChanged> { override val type = "setup.change" }
data class UndoSetup(override val requestId: ReqId, val agent: AgentKind, val folder: String?, val basedOn: String, override val confirmed: Confirms = emptyList()) : Request<SetupChanged> { override val type = "setup.undo" }
@Immutable data class SetupChanged(val revision: String, val counts: String, val undoPossible: Boolean)
data class FindPlugins(override val requestId: ReqId, val agent: AgentKind, val query: String, override val confirmed: Confirms = emptyList()) : Request<FindPlugins.Result> {
    override val type = "setup.find_plugins"
    @Immutable data class Result(val plugins: List<Found>)
    @Immutable data class Found(val id: String, val name: String, val marketplace: String, val description: String?)
}
data class CheckAgentUpdate(override val requestId: ReqId, val agent: KeptCurrent, override val confirmed: Confirms = emptyList()) : Request<AgentUpdateState> { override val type = "agent.update.check" }
data class StartAgentUpdate(override val requestId: ReqId, val agent: KeptCurrent, override val confirmed: Confirms = emptyList()) : Request<DoneResult> { override val type = "agent.update.start" }
data class AgentUpdateOutput(override val requestId: ReqId, val agent: KeptCurrent, override val confirmed: Confirms = emptyList()) : Request<AgentUpdateOutput.Result> {
    override val type = "agent.update.output"
    @Immutable data class Result(val lines: List<String>, val ended: Boolean)
}
data class ReadHealth(override val requestId: ReqId, val agent: AgentKind, val refresh: Boolean, override val confirmed: Confirms = emptyList()) : Request<HealthReport> { override val type = "health.read" }

// =====================================================================================================================
// The terminal channel.

sealed interface TerminalFrame {
    data class Screen(val cols: Int, val rows: Int, val lines: List<String>, val cursorRow: Int, val cursorCol: Int, val sizeFrom: String, /** null: not known. */ val modes: Modes? = null, val before: List<String> = emptyList()) : TerminalFrame {
        /** What the program has switched on. [mouse]: `off`, `press`, `drag`, `all`. */
        @Immutable data class Modes(val bracketedPaste: Boolean, val mouse: String, val mouseSgr: Boolean, val cursorKeysApp: Boolean, val otherScreen: Boolean, val cursorShown: Boolean)
    }
    data class Output(val data: String) : TerminalFrame
    /** The session this terminal is from now on: its conversation went on under another id. */
    data class Session(val sessionId: SessionId) : TerminalFrame
    data class Ended(val why: String) : TerminalFrame
    data class Input(val data: String) : TerminalFrame
    data class Resize(val cols: Int, val rows: Int) : TerminalFrame
    /** A frame type only a newer server knows: ignored. */
    data class Unrecognised(val type: String) : TerminalFrame
}
