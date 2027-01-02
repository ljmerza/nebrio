package nebrio.manage

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.isolated.IsolatedStart
import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.AgentAccount
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignInPlace
import nebrio.model.accounts.SignedIn
import nebrio.model.accounts.SigningIn
import nebrio.model.common.AgentKind
import nebrio.model.common.Confirmation
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.wire.AddAccount
import nebrio.model.wire.RemoveAccount
import nebrio.model.wire.RenameAccount
import nebrio.model.wire.SetMainAccount
import nebrio.model.wire.SignInToAccount
import nebrio.model.wire.StopAccountSignIn
import nebrio.model.wire.RemoveProvider
import nebrio.model.wire.UseAccount
import nebrio.model.wire.UseEntry
import nebrio.platform.Outside
import nebrio.platform.Ticker
import nebrio.talk.LinkTarget
import nebrio.talk.Links
import nebrio.talk.Offer
import nebrio.talk.TerminalPicture
import nebrio.talk.Visible
import nebrio.window.OwnerMind
import java.time.ZoneId

/** One part of the usual folder's setup: what it is, and that it follows or was copied once. [leftOut]: names, never a value. */
@Immutable data class SharedLine(val label: String, val how: String, val leftOut: String?)
/** While adding: one part to share, or not. Nothing is chosen until the person does. */
@Immutable data class ShareChoice(val part: SharedPart, val label: String, val means: String, val chosen: Boolean)
@Immutable data class AddingAccount(val name: String, val nameWrong: String?, val shares: List<ShareChoice>, val note: String, val add: Offer, val press: Press)

/** The page the agent asks to open. Draw [host] plainly before anything opens; [address] is the whole of it. */
@Immutable data class SignInPage(val host: String, val label: String, val says: String, val address: String) { override fun toString() = "SignInPage($host)" }
/** The agent's own sign-in as it goes on, or how the last one ended ([over]). */
@Immutable data class SigningInPicture(val attemptId: String, val words: String, val page: SignInPage?, val timeLeft: String?, val terminal: Offer, val stop: Offer, val press: Press, val over: Boolean, val spoken: String)

@Immutable data class AgentAccountLine(val accountId: String, val name: String, val whose: String?, val plan: String?, /** In use, main, usual folder. */ val marks: List<String>,
    val state: String, /** Null: signed in, signed out or the agent didn't say; [SignedIn.No] alone is signed out. */ val needsSigningIn: Boolean, val says: String?, val ends: String?, val asked: String?, val running: String?,
    val folder: String, val shares: List<SharedLine>, val whyShared: String?, val signingIn: SigningInPicture?,
    val use: Offer, val signIn: Offer, val signInKey: String, val rename: Offer, val makeMain: Offer, val remove: Offer, val press: Press, val spoken: String, /** In the one list: what it is, who is paid. */ val what: String? = null, val paid: String? = null)

/** The isolated sessions' own sign-in. [warns] is always drawn, whole, beside [signIn] (TS-88). */
@Immutable data class InsideSignInPicture(val title: String, val says: String, val warns: String, val state: String, val needsSigningIn: Boolean, val whose: String?, val plan: String?, val note: String?, val asked: String?,
    val signingIn: SigningInPicture?, val signIn: Offer, val signInKey: String, val press: Press, val spoken: String)

/** [known] false: this server doesn't announce `accounts`; draw the older page alone ([AgentAccountPage]). */
@Immutable data class AgentAccountsPicture(val title: String, val serverName: String, val agent: String, val intro: String, val known: Boolean, /** Why it is as it is: not connected, forgotten, too old. */ val state: String?,
    val accounts: List<AgentAccountLine>, val isolated: InsideSignInPicture?, val add: Offer, val addLabel: String, val adding: AddingAccount?, val question: YesQuestion?,
    /** A sign-in's terminal is up: draw it over the page, and keep the screen out of screenshots and the list of running apps. */
    val terminal: TerminalPicture, val terminalNote: String, val secure: Boolean,
    /** What else Claude Code can run on here, beside its subscriptions; null: a server without the one list. */
    val entries: List<EntryLine>? = null,
    /** "Add" was pressed, and it isn't said yet what it is. A subscription goes on to [adding], the rest to the form. */
    val choosing: List<AddChoice>? = null,
    /** Whether another subscription can be added now, and why not. */
    val addAccount: Offer = add)

