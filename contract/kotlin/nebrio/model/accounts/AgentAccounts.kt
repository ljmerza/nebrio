/**
 * Several accounts for each agent (T-3 as §13 has it; `ts/agent-accounts.ts`; PROTOCOL.md §11.5). Each is a configuration
 * folder of the agent's own that the agent signed in to by itself. No part of a sign-in is ever here.
 */
package nebrio.model.accounts

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.At

/** What of the usual folder's setup an added account may share. */
enum class SharedPart(val wire: String) { Instructions("instructions"), Settings("settings"), Skills("skills"), ToolServers("tool_servers"), Unknown("") }

/** [leftOut]: names only, never a value. */
@Immutable
data class Shared(val part: SharedPart, val how: How, val leftOut: List<String>) {
    enum class How(val wire: String) { CopiedOnce("copied_once"), Follows("follows"), Unknown("") }
}

/** The agent's own sign-in while it runs, in a terminal the person sees. */
@Immutable
data class SigningIn(val attemptId: String, val startedAt: At, val endsAt: At, val step: Step) {
    sealed interface Step {
        data object Starting : Step
        /** [page]: what the agent asks to open; null: it hasn't printed one, and the terminal shows what it wants. */
        data class InTerminal(val page: String?) : Step
        data object Checking : Step
        data class Done(val at: At) : Step
        data class Failed(val why: Why, val says: String?) : Step
        /** Shown as under way, with its terminal. */
        data class Unrecognised(val kind: String) : Step
    }
    enum class Why(val wire: String) { Closed("closed"), NotAllowed("not_allowed"), Stopped("stopped"), TimedOut("timed_out"), Other("other"), Unknown("") }
}

/** As the agent itself says when asked. [Unknown] is shown as [NotKnown], never as signed out. */
enum class SignedIn(val wire: String) { NotKnown("not_known"), NotMade("not_made"), Yes("signed_in"), No("signed_out"), Unknown("") }

@Immutable
data class AgentAccount(
    val accountId: String, val name: String,
    /** The folder the agent uses by itself; never removed from here. */
    val usual: Boolean,
    val main: Boolean,
    /** New sessions start with it. */
    val inUse: Boolean,
    val state: SignedIn,
    /** Half covered; null: the agent didn't say. */
    val whose: String?,
    val plan: String?, val endsAt: At?, val askedAt: At?, val says: String?,
    /** Sessions that stay with it until they are restarted. */
    val running: Int,
    val folder: String, val shares: List<Shared>, val addedAt: At?, val latestUseAt: At?, val signingIn: SigningIn?,
)

/** What the isolated sessions of this agent are signed in with: once, for all of them. What runs in one can use the sign-in in it, and the app says so. */
@Immutable
data class IsolatedSignIn(
    val state: SignedIn, val whose: String?, val plan: String?, val endsAt: At?, val askedAt: At?, val says: String?, val signingIn: SigningIn?,
)

/** [isolated] null: no isolated sessions here with this agent. [cannotAdd] null: one can be added. */
@Immutable
data class AccountsOfAgent(val agent: AgentKind, val revision: String, val accounts: List<AgentAccount>, val isolated: IsolatedSignIn?, val cannotAdd: CannotAdd?) {
    @Immutable data class CannotAdd(val why: Why, val says: String) {
        enum class Why(val wire: String) { Managed("managed"), NotInstalled("not_installed"), SetOutside("set_outside"), TooOld("too_old"), Unknown("") }
    }
}

/** Where the agent's sign-in is to run. */
sealed interface SignInPlace {
    data class Account(val accountId: String) : SignInPlace
    data object Isolated : SignInPlace
}

/** Beside a session: whose folder it runs with. */
@Immutable
data class AccountOfSession(val accountId: String, val name: String, /** Since then: going on needs another account. */ val removed: Boolean = false)
