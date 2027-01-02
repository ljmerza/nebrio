/**
 * Asks and terminal menus (`ts/sessions.ts`). Owned by the server: an ask exists
 * while the server says it is open. An answer names the ask's id and digest, so it applies only to what was shown.
 */
package nebrio.model.asks

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.AskId
import nebrio.model.common.HelperId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.common.ShowingId
import nebrio.model.common.LocalAt
import nebrio.model.common.RequestId

/** Exactly what a tool would do. Shown whole only in the unlocked app. */
sealed interface ToolAction {
    data class Run(val command: String, val folder: String?) : ToolAction
    data class Edit(val path: String, val diff: String) : ToolAction
    data class Write(val path: String, val content: String, val size: Long) : ToolAction
    data class Fetch(val url: String) : ToolAction
    data class Read(val path: String) : ToolAction
    /** [input] is the agent's JSON as text, shown as is. */
    data class Other(val summary: String, val input: String) : ToolAction
    data class Unrecognised(val kind: String) : ToolAction
}

@Immutable
data class RuleOffer(val rule: String, val wider: List<String>, val narrower: List<String>, val scopes: List<RuleScope>)

enum class RuleScope(val wire: String) { Session("session"), Project("project"), Everywhere("everywhere"), Unknown("") }

/** [secret]: the agent says that the answer is one. Its words are typed covered, never spoken, and shown and kept nowhere. */
@Immutable
data class Question(val id: String, val header: String?, val text: String, val multiple: Boolean, val options: List<Option>, val freeWords: Boolean, val secret: Boolean = false) {
    @Immutable data class Option(val label: String, val description: String?)
}

/** What silence does: nothing ([Waits]). The other two are read, and no server of ours writes them; only [Refused] shows a countdown. */
sealed interface Silence {
    data class Refused(val at: At) : Silence
    data class TerminalKeeps(val at: At) : Silence
    data object Waits : Silence
    data class Unrecognised(val kind: String) : Silence
}

enum class AnswerKind(val wire: String) {
    AllowAlways("allow_always"), AllowLookups("allow_lookups"), AllowOnce("allow_once"), Answer("answer"), PlanIsGood("approve_plan"),
    Decline("decline"), PlanOn("keep_planning"), Refuse("refuse"), Unknown("")
}

/** An open ask. [Unrecognised] can be opened (its [Unrecognised.short] shown) but never allowed. */
sealed interface Ask {
    val id: AskId
    val sessionId: SessionId
    /** null = the main agent asks. */
    val helper: Helper?
    val openedAt: At
    /** Announce (notification) at this moment if still open. */
    val announceAt: At
    val silence: Silence
    val leftStack: Boolean
    val short: ShortText
    val answers: List<AnswerKind>
    /** Echoed in every answer; the server refuses an answer whose digest isn't the open ask's. */
    val digest: String

    @Immutable data class Helper(val id: HelperId, val purpose: ShortText)

    /**
     * An agent wants work done on the computer itself while "always" is on (PROTOCOL.md §11.3). [reason] and [task] are its words, shown as
     * such under the app's own sentence. Allowed only in the opened app, after the owner's check, and never when not [whole].
     */
    @Immutable
    data class Outside(
        override val id: AskId, override val sessionId: SessionId, override val helper: Helper?, override val openedAt: At,
        override val announceAt: At, override val silence: Silence, override val leftStack: Boolean, override val short: ShortText,
        override val answers: List<AnswerKind>, override val digest: String,
        val what: What,
        /** null: a workflow, or more work. */
        val need: Need?,
        val reason: String?,
        val helperType: String?,
        val task: String,
        val whole: Boolean,
        val cleaned: Boolean,
    ) : Ask {
        enum class What(val wire: String) { Helper("helper"), MoreWork("more_work"), Workflow("workflow"), Unknown("") }
        enum class Need(val wire: String) { Docker("docker"), HomeNetwork("home_network"), RealFolder("real_folder"), SignIn("sign_in"), Unknown("") }
    }

    @Immutable
    data class Plan(
        override val id: AskId, override val sessionId: SessionId, override val helper: Helper?, override val openedAt: At,
        override val announceAt: At, override val silence: Silence, override val leftStack: Boolean, override val short: ShortText,
        override val answers: List<AnswerKind>, override val digest: String,
        val markdown: String,
    ) : Ask

    @Immutable
    data class Questions(
        override val id: AskId, override val sessionId: SessionId, override val helper: Helper?, override val openedAt: At,
        override val announceAt: At, override val silence: Silence, override val leftStack: Boolean, override val short: ShortText,
        override val answers: List<AnswerKind>, override val digest: String,
        val questions: List<Question>,
    ) : Ask

