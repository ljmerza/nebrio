package nebrio.manage

import androidx.compose.runtime.Immutable
import nebrio.model.accounts.EntryKind
import nebrio.model.accounts.EntryState
import nebrio.model.accounts.ISOLATED_SIGN_IN
import nebrio.model.accounts.RunsOn
import nebrio.model.accounts.RunsOnEntry
import nebrio.model.common.AgentKind
import nebrio.model.connection.ServerPicture
import nebrio.model.sessions.SessionSummary
import nebrio.talk.Offer
import nebrio.talk.SessionAccounts
import nebrio.talk.Visible

/** The words of "What Claude Code runs on". What is said of a service itself comes from the server, whose list it is. */
object WordsRunsOn {
    const val title = "What Claude Code runs on"
    const val intro = "Each session runs on one of these. None is ever switched by itself."
    const val forNew = "For new sessions"
    const val bring = "Add"
    const val whatIsIt = "What is it?"
    const val pick = "Runs on"
    fun on(name: String) = "Runs on “$name”"

    fun kind(k: EntryKind): String = when (k) {
        EntryKind.AnthropicKey -> "Anthropic API key"
        EntryKind.OpenRouter -> "OpenRouter"
        EntryKind.OwnAddress -> "Custom endpoint"
        EntryKind.OwnSetup -> "Set up on the computer"
        EntryKind.Service -> "Service"
        EntryKind.Subscription -> "Claude subscription"
        EntryKind.Unknown -> nebrio.home.WordsHome.newer
    }
    /** In one word, before its name: "Account: Home". */
    fun sort(k: EntryKind): String = when (k) {
        EntryKind.Subscription -> "Account"
        EntryKind.AnthropicKey -> "API key"
        else -> kind(EntryKind.Service)
    }
    fun adds(k: EntryKind): String = when (k) {
        EntryKind.Subscription -> "Claude Code signs in to it itself."
        EntryKind.AnthropicKey -> "Billed by usage, apart from any subscription."
        EntryKind.OpenRouter -> "Paid from your credit there."
        EntryKind.Service -> "Choose it from a list."
        EntryKind.OwnAddress -> "You enter the address and the key."
        EntryKind.OwnSetup, EntryKind.Unknown -> ""
    }
    const val otherService = "Another service"
    fun state(s: EntryState): String = when (s) {
        EntryState.Ready -> "Ready"
        EntryState.SignedOut -> "Signed out"
        EntryState.Trouble -> "Has a problem"
        EntryState.NotKnown -> "Not tested yet"
        EntryState.Unknown -> nebrio.home.WordsHome.newer
    }

    fun useAsk(name: String) = "Start new sessions on “$name”?"
    const val removedFirst = "New sessions start on this one. Choose another for them first."

    const val ownSees = "Whoever runs that address sees what you and Claude Code write."
    const val ownPaid = "If it costs anything, you pay whoever runs it."
    const val ownNote = "It may not do everything Claude Code does with Anthropic's own models."
    const val services = "Choose a service"
    const val servicesLost = "The list of services couldn't be loaded. You can enter an address and a key instead."
    const val noList = "It doesn't list its models. Type their names as the service gives them."
    const val typeModels = "Choose from its models, or type a name."
    const val otherKind = "Choose another type"

    const val isolatedOwn = "Their own sign-in"
    const val isolatedOwnSays = "The isolated sessions share it."
    const val moveTitle = "Move to another account or service"
    const val moveSays = "Before it moves you see what is sent, who reads it and who bills it."
    const val moveNone = "There is nothing else to move to. Add it to the list first."
    const val removedMeanwhile = "That one was removed meanwhile. Choose again."
}

/** One of the list that isn't a subscription (those have [AgentAccountLine]). [facts]: where it sends to, its models, its key, what is left there. */
@Immutable data class EntryLine(val entryId: String, val name: String, val what: String, val paid: String, val forNew: Boolean, val state: String, val needsLook: Boolean, val says: String?,
    val facts: List<String>, val running: String?, val notIsolated: String?, val use: Offer, val change: Offer, val remove: Offer, val press: Press, val spoken: String)

/** What can be added. */
@Immutable data class AddChoice(val kind: EntryKind, val label: String, val means: String)

/** One to run a session on, in the start's sheet and where one is moved. [says]: what it is, who is paid. */
@Immutable data class EntryPick(val entryId: String, val name: String, val says: String, val chosen: Boolean, val offer: Offer, /** "Account", "API key" or "Service": what it is, before its name. */ val sort: String = WordsRunsOn.sort(EntryKind.Subscription))

