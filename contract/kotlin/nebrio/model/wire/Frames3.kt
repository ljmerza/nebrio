/**
 * Further requests and events (PROTOCOL.md §11; `ts/frames.ts`). A request with a [Request2.feature] is sent only to a
 * server that announces it; `resultOf2` and `writeRequest2` hand every [Request3] to `resultOf3` (Read3.kt) and
 * `writeRequest3` (Writing3.kt), whose own `when`s are exhaustive.
 */
package nebrio.model.wire

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.RunsOn
import nebrio.model.accounts.Service
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignInPlace
import nebrio.model.changes.DiffView
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.sealed.BringHow
import nebrio.model.sealed.Brought
import nebrio.model.sealed.ChoicesChange
import nebrio.model.sealed.IsolatedChoices
import nebrio.model.sealed.IsolatedNote
import nebrio.model.sealed.IsolatedWorkflows
import nebrio.model.sealed.IsolatedRoom
import nebrio.model.sealed.KeptDiscard
import nebrio.model.sealed.KeptDiscarded
import nebrio.model.sealed.KeptRoom
import nebrio.model.sealed.MoreTime
import nebrio.model.sealed.OwnAnswers
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.PatchTicket
import nebrio.model.sealed.PushCommits
import nebrio.model.sealed.PushProposal
import nebrio.model.sealed.Pushed
import nebrio.model.sealed.RoomChange
import nebrio.model.sealed.RoomSize
import nebrio.model.sealed.SealedLimit
import nebrio.model.sealed.SealedLineState
import nebrio.model.sealed.SealedWork
import nebrio.model.sealed.Withdraw
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.Board
import nebrio.model.sessions.ToolCallsList
import nebrio.model.speech.SpeechStatus

sealed interface Request3<T> : Request2<T>

