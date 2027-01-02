package nebrio.home

import nebrio.platform.*
import nebrio.connection.ConnectionNote
import nebrio.manage.TroubleAction
import nebrio.manage.TroubleCard
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import java.time.ZoneId

/**
 * The notices above the list, each with the key it is put away by (STORAGE §4.2). A key names the matter, then what its buttons do
 * and whether it is a warning: so a new trouble is never hidden by an old dismissal, and one that asks something else of the person by now comes
 * back. Every key starts with the server's key, so forgetting a server drops its dismissals.
 */
internal object Notices {
    fun whichAgent(n: NoticeCard): AgentKind? = n.agent

    fun of(v: ServerView, note: ConnectionNote?, troubles: List<TroubleCard>, state: HomeState, now: LocalAt, zone: ZoneId,
           ticker: Ticker, desktop: Boolean = true, said: String? = null, /** There is no other computer. */ only: Boolean = false): List<NoticeCard> {
        val k = v.record.key
        val name = v.name
        val kind = v.picture?.facts?.machine ?: v.record.machine
        val out = ArrayList<NoticeCard>()
        fun card(key: String, nk: NoticeCard.Kind, title: String, lines: List<String>, countdown: String?, actions: List<NoticeAction>, canPutAway: Boolean,
                 urgent: Boolean = false, agent: AgentKind? = null, closer: NoticeCard.Closer? = null) {
            val spoken = nebrio.manage.WordsCommon.sentences(listOf(title) + lines + countdown) +
                if (canPutAway) " " + WordsHome.putAwaySpoken(title) + " is available." else ""
            out += NoticeCard("${k.value}|$key${signature(actions, urgent)}", k, nk, title, lines, countdown, actions, canPutAway, urgent, spoken, agent, closer = closer)
        }
        val tryNow = NoticeAction(WordsHome.tryNow, NoticeAction.Does.TryNow)
        val log = NoticeAction(WordsHome.connectionLog, NoticeAction.Does.ConnectionLog)
        when (val r = v.reachability) {
            is Reachability.Offline -> {
                val maySleep = v.picture?.facts?.can?.maySleep
                // The line says what is wanted; how that was found is for whoever looks closer (DESIGN §5.3).
                val lines = buildList {
                    add(WordsHome.offlineReason(r.reason, kind, maySleep, name, note, desktop = desktop, said = said))
                    WordsHome.offlineNext(r.reason, kind, note, desktop = desktop)?.let { add(it) }
                    r.perRoute.entries.sortedBy { it.key.ordinal }.forEach { (route, why) -> add(WordsHome.perRoute(route, why)) }
                    v.picture?.let { add(WordsHome.lastHeard(it.heardAt, now, zone)) }
                }
                val countdown = r.nextTryAt?.let { at -> ticker.nextSecond(now); WordsHome.nextTry(at - now) }
                card("offline|${r.reason.name}", NoticeCard.Kind.Offline, WordsHome.offlineTitle(r.reason, name, maySleep, note, desktop), emptyList(), null, emptyList(), !only,
                    closer = NoticeCard.Closer(WordsHome.lookCloser, lines, countdown, listOf(tryNow, log)))
            }
            is Reachability.VersionsApart -> card("versions|${r.update.name}", NoticeCard.Kind.VersionsApart, WordsHome.versionsApartTitle(name, r.update),
                listOf(WordsHome.versionsApartNext(name, r.update, r.offer?.version)), null,
                listOfNotNull(if (r.update == PairingFailure.VersionsApart.Side.App && r.offer != null) NoticeAction(WordsHome.updateApp, NoticeAction.Does.OpenUpdate) else null, log),
                false, urgent = true)
            Reachability.Unpaired -> card("unpaired", NoticeCard.Kind.Unpaired, WordsHome.unpairedTitle(name, desktop = desktop), listOf(WordsHome.unpairedNext(kind)), null,
                listOf(NoticeAction(WordsHome.pairAgain, NoticeAction.Does.PairAgain), NoticeAction(WordsHome.forget, NoticeAction.Does.Forget)), false, urgent = true)
            // What the keychain did (locked, refused, hung, missing, gave back something else), for a computer or a phone.
            Reachability.WaitingForKeychain -> card("keychain", NoticeCard.Kind.Keychain, WordsHome.keychainTitle(name, desktop),
                listOf(WordsHome.keychain(v.keychain ?: nebrio.model.connection.KeychainTrouble.Locked, false, desktop)), null,
                listOf(NoticeAction(WordsHome.keychainRetry, NoticeAction.Does.TryKeychain), NoticeAction(WordsHome.keychainGiveUp, NoticeAction.Does.Forget)), false)
            // Quiet only while the app is away: it connects as the app opens, and there is nothing to say.
            Reachability.DisconnectedByPerson -> if (v.record.disconnectedAt != null) card("disconnected", NoticeCard.Kind.Disconnected, WordsHome.disconnected(name), listOf(WordsHome.disconnectedNext), null,
                listOf(NoticeAction(WordsHome.connectAgain, NoticeAction.Does.TryNow)), true)
            else -> when (note) {
                ConnectionNote.ServerRestarting -> card("note|restarting", NoticeCard.Kind.Connection, WordsHome.restarting(name), emptyList(), null, emptyList(), false)
                ConnectionNote.TooManyConnections -> card("note|toomany", NoticeCard.Kind.Connection, WordsHome.crowded(name), emptyList(), null, listOf(log), true)
                ConnectionNote.KeyGone -> card("note|keygone", NoticeCard.Kind.Connection, WordsHome.keyGone(name, desktop = desktop), listOf(WordsHome.keyGoneNext), null,
                    listOf(NoticeAction(WordsHome.pairAgain, NoticeAction.Does.PairAgain), NoticeAction(WordsHome.forget, NoticeAction.Does.Forget)), false, urgent = true)
                ConnectionNote.CertificateWaits -> card("note|certbusy", NoticeCard.Kind.Connection, WordsHome.certificateBusy(name), emptyList(), null, emptyList(), true)
                else -> Unit
            }
        }

        val p = v.picture ?: return out
        val offset = p.clock.millis
        // Who pays, providers, a sign-in's end, the agent's health, the server's own update: words and buttons are the accounts' and
        // the settings' own; Home draws them and keeps them put away. Not put away while a sign-in is under way in it (no key then).
        for (t in troubles) {
            val standing = t.agent?.let { p.agents[it]?.account }
            val needsPerson = t.urgent || (t.kind == TroubleCard.Kind.Account && standing is AccountStanding.Stopped && when (standing.trouble) {
                is AccountHindrance.SignIn, is AccountHindrance.Held, is AccountHindrance.Pay -> true
                else -> false
            })
            val signInRuns = p.signIn != null && t.actions.any { it.does == TroubleAction.Does.SignIn } && t.kind == TroubleCard.Kind.Account
            card(t.dismissKey, noticeKind(t.kind), t.title, t.lines, null, t.actions.map { NoticeAction(it.label, NoticeAction.Does.Trouble, it) },
                t.dismissKey.isNotEmpty() && !signInRuns, needsPerson, t.agent)
        }
        for ((agent, a) in p.agents.entries.sortedBy { it.key.ordinal }) {
            if (a.jobsBehind > 0) card("jobs|${agent.wire}|${a.jobsBehind}", NoticeCard.Kind.JobsBehind, WordsHome.jobsBehind(a.jobsBehind, agent),
                listOf(WordsHome.jobsBehindNext), null, listOf(NoticeAction(WordsHome.restartJobs, NoticeAction.Does.RestartJobs)), true, agent = agent)
        }
        for (n in AgentUpkeep.of(v, zone)) card(n.key, NoticeCard.Kind.AgentUpdate, n.title, n.lines, null, listOf(NoticeAction(WordsHome.openServerPage, NoticeAction.Does.OpenServerPage)), true)
        // One card for all a server says of its files, each in its own words.
        state.serverSaid[k].orEmpty().takeIf { it.isNotEmpty() }?.let { l ->
            card(saidKey(l), NoticeCard.Kind.ServerSays, WordsHome.serverSays(name), l.map { it.says }, null, emptyList(), true)
        }
        val told = state.announced.devicePairedNotices[k] ?: emptySet()
        p.devices.filter { it.deviceId.value in told && !it.thisDevice && now + offset - it.pairedAt < DAY }.forEach { d ->
            card("device|${d.deviceId.value}", NoticeCard.Kind.DevicePaired, WordsHome.devicePaired(d.name, name), listOf(WordsHome.devicePairedNext), null, emptyList(), true)
        }
        return out.sortedByDescending { it.urgent }
    }