    @Immutable
    data class Tool(
        override val id: AskId, override val sessionId: SessionId, override val helper: Helper?, override val openedAt: At,
        override val announceAt: At, override val silence: Silence, override val leftStack: Boolean, override val short: ShortText,
        override val answers: List<AnswerKind>, override val digest: String,
        val tool: String,
        val action: ToolAction,
        /** False: the server has only part of it; nothing may be allowed. */
        val whole: Boolean,
        /** Hidden or direction characters were found: never allowed from a desktop card or with several. */
        val cleaned: Boolean,
        val why: Why?,
        /** Only looks: the folder that [AnswerKind.AllowLookups] opens to looking, with all beneath it. null: it does more, or no folder can be opened so. */
        val looksIn: String?,
        val ruleOffers: List<RuleOffer>,
    ) : Ask {
        @Immutable data class Why(val text: String, val fromAgent: Boolean)
        /** May be in "allow several": whole, nothing hidden. Questions and plans never are. */
        val canBeInAllowMany: Boolean get() = whole && !cleaned
    }

    /**
     * What a newer server asks and this app has no card for. It exists only if the parts common to all asks could be
     * read (`id` … `digest`). If not even those, no ask is listed, and the session's state alone says that it needs the
     * person.
     */
    @Immutable
    data class Unrecognised(
        override val id: AskId, override val sessionId: SessionId, override val helper: Helper?, override val openedAt: At,
        override val announceAt: At, override val silence: Silence, override val leftStack: Boolean, override val short: ShortText,
        override val digest: String,
        val kind: String,
    ) : Ask {
        /** Nothing can be chosen for an ask only a newer server knows. */
        override val answers: List<AnswerKind> get() = emptyList()
    }
}

/** The person's answer. */
sealed interface AskReply {
    data class AllowAlways(val rule: String, val scope: RuleScope) : AskReply
    data object AllowLookups : AskReply
    data object AllowOnce : AskReply
    data class Answers(val answers: List<Given>) : AskReply {
        @Immutable data class Given(val questionId: String, val chosen: List<Int>, val freeWords: String?)
    }
    data object PlanIsGood : AskReply
    data object Decline : AskReply
    data class PlanOn(val note: String?) : AskReply
    data class Refuse(val note: String?) : AskReply
}

/** Where the person answered from. */
enum class AnsweredVia(val wire: String) { App("app"), Desktop("desktop"), Notification("notification"), Widget("widget") }

/**
 * An answer on its way, e.g. from a notification or the widget. Bound to the server it was shown for: if that server has
 * been forgotten, the answer is dropped, never sent elsewhere. Answers are never kept for later: if it fails, it is shown
 * as failed and the buttons return.
 */
@Immutable
data class PendingAnswer(
    val server: ServerKey,
    val sessionId: SessionId,
    val askId: AskId,
    val digest: String,
    val reply: AskReply,
    val via: AnsweredVia,
    val requestId: RequestId,
    val sentAt: LocalAt,
    val state: State,
) {
    enum class State { Sending, Done, AlreadySettled, Gone, Failed, NotKnown }
}

/** A menu drawn on the terminal. */
sealed interface TerminalMenu {
    val showingId: ShowingId

    @Immutable
    data class Choices(
        override val showingId: ShowingId,
        val question: ShortText,
        val options: List<Option>,
        val multiple: Boolean,
        val steps: Steps?,
        val more: Boolean,
        /** If nobody answers, the server presses option [AnswersItself.index] at [AnswersItself.at]. */
        val answersItself: AnswersItself? = null,
    ) : TerminalMenu {
        @Immutable data class AnswersItself(val at: At, val index: Int)
        @Immutable data class Option(val label: ShortText, val description: ShortText?, val current: Boolean, val checked: Boolean?)
        @Immutable data class Steps(val index: Int, val titles: List<String>)
    }

    /** The terminal waits for something the server can't read: tell the person to open the terminal. */
    data class Unreadable(override val showingId: ShowingId) : TerminalMenu
    /** After a turn: allow what was blocked. [what] is shown whole; [digest] goes back with the choice. */
    @Immutable
    data class AllowBlocked(
        override val showingId: ShowingId, val what: String, val cleaned: Boolean, val blockedBy: By, val choices: List<Choice>, val digest: String,
    ) : TerminalMenu {
        enum class By(val wire: String) { NetworkRule("network_rule"), OwnJudgement("own_judgement"), Unknown("") }
        enum class Choice(val wire: String) { Always("always"), Leave("leave"), Once("once"), ThisSession("this_session"), Unknown("") }
    }
    data class Unrecognised(override val showingId: ShowingId, val kind: String) : TerminalMenu
}

sealed interface MenuPress {
    data class Pick(val index: Int) : MenuPress
    data class Toggle(val index: Int) : MenuPress
    data object Submit : MenuPress
    data class Step(val index: Int) : MenuPress
    /** Only for [TerminalMenu.AllowBlocked]. */
    data class Allow(val choice: TerminalMenu.AllowBlocked.Choice, val digest: String) : MenuPress
}
