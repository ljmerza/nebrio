/**
 * Sessions as the list shows them (`ts/sessions.ts`).
 * Owned by the server, which computes every state so all devices agree; the app adds only what is per device (unread,
 * folding, arrangement: see `nebrio.model.device`).
 */
package nebrio.model.sessions

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ModelRef
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.asks.Ask
import nebrio.model.asks.TerminalMenu
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.DeviceId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId
import nebrio.model.common.SessionMove
import nebrio.model.common.ShortText
import nebrio.model.common.UploadId

/** What the session wants from the person. */
sealed interface SessionState {
    /** `asks_you`: it can't go on until the person answers. The three stand in the order in which they press. */
    data class Waiting(val by: By, val question: ShortText?) : SessionState {
        enum class By(val wire: String) { Ask("ask"), Menu("menu"), QuestionInWords("question_in_words"), Unknown("") }
    }
    /** `under_way`: it still gets somewhere by itself. */
    data class Working(val because: Because) : SessionState {
        enum class Because(val wire: String) { Helpers("helpers"), Isolated("isolated"), Main("main"), SetGoing("set_going"), Watching("watching"), Unknown("") }
    }
    /** `at_rest`: nothing happens until somebody starts something. */
    data class Resting(val outcome: Outcome, val failure: ShortText?) : SessionState {
        enum class Outcome(val wire: String) { ComputerWentDown("computer_went_down"), Done("done"), Failed("failed"), Stopped("stopped"), StoppedUnanswered("stopped_unanswered"), Unknown("") }
    }
    /** A state from a newer server: shown neutrally, grouped with those at rest, never as needing nothing. */
    data class Unrecognised(val kind: String) : SessionState
}

/** The list's groups in their order: what blocks an agent never stands below what doesn't. A group with nothing in it doesn't appear. */
enum class Group { Waiting, PullRequestsWaiting, Working, Resting }

enum class Place(val wire: String) { BackgroundJob("background_job"), OutsideTerminal("outside_terminal"), OwnTerminal("own_terminal"), Server("server"), Unknown("") }

/** Whether the server can type to it, only watches it, or runs it itself. Every "do it at the terminal" depends on this. */
enum class Control(val wire: String) { Runs("runs"), Types("types"), Watches("watches"), Unknown("") }

enum class NameSource(val wire: String) { Agent("agent"), Command("command"), FirstMessage("first_message"), Given("given"), Unknown("") }

enum class FolderAccess(val wire: String) { AskFirst("ask_first"), Closed("closed"), Open("open"), Unknown("") }

/** A file going with a message. */
sealed interface AttachmentRef {
    data class Upload(val uploadId: UploadId, val name: String, val size: Long, val picture: Boolean) : AttachmentRef
    /** A file already on the server, mentioned by its place. */
    data class ServerFile(val path: String, val name: String) : AttachmentRef
    data class Unrecognised(val kind: String) : AttachmentRef
}

/** When a message set for later goes. */
sealed interface Later {
    data object NextRest : Later
    data object LimitLifts : Later
    data class AtTime(val at: At) : Later
    data class Unrecognised(val kind: String) : Later
}

/** A message waiting on the server's side (kept by it, or in the agent's own queue). */
@Immutable
data class QueuedMessage(
    val messageId: MessageId,
    val text: String,
    val attachments: List<AttachmentRef>,
    val writtenAt: At,
    val where: Where,
    val heldBecause: HeldBecause?,
    val later: Later?,
    /** Can it still be changed or taken back here? False also when not known. */
    val changeable: Boolean,
    /** Open for changing on a device; nothing behind it goes until released. */
    val heldBy: HeldBy?,
    /** The schedule that sent it, if one did. */
    val scheduleId: String? = null,
) {
    enum class Where(val wire: String) { AgentQueue("agent_queue"), KeptByServer("kept_by_server"), Unknown("") }
    enum class HeldBecause(val wire: String) { AskOpen("ask_open"), BehindHeld("behind_held"), Later("later"), MayHaveArrived("may_have_arrived"), MenuOpen("menu_open"), TrustQuestion("trust_question"), TurnRunning("turn_running"), WordsInTerminal("words_in_terminal"), Unknown("") }
    @Immutable data class HeldBy(val deviceId: DeviceId, val deviceName: String, val since: At)
}