    private fun noticeKind(k: TroubleCard.Kind) = when (k) {
        TroubleCard.Kind.Account, TroubleCard.Kind.PaidExtra -> NoticeCard.Kind.Account
        TroubleCard.Kind.Provider, TroubleCard.Kind.ProviderGone -> NoticeCard.Kind.Provider
        TroubleCard.Kind.SignInEnding -> NoticeCard.Kind.SignInEnding
        TroubleCard.Kind.Health -> NoticeCard.Kind.Health
        TroubleCard.Kind.ServerUpdate -> NoticeCard.Kind.UpdateFailed
    }

    /** What the person can do on a card, and how loud it is: with another one of these it is another card. */
    private fun signature(actions: List<NoticeAction>, urgent: Boolean) = "#" + actions.joinToString("+") { it.trouble?.does?.name ?: it.does.name } + if (urgent) "!" else ""

    /**
     * Whether a notice with [key] is put away: only while its matter, its buttons and its weight stay the same. No clock ends it, as nothing is hidden: it
     * stands at the foot of the list all the while. The matter's part may end in `@<time>` (a limit's end): one put away stays so when only that time moved a
     * little (a small correction isn't news).
     */
    fun putAway(key: String, dismissals: Map<String, LocalAt>): Boolean {
        val (base, t) = split(key)
        return dismissals.keys.any { k ->
            val (b2, t2) = split(k)
            b2 == base && (t == t2 || (t != null && t2 != null && kotlin.math.abs(t - t2) < ONE_END_WITHIN))
        }
    }

