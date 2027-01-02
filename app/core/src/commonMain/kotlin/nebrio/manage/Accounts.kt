package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.AgentOnServer
import nebrio.model.accounts.Allowance
import nebrio.model.accounts.AllowanceWindow
import nebrio.model.accounts.PerModel
import nebrio.model.accounts.Provider
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.accounts.SignIn
import nebrio.model.accounts.WindowKind
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.ServerView
import nebrio.model.sessions.Wall
import java.time.ZoneId
import java.util.concurrent.ConcurrentHashMap

/** The agents this server shows: Claude Code when installed; Codex when installed and in use. */
fun ServerView.shownAgents(): List<AgentOnServer> {
    val p = picture ?: return emptyList()
    val out = ArrayList<AgentOnServer>()
    p.agents[AgentKind.ClaudeCode]?.takeIf { it.version != null }?.let { out += it }
    p.agents[AgentKind.Codex]?.takeIf { it.version != null && p.settings.withCodex != false }?.let { out += it }
    return out
}

/**
 * Whose figure stands where there is room for one: the agent the person has more sessions with on this computer, for that is most likely the one they'd
 * begin the next thing with. Not the one that stirred last: with both at work the line would change its mind every few seconds. With as many of each it is
 * the one whose allowance is used further, since that one sooner stands in the way of a plan.
 */
fun ServerView.agentInFront(): AgentOnServer? {
    val had = picture?.sessions?.values.orEmpty().groupingBy { it.agent }.eachCount()
    return shownAgents().maxWithOrNull(compareBy<AgentOnServer> { had[it.agent] ?: 0 }.thenBy { a -> (a.allowance as? Allowance.Read)?.windows?.maxOfOrNull { it.shownPercent } ?: 0 })
}

/** One meter line, as drawn. A window that has ended reads empty (0) without a reading. */
data class MeterLine(
    val label: String,
    /** How much is used. */
    val percent: Int,
    val fill: Double,
    val warn: Boolean,
    val full: Boolean,
    val endsWords: String,
    val pace: String?,
    val spoken: String,
)

internal object Meters {
    /** A quarter is left: time to choose what is finished first and what waits. The meter's colour changes here, and once more at [WordsAccounts.NearlyFrom]. */
    const val WarnPercent = 75

    fun lines(view: ServerView, a: Allowance.Read, now: LocalAt, zone: ZoneId): List<MeterLine> {
        val out = ArrayList<MeterLine>()
        for (w in a.windows) out += line(WordsAccounts.window(w.which).replaceFirstChar { it.uppercase() }, w.shownPercent, view.local(w.resetsAt), w.atLimit, now, zone,
            if (w.which == WindowKind.Week) w else null)
        val mw = a.perModel
        if (mw is PerModel.Read) for (m in mw.models) out += line(WordsAccounts.weekOfModel(m.model.label),
            if (m.atLimit) 100 else m.usedPercent, view.local(m.resetsAt), m.atLimit, now, zone, null)
        return out
    }

    /** One agent's usage for the sheet: nothing but its limits. */
    fun block(view: ServerView, a: AgentOnServer, now: LocalAt, zone: ZoneId): UsageBlock {
        val plan = (a.account as? AccountStanding.Fine)?.plan?.replaceFirstChar { it.uppercase() }
        val shut = (a.account as? AccountStanding.Stopped)?.trouble?.takeIf { it is AccountHindrance.SignIn || it is AccountHindrance.Held }
        val al = a.allowance
        val limits = if (shut != null || al !is Allowance.Read) emptyList() else buildList {
            for (w in al.windows) add(limit(WordsAccounts.windowShort(w.which), w.shownPercent, view.local(w.resetsAt), w.lengthMinutes, now, zone))
            (al.perModel as? PerModel.Read)?.models?.forEach { m -> add(limit(WordsAccounts.weekOfModel(m.model.label), if (m.atLimit) 100 else m.usedPercent, view.local(m.resetsAt), WeekMinutes, now, zone)) }
        }
        val note = when {
            shut != null -> WordsAccounts.nothingToMeasure(a.agent, shut)
            al is Allowance.Read && limits.isNotEmpty() -> if (!view.live) WordsAccounts.seenLast(view.local(al.readAt), now, zone) else if (al.old) WordsAccounts.oldReading(view.local(al.readAt), now) else null
            al is Allowance.NotMeasurable -> WordsAccounts.notMeasurable(a.agent, al.why)
            al is Allowance.Unrecognised -> WordsAccounts.unknownAllowance(a.agent)
            else -> WordsAccounts.nothingYet(a.agent)
        }
        return UsageBlock(a.agent, WordsCommon.agent(a.agent), plan, limits, note)
    }
    private const val WeekMinutes = 7 * 24 * 60
    private const val DayMinutes = 24 * 60