// ---- isolated sessions, more of them
data class SetSealedLimit(override val requestId: ReqId, val limit: SealedLimit, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "sealed.limit.set"
}
data class RemoveFromSealedLine(override val requestId: ReqId, val waitId: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "sealed.line.remove"
}
data class OpenSealedPatch(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<PatchTicket> {
    override val type = "sealed.patch.open"
}

// ---- what one on a copy did
data class ReadSealedWork(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<SealedWork> {
    override val type = "sealed.work.read"
}
/** [commit] null: the whole change since the copy began. */
data class ReadSealedWorkDiff(override val requestId: ReqId, val sessionId: SessionId, val digest: String, val path: String, val commit: String?, override val confirmed: Confirms = emptyList()) : Request3<DiffView> {
    override val type = "sealed.work.diff"
}
/** [digest] and [realMark] are those of the [SealedWork] the person has in front of them. */
data class BringSealedWork(override val requestId: ReqId, val sessionId: SessionId, val digest: String, val realMark: String, val how: BringHow, override val confirmed: Confirms = emptyList()) : Request3<Brought> {
    override val type = "sealed.work.bring"
}
data class DiscardSealedWork(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "sealed.work.discard"
}

// ---- calls to MCP servers that run now
data class ReadToolCalls(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<ToolCallsList> {
    override val type = "session.tool_calls"
}
/** Asks the agent to stop the one call [callId], in the background. */
data class StopToolCall(override val requestId: ReqId, val sessionId: SessionId, val callId: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "session.tool_call.stop"
}

// ---- what a session set going and waits for
data class ReadAwaited(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<AwaitedList> {
    override val type = "session.awaited"
}

/** [alike]: for others like it in this project too, now and later. */
data class CountAwaited(override val requestId: ReqId, val sessionId: SessionId, val thingId: String, val counts: Boolean, val alike: Boolean,
    override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "session.awaited.count"
}

// ---- the agent's own questions for isolated sessions
/** [digest]: of the words the person saw. [choice]: where there is something to choose. */
data class GiveOwnAnswer(override val requestId: ReqId, val agent: AgentKind, val question: OwnQuestion, val digest: String, val choice: String?, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "isolated_answers.give"
}
data class TakeBackOwnAnswer(override val requestId: ReqId, val agent: AgentKind, val what: Withdraw, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "isolated_answers.take_back"
}

// ---- easier to live with
/** [endsAt]: the end the person saw. [via]: `app`, `notification` or `desktop`. */
data class GiveMoreTime(override val requestId: ReqId, val sessionId: SessionId, val endsAt: At, val via: String?, override val confirmed: Confirms = emptyList()) : Request3<MoreTime> {
    override val type = "sealed.more_time"; override val feature = Feature.IsolatedChoices
}
/** [basedOn]: the [IsolatedChoices.revision] the person saw. */
data class ChangeIsolatedChoices(override val requestId: ReqId, val basedOn: String, val change: ChoicesChange, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "isolated_choices.change"; override val feature = Feature.IsolatedChoices
}
data class ReadPushProposal(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<PushProposal> {
    override val type = "sealed.work.proposal"; override val feature = Feature.IsolatedPush
}
/** [title] and [text] are the person's, as they stand in the boxes. [pull] null: only the branch. */
data class PushSealedWork(
    override val requestId: ReqId, val sessionId: SessionId, val digest: String, val placeMark: String, val branch: String, val commits: PushCommits,
    val title: String, val text: String, val leaveOut: List<String>, val pull: Pull?, override val confirmed: Confirms = emptyList(),
) : Request3<Pushed> {
    override val type = "sealed.work.push"; override val feature = Feature.IsolatedPush
    @Immutable data class Pull(val base: String, val draft: Boolean)
    /** The person's words are in no log. */
    override fun toString() = "PushSealedWork(${title.length}+${text.length} characters)"
}
data class ReadKeptRoom(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<KeptRoom> {
    override val type = "sealed.kept.read"; override val feature = Feature.IsolatedKept
}
data class DiscardKept(override val requestId: ReqId, val basedOn: String, val what: KeptDiscard, override val confirmed: Confirms = emptyList()) : Request3<KeptDiscarded> {
    override val type = "sealed.kept.discard"; override val feature = Feature.IsolatedKept
}

// ---- how much disk and memory one may take
data class ReadIsolatedRoom(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<IsolatedRoom> {
    override val type = "isolated_room.read"; override val feature = Feature.IsolatedRoom
}
data class SetIsolatedRoom(override val requestId: ReqId, val change: RoomChange, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "isolated_room.set"; override val feature = Feature.IsolatedRoom
}
/** Running or ended; an ended one is picked up by [PickUp] afterwards. */
data class GiveMoreRoom(override val requestId: ReqId, val sessionId: SessionId, val disk: RoomSize, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "sealed.more_room"; override val feature = Feature.IsolatedRoom
}

// ---- what new sessions are told
/** [workflows] only with [IsolatedNote.Always]; null: as it is, "ask" the first time. */
data class SetIsolatedNote(override val requestId: ReqId, val note: IsolatedNote, val workflows: IsolatedWorkflows? = null, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "isolated_note.set"
}

// ---- the board
data class ReadBoard(override val requestId: ReqId, val sessionId: SessionId, override val confirmed: Confirms = emptyList()) : Request3<Board> {
    override val type = "session.board"
}

// ---- accounts
/** [shares]: what the person chose; empty: nothing of theirs. */
data class AddAccount(override val requestId: ReqId, val agent: AgentKind, val name: String, val shares: List<SharedPart>, override val confirmed: Confirms = emptyList()) : Request3<AddAccount.Result> {
    override val type = "accounts.add"
    @Immutable data class Result(val accountId: String, val attemptId: String)
}
/** The agent's own program and its own flow, in a terminal. */
data class SignInToAccount(override val requestId: ReqId, val agent: AgentKind, val where: SignInPlace, override val confirmed: Confirms = emptyList()) : Request3<SignInToAccount.Result> {
    override val type = "accounts.signin"
    @Immutable data class Result(val attemptId: String)
}
data class StopAccountSignIn(override val requestId: ReqId, val attemptId: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "accounts.signin.stop"
}
/** [basedOn]: the [AccountsOfAgent.revision] the person saw. Only ever sent because the person chose it. */
data class UseAccount(override val requestId: ReqId, val agent: AgentKind, val accountId: String, val basedOn: String, override val confirmed: Confirms = emptyList()) : Request3<UseAccount.Result> {
    override val type = "accounts.use"
    @Immutable data class Result(val already: Boolean, val running: Int)
}
data class RenameAccount(override val requestId: ReqId, val agent: AgentKind, val accountId: String, val name: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "accounts.rename"
}
data class SetMainAccount(override val requestId: ReqId, val agent: AgentKind, val accountId: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "accounts.set_main"
}
data class RemoveAccount(override val requestId: ReqId, val agent: AgentKind, val accountId: String, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "accounts.remove"
}

// ---- what Claude Code runs on (`runs_on`)
/** What the form knows of. A look. */
data class ReadServices(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<List<Service>> {
    override val type = "runs_on.services"; override val feature = Feature.RunsOn
}
/** New sessions start on it. [basedOn]: the [RunsOn.revision] the person saw. Only ever sent because the person chose it. */
data class UseEntry(override val requestId: ReqId, val entryId: String, val basedOn: String, override val confirmed: Confirms = emptyList()) : Request3<UseEntry.Result> {
    override val type = "runs_on.use"; override val feature = Feature.RunsOn
    @Immutable data class Result(val already: Boolean, val running: Int)
}
/** A session of Claude Code to another entry. */
data class MoveTo(override val requestId: ReqId, val sessionId: SessionId, val runsOn: String, /** After `needs_trust`. */ val trust: StartSession.Trust? = null, override val confirmed: Confirms = emptyList()) : Request3<MoveTo.Result> {
    override val type = "session.move_to"; override val feature = Feature.RunsOn
    /** [handedOver]: from a text of what was said, not from the conversation itself. */
    @Immutable data class Result(val sessionId: SessionId, val handedOver: Boolean)
}

// ---- speaking
data class CheckSpeech(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<SpeechStatus> {
    override val type = "speech.check"
}
/** [bytes]: the size the person was shown. */
data class FetchSpeech(override val requestId: ReqId, val bytes: Long, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "speech.fetch"
}
data class StopFetchingSpeech(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "speech.fetch.stop"
}
data class RemoveSpeech(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<DoneResult> {
    override val type = "speech.remove"
}
data class SpeechPass(override val requestId: ReqId, override val confirmed: Confirms = emptyList()) : Request3<SpeechPass.Result> {
    override val type = "speech.pass"
    /** Lets one channel open, once. Never logged. */
    @Immutable data class Result(val pass: String, val expiresAt: At) { override fun toString() = "SpeechPass.Result(…)" }
}

// =====================================================================================================================
// Events. Subtypes of [ServerEvent] (same package); read by `readEventBody3`.

data class SealedLineChanged(override val seq: Long, val line: SealedLineState) : ServerEvent
data class AccountsChanged(override val seq: Long, val accounts: List<AccountsOfAgent>, /** The device it was done on. */ val changedBy: String? = null) : ServerEvent
data class RunsOnChanged(override val seq: Long, val runsOn: RunsOn, /** As for [AccountsChanged]. */ val changedBy: String? = null) : ServerEvent
data class SpeechChanged(override val seq: Long, val speech: SpeechStatus) : ServerEvent
data class IsolatedChoicesChanged(override val seq: Long, val choices: IsolatedChoices, val changedBy: String?) : ServerEvent
data class IsolatedAnswersChanged(override val seq: Long, val answers: List<OwnAnswers>, val changedBy: String?) : ServerEvent
