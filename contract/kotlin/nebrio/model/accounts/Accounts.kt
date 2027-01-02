/**
 * Can the agents work right now, and if not why and what fixes it (`ts/accounts.ts`). Owned by the
 * server, which reads the agents; the app mirrors it and derives cards (see `nebrio.model.device.HomeNotice`).
 */
package nebrio.model.accounts

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.AttemptId
import nebrio.model.common.Money
import nebrio.model.common.ProviderId

@Immutable
data class ModelRef(val id: String, val label: String)

/** How freely an agent acts. [SkipAsking] is never remembered on a device and never preselected. */
enum class Caution(val wire: String) {
    ReadOnly("read_only"), PlanFirst("plan_first"), Ask("ask"), RefuseUnasked("refuse_unasked"), AcceptEdits("accept_edits"),
    OwnJudgement("own_judgement"), SkipAsking("skip_asking"), Unknown("")
}

enum class WindowKind(val wire: String) { Short("short"), Week("week"), Unknown("") }

/** What stops an agent's account as a whole, told apart by the person's next step (PROTOCOL.md §6.10): the order is the one in which the app looks for something to offer. */
sealed interface AccountHindrance {
    data class SignIn(val why: Why, /** The plan may be over instead; both are said. */ val planMayBeOver: Boolean) : AccountHindrance {
        enum class Why(val wire: String) { Ended("ended"), Never("never"), Refused("refused"), Unknown("") }
    }
    /** Somebody else's decision. [page]: where to turn; null: the agent named none. */
    data class Held(val by: By, val page: String?) : AccountHindrance {
        enum class By(val wire: String) { Maker("maker"), Organisation("organisation"), PlanOver("plan_over"), Unknown("") }
    }
    /** Something to buy, raise or renew. */
    data class Pay(val errand: Errand, val page: String?) : AccountHindrance {
        enum class Errand(val wire: String) { Balance("balance"), ExtraUse("extra_use"), OwnCap("own_cap"), Prepaid("prepaid"), Unknown("") }
    }
    /** [endsAt] null: nobody knows the end. */
    data class Wait(val window: Window, val endsAt: At?) : AccountHindrance {
        enum class Window(val wire: String) { Service("service"), Short("short"), Week("week"), Unknown("") }
    }
    /** The agent's own words ([AccountStanding.Stopped.says]) are all there is. */
    data object Other : AccountHindrance
    data class Unrecognised(val kind: String) : AccountHindrance
}

/** Not found out yet, fine, or stopped: never confused. */
sealed interface AccountStanding {
    /** No alarm, no promise. */
    data object Unknown : AccountStanding
    data class Fine(val viaPlan: Boolean, val plan: String?, val paidExtra: PaidExtra?) : AccountStanding {
        /** Paid extra usage is covering replies: work goes on, it costs money now. */
        @Immutable data class PaidExtra(val until: At?)
    }
    data class Stopped(val trouble: AccountHindrance, val since: At, val occurrence: String, val says: String?, val resumesAt: At?) : AccountStanding
    data class Unrecognised(val state: String) : AccountStanding
}

@Immutable
data class ModelOut(val model: ModelRef, val endsAt: At?)

@Immutable
data class AllowanceWindow(val which: WindowKind, val lengthMinutes: Int, val usedPercent: Int, val resetsAt: At, val atLimit: Boolean) {
    /** At its limit it shows full, whatever the percent says. */
    val shownPercent: Int get() = if (atLimit) 100 else usedPercent
}

@Immutable
data class ModelAllowance(val model: ModelRef, val usedPercent: Int, val resetsAt: At, val atLimit: Boolean)

sealed interface PerModel {
    data class Read(val models: List<ModelAllowance>, val readAt: At) : PerModel
    data object Missing : PerModel
    data class Unrecognised(val state: String) : PerModel
}

/** Only windows that exist are present. Three things never look alike: no such window, nothing read yet, can't be trusted. */
sealed interface Allowance {
    data object NothingYet : Allowance
    data class NotMeasurable(val why: String) : Allowance
    data class Read(val windows: List<AllowanceWindow>, val readAt: At, val old: Boolean, val perModel: PerModel) : Allowance
    data class Unrecognised(val state: String) : Allowance
}

/** What the server keeps current: the two agents, and Copilot, which is no agent here (PROTOCOL.md §6.11). */
enum class KeptCurrent(val wire: String) { ClaudeCode("claude_code"), Codex("codex"), Copilot("copilot"), Unknown("") }