    private fun limit(name: String, percent: Int, end: LocalAt, minutes: Int, now: LocalAt, zone: ZoneId): UsageLimit {
        if (end <= now) return UsageLimit(name, 0, "0%", null, null, false, null, null, WordsAccounts.meterEmpty(name))
        val p = percent.coerceIn(0, 100)
        // Of a long limit the day it is at, and whether what is used runs ahead of it.
        val long = minutes > DayMinutes
        val length = minutes * 60_000L
        val elapsed = (now - (end - length)).coerceIn(0, length)
        val diff = if (long) Math.round(p - elapsed * 100.0 / length).toInt() else 0
        val day = if (long) WordsAccounts.dayOf((elapsed / 86_400_000L + 1).toInt().coerceIn(1, minutes / DayMinutes), minutes / DayMinutes) else null
        val pace = if (long) WordsAccounts.paceShort(diff) else null
        val resetsIn = WordsAccounts.resetsIn((end - now) / 1000); val at = WordsAccounts.resetsAt(end, now, zone)
        return UsageLimit(name, p, "$p%", day, pace, diff > 1, resetsIn, at, WordsCommon.sentences("$name: $p%", day, pace, WordsAccounts.resets + " " + resetsIn + ", " + at))
    }

    private fun line(label: String, percentIn: Int, end: LocalAt, atLimit: Boolean,
                     now: LocalAt, zone: ZoneId, week: AllowanceWindow?): MeterLine {
        if (end <= now) {
            // The window has started again: empty at once, without waiting for a reading (A-22).
            return MeterLine(label, 0, 0.0, false, false, WordsAccounts.startedAgain, null, WordsAccounts.meterEmpty(label))
        }
        val p = if (atLimit) 100 else percentIn.coerceIn(0, 100)
        val ends = WordsAccounts.startsAgain(end, now, zone)
        val pace = week?.let { pace(it.lengthMinutes, end, p, now) }
        val said = WordsAccounts.gaugeAloud(label, atLimit, p, ends)
        return MeterLine(label, p, p / 100.0, p >= WarnPercent, atLimit || p >= 100, ends, pace, said + (pace?.let { " $it" } ?: ""))
    }

    /** Which of the seven days this is and how far from an even spread, in whole percent (AS-32): what is so now. */
    fun pace(lengthMinutes: Int, end: LocalAt, percent: Int, now: LocalAt): String? {
        val length = lengthMinutes * 60_000L
        if (length <= 0) return null
        val start = end - length
        val elapsed = (now - start).coerceIn(0, length)
        val day = (elapsed / 86_400_000L + 1).toInt().coerceIn(1, 7)
        val even = elapsed * 100.0 / length
        val diff = Math.round(percent - even).toInt()
        return WordsAccounts.pace(day, diff)
    }
}

// =====================================================================================================================
// Cards on Home

/** Builds the cards of one server from what is known now (pure: the same picture and time give the same cards). */
object CardMaker {
    /** An outage nobody confirms any more: a service is seldom away for longer than half an hour. */
    const val PresumedBackNotAnswering = 30 * 60_000L
    /** A limit without an end: the makers' short window is 5 hours long and had begun before the limit was met. */
    const val PresumedBackRateLimit = 5 * 3_600_000L
    /** A holiday lies inside two weeks. */
    const val SignInEndsToldMillis = 14 * DayMillis
    /** Three days are a weekend, and the last chance to do it calmly. */
    const val SignInEndsWarnedMillis = 3 * DayMillis

