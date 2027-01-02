package nebrio.talk

import androidx.compose.runtime.Immutable
import nebrio.manage.WordsAgentAccounts
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.AgentAccount
import nebrio.model.accounts.SignedIn
import nebrio.model.connection.ServerPicture
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.Wall

/** One account a session can go on with. [own]: the one it has. */
@Immutable data class AccountChoice(val accountId: String, val name: String, val whose: String?, val own: Boolean, val chosen: Boolean, val offer: Offer, val spoken: String)
/** "Which account?", asked before a session is started afresh or picked up. Nothing is sent before [yes]. */
@Immutable data class AccountQuestion(val title: String, val says: String, val choices: List<AccountChoice>, val go: Offer, val yes: String, val no: String, val spoken: String) {
    val chosen: AccountChoice? get() = choices.firstOrNull { it.chosen }
}

object WordsSessionAccounts {
    fun with(name: String) = "Account “$name”"
    const val ask = "Which account?"
    fun differs(own: String, inUse: String) = "“$own” has this session, “$inUse” the new ones. With another account the conversation moves into a new session; the old one is kept."
    fun gone(own: String) = "Its account, “$own”, was removed. With the one you choose the conversation moves into a new session; the old one is kept."
    fun removed(name: String) = "$name (removed)"
    const val own = "Current"
    const val yes = "Continue"
    const val pickOne = "Choose one of them."
    const val changed = "Nothing was sent: the accounts have changed meanwhile. Check them again."
}

/**
 * Which account a session has and may go on with. Pure. A session
 * that a limit, or anything of its account but being signed out, holds up names no account and is asked nothing about one: it
 * waits for its own.
 */
object SessionAccounts {
    private fun of(s: SessionSummary, p: ServerPicture?): AccountsOfAgent? = p?.accounts?.firstOrNull { it.agent == s.agent }

    private fun limits(t: AccountHindrance) = t !is AccountHindrance.SignIn
    /** Held up by its account, a model's share, money, or something only a newer server knows. */
    fun heldUp(s: SessionSummary): Boolean = s.stop?.wall?.let { !(it is Wall.Account && !limits(it.trouble)) } == true
    /** The same of the agent itself, on the account in use: then nothing leads from one account to another either. */
    private fun agentHeldUp(s: SessionSummary, p: ServerPicture?) = (p?.agents?.get(s.agent)?.account as? AccountStanding.Stopped)?.let { limits(it.trouble) } == true

    /** Its account's name, where the agent has more than one (or had: a removed one is still what it runs with). Null: nothing to tell apart, or not known. */
    fun name(s: SessionSummary, p: ServerPicture?): String? {
        val a = s.account ?: return null; val l = of(s, p) ?: return null
        val listed = l.accounts.firstOrNull { it.accountId == a.accountId }
        if (listed != null && !a.removed && l.accounts.size < 2 || heldUp(s)) return null
        return Visible.line(listed?.name ?: a.name).let { if (a.removed) WordsSessionAccounts.removed(it) else it }
    }

    /** Null: nothing to ask, it goes on with its own. [chosen]: what the person picked meanwhile; null: the one in use, chosen beforehand. */
    fun question(s: SessionSummary, p: ServerPicture?, title: String, chosen: String? = null): AccountQuestion? {
        val a = s.account ?: return null; val l = of(s, p) ?: return null
        if (heldUp(s) || agentHeldUp(s, p)) return null
        val inUse = l.accounts.firstOrNull { it.inUse } ?: return null
        // The server says that it was removed; it is no choice, also while a list from before still has it.
        val own = l.accounts.firstOrNull { it.accountId == a.accountId && !a.removed }
        if (own != null && own.inUse) return null
        fun can(k: AgentAccount) = when { k === own -> Offer.Yes; k.state == SignedIn.No || k.state == SignedIn.NotMade -> Offer.no(WordsAgentAccounts.state(k.state, s.agent)); else -> Offer.Yes }
        val pick = (chosen ?: inUse.accountId).takeIf { id -> l.accounts.any { it.accountId == id && can(it).can && !(a.removed && id == a.accountId) } } ?: own?.accountId
        val choices = l.accounts.filter { !a.removed || it.accountId != a.accountId }.sortedByDescending { it.inUse }.map { k ->
            val n = Visible.line(k.name); val whose = k.whose?.let(Visible::line); val o = can(k)
            AccountChoice(k.accountId, n, whose, k === own, k.accountId == pick, o, listOfNotNull(n, whose, if (k === own) WordsSessionAccounts.own else null, if (k.inUse) WordsAgentAccounts.inUse else null, o.why).joinToString(", "))
        }
        val says = if (own == null) WordsSessionAccounts.gone(Visible.line(a.name)) else WordsSessionAccounts.differs(Visible.line(own.name), Visible.line(inUse.name))
        return AccountQuestion(title, says, choices, if (pick == null) Offer.no(WordsSessionAccounts.pickOne) else Offer.Yes, WordsSessionAccounts.yes, Words.confirmNo(), "$title $says")
    }

    /** What goes with the request: null for its own, which is what the server means by itself. */
    fun toSend(q: AccountQuestion): String? = q.chosen?.takeIf { !it.own }?.accountId
}