/** What stops a session from replying. */
sealed interface Wall {
    data class Account(val agent: AgentKind, val trouble: AccountHindrance, val says: String?) : Wall
    /** Week used, not in the plan, or needing paid credits: three sentences, one remedy (another model first). */
    data class Model(val model: ModelRef, val why: Why, val endsAt: At?) : Wall {
        enum class Why(val wire: String) { NeedsCredits("needs_credits"), NotInPlan("not_in_plan"), WeekUsed("week_used"), Unknown("") }
    }
    data class Provider(val providerId: ProviderId, val name: String, val trouble: ProviderHindrance) : Wall
    /** Its provider was removed: it must be moved; it never slides to the subscription by itself. */
    data class ProviderGone(val providerId: ProviderId, val name: String) : Wall
    data class Other(val says: String) : Wall
    data class Unrecognised(val kind: String) : Wall
}

/** What has to be put right before a stopped session can go on (PROTOCOL.md §6.10). */
enum class PutRightFirst(val wire: String) {
    Answer("answer"), SignIn("sign_in"), Pay("pay"), Key("key"), Address("address"), Hold("hold"), Provider("provider"),
    Unknown("")
}

/** Whether a stopped session goes on, by what is left for the person to do: nothing; start it; say that it shall start later; put something right; go there. */
sealed interface WhatNext {
    /** [at]: from then on, never before; null: as soon as the way is clear. */
    data class ByItself(val after: After, val at: At?) : WhatNext
    /** The way is clear: the person starts it, until [lapsesAt]. [says]: why it didn't start unasked, and what to look at first. */
    data class Ready(val says: String, val lapsesAt: At) : WhatNext
    /** The way is still shut: the person can say that it shall start once it opens. [says]: why that isn't planned already. */
    data class IfArranged(val says: String) : WhatNext
    /** [first] has to be put right before. */
    data class SomethingFirst(val first: PutRightFirst) : WhatNext
    /** It can only be watched. [agentSays]: what the agent itself intends. */
    data class NotFromHere(val agentSays: String?) : WhatNext
    data class Unrecognised(val kind: String) : WhatNext

    /** What it waits out before going on. */
    enum class After(val wire: String) { Limit("limit"), Provider("provider"), SignIn("sign_in"), Unknown("") }
}

/** Stopped for a reason outside the conversation, which isn't "failed": at rest, or `under_way` only for what it set going, which runs on without it (PROTOCOL.md §11.18). */
@Immutable
data class SessionStop(val wall: Wall, val since: At, val whatNext: WhatNext)

@Immutable
data class SetAsideFile(val id: String, val path: String, val why: String, val at: At)