    private fun card(kind: TroubleCard.Kind, agent: AgentKind?, title: String, lines: List<String>, actions: List<TroubleAction>, urgent: Boolean, key: String) =
        TroubleCard(key, title, lines, actions, kind, agent, urgent, (listOf(title) + lines).joinToString(". ").let { if (it.endsWith(".")) it else "$it." })

    fun cards(view: ServerView, now: LocalAt, zone: ZoneId): List<TroubleCard> {
        val p = view.picture ?: return emptyList()
        val key = view.record.key
        val name = view.name
        val out = ArrayList<TroubleCard>()
        val agents = view.shownAgents()
        val codexCarries = agents.any { it.agent == AgentKind.Codex && it.notReady == null && it.account is AccountStanding.Fine }
        for (a in agents) {
            account(view, a, now, zone, codexCarries && a.agent == AgentKind.ClaudeCode)?.let { out += it }
            signInEnding(view, a, now, zone)?.let { out += it }
            a.health?.takeIf { it.problems > 0 && a.agent == AgentKind.ClaudeCode }?.let { h ->
                val t = WordsAccounts.healthProblems(name, h.problems)
                out += card(TroubleCard.Kind.Health, a.agent, t, emptyList(), listOf(TroubleAction(WordsAccounts.openServerPage, TroubleAction.Does.OpenServerPage, a.agent)),
                    false, "health|${key.value}|${h.problems}")
            }
        }
        for (pr in p.providers.orEmpty()) provider(view, pr, now, zone)?.let { out += it }
        p.serverUpdate?.failure?.let { f ->
            val gaveUp = f.nextTryAt == null
            val t = WordsUpkeep.failureNoticeTitle(name, gaveUp)
            val l = WordsUpkeep.failure(f.release, f.says, f.nextTryAt?.let(view::local), now, zone)
            out += card(TroubleCard.Kind.ServerUpdate, null, t, listOf(l), listOf(TroubleAction(WordsAccounts.openServerPage, TroubleAction.Does.OpenServerPage)), false,
                "srvupd|${key.value}|${f.release}|${if (gaveUp) "gave-up" else "failed"}")
        }
        // The provider is gone and its sessions still stand there: they share a card, which returns only when others join them.
        p.sessions.values.mapNotNull { s -> (s.stop?.wall as? Wall.ProviderGone)?.let { it to s.id } }.groupBy({ it.first.providerId }, { it.second }).forEach { (pid, ids) ->
            val pname = p.sessions.values.firstNotNullOf { s -> (s.stop?.wall as? Wall.ProviderGone)?.takeIf { it.providerId == pid }?.name }
            val t = WordsAccounts.providerGoneTitle(pname, name)
            val l = listOf(WordsAccounts.waiting(ids.size), WordsAccounts.providerGoneLine)
            out += card(TroubleCard.Kind.ProviderGone, AgentKind.ClaudeCode, t, l,
                listOf(TroubleAction(WordsAccounts.byAnotherProvider, TroubleAction.Does.MoveSessions, AgentKind.ClaudeCode, ids.sorted().firstOrNull(), ids.sorted())),
                true, "gone|${key.value}|${pid.value}|" + ids.map { it.value }.sorted().joinToString(","))
        }
        return out.sortedByDescending { it.urgent }
    }

    private fun List<SessionId>.sorted() = sortedBy { it.value }