    /** The card about what [said] a server told of its files: by the newest of them, so that what comes after it is news. */
    fun saidKey(said: List<nebrio.model.connection.ServerNotice>) = "said|${said.size}|${said.last().at}|${said.last().says.hashCode()}"

    /**
     * Dismissals of [v]'s cards whose matter is over now. Some matters have no moment or number in their key (the server restarts, the
     * person disconnected, jobs run an older agent): the next of the same kind is another one, and is shown again.
     */
    fun over(v: ServerView, note: ConnectionNote?, dismissals: Set<String>): Set<String> {
        val k = v.record.key.value
        return dismissals.filter { d ->
            when {
                d.startsWith("$k|disconnected#") -> v.reachability != Reachability.DisconnectedByPerson
                // The next time it doesn't answer is another time.
                d.startsWith("$k|offline|") -> v.live
                d.startsWith("$k|note|") -> v.live && note == null
                d.startsWith("$k|jobs|") -> v.live && v.picture?.agents?.none { (agent, a) -> d.startsWith("$k|jobs|${agent.wire}|${a.jobsBehind}#") } == true
                else -> false
            }
        }.toSet()
    }

    /** The key without its time, and that time. */
    private fun split(k: String): Pair<String, Long?> {
        val sign = k.lastIndexOf('#').let { if (it < 0) k.length else it }
        val i = k.lastIndexOf('@', sign - 1)
        val t = (if (i < 0) null else k.substring(i + 1, sign).toLongOrNull()) ?: return k to null
        return k.substring(0, i) + k.substring(sign) to t
    }

    /**
     * How far a limit's end may move and the card about it stay put away. Too little, and a card comes back that says nothing new; too much, and the card of
     * another limit never comes, while sessions stand still. Another limit's end lies hours off, as the shortest window lasts five; so a quarter of an hour is
     * well inside what is safe, and no correction of an end the person was told to the minute needs more.
     */
    private const val ONE_END_WITHIN = 15 * 60_000L
    /** News of something that is over and leaves nothing to do is shown for a day. */
    const val DAY = 24 * 3_600_000L
}