@Immutable
data class SessionSummary(
    val id: SessionId,
    val agent: AgentKind,
    val name: ShortText,
    val nameSource: NameSource,
    val pendingName: String?,
    val projectFolder: String,
    val projectName: String,
    val folderAccess: FolderAccess,
    val shortId: String,
    val place: Place,
    val control: Control,
    val caution: Caution,
    /** null = not known yet. */
    val model: ModelRef?,
    val effort: String?,
    val providerId: ProviderId,
    val providerName: String,
    val sealed: Sealed?,
    val state: SessionState,
    /** Most urgent first. */
    val asks: List<Ask>,
    val menu: TerminalMenu?,
    val queue: List<QueuedMessage>,
    val refusedCalls: Int,
    val behindCount: Int,
    val backgroundCantTell: Int,
    val pullRequests: PullRequests?,
    val stop: SessionStop?,
    val lastWords: ShortText?,
    /** When the agent last said something worth reading; drives the unread mark. */
    val lastReadableAt: At?,
    /** null when at rest or when the turn's beginning isn't known: then no duration is shown. */
    val turn: Turn?,
    val workingWord: String?,
    val stirredAt: At,
    /** null = not known = can't: changing a queued message isn't offered. */
    val canEditQueued: Boolean?,
    val canStop: Boolean,
    val howToStop: String?,
    val agentBehind: Boolean,
    val continuedAs: SessionMove?,
    val cameFrom: CameFrom?,
    val goOnSwitch: Boolean?,
    /** Who started it; null: not known. */
    val startedBy: nebrio.model.sealed.StartedBy? = null,
    /** null: not known. */
    val startedAt: At? = null,
    /** How long the agent was working, summed, in seconds; null: not known. */
    val agentSeconds: Long? = null,
    /** Branch, worktree, ahead/behind, uncommitted lines; null: not known or not a repository. */
    val repo: nebrio.model.changes.RepoFacts? = null,
    /** `standard` or `by_hand`; null: can't be told, and its model never moves by itself. */
    val modelFrom: String? = null,
    /** The account whose folder it runs with; null: isolated, with a provider, or not known. */
    val account: nebrio.model.accounts.AccountOfSession? = null,
    /** Calls to MCP servers that run now; null: not known, and nothing is said. */
    val callsOut: ToolCallsNow? = null,
    /** What it set going and waits for; while something counts it is never at rest. null: not known, and nothing is said. */
    val awaited: AwaitedNow? = null,
    /** Since when it stands still for the person; null: it doesn't, or the server doesn't say. */
    val waitsSince: At? = null,
    /** It has ended, or was taken off the list, and stands there only while what it started works or asks. false also where the server doesn't say. */
    val over: Boolean = false,
) {
    /**
     * [writeFolders]: further folders it may change (null: not said; empty: none). [endsAt]: when it will be
     * stopped (sealed sessions started by a command). [look]: what was found when it ended (null: not looked yet or not known).
     */
    @Immutable data class Sealed(
        val network: Network,
        val setAside: List<SetAsideFile>,
        val writeFolders: List<String>? = null,
        val endsAt: At? = null,
        val look: nebrio.model.sealed.SealedLook? = null,
        /** null: it works in the folder itself. */
        val copy: nebrio.model.sealed.SealedCopy? = null,
        /** When it was told ten minutes are left: one notification for each such moment. */
        val endToldAt: At? = null,
        val leftWork: nebrio.model.sealed.LeftWork? = null,
        val answeredAlone: List<nebrio.model.sealed.AnsweredAlone> = emptyList(),
        /** It does the work an agent asked a helper for. null: started for itself. */
        val inPlaceOf: nebrio.model.sealed.InPlaceOf? = null,
        /** There exactly when [network] is [Network.Less]. */
        val less: nebrio.model.sealed.SealedLess? = null,
        /** null: it has the internet, or nothing was counted yet. */
        val tried: nebrio.model.sealed.SealedTried? = null,
        /** What `isolated_choices` says besides; all null from a server without it. */
        val more: nebrio.model.sealed.SealedRunMore = nebrio.model.sealed.SealedRunMore(),
        /** It waits for the person, and its time stands still with so many minutes left. null: its time runs, or it has no end. */
        val minutesLeft: Int? = null,
    ) {
        enum class Network(val wire: String) { HomeNetwork("home_network"), InternetOnly("internet_only"), Less("less"), Unknown("") }
    }
    @Immutable data class PullRequests(val count: Int, val needingYou: Int, val why: List<String>, val tendsThemItself: Boolean)
    @Immutable data class Turn(val startedAt: At, val waitedSeconds: Long, val waitingSince: At?)
    @Immutable data class CameFrom(val sessionId: SessionId, val how: SessionMove.How)

    /** Its group. */
    val group: Group
        get() = when {
            state is SessionState.Waiting -> Group.Waiting
            state is SessionState.Working -> Group.Working
            place == Place.BackgroundJob && state is SessionState.Resting && state.outcome != SessionState.Resting.Outcome.Failed &&
                pullRequests != null && pullRequests.needingYou > 0 && !pullRequests.tendsThemItself -> Group.PullRequestsWaiting
            else -> Group.Resting
        }
}