    fun account(view: ServerView, a: AgentOnServer, now: LocalAt, zone: ZoneId, codexCarries: Boolean): TroubleCard? {
        val key = view.record.key
        val name = view.name
        val signInRunning = view.picture?.signIn?.let { s -> a.agent == AgentKind.ClaudeCode && s.step !is SignIn.Step.Ended && s.step != SignIn.Step.Done } == true
        return when (val st = a.account) {
            is AccountStanding.Stopped -> {
                val t = st.trouble
                val end = (t as? AccountHindrance.Wait)?.endsAt?.let(view::local)
                // The card about a limit goes at the moment the limit ends, by the phone's own clock.
                if (end != null && end <= now) return null
                val resumes = st.resumesAt?.let(view::local)
                val title = WordsAccounts.troubleTitle(a.agent, t, name, end, now, zone)
                val lines = WordsAccounts.troubleLines(a.agent, t, st.says, end, resumes, now, zone, codexCarries)
                val urgent = !isLimit(t)
                val dk = if (signInRunning && (t is AccountHindrance.SignIn || (t as? AccountHindrance.Held)?.by == AccountHindrance.Held.By.PlanOver)) "" else
                    "acct|${key.value}|${a.agent.wire}|${troubleKey(t)}" + ending(end, now)
                card(TroubleCard.Kind.Account, a.agent, title, lines, actions(a.agent, t), urgent, dk)
            }
            is AccountStanding.Fine -> st.paidExtra?.let { pe ->
                val until = pe.until?.let(view::local)
                if (until != null && until <= now) return null
                val title = WordsAccounts.paidExtraTitle(a.agent, name)
                val line = WordsAccounts.paidExtraLine(until, now, zone)
                card(TroubleCard.Kind.PaidExtra, a.agent, title, listOf(line), listOf(TroubleAction(WordsAccounts.usage, TroubleAction.Does.OpenPage, a.agent, url = WordsAccounts.usagePage)),
                    false, "extra|${key.value}|${a.agent.wire}" + ending(until, now))
            }
            is AccountStanding.Unrecognised -> {
                // Never taken for "all is well" (A-54).
                val title = WordsAccounts.troubleUnknownOn(a.agent, name)
                val line = WordsAccounts.whose(a.agent, st)
                card(TroubleCard.Kind.Account, a.agent, title, listOf(line), listOf(TroubleAction(WordsAccounts.checkAgain, TroubleAction.Does.TryAgain, a.agent)),
                    true, "acct|${key.value}|${a.agent.wire}|unknown:${st.state}")
            }
            AccountStanding.Unknown -> null
        }
    }

    /** An allowance that is used up, with or without paying over it: told quietly, for only time or money mends it. */
    fun isLimit(t: AccountHindrance): Boolean = t is AccountHindrance.Wait || (t as? AccountHindrance.Pay)?.errand == AccountHindrance.Pay.Errand.ExtraUse

    /** The end of what a card is about, in the key it is put away by: one put away comes back with another end, and once its last day begins (STORAGE §4.2). */
    private fun ending(end: LocalAt?, now: LocalAt): String = if (end == null) "" else (if (end - now <= DayMillis) "|last-day" else "") + "@$end"

    private fun troubleKey(t: AccountHindrance): String = when (t) {
        is AccountHindrance.SignIn -> "signin:" + t.why.wire
        is AccountHindrance.Held -> "held:" + t.by.wire
        is AccountHindrance.Pay -> "pay:" + t.errand.wire
        is AccountHindrance.Wait -> "wait:" + t.window.wire
        AccountHindrance.Other -> "other"
        is AccountHindrance.Unrecognised -> "unknown:" + t.kind
    }

    /** The ways out, always in one order: what mends it, then a look again for what was mended elsewhere, then doing it otherwise. The first is the button most people want. */
    fun actions(agent: AgentKind, t: AccountHindrance): List<TroubleAction> {
        val move = TroubleAction(WordsAccounts.moveToProvider, TroubleAction.Does.MoveSessions, agent)
        val usage = TroubleAction(WordsAccounts.usage, TroubleAction.Does.OpenPage, agent, url = WordsAccounts.usagePage)
        fun page(label: String, url: String) = TroubleAction(label, TroubleAction.Does.OpenPage, agent, url = url)
        val signIn = TroubleAction(WordsAccounts.signIn, TroubleAction.Does.SignIn, agent)
        val check = TroubleAction(WordsAccounts.checkAgain, TroubleAction.Does.TryAgain, agent)
        return when (t) {
            is AccountHindrance.SignIn -> listOf(signIn, move)
            is AccountHindrance.Held -> if (t.by == AccountHindrance.Held.By.PlanOver) listOf(page(WordsAccounts.renew, own(t.page) ?: WordsAccounts.upgradePage), signIn, move)
                else listOfNotNull(own(t.page)?.let { page(WordsAccounts.readMore, it) }, check, move)
            is AccountHindrance.Pay -> when (t.errand) {
                AccountHindrance.Pay.Errand.ExtraUse -> listOf(page(WordsAccounts.usage, own(t.page) ?: WordsAccounts.usagePage), move)
                AccountHindrance.Pay.Errand.Prepaid -> listOf(page(WordsAccounts.addFunds, own(t.page) ?: WordsAccounts.billingPage), check, move)
                AccountHindrance.Pay.Errand.OwnCap -> listOf(page(WordsAccounts.raiseLimit, own(t.page) ?: WordsAccounts.usagePage), check, move)
                AccountHindrance.Pay.Errand.Balance, AccountHindrance.Pay.Errand.Unknown -> listOf(page(WordsAccounts.addCredit, own(t.page) ?: WordsAccounts.usagePage), check, move)
            }
            is AccountHindrance.Wait -> if (t.window == AccountHindrance.Wait.Window.Service) listOf(check, move) else listOf(usage, move)
            AccountHindrance.Other, is AccountHindrance.Unrecognised -> listOf(check)
        }
    }