/** Keeping one program current, the same for all three. */
@Immutable
data class AgentUpdateState(
    /** `current`, `behind` or `cannot_tell`; the last is never shown as "up to date". */
    val standing: String,
    val newest: String?,
    val checkedAt: At?,
    /** null when a tap can update it; otherwise the command to run (or null) and why. */
    val notFromPhone: NotFromPhone?,
    /** The person's switch "keep it current". null: a server without `agent_upkeep`. */
    val switch: Switch?,
    /** Whether the agent updates itself in the background: `yes`, `no` or `cannot_tell`. */
    val itself: String,
    /** An update by the switch that waits for a quiet moment. */
    val waiting: Waiting?,
    val running: Running?,
    /** Newest first: the first is the last update. Empty: none seen. */
    val history: List<Past>,
    /** A version the switch doesn't try again. */
    val gaveUpOn: String?,
) {
    @Immutable data class NotFromPhone(val command: String?, val says: String)
    sealed interface Switch {
        data class Possible(val on: Boolean, /** The device that turned it on; null: off, or not known. */ val onBy: String? = null) : Switch
        data class Impossible(val why: String, val says: String, val command: String?) : Switch
    }
    /** [toldAt]: when the person was told that no quiet moment comes. */
    @Immutable data class Waiting(val since: At, val toldAt: At?)
    @Immutable data class Running(val from: String, val startedAt: At)
    /** [how]: `tap`, `switch`, `itself`, `elsewhere`. [result] is judged by the version found afterwards. */
    @Immutable data class Past(val from: String, val to: String, val at: At, val how: String, val result: String, val says: String?)
}

/** A program that is kept current and used for nothing else. Never offered as an agent. */
@Immutable
data class CompanionStatus(val program: String, /** null: it couldn't be read. */ val version: String?, val update: AgentUpdateState)

@Immutable
data class AgentOnServer(
    val agent: AgentKind,
    /** null = not installed. */
    val version: String?,
    /** null = ready. */
    val notReady: NotReady?,
    val account: AccountStanding,
    val modelsOut: List<ModelOut>,
    val allowance: Allowance,
    /** null = not known: nothing is said. */
    val signInEnds: SignInEnds?,
    val usualCaution: Caution,
    val update: AgentUpdateState,
    /** null = never read. */
    val health: HealthSummary?,
    val jobsBehind: Int,
) {
    @Immutable data class NotReady(val why: String, val says: String, val command: String?)
    @Immutable data class SignInEnds(val reported: At, val earliest: At)
    @Immutable data class HealthSummary(val readAt: At, val canReport: Boolean, val problems: Int)
}

enum class ProviderKind(val wire: String) { AnthropicCompatible("anthropic_compatible"), /** A key for Anthropic itself; it has no address here. */ AnthropicKey("anthropic_key"), OpenRouter("openrouter"), Subscription("subscription"), Unknown("") }

@Immutable
data class ProviderHindrance(val kind: Kind, val since: At, val until: At?, val sessionsWaiting: Int, val occurrence: String, /** The provider's own short sentence. */ val says: String?) {
    /** By the person's errand: the key, the address, the money, the cap, waiting, nobody can say. */
    enum class Kind(val wire: String) { KeyTurnedDown("key_refused"), AddressWrong("address_wrong"), Empty("empty"), CapReached("cap_reached"), Paused("paused"), Silent("silent"), Other("other"), Unknown("") }
}

/** Each amount null when it can't be learnt; never shown as zero. */
@Immutable
data class Credit(val readAt: At, val freeRequestsLeftToday: Int?, val keyRemaining: Money?, val spentToday: Money?)

@Immutable
data class ProviderPicks(val main: String?, val large: String?, val middle: String?, val small: String?)

@Immutable
data class Provider(
    val address: String?,
    /** Only whether a key is stored: the key never reaches a device. */
    val hasKey: Boolean,
    val models: ProviderPicks,
    val name: String,
    val kind: ProviderKind,
    val credit: Credit?,
    val sessionsUsing: Int,
    val trouble: ProviderHindrance?,
    val id: ProviderId,
    val revision: String,
    /** The one of the server's services it was set up as; null: an address of the person's own. */
    val serviceId: String? = null,
)

/** What trying a key said (it asks no model and costs nothing). A key that couldn't be tried is never shown as working or as refused. */
sealed interface KeyCheck {
    /** [models]: what it offers, where it said so. [noList]: it answers, but doesn't say which models it has; then their names are typed. */
    data class Works(val credit: Credit?, val models: List<ModelRef>? = null, val noList: Boolean = false) : KeyCheck
    data class KeyTurnedDown(val says: String?) : KeyCheck
    data class AddressWrong(val says: String?) : KeyCheck
    data class Empty(val says: String?, val credit: Credit?) : KeyCheck
    data class CapReached(val says: String?, val credit: Credit?) : KeyCheck
    /** Nothing is known of the key. */
    data class KeyUntried(val why: Why, val says: String?, val retryAfterSeconds: Int?) : KeyCheck {
        enum class Why(val wire: String) { NoAnswer("no_answer"), Paused("paused"), ServiceFault("service_fault"), Unknown("") }
    }
    data class Unrecognised(val result: String) : KeyCheck
}

/** A key the person typed, held only until sent. Never written anywhere or restored with a screen. */
sealed interface KeyInput {
    data class Typed(val key: CharArray) : KeyInput
    data object Keep : KeyInput
    data object None : KeyInput
}