enum class HelperState(val wire: String) { Running("running"), Succeeded("succeeded"), Failed("failed"), Stopped("stopped"), EndedUnknown("ended_unknown"), Unknown("") }

@Immutable
data class HelperActivity(val helperId: HelperId, val purpose: ShortText, val doing: ShortText?, /** null: the agent's files don't say; no duration is shown. */ val startedAt: At?, val state: HelperState, val tokens: Long?, val parent: HelperId?, /** [WorkflowNow.runId] it belongs to. */ val runId: String? = null)

/** Its helpers, each counted for itself in one of [running], [done] and [failed]: a second one for the same step is one more. */
@Immutable
data class WorkflowNow(val runId: String, val name: String, val stage: String, val running: Int, val done: Int, val failed: Int)

/** What a working session is doing, at most once a second. */
@Immutable
data class SessionActivity(
    val doing: ShortText?,
    val todo: Todo?,
    val stepStartedAt: At?,
    /** null = no reading; never shown as nought. */
    val tokensWritten: Long?,
    val helpers: List<HelperActivity>,
    val workflows: List<WorkflowNow>,
) {
    /** What is left of its to-do list. [now] null: it marked none. [later]: how many come after those in [next]. */
    @Immutable data class Todo(val now: ShortText?, val next: List<ShortText>, val later: Int)
}

@Immutable
data class RefusedCall(val id: String, val at: At, val tool: String, val action: nebrio.model.asks.ToolAction, val reason: String, val byAgentJudgement: Boolean)

@Immutable
data class BackgroundCommand(val id: String, val command: ShortText, val startedAt: At?, val state: State) {
    sealed interface State {
        data object Running : State
        data class Ended(val exitCode: Int?) : State
        /** The process that owned it has gone; not counted as running. */
        data object CantTell : State
    }
}

@Immutable
data class RuleInForce(val list: String, val rule: ShortText, val from: String, val path: String?, val ignored: String?)

/** A settings file that is there and couldn't be read: its rules aren't in the list, and the page says so. */
@Immutable
data class RulesNotRead(val path: String, val from: String, val says: String)

@Immutable
data class SessionToolServer(val name: String, val state: String, val tools: Int, val from: String)

@Immutable
data class CommandOffer(val name: String, val description: String?, val takes: String?, val wordsExpected: Boolean, val from: String, val terminalOnly: Boolean, val sweeping: Boolean, val signsOutAll: Boolean)

@Immutable
data class HistoryItem(val sessionId: SessionId, val agent: AgentKind, val name: ShortText, val projectFolder: String, val projectName: String, val endedAt: At, val lastWords: ShortText?, val outcome: String, val folderAway: Boolean,
    /** The session that started it. null: none did, or it isn't known any more, or the server doesn't say. */
    val starter: Starter? = null) {
    @Immutable data class Starter(val sessionId: SessionId, val name: ShortText)
}

@Immutable
data class SearchHit(val sessionId: SessionId, val name: ShortText, val project: String, val at: At, val extract: String, val marks: List<IntRange>, val byPerson: Boolean)

/** Where a session is now (`session.lookup`). */
sealed interface Lookup {
    data class Listed(val session: SessionSummary) : Lookup
    data class History(val item: HistoryItem) : Lookup
    data class Moved(val moved: SessionMove) : Lookup
    data object Gone : Lookup
    data class Unrecognised(val kind: String) : Lookup
}

/** A side question asked on this device; lost with the app without harm. */
@Immutable
data class SideQuestion(val sessionId: SessionId, val questionId: String, val text: String, val state: State, val answer: String?, val maybeCut: Boolean) {
    enum class State { Asking, Answering, Answered, Failed, AnsweredElsewhere }
}