    /** A page the server named, when it can be opened safely. */
    private fun own(page: String?): String? = page?.takeIf { it.startsWith("https://") }

    fun signInEnding(view: ServerView, a: AgentOnServer, now: LocalAt, zone: ZoneId): TroubleCard? {
        val ends = a.signInEnds ?: return null
        if (a.account !is AccountStanding.Fine) return null
        val earliest = view.local(ends.earliest)
        if (now < earliest - SignInEndsToldMillis) return null
        val warning = earliest - now <= SignInEndsWarnedMillis
        val t = WordsAccounts.signInEnding(a.agent, view.name, earliest, now, zone)
        return card(TroubleCard.Kind.SignInEnding, a.agent, t, emptyList(), listOf(TroubleAction(WordsAccounts.signIn, TroubleAction.Does.SignIn, a.agent)), warning,
            "signin-ends|${view.record.key.value}|${a.agent.wire}" + ending(earliest, now))
    }

    /** Whether a provider's trouble still counts, or is presumed over. */
    fun stillCounts(view: ServerView, t: ProviderHindrance, now: LocalAt): Boolean {
        val since = view.local(t.since)
        return when (t.kind) {
            ProviderHindrance.Kind.Silent -> now - since < PresumedBackNotAnswering
            ProviderHindrance.Kind.Paused -> t.until?.let { view.local(it) > now } ?: (now - since < PresumedBackRateLimit)
            else -> true
        }
    }

    fun provider(view: ServerView, pr: Provider, now: LocalAt, zone: ZoneId): TroubleCard? {
        val t = pr.trouble ?: return null
        if (!stillCounts(view, t, now)) return null
        // A fault the provider has no name for asks nothing of the person: it stands on the provider's own page.
        if (t.kind == ProviderHindrance.Kind.Other) return null
        val needsPerson = t.kind in setOf(ProviderHindrance.Kind.KeyTurnedDown, ProviderHindrance.Kind.AddressWrong, ProviderHindrance.Kind.Empty, ProviderHindrance.Kind.CapReached)
        // Trouble at a provider nobody here is using right now wants no card.
        if (!needsPerson && pr.sessionsUsing == 0 && t.sessionsWaiting == 0) return null
        val key = view.record.key
        val title = WordsAccounts.providerCardTitle(pr.name, view.name)
        val lines = providerLines(view, pr, t, now, zone)
        val actions = buildList {
            if (t.kind == ProviderHindrance.Kind.Empty && pr.kind == nebrio.model.accounts.ProviderKind.OpenRouter)
                add(TroubleAction(WordsAccounts.addCredit, TroubleAction.Does.OpenPage, AgentKind.ClaudeCode, url = WordsAccounts.openRouterCredits))
            add(TroubleAction(WordsAccounts.openProviders, TroubleAction.Does.OpenProviders, AgentKind.ClaudeCode))
        }
        val until = t.until?.let(view::local)
        return card(TroubleCard.Kind.Provider, AgentKind.ClaudeCode, title, lines, actions, needsPerson,
            "provider|${key.value}|${pr.id.value}|${t.kind.wire}" + ending(until, now))
    }

    /** What a provider's trouble comes to, in the words the card and the notification both use. */
    fun providerLines(view: ServerView, pr: Provider, t: ProviderHindrance, now: LocalAt, zone: ZoneId): List<String> =
        listOf(WordsAccounts.providerTroubleShort(pr.name, t, now, zone, view::local)) + (if (t.sessionsWaiting > 0) listOf(WordsAccounts.waiting(t.sessionsWaiting)) else emptyList())
}