/** What the pages, the sheets and the cards read of the one list. Pure. */
object Entries {
    /** By what most people have; OpenRouter stands among the services on the server's list, and here since it is asked for by name. */
    val Adds = listOf(EntryKind.Subscription, EntryKind.AnthropicKey, EntryKind.OpenRouter, EntryKind.Service, EntryKind.OwnAddress)
        .map { AddChoice(it, if (it == EntryKind.Service) WordsRunsOn.otherService else WordsRunsOn.kind(it), WordsRunsOn.adds(it)) }

    /** The list for [agent]; null: a server without it, or another agent. */
    fun of(p: ServerPicture?, agent: AgentKind?): RunsOn? = p?.runsOn?.takeIf { agent == AgentKind.ClaudeCode }

    /** The id of what [s] runs on; null: the server didn't say. */
    fun idOf(s: SessionSummary): String? =
        if (s.providerId.value != Subscription) s.providerId.value else if (s.sealed != null) ISOLATED_SIGN_IN else s.account?.accountId

    fun says(e: RunsOnEntry): String = listOf(WordsRunsOn.kind(e.kind), if (e.kind == EntryKind.Subscription) "" else Visible.line(e.paid)).filter { it.isNotBlank() }.joinToString(" · ")

    /** Ids the older requests know as a provider: not a subscription, nor the usual folder's own setup. */
    fun provider(e: RunsOnEntry): Boolean = e.kind != EntryKind.Subscription && e.kind != EntryKind.OwnSetup

    /**
     * What [s] runs on, by name. [always]: on its page; else only where the list has more than one. A session that a limit of its subscription
     * holds up names none, as everywhere. Null: nothing to say.
     */
    fun name(s: SessionSummary, p: ServerPicture?, always: Boolean): String? {
        val l = of(p, s.agent) ?: return null
        if (!always && l.entries.size < 2) return null
        if (s.providerId.value != Subscription) return Visible.line(l.entries.firstOrNull { it.entryId == s.providerId.value }?.name ?: s.providerName)
        if (SessionAccounts.heldUp(s)) return null
        if (s.sealed != null) return WordsRunsOn.isolatedOwn
        val a = s.account ?: return null
        return Visible.line(l.entries.firstOrNull { it.entryId == a.accountId }?.name ?: a.name).let { if (a.removed) nebrio.talk.WordsSessionAccounts.removed(it) else it }
    }

    /** Where [s] can go. At its subscription's limit no other subscription is in it: the server refuses it, and nothing here names one as the way out. */
    fun toMoveTo(s: SessionSummary, p: ServerPicture?): List<EntryPick> {
        val l = of(p, s.agent) ?: return emptyList(); val own = idOf(s); val held = SessionAccounts.heldUp(s) && s.providerId.value == Subscription
        val picks = l.entries.filter { it.entryId != own && !(held && it.kind == EntryKind.Subscription) }.map { pick(it, s.sealed != null, false) }
        return if (s.sealed != null && own != ISOLATED_SIGN_IN) listOf(isolatedOwn(false)) + picks else picks
    }

    /** What a new session can run on. [chosen]: what the person picked; null: what holds without a word. */
    fun toStartOn(l: RunsOn, isolated: Boolean, chosen: String?): List<EntryPick> {
        val picks = l.entries.map { pick(it, isolated, it.entryId == (chosen ?: if (isolated) null else l.entries.firstOrNull { e -> e.forNew }?.entryId)) }
        return if (isolated) listOf(isolatedOwn(chosen == null || chosen == ISOLATED_SIGN_IN)) + picks else picks
    }

    private fun isolatedOwn(chosen: Boolean) = EntryPick(ISOLATED_SIGN_IN, WordsRunsOn.isolatedOwn, WordsRunsOn.isolatedOwnSays, chosen, Offer.Yes)
    private fun pick(e: RunsOnEntry, isolated: Boolean, chosen: Boolean): EntryPick {
        val why = if (isolated) e.notIsolated?.let(Visible::line) else null
        val offer = if (why != null) Offer.no(why) else if (e.kind == EntryKind.Subscription && e.state == EntryState.SignedOut) Offer.no(WordsAgentAccounts.signInFirst) else Offer.Yes
        return EntryPick(e.entryId, Visible.line(e.name), says(e), chosen, offer, WordsRunsOn.sort(e.kind))
    }

    /** The id the older messages use for "whatever the agent is signed in to". */
    const val Subscription = "subscription"
}