/**
 * One agent's accounts on one server and the
 * isolated sessions' own sign-in. Adding, signing in, using and removing make sure of the owner first; then the server asks what it asks.
 * Nothing here is ever done but by a press.
 */
class AgentAccountsScreen internal constructor(private val link: ServerLink, val server: ServerKey, val agent: AgentKind, private val owner: OwnerMind, ticker: Ticker, private val zone: ZoneId, private val outside: Outside, parent: CoroutineScope,
    desktop: Boolean = false) : ScreenMind(parent) {
    private data class Form(val name: String = "", val shares: Set<SharedPart> = emptySet())
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    private val form = MutableStateFlow<Form?>(null)
    private val choosing = MutableStateFlow(false)
    /** What is left at OpenRouter, as read when the page opened; a reading that failed isn't in it, and no zero is shown for it. */
    private val credits = MutableStateFlow<Map<ProviderId, nebrio.model.accounts.Credit>>(emptyMap())
    val terminal = SignInTerminal(scope, link, server, agent, desktop)
    /** Attempts begun with this page: their terminal opens without asking for the owner once more. */
    private val begun = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val isolatedKey = "#isolated"; private val addKey = "#add"
    private val W get() = WordsAgentAccounts

    val picture: StateFlow<AgentAccountsPicture> = scope.picture(view, ticker.now, scope.picture(doing.presses, doing.question) { _, q -> q }.let { q -> scope.picture(q, doing.presses) { a, b -> a to b } }, scope.picture(form, terminal.picture, scope.picture(choosing, credits) { c, r -> c to r }) { f, t, c -> Triple(f, t, c) }) { v, now, q, ft -> draw(v, now, q.first, ft.first, ft.second, ft.third) }

    private fun of(v: ServerView?): AccountsOfAgent? = v?.picture?.accounts?.firstOrNull { it.agent == agent }
    private fun account(id: String) = of(view.value)?.accounts?.firstOrNull { it.accountId == id }
    private fun attempts(l: AccountsOfAgent?): List<SigningIn> = l?.accounts.orEmpty().mapNotNull { it.signingIn } + listOfNotNull(l?.isolated?.signingIn)
    private fun line(id: String) = picture.value.accounts.firstOrNull { it.accountId == id }

    // ---- adding

    /** The one list, where the server has it and this is Claude Code. */
    private fun runs(v: ServerView?) = Entries.of(v?.picture, agent)

    init { scope.launch {
        for (p in view.value?.let { v -> if (runs(v) != null) v.picture?.providers else null }.orEmpty()) if (p.kind == nebrio.model.accounts.ProviderKind.OpenRouter && p.hasKey) {
            val r = link.act(server) { id, c -> nebrio.model.wire.ReadCredit(id, p.id, c) }
            if (r is Acted.Ok) credits.update { it + (p.id to r.value) }
        }
    } }

    /** With the one list it is asked first what it is ([choose]). */
    fun startAdding() { if (picture.value.add.can) { if (runs(view.value) != null) choosing.value = true else beginAccount() } }
    private fun beginAccount() { doing.clear(addKey); form.compareAndSet(null, Form()) }
    /** True: it is a subscription, and its form is here. False: the page opens the form for [kind]. */
    fun choose(kind: nebrio.model.accounts.EntryKind): Boolean {
        choosing.value = false
        if (kind != nebrio.model.accounts.EntryKind.Subscription) return false
        if (picture.value.addAccount.can) beginAccount()
        return true
    }
    fun cancelChoosing() { choosing.value = false }
    fun addName(text: String) { form.update { it?.copy(name = text) } }
    fun share(part: SharedPart, on: Boolean) { if (part != SharedPart.Unknown) form.update { it?.copy(shares = if (on) it.shares + part else it.shares - part) } }
    fun cancelAdding() { if (!doing.of(addKey).busy) form.value = null }
    /** The owner first, then the folder is made and its sign-in's terminal opens. What is sent is what was shown when it was pressed. */
    fun add() {
        val f = form.value ?: return
        if (picture.value.adding?.add?.can != true || nameWrong(f.name) != null) return
        val name = f.name.trim(); val shares = Parts.filter { it in f.shares }; val v = view.value ?: return
        sure(addKey, W.addAsk(name), W.addSays(agent, v.name, shares), W.addYes) {
            doing.go<AddAccount.Result>(addKey, { W.added }, ask(W.addAsk(name), W.addYes), ended = { a -> if (a is Acted.Ok) { form.value = null; show(a.value.attemptId) } }, refused = { r -> if (r.cause == Refusal.Cause.TooLarge) W.noRoomLeft(r.limit) else null }) { c ->
                link.act(server, c) { id, y -> AddAccount(id, agent, name, shares, y) } }
        }
    }
    /** What is wrong with a name, as it is typed; null: fine. [except]: the one being renamed. */
    fun nameWrong(name: String, except: String? = null): String? {
        val t = name.trim()
        if (t.isEmpty() || t.length > nebrio.model.common.Limits.ACCOUNT_NAME || '\n' in t || t.codePoints().anyMatch { Visible.hidden(it) }) return W.nameWrong
        val taken = of(view.value)?.accounts.orEmpty().any { it.accountId != except && it.name.equals(t, true) } || runs(view.value)?.entries.orEmpty().any { it.entryId != except && it.name.equals(t, true) }
        return if (taken) W.nameTaken else null
    }

    // ---- signing in

    fun signIn(id: String) {
        val k = account(id) ?: return; if (line(id)?.signIn?.can != true) return
        val name = Visible.line(k.name)
        begin(id, SignInPlace.Account(id), W.signInAsk(name), W.signInSays(agent, view.value?.name ?: WordsCommon.theServer, k.state == SignedIn.Yes))
    }
    /** The isolated sessions' own. What it means is said to the owner, and again whole by the server's question. */
    fun signInIsolated() { if (picture.value.isolated?.signIn?.can == true) begin(isolatedKey, SignInPlace.Isolated, W.isolatedAsk, W.isolatedSays(agent) + " " + W.isolatedWarns) }
    private fun begin(key: String, where: SignInPlace, title: String, says: String) = sure(key, title, says, W.signIn) {
        doing.go<SignInToAccount.Result>(key, { W.signInStarted }, ask(title, W.signIn), ended = { a -> if (a is Acted.Ok) show(a.value.attemptId) }) { c -> link.act(server, c) { id, y -> SignInToAccount(id, agent, where, y) } }
    }
    private fun show(attemptId: String) { begun += attemptId; terminal.close(); open(attemptId) }
    /** Its terminal is there once the agent's program runs: until then the answer has come and the event hasn't, or it is starting. */
    private fun open(attemptId: String) = terminal.open(attemptId) {
        var seen = false; var why: String? = null
        view.first { v ->
            val s = attempts(of(v)).firstOrNull { it.attemptId == attemptId }?.step
            val was = seen; if (s != null) seen = true
            why = when {
                v?.live != true -> WordsAgentAccounts.terminalLost
                s is SigningIn.Step.Done || s is SigningIn.Step.Failed || s == SigningIn.Step.Checking || s == null && was -> W.terminalOver
                else -> null
            }
            why != null || s is SigningIn.Step.InTerminal || s is SigningIn.Step.Unrecognised
        }
        why
    }
    /** The terminal of a sign-in that runs. One begun elsewhere asks for the owner: what is typed there decides whose account it is. */
    fun showTerminal(attemptId: String) {
        if (attempts(of(view.value)).none { it.attemptId == attemptId && running(it) } || view.value?.live != true) return
        if (attemptId in begun) open(attemptId) else sure(attemptId, W.terminalAsk(agent), W.terminalAskSays, W.showTerminal) { show(attemptId) }
    }
    /** Opens the page in the browser: only the very [page] that was drawn, and only while the server still has it. */
    fun openPage(page: SignInPage) {
        val p = picture.value; val now = p.accounts.mapNotNull { it.signingIn?.page } + listOfNotNull(p.isolated?.signingIn?.page)
        if (page in now) outside.openWeb(page.address)
    }
    fun stop(attemptId: String) { if (attempts(of(view.value)).any { it.attemptId == attemptId && running(it) }) doing.go(attemptId, { W.stopped }, ask(W.stop, W.stop)) { c -> link.act(server, c) { id, y -> StopAccountSignIn(id, attemptId, y) } } }

    // ---- using, naming, removing

    /** New sessions start on [id], of the one list. The server's own question says who is paid and what stays where it is. */
    private fun useEntry(id: String) {
        val l = runs(view.value) ?: return; val e = l.entries.firstOrNull { it.entryId == id } ?: return
        val can = line(id)?.use ?: picture.value.entries?.firstOrNull { it.entryId == id }?.use; if (can?.can != true) return
        val title = WordsRunsOn.useAsk(Visible.line(e.name))
        sure(id, title, W.useSays(l.entries.filter { it.entryId != id }.sumOf { it.running }), W.useYes) {
            doing.go<UseEntry.Result>(id, { W.used(it.running) }, ask(title, W.useYes)) { c -> link.act(server, c) { rid, y -> UseEntry(rid, id, l.revision, y) } } }
    }
    /** Takes one with a key off the list; what that means for its sessions is said first. */
    private fun removeEntry(id: String) {
        val p = view.value?.picture?.providers?.firstOrNull { it.id.value == id } ?: return
        if (picture.value.entries?.firstOrNull { it.entryId == id }?.remove?.can != true) return
        val name = Visible.line(p.name)
        doing.keeper.onceAgreed(YesQuestion(WordsAccounts.removeTitle(name), WordsAccounts.removeSays(name, p.sessionsUsing), null, null, emptyList(), WordsAccounts.remove, WordsCommon.keepAsIs)) { y ->
            doing.go(id, { WordsAccounts.removed }, ask(WordsAccounts.removeTitle(name), WordsAccounts.remove), confirmed = y) { c -> link.act(server, c) { rid, k -> RemoveProvider(rid, ProviderId(id), k) } } }
    }

    fun use(id: String) {
        if (runs(view.value) != null) { useEntry(id); return }
        val l = of(view.value) ?: return; val k = l.accounts.firstOrNull { it.accountId == id } ?: return; if (line(id)?.use?.can != true) return
        val title = W.useAsk(Visible.line(k.name))
        sure(id, title, W.useSays(l.accounts.filter { it.accountId != id }.sumOf { it.running }), W.useYes) {
            doing.go<UseAccount.Result>(id, { W.used(it.running) }, ask(title, W.useYes)) { c -> link.act(server, c) { rid, y -> UseAccount(rid, agent, id, l.revision, y) } } }
    }
    fun rename(id: String, name: String) {
        if (line(id)?.rename?.can != true) return
        nameWrong(name, id)?.let { doing.put(id, Press.Refused(it, false)); return }
        doing.go(id, { W.renamed }, ask(W.rename, W.rename)) { c -> link.act(server, c) { rid, y -> RenameAccount(rid, agent, id, name.trim(), y) } }
    }
    fun makeMain(id: String) { if (line(id)?.makeMain?.can == true) doing.go(id, { W.mainNow }, ask(W.makeMain, W.makeMain)) { c -> link.act(server, c) { rid, y -> SetMainAccount(rid, agent, id, y) } } }
    fun remove(id: String) {
        val k = account(id) ?: return removeEntry(id); if (line(id)?.remove?.can != true) return
        val title = W.removeAsk(Visible.line(k.name))
        sure(id, title, W.removeSays(agent), W.removeYes) {
            doing.go(id, { W.removed }, ask(title, W.removeYes), refused = { r -> if (r.cause == Refusal.Cause.ServerBroke) r.says.takeIf { it.isNotBlank() }?.let(Visible::line) else null }) { c -> link.act(server, c) { rid, y -> RemoveAccount(rid, agent, id, y) } } }
    }

    fun yes() = doing.yes()
    fun no() = doing.no()
    override fun close() { terminal.close(); super.close() }

    private fun ask(title: String, yes: String) = { _: Confirmation -> Triple(title, yes, WordsCommon.keepAsIs) }
    private val asking = java.util.concurrent.atomic.AtomicBoolean()
    /** The owner first; without that nothing at all is asked of the server (TS-19). */
    private fun sure(key: String, title: String, says: String, yes: String, then: () -> Unit) {
        if (doing.of(key).busy || !asking.compareAndSet(false, true)) return
        scope.launch { val ok = try { owner.sure(title, says, yes) } finally { asking.set(false) }; if (ok) then() }
    }
    private fun running(s: SigningIn) = s.step !is SigningIn.Step.Done && s.step !is SigningIn.Step.Failed

    // ---- the picture

    private fun draw(v: ServerView?, now: LocalAt, q: YesQuestion?, f: Form?, t: TerminalPicture, more: Pair<Boolean, Map<ProviderId, nebrio.model.accounts.Credit>>): AgentAccountsPicture {
        val (choosing, read) = more
        val doing = doing.still()
        val name = v?.name ?: WordsCommon.theServer; val l = of(v); val live = v?.live == true
        val known = v?.picture?.accounts != null
        fun act(key: String) = if (!live) Offer.no(WordsCommon.notConnected(name)) else if (doing.of(key).busy) Offer(false, null) else Offer.Yes
        fun whenAt(at: Long?) = at?.let { WordsCommon.moment(v!!.local(it), now, zone) }
        val busy = attempts(l).any(::running); val cannot = l?.cannotAdd?.why
        val noChoice = cannot?.takeIf { it == AccountsOfAgent.CannotAdd.Why.Managed || it == AccountsOfAgent.CannotAdd.Why.SetOutside }?.let { W.cannotAdd(it, agent, name) }
        fun signInOffer(key: String) = act(key).let { a -> if (!a.can) a else if (busy) Offer.no(W.otherRuns(agent)) else if (cannot == AccountsOfAgent.CannotAdd.Why.NotInstalled) Offer.no(W.cannotAdd(cannot, agent, name)) else a }
        fun label(s: SignedIn) = if (s == SignedIn.Yes) W.signInAnew else W.signIn
        fun signing(s: SigningIn?): SigningInPicture? = s?.let {
            val on = running(it); val words = W.step(it.step, agent); val end = v!!.local(it.endsAt)
            val left = if (on && end > now) W.timeLeft((end - now) / 1000) else null
            SigningInPicture(it.attemptId, words, (it.step as? SigningIn.Step.InTerminal)?.page?.let(::page), left,
                if (!on) Offer(false, null) else if (it.step == SigningIn.Step.Starting || it.step == SigningIn.Step.Checking) Offer(false, null) else act(it.attemptId), if (!on) Offer(false, null) else act(it.attemptId), doing.of(it.attemptId), !on, listOfNotNull(words, left).joinToString(" "))
        }
        val rows = l?.accounts.orEmpty().sortedWith(compareByDescending<AgentAccount> { it.main }.thenBy { it.name.lowercase() }).map { k -> row(k, doing.of(k.accountId), ::act, ::whenAt, signing(k.signingIn), signInOffer(k.accountId), label(k.state), noChoice) }
        val isolated = l?.isolated?.let { x ->
            val state = W.state(x.state, agent); val whose = x.whose?.let(Visible::line); val s = signing(x.signingIn)
            InsideSignInPicture(W.isolatedTitle, W.isolatedSays(agent), W.isolatedWarns, state, x.state == SignedIn.No, whose, x.plan?.let(Visible::line), x.says?.let(Visible::line), whenAt(x.askedAt)?.let { W.asked(agent, it) }, s, signInOffer(isolatedKey), label(x.state), doing.of(isolatedKey),
                WordsCommon.sentences(W.isolatedTitle, state, whose, W.isolatedSays(agent), W.isolatedWarns, s?.spoken))
        }
        val add = if (l == null) Offer(false, null) else act(addKey).let { a -> if (!a.can) a else if (cannot != null) Offer.no(W.cannotAdd(cannot, agent, name)) else if (busy) Offer.no(W.otherRuns(agent)) else a }
        val list = runs(v); val entries = list?.entries.orEmpty().filter { it.kind != nebrio.model.accounts.EntryKind.Subscription }.map { e -> entry(e, v!!, now, doing.of(e.entryId), act(e.entryId), read[ProviderId(e.entryId)]) }
        val adding = f?.let { x ->
            // An empty name isn't scolded; it only can't go yet.
            val wrong = if (x.name.isBlank()) null else nameWrong(x.name)
            AddingAccount(x.name, wrong, Parts.map { p -> ShareChoice(p, W.part(p), W.means(p), p in x.shares) }, W.shareNote, if (!add.can) add else if (x.name.isBlank() || wrong != null) Offer.no(wrong ?: W.nameWrong) else add, doing.of(addKey))
        }
        val state = if (v == null) WordsCommon.forgotten() else if (v.picture != null && !known) WordsCommon.needsUpdating(name) else if (!live) WordsCommon.notConnected(name) else if (l == null) W.notListed(agent, name) else null
        if (list == null) return AgentAccountsPicture(W.title, name, WordsCommon.agent(agent), W.intro(agent), known, state, rows, isolated, add, W.add, adding, q, t, W.terminalNote, t is TerminalPicture.Open || t is TerminalPicture.Opening)
        // Another subscription can't always be added; something with a key can as long as the server is there.
        val any = act(addKey)
        return AgentAccountsPicture(WordsRunsOn.title, name, WordsCommon.agent(agent), WordsRunsOn.intro, known, state, rows.map { r -> r.inOneList(list, act(r.accountId), noChoice) }, isolated, any, WordsRunsOn.bring, adding, q, t, W.terminalNote,
            t is TerminalPicture.Open || t is TerminalPicture.Opening, entries, if (choosing) Entries.Adds else null, add)
    }

    /** The same line where there is one list over all: what new sessions start on is said of the list, not of the subscriptions alone. */
    private fun AgentAccountLine.inOneList(l: nebrio.model.accounts.RunsOn, a: Offer, noChoice: String?): AgentAccountLine {
        val e = l.entries.firstOrNull { it.entryId == accountId } ?: return this
        val marks = listOfNotNull(if (e.forNew) WordsRunsOn.forNew else null) + marks.filter { it != W.inUse }
        val use = if (e.forNew) Offer(false, null) else if (!a.can) a else if (noChoice != null) Offer.no(noChoice) else if (e.state == nebrio.model.accounts.EntryState.SignedOut) Offer.no(W.signInFirst) else a
        return copy(marks = marks, use = use, remove = if (remove.can && e.forNew) Offer.no(WordsRunsOn.removedFirst) else remove, what = WordsRunsOn.kind(e.kind), paid = Visible.line(e.paid).takeIf { e.kind != nebrio.model.accounts.EntryKind.Subscription },
            spoken = WordsCommon.sentences(name, marks.joinToString(", ").ifEmpty { null }, state, WordsRunsOn.kind(e.kind), Visible.line(e.paid), whose, plan, running, signingIn?.spoken))
    }

    private fun entry(e: nebrio.model.accounts.RunsOnEntry, v: ServerView, now: LocalAt, press: Press, a: Offer, read: nebrio.model.accounts.Credit?): EntryLine {
        val p = v.picture?.providers?.firstOrNull { it.id.value == e.entryId }; val own = Entries.provider(e) && p != null
        val name = Visible.line(e.name); val what = WordsRunsOn.kind(e.kind); val paid = Visible.line(e.paid); val state = WordsRunsOn.state(e.state); val says = e.says?.takeIf { e.state != nebrio.model.accounts.EntryState.NotKnown }?.let(Visible::line)
        val facts = if (p == null) emptyList() else listOfNotNull(p.address?.let(WordsAccounts::sendsTo), WordsAccounts.usesModels(p.models), WordsAccounts.keyStored(p.hasKey)) + listOfNotNull(p.credit, read).maxByOrNull { it.readAt }?.let { WordsAccounts.creditLines(it.copy(readAt = v.local(it.readAt)), now) }.orEmpty()
        val look = e.state == nebrio.model.accounts.EntryState.Trouble || e.state == nebrio.model.accounts.EntryState.SignedOut; val running = WordsAgentAccounts.running(e.running)
        val none = Offer(false, null)
        return EntryLine(e.entryId, name, what, paid, e.forNew, state, look, says, facts, running, e.notIsolated?.let(Visible::line), if (e.forNew) none else a, if (own) a else none,
            if (!own) none else if (a.can && e.forNew) Offer.no(WordsRunsOn.removedFirst) else a, press, WordsCommon.sentences(name, if (e.forNew) WordsRunsOn.forNew else null, what, paid, state, says, running))
    }

    private fun row(k: AgentAccount, press: Press, act: (String) -> Offer, whenAt: (Long?) -> String?, s: SigningInPicture?, signIn: Offer, label: String, noChoice: String?): AgentAccountLine {
        val a = act(k.accountId); val n = Visible.line(k.name); val state = W.state(k.state, agent); val whose = k.whose?.let(Visible::line); val plan = k.plan?.let(Visible::line)
        val marks = listOfNotNull(if (k.inUse) W.inUse else null, if (k.main) W.main else null, if (k.usual) W.usual else null)
        val use = if (k.inUse) Offer(false, null) else if (!a.can) a else if (noChoice != null) Offer.no(noChoice) else if (k.state == SignedIn.No || k.state == SignedIn.NotMade) Offer.no(W.signInFirst) else a
        val remove = if (!a.can) a else if (k.usual) Offer.no(W.removeUsual) else if (k.inUse) Offer.no(W.removeInUse) else if (k.running > 0) Offer.no(W.removeRunning) else a
        val running = W.running(k.running)
        return AgentAccountLine(k.accountId, n, whose, plan, marks, state, k.state == SignedIn.No, k.says?.let(Visible::line), whenAt(k.endsAt)?.let(W::ends), whenAt(k.askedAt)?.let { W.asked(agent, it) }, running, Visible.line(k.folder),
            k.shares.map { x -> SharedLine(W.part(x.part), W.how(x.how), x.leftOut.takeIf { it.isNotEmpty() }?.let { names -> W.leftOut(names.map(Visible::line)) }) }, if (k.usual) W.usualSays(agent) else if (k.shares.isEmpty()) W.sharesNothing else null, s,
            use, signIn, label, a, if (k.main) Offer(false, null) else a, remove, press, WordsCommon.sentences(n, marks.joinToString(", ").ifEmpty { null }, state, whose, plan, running, s?.spoken))
    }

    /** Only `https`, with nothing written before an `@`, is offered; the rest is left to the terminal. */
    private fun page(address: String): SignInPage? {
        val w = Links.judge(address) as? LinkTarget.Web ?: return null
        if (w.plain || w.notTheSite != null || w.whole != address) return null
        val host = IsolatedStart.shown(w.site)
        return SignInPage(host, W.openPage(host), W.openPageSays, address)
    }

    internal companion object {
        val Parts = listOf(SharedPart.Instructions, SharedPart.Skills, SharedPart.ToolServers, SharedPart.Settings)
    }
}