/** [Standing] for the home screen and the session screens. A card's button is carried out by [actor]. */
class StandingSource(
    private val link: ServerLink,
    private val ticker: Ticker,
    private val zone: ZoneId,
    private val scope: CoroutineScope,
    private val actor: (ServerKey, TroubleAction) -> Boolean,
) : Standing {
    private val lines = ConcurrentHashMap<ServerKey, StateFlow<AllowanceLine?>>()
    private val each = ConcurrentHashMap<ServerKey, StateFlow<List<AllowanceLine>>>()
    private val troubles = ConcurrentHashMap<Pair<ServerKey, AgentKind>, StateFlow<TroubleCard?>>()
    private val all = ConcurrentHashMap<ServerKey, StateFlow<List<TroubleCard>>>()

    /** The server's view until it is forgotten, then null: what is kept here outlives the server's own view. */
    private fun known(server: ServerKey): StateFlow<ServerView?> =
        scope.picture(link.viewOrNull(server), link.servers) { view, all -> view?.takeIf { v -> all.any { it.record.key == v.record.key } } }

    override fun allowance(server: ServerKey): StateFlow<AllowanceLine?> = lines.getOrPut(server) {
        val v = known(server)
        scope.picture(v, ticker.now) { view, now -> view?.let { line(it, now) } }
    }

    override fun allowances(server: ServerKey): StateFlow<List<AllowanceLine>> = each.getOrPut(server) {
        val v = known(server)
        scope.picture(v, ticker.now) { view, now -> view?.shownAgents().orEmpty().mapNotNull { a -> view?.let { line(it, a, now) } } }
    }

    private val usages = ConcurrentHashMap<ServerKey, StateFlow<List<UsageBlock>>>()
    override fun usage(server: ServerKey): StateFlow<List<UsageBlock>> = usages.getOrPut(server) {
        val v = known(server)
        scope.picture(v, ticker.now) { view, now -> view?.shownAgents().orEmpty().map { a -> Meters.block(view!!, a, now, zone) } }
    }

    override fun trouble(server: ServerKey, agent: AgentKind): StateFlow<TroubleCard?> = troubles.getOrPut(server to agent) {
        val v = known(server)
        scope.picture(v, ticker.now) { view, now -> view?.let { card(it, agent, now) } }
    }

    override fun cards(server: ServerKey): StateFlow<List<TroubleCard>> = all.getOrPut(server) {
        val v = known(server)
        scope.picture(v, ticker.now) { view, now -> view?.let { CardMaker.cards(it, now, zone) }.orEmpty() }
    }

    override fun act(server: ServerKey, action: TroubleAction): Boolean = actor(server, action)

    private fun card(view: ServerView, agent: AgentKind, now: LocalAt): TroubleCard? {
        val a = view.shownAgents().firstOrNull { it.agent == agent } ?: return null
        val codex = view.shownAgents().any { it.agent == AgentKind.Codex && it.notReady == null && it.account is AccountStanding.Fine }
        return CardMaker.account(view, a, now, zone, codex && agent == AgentKind.ClaudeCode)
    }

    fun line(view: ServerView, now: LocalAt): AllowanceLine? = view.agentInFront()?.let { line(view, it, now) }

    private fun line(view: ServerView, a: AgentOnServer, now: LocalAt): AllowanceLine {
        val agent = a.agent
        val st = a.account
        val name = view.name
        if (st is AccountStanding.Stopped) {
            val t = st.trouble
            val end = (t as? AccountHindrance.Wait)?.endsAt?.let(view::local)
            if (!(end != null && end <= now)) {
                val spent = CardMaker.isLimit(t)
                val short = if (t is AccountHindrance.Wait) WordsAccounts.lineSpent(agent, end, now, zone) else WordsAccounts.lineStopped(agent, t)
                return AllowanceLine(agent, short, WordsCommon.sentences(WordsAccounts.on(short, name)), if (spent) 1.0 else null, true, spent)
            }
        }
        return when (val al = a.allowance) {
            is Allowance.Read -> {
                val shown = Meters.lines(view, Allowance.Read(al.windows, al.readAt, al.old, PerModel.Missing), now, zone)
                val top = shown.maxByOrNull { it.percent } ?: return AllowanceLine(agent, WordsAccounts.nothingYet(agent), WordsAccounts.nothingYet(agent), null, false, false)
                val w0 = al.windows[shown.indexOf(top)]; val w = w0.which
                val short = WordsAccounts.lineShort(agent, top.percent, w)
                val old = if (!view.live) WordsAccounts.seenLast(view.local(al.readAt), now, zone) else if (al.old) WordsAccounts.oldReading(view.local(al.readAt), now) else null
                AllowanceLine(agent, short, WordsCommon.sentences(WordsAccounts.on(WordsCommon.agent(agent), name) + ": " + top.spoken, old), top.fill, top.warn, top.full,
                    WordsAccounts.standing(agent, top.percent, view.local(w0.resetsAt).takeIf { it > now }, now, zone))
            }
            Allowance.NothingYet -> AllowanceLine(agent, WordsAccounts.nothingYet(agent), WordsAccounts.nothingYet(agent), null, false, false)
            is Allowance.NotMeasurable -> WordsAccounts.notMeasurable(agent, al.why).let { AllowanceLine(agent, it, it, null, false, false) }
            is Allowance.Unrecognised -> WordsAccounts.unknownAllowance(agent).let { AllowanceLine(agent, it, it, null, false, false) }
        }
    }
}

