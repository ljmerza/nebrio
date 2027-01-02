package nebrio.manage

import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId

/**
 * What managing offers Home and the session screens: one line of allowance per server (of the agent used most there, [agentInFront]),
 * one card of account trouble per server and agent, and every other card about who pays, what is left, the agent's
 * health and the server's own update, worded once here. Home draws the cards, puts them away and brings them back
 * (Home keeps the dismissals); a card's button comes back here through [act].
 */
interface Standing {
    fun allowance(server: ServerKey): StateFlow<AllowanceLine?>
    /** The same for each agent there, for whoever has to choose among them ([allowance]: the one used most there). */
    fun allowances(server: ServerKey): StateFlow<List<AllowanceLine>>
    /** What the usage sheet shows of [server]: a block for each agent there, or for each account where an agent says so. */
    fun usage(server: ServerKey): StateFlow<List<UsageBlock>>
    /** "Claude Code: next allowance 14:20" and its like, for Home's cards and a stopped session alike. */
    fun trouble(server: ServerKey, agent: AgentKind): StateFlow<TroubleCard?>
    /**
     * Every card managing has about [server] for Home, most pressing first: each agent's account (the same as [trouble]),
     * paid extra usage, a sign-in ending, the agent's health, providers in trouble, a provider removed, the server's
     * own update failing. Marked old with the picture while the server is away.
     */
    fun cards(server: ServerKey): StateFlow<List<TroubleCard>>
    /** A card's button was pressed (on Home, a stopped session, a page): managing carries it out. False = nothing it can do. */
    fun act(server: ServerKey, action: TroubleAction): Boolean
}

/** [fill] 0…1, null when there is nothing to draw (nothing read yet, not measurable). [standing]: how full and until when, for the standing notification; null: not known. */
@Immutable
data class AllowanceLine(val agent: AgentKind, val short: String, val spoken: String, val fill: Double?, val warn: Boolean, val spent: Boolean, val standing: String? = null)

/** One agent's usage as the sheet shows it. [plan]: what it is paid by, short ("Max"). [note]: why there are no [limits], or that what is shown is old. */
@Immutable
data class UsageBlock(val agent: AgentKind, val name: String, val plan: String?, val limits: List<UsageLimit>, val note: String?)

/** One limit: its name and how much is used, with the day of a long one ([day]), then how that stands to an even spread, and when each resets. */
@Immutable
data class UsageLimit(val name: String, val percent: Int, val used: String, val day: String?, val pace: String?, val over: Boolean, val resetsIn: String?, val resetsAt: String?, val spoken: String)

/**
 * One card. An empty [dismissKey] means it can't be put away now (a sign-in is under way in it, or it needs the
 * person). A key may end in `@<time>`, the end of a limit: whether a dismissal still
 * holds when only that has moved is `Notices.putAway`'s to say. [urgent]: it needs the person (money, sign-in, plan, hold), not only time.
 */
@Immutable
data class TroubleCard(
    val dismissKey: String,
    val title: String,
    val lines: List<String>,
    val actions: List<TroubleAction>,
    val kind: Kind = Kind.Account,
    val agent: AgentKind? = null,
    val urgent: Boolean = false,
    val spoken: String = (listOf(title) + lines).joinToString(". ") + ".",
) {
    enum class Kind { Account, PaidExtra, Provider, ProviderGone, SignInEnding, Health, ServerUpdate }
}

/**
 * A card's button, with what it is about: the agent, the session ([OpenSession]), the sessions to move to
 * another provider ([MoveSessions]; none named: all that this agent's trouble stopped), the page ([OpenPage], only `https://`), the command to copy.
 */
@Immutable
data class TroubleAction(
    val label: String,
    val does: Does,
    val agent: AgentKind? = null,
    val session: SessionId? = null,
    val sessions: List<SessionId> = emptyList(),
    val url: String? = null,
    val command: String? = null,
) {
    enum class Does { CopyCommand, MoveSessions, OpenAccounts, OpenPage, OpenProviders, OpenServerPage, OpenSession, SignIn, TryAgain }
}