/** One sign-in on one server, the same on every device. */
@Immutable
data class SignIn(val attemptId: AttemptId, val forPlan: Boolean, val startedAt: At, val endsAt: At, val replacing: Boolean, val step: Step) {
    sealed interface Step {
        data object Starting : Step
        data class Page(val address: String, val windowPossible: Boolean) : Step
        data object Checking : Step
        /** The agent itself said that it is signed in. */
        data object Done : Step
        /** Nothing begins again by itself: another page is asked for with [StartSignIn]. */
        data class Ended(val why: Why, val says: String?) : Step {
            enum class Why(val wire: String) { AgentFailed("agent_failed"), Cancelled("cancelled"), CodeRefused("code_refused"), NotAllowed("not_allowed"), OutOfTime("out_of_time"), ServerRestarted("server_restarted"), Unknown("") }
        }
        /** Shown as under way, with Cancel. */
        data class Unrecognised(val at: String) : Step
    }
}

/** What became of a pasted code. */
sealed interface CodeOutcome {
    data object Taken : CodeOutcome
    /** Only part of it was pasted; the page is still good. */
    data object Incomplete : CodeOutcome
    /** It belongs to an earlier attempt's page; this one is still good. */
    data object OldPage : CodeOutcome
    /** The agent refused it, in these words, and its page is closed with that. */
    data class Refused(val says: String) : CodeOutcome
    data class NotAllowed(val says: String) : CodeOutcome
    data object Over : CodeOutcome
    data class Unrecognised(val kind: String) : CodeOutcome
}

@Immutable
data class ModelChoice(
    val model: ModelRef,
    val purpose: String?,
    val contextTokens: Long?,
    val priceIn: Money?,
    val priceOut: Money?,
    val free: Boolean,
    val weekUsedPercent: Int?,
    val weekAtLimit: Boolean?,
    val hasNewer: Boolean,
    val efforts: List<String>?,
    /** `family`: newer than the server knows; its size is its family's and it has no price. null: not said. */
    val contextFrom: String? = null,
    /** The price once more than [PriceAbove.tokens] go in. */
    val priceAbove: PriceAbove? = null,
) {
    @Immutable data class PriceAbove(val tokens: Long, val priceIn: Money, val priceOut: Money)
}

@Immutable
data class ModelsToPick(
    /** What one gets who chooses nothing. */
    val usual: ModelRef,
    /** In the order they are to be shown. */
    val models: List<ModelChoice>,
    val efforts: List<String>,
    val readAt: At,
    /** The effort one gets who chooses none; null: not said. */
    val usualEffort: String? = null,
    /** The server's sentence, when this isn't the list as it is now; a start needs no list. */
    val gap: String? = null,
)

/** What a session has used. */
@Immutable
data class SessionUse(val memory: Memory, val tokens: Tokens?, val cost: Cost?, val costUnsaid: String?, val usesPlanWindows: Boolean, val readAt: At) {
    sealed interface Memory {
        data class Share(val percent: Int, val certain: Boolean) : Memory
        /** e.g. just condensed: unknown until the next reply, never 0%. */
        data class Unknown(val why: String) : Memory
    }
    @Immutable data class Tokens(val fresh: Long, val written: Long, val reread: Long, val output: Long)
    @Immutable data class Cost(val amount: Money, val saidByAgent: Boolean, val partlyUnpriced: Boolean)
}

/**
 * What the agents of one server did (PROTOCOL.md §6.10). Every `seconds` is work: while a session or a helper of it worked, once, and an hour in which
 * three sessions worked counts three. So it may be added up over sessions and over servers. Days are `YYYY-MM-DD` by the server's calendar.
 */
@Immutable
data class ActivityReport(
    /** `fortnight` or `year`. */
    val period: String,
    val readAt: At,
    val timeZone: String,
    val from: String,
    val to: String,
    /** The first day this server counted. Later than [from]: nobody knows what was before it. */
    val countedFrom: String,
    val worked: Worked,
    /** In order: a fortnight by the day, a year by the week. */
    val stretches: List<Stretch>,
    /** For a fortnight: the work of each whole week before it, the latest first. */
    val weeksBefore: List<Long>,
    val where: Where,
    val agents: List<OfAgent>,
    val tokens: Tokens,
    val you: You,
) {
    @Immutable data class Worked(val sessions: Int, val seconds: Long)
    @Immutable data class Stretch(val from: String, val seconds: Long)
    @Immutable data class Where(val projects: List<Project>, val otherProjects: Others?, val kinds: List<Steps>, val helperSteps: Long)
    @Immutable data class Project(val name: String, val folder: String, val seconds: Long)
    @Immutable data class Others(val count: Int, val seconds: Long)
    @Immutable data class Steps(val kind: String, val steps: Long)
    @Immutable data class OfAgent(val agent: AgentKind, val seconds: Long, val limitTimes: Int, val limitSeconds: Long)
    @Immutable data class Tokens(val read: Long, val written: Long)
    @Immutable data class You(val messages: Int, val waits: Int, val waitedSeconds: Long)
}

@Immutable
data class HealthReport(
    val readAt: At,
    val version: String,
    /** "No problems" may be said only when true. */
    val canReport: Boolean,
    val problems: List<Problem>,
    val moreProblems: Int,
    val signIn: String?,
    val model: String?,
    val settingsInForce: List<Pair<String, String>>,
    val toolServers: List<Pair<String, String>>,
) {
    @Immutable data class Problem(val file: String?, val says: String)
}