// =====================================================================================================================
// The usage panel

data class UsagePart(
    val server: ServerKey,
    val serverName: String,
    val agent: AgentKind,
    val agentName: String,
    val lines: List<MeterLine>,
    /** Why there are no lines, or what to know about them: nothing yet, nothing to measure, offline, old. */
    val notes: List<String>,
    val old: Boolean,
    val spoken: String,
)

/** The figures: the latest asking, and the failures since one last came. */
data class Asked(val at: LocalAt, val failed: Int = 0)

data class UsagePicture(val parts: List<UsagePart>, val refreshing: Boolean, val note: String?)

/** One part per agent and (when every server is shown) per server by name; two servers on one account aren't merged. */
class UsagePanel(
    private val link: ServerLink,
    private val only: ServerKey?,
    private val ticker: Ticker,
    private val zone: ZoneId,
    private val asked: ConcurrentHashMap<String, Asked>,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val busy = MutableStateFlow(false)
    private val note = MutableStateFlow<String?>(null)

    val picture: StateFlow<UsagePicture> = combine(link.servers, ticker.now, busy, note) { servers, now, b, n ->
        UsagePicture(servers.filter { only == null || it.record.key == only }.flatMap { parts(it, now) }, b, n)
    }.stateIn(scope, SharingStarted.Eagerly, UsagePicture(emptyList(), false, null))

    private fun parts(view: ServerView, now: LocalAt): List<UsagePart> = view.shownAgents().map { a ->
        val notes = ArrayList<String>()
        var lines: List<MeterLine> = emptyList()
        val st = a.account
        val shut = (st as? AccountStanding.Stopped)?.trouble?.takeIf { it is AccountHindrance.SignIn || it is AccountHindrance.Held }
        if (shut != null) notes += WordsAccounts.nothingToMeasure(a.agent, shut)
        else when (val al = a.allowance) {
            is Allowance.Read -> {
                lines = Meters.lines(view, al, now, zone)
                if (!view.live) notes += WordsAccounts.seenLast(view.local(al.readAt), now, zone)
                else if (al.old) notes += WordsAccounts.oldReading(view.local(al.readAt), now)
                if (al.perModel is PerModel.Missing && a.modelsOut.isNotEmpty()) notes += WordsAccounts.modelWeeksMissing()
                if (lines.isNotEmpty()) notes += WordsAccounts.shareNote()
            }
            Allowance.NothingYet -> notes += WordsAccounts.nothingYet(a.agent)
            is Allowance.NotMeasurable -> notes += WordsAccounts.notMeasurable(a.agent, al.why)
            is Allowance.Unrecognised -> notes += WordsAccounts.unknownAllowance(a.agent)
        }
        val head = WordsAccounts.on(WordsCommon.agent(a.agent), view.name)
        UsagePart(view.record.key, view.name, a.agent, WordsCommon.agent(a.agent), lines, notes, !view.live,
            (listOf("$head.") + lines.map { it.spoken } + notes).joinToString(" "))
    }

    /**
     * When the figures are read again by themselves while the page is open (DESIGN §10.36): once on opening, if they are older than a minute; every
     * 3 minutes as long as a session of that account is under way, for nothing else uses any; and right after a limit was met.
     */
    private val seen = ConcurrentHashMap<String, Boolean>()
    init { scope.launch { ticker.now.collect { now -> if (!busy.value) shown().filter { (v, a) -> wanted(v, a, now) }.let { if (it.isNotEmpty()) ask(it) } } } }

    private fun wanted(v: ServerView, a: AgentKind, now: LocalAt): Boolean {
        val k = key(v, a)
        if (!link.canAct(v.record.key)) return false
        val last = asked[k]
        // After a try that failed, twice as long each time.
        if (last != null && last.failed > 0) return now - last.at >= minOf(FailedMost, EveryMillis shl minOf(last.failed, 10))
        val limit = v.picture?.agents?.get(a)?.let { it.account is AccountStanding.Stopped || (it.allowance as? Allowance.Read)?.windows?.any { w -> w.atLimit } == true } == true
        val before = seen.put(k, limit)
        if (before == null) return !fresh(v, a, now)
        if (limit && !before) return true
        val under = v.picture?.sessions?.values?.any { it.agent == a && it.group == nebrio.model.sessions.Group.Working } == true
        return under && now - maxOf(last?.at ?: 0, readAt(v, a) ?: 0) >= EveryMillis
    }
    private fun readAt(v: ServerView, a: AgentKind): LocalAt? = (v.picture?.agents?.get(a)?.allowance as? Allowance.Read)?.let { v.local(it.readAt) }
    private fun fresh(v: ServerView, a: AgentKind, now: LocalAt) = maxOf(asked[key(v, a)]?.at ?: 0, readAt(v, a) ?: 0).let { it > 0 && now - it < FreshMillis }
    private fun shown() = link.servers.value.filter { only == null || it.record.key == only }.flatMap { v -> v.shownAgents().map { v to it.agent } }
    private fun key(v: ServerView, agent: AgentKind) = "${v.record.key.value}|${agent.wire}"

    /** The person asks for fresh figures, and hears when those there are fresh already. Nothing goes to a server that isn't connected. */
    fun refresh() {
        scope.launch {
            val now = ticker.read()
            val (fresh, old) = shown().partition { (v, a) -> fresh(v, a, now) }
            if (!busy.value) ask(old.filter { (v, _) -> link.canAct(v.record.key) })
            note.value = if (fresh.isNotEmpty()) WordsAccounts.readTooSoon() else null
        }
    }

    private suspend fun ask(of: List<Pair<ServerView, AgentKind>>) {
        if (!busy.compareAndSet(false, true)) return
        try {
            for ((v, a) in of) {
                val k = key(v, a); val before = asked[k]?.failed ?: 0
                asked[k] = Asked(ticker.read(), before)
                val got = link.act(v.record.key) { id, c -> nebrio.model.wire.RefreshAllowance(id, a, c) }
                asked[k] = Asked(ticker.read(), if (got is Acted.Ok) 0 else before + 1)
            }
        } finally { busy.value = false }
    }

    private companion object {
        /** An evenly used window of five hours moves by one of the hundred parts its bar shows. */
        const val EveryMillis = 3 * 60_000L
        /** A page that is opened asks anew, unless what it has is younger than half of such a part: then no bar could look different. */
        const val FreshMillis = EveryMillis / 2
        /** The doubling stops at an hour: a window of five hours still gets a few readings. */
        const val FailedMost = 60 * 60_000L
    }
}

/** The providers a session may go on with: not the subscription, not removed, not in trouble that needs the person. */
fun ServerView.workingProviders(now: LocalAt): List<Provider> = picture?.providers.orEmpty().filter { p ->
    p.id != ProviderId("subscription") && p.kind != nebrio.model.accounts.ProviderKind.Subscription &&
        (p.trouble == null || !CardMaker.stillCounts(this, p.trouble, now))
}
