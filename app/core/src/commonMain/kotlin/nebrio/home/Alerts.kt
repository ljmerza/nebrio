package nebrio.home

import nebrio.platform.*
import nebrio.manage.TroubleCard
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.connection.ClockTimeoutException
import nebrio.connection.deadline
import kotlinx.coroutines.flow.first
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AgentKind
import nebrio.model.common.Limits
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Battery
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.model.device.Announced
import nebrio.model.device.Arrival
import nebrio.model.device.LastScreen
import nebrio.model.device.NotificationPrefs
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.Wall
import nebrio.model.wire.ServerEvent
import nebrio.talk.AnswerEnd

/** A press on a notification's or the widget's button. Only once-only answers exist here (CS-33). */
sealed interface Press {
    data object Allow : Press
    data object Refuse : Press
    data class Choose(val option: Int) : Press
    data object Approve : Press
    data object PlanOn : Press
}

data class AlertButton(val label: String, val press: Press) {
    /**
     * What lets an agent act needs the phone unlocked (NS-12): the platform marks the action so (Android's
     * `setAuthenticationRequired`), and the app looks again when the press arrives. Refuse and keep planning don't.
     */
    val needsUnlock: Boolean get() = press.needsUnlock
}

/** Whether [Press] lets an agent do something (NS-12). */
val Press.needsUnlock: Boolean get() = this != Press.Refuse && this != Press.PlanOn

/**
 * Where the person writes on the notification ([Alerts.reply]); always needs the phone unlocked (NS-12).
 * [ifStill] is the moment of the agent's last words shown: the reply goes only if none came since (NS-13).
 */
data class ReplyField(val label: String, val hint: String, val ifStill: Long) { val needsUnlock: Boolean get() = true }

/**
 * One notification, as a value the platform turns into its own. [id] is stable for the thing it is about, so the
 * platform updates rather than adds; [sound] only on its first announcement (never twice, also across restarts);
 * [locked] is all a locked phone shows (VS-18). [opens] is the arrival the app issued for it (CS-29).
 *
 * [sound] is true only in the list made at the announcement; the list is a StateFlow, which a slow reader may see only
 * a later value of. [announcement] stays with the item: a number new each time it is announced with a sound (0: never
 * in this run of the app). A platform plays the sound when it sees an [announcement] it hasn't played.
 */
data class PhoneNotification(
    val id: String,
    val server: ServerKey,
    val sessionId: SessionId?,
    val kind: Kind,
    val title: String,
    val text: String,
    val cut: Boolean,
    val covered: Boolean,
    val locked: String,
    val buttons: List<AlertButton>,
    val opens: String,
    val sound: Boolean,
    val quiet: Boolean,
    val state: String?,
    val spoken: String,
    val announcement: Long = 0,
    /** A finished session's notification takes a reply; null: none can be written here. */
    val reply: ReplyField? = null,
    /** Its channel when it isn't its [kind]'s own: "Message held back". */
    val channel: Channel? = null,
    /** The one button when what the agent offers can't be the app's buttons (NS-14); it does as a tap does. */
    val openButton: String? = null,
    /** Ten minutes are left: one press gives more ([Alerts.moreTime]). null: none can be given, or not from here. */
    val moreTime: MoreTimeButton? = null,
    /** Who wants it, where that isn't the session it is named after: a line of its own. */
    val whose: String? = null,
) {
    enum class Channel { WaitingForYou }
    enum class Kind { Ask, YoursNow, WaitingForWords, Finished, Failed, ReadyForTap, Account, Limit, Provider, CreditBack, Battery, AppUpdate, ServerUpdate, AgentUpdate, DevicePaired }
}

/** [endsAt]: the end that was shown, in the server's time; the press is good for that one alone. Always needs the phone unlocked. */
data class MoreTimeButton(val label: String, val minutes: Int, val endsAt: Long) { val needsUnlock: Boolean get() = true }

/** The same news inside the app while it is on screen (conversations "Notifications"). */
data class Banner(val id: String, val notification: PhoneNotification, val close: String)

/**
 * The notification that stands while a phone stays connected (DESIGN §10.29): [says] is the first of its seven that holds, [more] how many of the
 * others hold too, [allowance] one agent's, small beside it (null: not known). [disconnect] is its one button; a tap opens what [says] speaks of
 * ([opens]). It has no sound; what does is an announcement of its own.
 */
data class KeepAlive(val says: String, val more: String?, val allowance: String?, val disconnect: String, val opens: LastScreen.Screen = LastScreen.Screen.Home) {
    val words: String get() = listOfNotNull(says, more).joinToString(", ")
}

/**
 * A desktop tray alert, for all a phone is told and with the same switches: who is asking, never what would run, no answer on it
 * (CS-35). [moreTime]: on the word before an
 * isolated session's end, its button ([Alerts.moreTime] with [opens]). A new [id] is a new alert: what became of a press is raised again.
 */
data class DesktopAlert(val id: String, val server: ServerKey, val sessionId: SessionId?, val text: String, val opens: String, val moreTime: MoreTimeButton? = null)

/** What the person learns about a press on a notification or the widget. */
enum class PressResult { Sent, Ignored, NeedsUnlock, NotConnected, MovedOn, Dropped,
    /**
     * A press on a notification an earlier process of the app posted, whose server isn't connected yet: it
     * waits for it, then does what it says if what was shown is still so, or says what became of it, on the same
     * notification (its [PhoneNotification.state]). Never a second press needed, never an answer to something else.
     */
    Waiting }

/**
 * The alerts: what is announced, when, in what words, with which buttons, and what takes it back. Only from a live
 * picture (an old one announces nothing new); never twice ([Announced] on disk); never after it was settled; switched
 * off kinds aren't delivered later. With the app on screen a banner takes a notification's place.
 */
class Alerts internal constructor(private val app: HomeApp) {
    private val clock = app.clock
    private val lock = Any()
    private val items = LinkedHashMap<String, PhoneNotification>()
    private var announcements = 0L
    /** Where each item went when it appeared: false = a notification, true = a banner only. */
    private val inApp = HashMap<String, Boolean>()
    private val swiped = HashSet<String>()
    private val prev = HashMap<ServerKey, Map<SessionId, SessionState>>()
    /** Since when each stands still for the person, as last seen: a question is told once, also when it goes on as its terminal's menu. */
    private val stoodSince = HashMap<Pair<ServerKey, SessionId>, nebrio.model.common.At>()
    private val due = HashMap<Pair<ServerKey, SessionId>, Pair<PhoneNotification.Kind, LocalAt>>()
    /** When the last turn seen of a session began: what "once for each turn" goes by, as a summary at rest names none. */
    private val turns = HashMap<Pair<ServerKey, SessionId>, Long>()
    /** Where "Doesn't count" was pressed on this device, and until when a rest is that press's doing. */
    private val saidDoesntCount = HashMap<Pair<ServerKey, SessionId>, OwnWord>()
    /** [among]: what it waited for when it was pressed; while something else of it still counts, the press didn't bring the rest. */
    private class OwnWord(val among: nebrio.model.sessions.AwaitedNow?, val until: LocalAt)
    private val providerPrev = HashMap<Pair<ServerKey, String>, ProviderHindrance?>()
    private val pressStates = HashMap<String, Pair<String?, Boolean>>()
    /** Notifications of an earlier process pressed in this one: they stay, saying what became of the press. */
    private val told = HashSet<String>()
    private var bannerId: String? = null
    /** Words that a session ends soon, which found a more pressing banner there: they follow once it goes. */
    private val behind = LinkedHashSet<String>()
    private val bannerHeld = HashMap<PhoneNotification.Kind, LocalAt>()

    private val notificationsFlow = MutableStateFlow<List<PhoneNotification>>(emptyList())
    private val bannerFlow = MutableStateFlow<Banner?>(null)
    private val keepAliveFlow = MutableStateFlow<KeepAlive?>(null)
    private val desktopFlow = MutableStateFlow<List<DesktopAlert>>(emptyList())
    private val titleFlow = MutableStateFlow(WordsAlerts.windowTitle(0, null))

    /** The phone's notifications now (the platform posts new ones, updates changed ones, cancels missing ones). */
    val notifications: StateFlow<List<PhoneNotification>> get() = notificationsFlow
    val banner: StateFlow<Banner?> get() = bannerFlow
    val keepAlive: StateFlow<KeepAlive?> get() = keepAliveFlow
    /** A tap on it: what its first line speaks of now. Before there is one (the app has only just started) the app opens as it was left. */
    fun openStanding() { keepAliveFlow.value?.let { app.nav.arrive(it.opens) } }
    val desktop: StateFlow<List<DesktopAlert>> get() = desktopFlow
    /** The desktop window's title and the tray's own words: who needs the person, else who is at work (also where no tray exists). */
    val title: StateFlow<String> get() = titleFlow
    /**
     * What closing the window does on a desktop, as chosen: no tray, quits, or keeps it running in the tray while
     * the person stays connected. Null on a phone. The settings page draws it ([nebrio.manage.AppSettingsPicture.closing]).
     */
    val desktopNote: String? get() = if (!app.platform.device.desktop) null
        else WordsAlerts.closing(app.platform.notifications.trayAvailable, app.store.value.prefs.holdsLine)

    internal fun start() {
        app.scope.launch { app.inputs.collect { update() } }
        // Coming to the front or leaving changes what the desktop shows by itself: worked out again from the same inputs.
        app.scope.launch { app.platform.device.onScreen.collect { update() } }
    }

    // =================================================================================================================

    // The inputs are read under the lock: two updates at once (the inputs' and the screen's) each work from
    // the newest inputs there are when they run, so one made from older inputs can't be published after a newer one.
    private fun update() = synchronized(lock) {
        val i = app.inputs.value
        val keys = i.keys.toSet()
        // Not in the inputs is forgotten only if the connections don't know it either: just after a start the inputs
        // are still empty, and a notification pressed or replied to in that moment keeps its words of what became of it.
        items.keys.filter { items[it]!!.server.let { k -> k !in keys && app.connections.server(k) == null } }.forEach { remove(it) }
        // What was announced is read where it is kept, not from [i]: an update with inputs made a moment earlier (the
        // app coming to the front) must not announce again what the update before it announced.
        val announce = Announce(app.store.value.announced, app.store.value.announcedAt, i.now)
        for (v in i.views) {
            val p = v.picture ?: continue
            if (!v.live) continue
            asks(i, v, announce)
            outcomes(i, v, announce)
            waiting(i, v, announce)
            ending(i, v, announce)
            accounts(i, v, announce)
            providers(i, v, announce)
            battery(i, v, announce)
            schedules(i, v, announce)
            serverUpdate(i, v, announce)
            agentUpdates(i, v, announce)
            nobodyWaits(i, v, announce)
            announce.dropGone(v, i.now)
            prev[v.record.key] = p.sessions.mapValues { it.value.state }
        }
        appOffer(i, announce)
        if (announce.changed) app.store.update { it.copy(announced = announce.value, announcedAt = announce.at) }
        publish(i)
    }

    /**
     * Announcements gathered during one update, written once. [at]: when each occurrence was last met; one that isn't met any more
     * is dropped after [HomeState.goneKeepMillis], one that still stands never is, or it would be announced again.
     */
    private class Announce(var value: Announced, var at: Map<ServerKey, Map<String, LocalAt>>, private val now: LocalAt) {
        var changed = false
        fun set(f: (Announced) -> Announced) { val n = f(value); if (n != value) { value = n; changed = true } }
        fun occurred(k: ServerKey, key: String): Boolean {
            if (key !in (value.troubleOccurrences[k] ?: emptyList())) return false
            // Met again: its week begins anew. Written once a day, not at every picture.
            if (now - (at[k]?.get(key) ?: 0L) >= HomeState.metAgainMillis) met(k, key)
            return true
        }
        fun occur(k: ServerKey, key: String) {
            set { a -> a.copy(troubleOccurrences = a.troubleOccurrences + (k to ((a.troubleOccurrences[k] ?: emptyList()) - key + key))) }
            met(k, key)
        }
        private fun met(k: ServerKey, key: String) { at = at + (k to ((at[k] ?: emptyMap()) + (key to now))); changed = true }
        fun dropGone(v: ServerView, now: LocalAt) {
            val k = v.record.key; val p = v.picture ?: return
            val old = at[k].orEmpty().filterValues { now - it > HomeState.goneKeepMillis }.keys
            if (old.isNotEmpty()) {
                at = at + (k to (at.getValue(k) - old)); changed = true
                set { a -> a.copy(troubleOccurrences = a.troubleOccurrences + (k to a.troubleOccurrences[k].orEmpty().filter { it !in old })) }
            }
            val finishes = value.sessionOutcomes[k].orEmpty()
            val kept = finishes.filter { (id, turn) -> id in p.sessions || now + p.clock.millis - turn <= HomeState.goneKeepMillis }
            if (kept.size != finishes.size) set { a -> a.copy(sessionOutcomes = a.sessionOutcomes + (k to kept)) }
        }
    }

    private fun named(i: Inputs, v: ServerView): String? = if (i.views.size > 1) v.name else null

    // ---- asks: each at its announceAt (the server holds it back while somebody is at the session's keys) if still open; each once. One notification
    // for a session at the top, with what has waited longest in it or under it: it sounds again for what comes after, and says how many there are.

    private fun asks(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val open = p.sessions.values.flatMap { s -> s.asks.map { s to it } }
        val tree = HangingTree(v, i.ended(k))
        fun idOf(a: Ask) = "ask|${k.value}|${a.id.value}"
        val announced = an.value.asks[k] ?: emptySet()
        val stillOpen = announced.filter { a -> open.any { it.second.id == a } }.toSet()
        if (stillOpen != announced) an.set { it.copy(asks = it.asks + (k to stillOpen)) }
        val stand = open.map { tree.top(it.first.id) }.toSet().mapNotNull { top ->
            val due = tree.needs(top).filter { n -> n.ask != null && (n.ask.id in stillOpen || localOf(n.ask.announceAt, p.clock.millis).let { at -> (i.now >= at).also { if (!it) app.ticker.at(at) } }) }
            due.firstOrNull()?.let { Triple(top, it, due) }
        }
        // First what is over goes, so that nothing of a session at the top ever stands twice.
        val standing = stand.map { idOf(it.second.ask!!) }.toSet()
        items.keys.filter { it.startsWith("ask|${k.value}|") && it !in standing && it !in told }.forEach { remove(it) }
        for ((top, need, due) in stand) {
            val known = an.value.asks[k] ?: emptySet()
            val new = due.map { it.ask!!.id }.filter { it !in known }
            if (new.isNotEmpty()) an.set { a -> a.copy(asks = a.asks + (k to (known + new))) }
            put(i, askNotification(i, v, top, tree.name(top)!!.text, need, due.size - 1, idOf(need.ask!!)), new.isNotEmpty(), i.state.prefs.questions)
        }
    }

    private fun askNotification(i: Inputs, v: ServerView, top: SessionId, name: String, need: Need, others: Int, id: String): PhoneNotification {
        val ask = need.ask!!
        val text = listOfNotNull(need.words.text, need.whose, others.takeIf { it > 0 }?.let(WordsAlerts::widgetOthers)).joinToString("\n")
        val buttons = buttons(v, ask)
        val (state, back) = pressStates[id] ?: (null to true)
        val title = WordsAlerts.titled(name, named(i, v))
        val opens = app.arrivals.issued(id, Arrival.Kind.Notification, v.record.key, top)
        // What was shown, kept so a press after the system ended the app answers only this.
        app.arrivals.posting(Arrivals.Posted(opens, id, v.record.key, top, ask.id.value, ask.digest, buttons.map { pressName(it.press) }, title, text, ask.short.covered))
        return PhoneNotification(id, v.record.key, top, PhoneNotification.Kind.Ask, title, text,
            ask.short.cut, ask.short.covered, WordsAlerts.locked(v.name), if (back) buttons else emptyList(), opens,
            false, false, state, "$name: ${text.replace("\n", ". ")}" + if (ask.short.cut) ". Shortened; open it to read all of it." else "",
            openButton = if (ask is Ask.Outside || ask is Ask.Questions && buttons.isEmpty()) WordsAlerts.open else null, whose = need.whose)
    }

    private fun pressName(p: Press): String = when (p) {
        Press.Allow -> "allow"; Press.Refuse -> "refuse"; Press.Approve -> "approve"; Press.PlanOn -> "keep_planning"
        is Press.Choose -> "choose:${p.option}"
    }

    /**
     * Where the answer is short it goes on the notification: allow or refuse a tool (allow only for a whole action),
     * approve or keep planning, one of up to three short, distinct choices. Never a lasting permission (CS-33).
     */
    private fun buttons(v: ServerView, ask: Ask): List<AlertButton> = offered(ask).filter { b ->
        // Only what the rule for answers from outside lets through, so nothing offered is then refused.
        reply(ask, b.press)?.let { nebrio.talk.OutsideAnswers.may(ask, it, AnsweredVia.Notification) } == true
    }

    private fun offered(ask: Ask): List<AlertButton> = when (ask) {
        // Work on the computer itself is allowed only in the opened app, after the owner's check (PROTOCOL §11.3).
        is Ask.Outside -> listOfNotNull(if (AnswerKind.Refuse in ask.answers) AlertButton(WordsAlerts.refuse, Press.Refuse) else null)
        is Ask.Plan -> listOfNotNull(
            if (AnswerKind.PlanIsGood in ask.answers) AlertButton(WordsAlerts.approve, Press.Approve) else null,
            if (AnswerKind.PlanOn in ask.answers) AlertButton(WordsAlerts.planOn, Press.PlanOn) else null,
        )
        is Ask.Questions -> {
            val q = ask.questions.singleOrNull()
            val labels = q?.options?.map { it.label.trim() }
            if (q != null && !q.multiple && AnswerKind.Answer in ask.answers && labels != null && labels.size in 1..OptionButtons.Most &&
                labels.all(OptionButtons::fits) && labels.map { it.lowercase() }.toSet().size == labels.size)
                labels.mapIndexed { n, l -> AlertButton(l, Press.Choose(n)) } else emptyList()
        }
        is Ask.Tool -> listOfNotNull(
            if (AnswerKind.AllowOnce in ask.answers && ask.whole) AlertButton(WordsAlerts.allow, Press.Allow) else null,
            if (AnswerKind.Refuse in ask.answers) AlertButton(WordsAlerts.refuse, Press.Refuse) else null,
        )
        is Ask.Unrecognised -> emptyList()
    }

    // ---- what became of a session: finished (only at its step to rest, once for each turn), failed, waiting for words, a menu

    /**
     * "Doesn't count" was pressed on this device (PROTOCOL §11.18): if the session comes to rest because of it, nothing is told here;
     * whoever pressed knows. Every other device tells it.
     */
    fun saidDoesntCount(server: ServerKey, sessionId: SessionId) = synchronized(lock) {
        saidDoesntCount[server to sessionId] = OwnWord(app.connections.server(server)?.view?.value?.picture?.sessions?.get(sessionId)?.awaited, clock.now() + OWN_WORD_MILLIS)
    }

    private fun outcomes(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val before = prev[k]
        for (s in p.sessions.values) {
            val st = s.state
            val was = before?.get(s.id)
            val pair = k to s.id
            val key = "out|${k.value}|${s.id.value}"
            // What is told by the words the agent ended with, not by its turn.
            fun occurrence(kind: String) = "$kind|${s.id.value}|${s.lastReadableAt ?: s.stirredAt}"
            saidDoesntCount[pair]?.let { if (s.awaited != it.among && s.awaited?.counted?.isNotEmpty() == true) saidDoesntCount.remove(pair) }
            s.turn?.takeIf { st !is SessionState.Resting }?.let { turns[pair] = it.startedAt }
            if (was != null && was != st) {
                // It waited for the person and doesn't any more, also when it went to rest without working again: that word goes at once.
                if (was is SessionState.Waiting && st !is SessionState.Waiting) { remove(key); due.remove(pair) }
                when {
                    st is SessionState.Resting && st.outcome == SessionState.Resting.Outcome.Done && was !is SessionState.Resting ->
                        due[pair] = PhoneNotification.Kind.Finished to i.now + QUIET_MILLIS
                    st is SessionState.Waiting && st.by == SessionState.Waiting.By.QuestionInWords ->
                        due[pair] = PhoneNotification.Kind.WaitingForWords to i.now + QUIET_MILLIS
                    st is SessionState.Resting && (st.outcome == SessionState.Resting.Outcome.Failed || st.outcome == SessionState.Resting.Outcome.StoppedUnanswered) &&
                        !(was is SessionState.Resting && was.outcome == st.outcome) -> occurrence("failed").let { occ -> if (!an.occurred(k, occ)) {
                        an.occur(k, occ)
                        put(i, outcome(i, v, s, PhoneNotification.Kind.Failed, key), true, i.state.prefs.failed)
                    } }
                    st is SessionState.Waiting && st.by == SessionState.Waiting.By.Menu && s.asks.isEmpty() ->
                        put(i, outcome(i, v, s, PhoneNotification.Kind.YoursNow, key), s.waitsSince == null || stoodSince[pair] != s.waitsSince, i.state.prefs.questions)
                }
                // Working again, or answered: what was said about it goes.
                if (st is SessionState.Working || (st is SessionState.Waiting && st.by == SessionState.Waiting.By.Ask)) { remove(key); due.remove(pair) }
            }
            s.waitsSince.let { if (it == null) stoodSince.remove(pair) else stoodSince[pair] = it }
            due[pair]?.let { (kind, at) ->
                if (i.now < at) { app.ticker.at(at); return@let }
                due.remove(pair)
                if (kind == PhoneNotification.Kind.Finished) { if (st is SessionState.Resting && st.outcome == SessionState.Resting.Outcome.Done) finished(i, v, s, key, an) }
                else if (st is SessionState.Waiting && st.by == SessionState.Waiting.By.QuestionInWords) occurrence("words").let { occ -> if (!an.occurred(k, occ)) {
                    an.occur(k, occ)
                    put(i, outcome(i, v, s, kind, key), true, i.state.prefs.waitingForWords)
                } }
            }
            // Ready for a tap after a limit lifted: one quiet notification per occurrence.
            (s.stop?.whatNext as? WhatNext.Ready)?.lapsesAt?.let { lapses ->
                val occ = "tap|${s.id.value}|$lapses"
                val id = "tap|${k.value}|${s.id.value}"
                if (!an.occurred(k, occ)) { an.occur(k, occ); put(i, outcome(i, v, s, PhoneNotification.Kind.ReadyForTap, id), true, i.state.prefs.accountAndLimits) }
            } ?: remove("tap|${k.value}|${s.id.value}")
        }
        // A session gone from the list takes its news with it.
        items.keys.filter { (it.startsWith("out|${k.value}|") || it.startsWith("tap|${k.value}|")) && SessionId(it.substringAfterLast('|')) !in p.sessions }.forEach { remove(it) }
    }

    /** Once for each turn of the session's own, however often what it set going begins and ends. */
    private fun finished(i: Inputs, v: ServerView, s: SessionSummary, key: String, an: Announce) {
        val k = v.record.key
        val turn = turns[k to s.id] ?: s.lastReadableAt ?: s.stirredAt
        if (an.value.sessionOutcomes[k]?.get(s.id) == turn) return
        an.set { a -> a.copy(sessionOutcomes = a.sessionOutcomes + (k to ((a.sessionOutcomes[k] ?: emptyMap()) + (s.id to turn)))) }
        val own = saidDoesntCount.remove(k to s.id)
        // The quiet moment passed since it came to rest: the press is measured against the rest itself.
        if (own != null && i.now - QUIET_MILLIS <= own.until) return
        put(i, outcome(i, v, s, PhoneNotification.Kind.Finished, key), true, i.state.prefs.finished)
    }

    private fun outcome(i: Inputs, v: ServerView, s: SessionSummary, kind: PhoneNotification.Kind, id: String): PhoneNotification {
        val st = s.state
        val text = when (kind) {
            PhoneNotification.Kind.Finished -> WordsAlerts.finished(s.lastWords?.text?.let(nebrio.diagram.WordsDiagram::named)?.ifEmpty { null }, WordsAwaited.failed(s.awaited), WordsAwaited.stillRuns(s.awaited))
            PhoneNotification.Kind.WaitingForWords -> WordsAlerts.waitingForWords((st as? SessionState.Waiting)?.question?.text)
            PhoneNotification.Kind.Failed -> if (st is SessionState.Resting && st.outcome == SessionState.Resting.Outcome.StoppedUnanswered) WordsAlerts.stoppedUnanswered
                else WordsAlerts.failed((st as? SessionState.Resting)?.failure?.text)
            PhoneNotification.Kind.ReadyForTap -> WordsAlerts.readyForTap(s.name.text)
            else -> WordsAlerts.menuWaiting
        }
        val short = when (kind) {
            PhoneNotification.Kind.Finished -> s.lastWords
            PhoneNotification.Kind.WaitingForWords -> (st as? SessionState.Waiting)?.question
            PhoneNotification.Kind.Failed -> (st as? SessionState.Resting)?.failure
            else -> null
        }
        val quiet = kind == PhoneNotification.Kind.ReadyForTap
        // What needs the person is the session's at the top, and says who wants it; what became of a session is its own.
        val tree = HangingTree(v, i.ended(v.record.key)).takeIf { kind == PhoneNotification.Kind.YoursNow || kind == PhoneNotification.Kind.WaitingForWords }
        val top = tree?.top(s.id) ?: s.id
        val name = tree?.name(top)?.text ?: s.name.text
        val whose = tree?.needs(top)?.firstOrNull { it.from.id == s.id && it.ask == null }?.whose
        return PhoneNotification(id, v.record.key, top, kind, WordsAlerts.titled(name, named(i, v)), listOfNotNull(text, whose).joinToString("\n"), short?.cut == true, short?.covered == true,
            if (kind == PhoneNotification.Kind.YoursNow || kind == PhoneNotification.Kind.WaitingForWords) WordsAlerts.locked(v.name) else WordsAlerts.lockedNews(v.name),
            emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, v.record.key, top), false, quiet, null, listOfNotNull("$name: $text", whose).joinToString(". "),
            // TS-26: what the program blocked is allowed only in the opened app.
            openButton = if (kind == PhoneNotification.Kind.YoursNow && s.menu is nebrio.model.asks.TerminalMenu.AllowBlocked) WordsAlerts.open else null,
            reply = replyField(v, s, kind), whose = whose).also { n ->
                // What was shown, kept so a reply after the system ended the app goes only to this (NS-13).
                if (n.reply != null) app.arrivals.posting(Arrivals.Posted(n.opens, id, v.record.key, s.id, null, null, emptyList(), n.title, text, short?.covered == true, readableAt = n.reply.ifStill))
            }
    }

    private fun replyField(v: ServerView, s: SessionSummary, kind: PhoneNotification.Kind): ReplyField? {
        if (kind != PhoneNotification.Kind.Finished || s.control != nebrio.model.sessions.Control.Runs && s.control != nebrio.model.sessions.Control.Types) return null
        return s.lastReadableAt?.let { ReplyField(WordsAlerts.reply, WordsAlerts.replyHint, it) }
    }

    // ---- a message that can't go until the person looks, one per session, gone when it goes

    private fun waiting(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        for (s in p.sessions.values) {
            val id = "wait|${k.value}|${s.id.value}"
            val held = s.queue.filter { it.heldBecause in heldForPerson }
            // A question open has its own notification already (unless that kind is off): not said twice.
            val first = held.firstOrNull { it.heldBecause != nebrio.model.sessions.QueuedMessage.HeldBecause.AskOpen || s.asks.isEmpty() || !i.state.prefs.questions }
            if (first == null) { remove(id); continue }
            val occ = "wait|${s.id.value}|${first.messageId.value}|${first.heldBecause!!.wire}"
            val new = !an.occurred(k, occ)
            if (new) an.occur(k, occ)
            val text = WordsAlerts.waitingForYou(first.heldBecause, held.size)
            put(i, PhoneNotification(id, k, s.id, PhoneNotification.Kind.YoursNow, WordsAlerts.titled(s.name.text, named(i, v)), text, false, false, WordsAlerts.locked(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, k, s.id), false, false, null, "${s.name.text}: $text", channel = PhoneNotification.Channel.WaitingForYou),
                new, i.state.prefs.waitingForYou)
        }
        items.keys.filter { it.startsWith("wait|${k.value}|") && SessionId(it.substringAfterLast('|')) !in p.sessions }.forEach { remove(it) }
    }

    // ---- an isolated session was told that its time runs out; one for each such moment

    /** What became of presses for more time: [state] in words, [back]: the button is there again, [said]: how many times something was said, [given]: it got more. */
    private class TimePress(val state: String, val back: Boolean, val said: Int, val given: Boolean)
    private val timePress = HashMap<String, TimePress>()
    /** The moment each was told at (one alert for each such moment). */
    private val timeTold = HashMap<String, Long>()

    private fun ending(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        for (s in p.sessions.values) {
            val id = "end|${k.value}|${s.id.value}"
            val told = s.sealed?.endToldAt
            val ends = s.sealed?.endsAt
            val at = ends?.let { localOf(it, p.clock.millis) }
            if (told == null || at == null || at <= i.now || s.sealed.more.overBecause != null) { remove(id); timePress.remove(id); continue }
            app.ticker.at(minOf(at, i.now + MINUTE))
            val occ = "end|${s.id.value}|$told"
            val new = !an.occurred(k, occ)
            if (new) { an.occur(k, occ); timePress.remove(id); remove(id) }   // told anew: news again, whatever became of the one before
            timeTold[id] = told
            val state = timePress[id]?.state; val back = timePress[id]?.back ?: true
            val more = s.sealed.more.moreMinutes?.takeIf { it > 0 && back && v.picture.facts.features.contains(nebrio.model.connection.Feature.IsolatedChoices) }
            val text = nebrio.isolated.WordsIsolated.tenLeft(nebrio.manage.WordsCommon.countdown(at, i.now))
            put(i, PhoneNotification(id, k, s.id, PhoneNotification.Kind.Finished, WordsAlerts.titled(s.name.text, named(i, v)), text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, k, s.id), false, false, state, "${s.name.text}: $text" + (state?.let { " $it" } ?: ""),
                moreTime = more?.let { MoreTimeButton(nebrio.isolated.WordsIsolated.moreTime(minOf(it, MORE_MINUTES)), minOf(it, MORE_MINUTES), ends) }), new, i.state.prefs.finished)
        }
        items.keys.filter { it.startsWith("end|${k.value}|") && SessionId(it.substringAfterLast('|')) !in p.sessions }.forEach { remove(it); timePress.remove(it) }
    }

    /** The button of [PhoneNotification.moreTime]. Once for one press; good only for the end that was shown (the server says `stale` otherwise). */
    fun moreTime(arrival: String): PressResult {
        val a = app.arrivals.lookup(arrival) ?: return PressResult.Ignored
        val id = app.arrivals.notificationOf(arrival) ?: return PressResult.Ignored
        val k = a.server ?: return PressResult.Ignored
        val session = a.sessionId ?: return PressResult.Ignored
        val v = app.connections.server(k)?.view?.value ?: run { synchronized(lock) { remove(id); publish(app.inputs.value) }; return PressResult.Dropped }
        if (app.platform.device.locked.value) return PressResult.NeedsUnlock
        val b = synchronized(lock) {
            val b = items[id]?.moreTime ?: return if (app.arrivals.fromBefore(arrival) && !v.live) PressResult.NotConnected else PressResult.Ignored
            if (!v.live) { timed(id, WordsAlerts.notConnected(v.name), true); return PressResult.NotConnected }
            timed(id, WordsAlerts.onItsWay, false, news = false)
            b
        }
        app.scope.launch {
            val o = app.connections.request(k, nebrio.model.wire.GiveMoreTime(nebrio.sending.RequestIds.next(), session, b.endsAt, if (app.platform.device.desktop) "desktop" else "notification"))
            val words = nebrio.isolated.WordsIsolated
            synchronized(lock) {
                when (o) {
                    null -> remove(id)
                    is nebrio.model.common.Outcome.Succeeded -> timed(id, words.moreGiven(nebrio.manage.WordsCommon.clock(localOf(o.value.endsAt, v.picture?.clock?.millis ?: 0), app.platform.device.zone)), false, given = true)
                    is nebrio.model.common.Outcome.NotKnown -> timed(id, WordsAlerts.didntGetThrough, true)
                    is nebrio.model.common.Outcome.Refused -> if (o.refusal.cause == nebrio.model.common.Refusal.Cause.Stale) timed(id, words.moreStale, false) else timed(id, o.refusal.says.ifBlank { WordsAlerts.didntGetThrough }, o.refusal.offersRetry)
                }
            }
            update()
        }
        return PressResult.Sent
    }
    /** [news]: something the person hasn't read yet (not that a press is on its way). */
    private fun timed(id: String, words: String, back: Boolean, given: Boolean = false, news: Boolean = true) = synchronized(lock) {
        timePress[id] = TimePress(words, back, (timePress[id]?.said ?: 0) + if (news) 1 else 0, given)
        items[id]?.let { n -> items[id] = n.copy(state = words, moreTime = if (back) n.moreTime else null, sound = false) }
        publish(app.inputs.value)
    }

    private val heldForPerson = setOf(nebrio.model.sessions.QueuedMessage.HeldBecause.WordsInTerminal, nebrio.model.sessions.QueuedMessage.HeldBecause.TrustQuestion,
        nebrio.model.sessions.QueuedMessage.HeldBecause.MayHaveArrived, nebrio.model.sessions.QueuedMessage.HeldBecause.AskOpen)

    // ---- accounts and providers: one rule. It is told only while an open session stands still for it: until then the card on Home is enough, and whoever
    // writes into one that then can't go on is told at that moment. It sounds where the person can end it, and only shows where it ends by itself.
    // Once per occurrence; gone with its card.

    private fun accounts(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        for (agent in listOf(AgentKind.ClaudeCode, AgentKind.Codex)) {
            val id = "acct|${k.value}|${agent.wire}"
            val a = p.agents[agent]?.account as? AccountStanding.Stopped
            val held = p.sessions.values.any { s -> (s.stop?.wall as? Wall.Account)?.agent == agent }
            if (a == null || !held) { remove(id); continue }
            val limit = nebrio.manage.CardMaker.isLimit(a.trouble)
            // Worded as the card Home shows; gone with the card (a limit that ended by the phone's clock).
            val card = i.troubles[k].orEmpty().firstOrNull { it.kind == TroubleCard.Kind.Account && it.agent == agent }
            if (card == null) { remove(id); continue }
            val text = card.lines.joinToString(" ").ifEmpty { card.title }
            val occ = "acct|${agent.wire}|${a.occurrence}"
            val first = !an.occurred(k, occ)
            if (first) an.occur(k, occ)
            val n = PhoneNotification(id, k, null, if (limit) PhoneNotification.Kind.Limit else PhoneNotification.Kind.Account,
                card.title, text, false, false, WordsAlerts.locked(v.name), emptyList(),
                app.arrivals.issued(id, Arrival.Kind.AccountNotice, k, null), false, limit, null, text)
            put(i, n, first, i.state.prefs.accountAndLimits)
        }
    }

    private fun providers(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val list = p.providers ?: return
        for (pr in list) {
            val id = "prov|${k.value}|${pr.id.value}"
            val t = pr.trouble
            val before = providerPrev.put(k to pr.id.value, t)
            if (t == null) {
                remove(id)
                if (before != null && (before.kind == ProviderHindrance.Kind.Empty || before.kind == ProviderHindrance.Kind.CapReached) && before.sessionsWaiting > 0) {
                    val occ = "credit|${pr.id.value}|${before.occurrence}"
                    if (!an.occurred(k, occ)) {
                        an.occur(k, occ)
                        val text = WordsAlerts.creditAgain(pr.name, before.sessionsWaiting, before.kind == ProviderHindrance.Kind.CapReached)
                        put(i, PhoneNotification("credit|${k.value}|${pr.id.value}", k, null, PhoneNotification.Kind.CreditBack, WordsAlerts.titled(pr.name, named(i, v)),
                            text, false, false, WordsAlerts.lockedNews(v.name), emptyList(), app.arrivals.issued("credit|${k.value}|${pr.id.value}", Arrival.Kind.AccountNotice, k, null),
                            false, false, null, text), true, i.state.prefs.accountAndLimits)
                    }
                }
                continue
            }
            remove("credit|${k.value}|${pr.id.value}")
            val passes = t.kind == ProviderHindrance.Kind.Paused || t.kind == ProviderHindrance.Kind.Silent
            // What passes by itself has mostly passed before anybody could look, so it is told only once it has lasted.
            val worth = t.sessionsWaiting > 0 && when (t.kind) {
                ProviderHindrance.Kind.KeyTurnedDown, ProviderHindrance.Kind.AddressWrong, ProviderHindrance.Kind.Empty, ProviderHindrance.Kind.CapReached -> true
                ProviderHindrance.Kind.Paused, ProviderHindrance.Kind.Silent -> (localOf(t.since, p.clock.millis) + PASSING_TROUBLE_MILLIS).let { from -> if (i.now < from) app.ticker.at(from); i.now >= from }
                // Nobody can say what to do: it stands on the provider's page alone.
                ProviderHindrance.Kind.Other, ProviderHindrance.Kind.Unknown -> false
            }
            // Worded as the card Home shows for this provider.
            val card = i.troubles[k].orEmpty().firstOrNull { it.kind == TroubleCard.Kind.Provider && it.dismissKey.startsWith("provider|${k.value}|${pr.id.value}|") }
            if (!worth || card == null) { remove(id); continue }
            val occ = "prov|${pr.id.value}|${t.occurrence}"
            val first = !an.occurred(k, occ)
            if (first) an.occur(k, occ)
            val text = card.lines.joinToString(" ").ifEmpty { card.title }
            put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.Provider, card.title, text, false, false, WordsAlerts.locked(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.AccountNotice, k, null), false, passes, null, text), first, i.state.prefs.accountAndLimits)
        }
    }

    // ---- a computer's battery: once when it gets low and once when it is about to run out, none again until it was charged past Limits.BATTERY_ANEW

    private fun battery(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val id = "batt|${k.value}"
        val b = p.facts.battery as? Battery.Reading
        val warned = an.value.batteryWarned[k].orEmpty()
        if (b != null && b.percent > Limits.BATTERY_ANEW && warned.isNotEmpty()) an.set { it.copy(batteryWarned = it.batteryWarned - k) }
        if (b == null || !b.runsShort) { remove(id); return }
        val level = if (b.runsOut) Announced.BatteryLevel.RunsOut else Announced.BatteryLevel.RunsShort
        if (level !in warned) {
            // Whoever hears that it is about to run out needn't hear afterwards that it is getting low: charging a little doesn't bring that one.
            an.set { it.copy(batteryWarned = it.batteryWarned + (k to warned + level + Announced.BatteryLevel.RunsShort)) }
            val text = WordsAlerts.battery(v.name, b.percent, b.enoughForMinutes, b.runsOut)
            put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.Battery, WordsAlerts.batteryTitle, text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.ServerUpdateNotice, k, null), false, false, null, text), true, i.state.prefs.accountAndLimits)
        }
    }

    // ---- a schedule that stopped or ended by itself, once each; gone when it goes again or is taken away

    private fun schedules(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val list = v.picture!!.schedules ?: return
        val serverNow = i.now + v.picture.clock.millis
        val here = HashSet<String>()
        for (s in list) {
            val id = "sched|${k.value}|${s.id}"
            val (at, title, text) = when (val st = s.state) {
                is nebrio.model.schedules.ScheduleState.Stopped -> Triple(st.at, nebrio.later.WordsLater.alertStopped, nebrio.later.WordsLater.stopped(st.why, st.says))
                // Done is what was asked for. An end is news for a day; a device paired later isn't told of old ones.
                is nebrio.model.schedules.ScheduleState.Ended -> if (st.why == nebrio.model.schedules.ScheduleState.Ended.Why.Done || serverNow - st.at > Notices.DAY) continue
                    else Triple(st.at, nebrio.later.WordsLater.alertEnded, nebrio.later.WordsLater.ended(st.why, st.says))
                else -> continue
            }
            here += id
            val occ = "sched|${s.id}|$at"
            val first = !an.occurred(k, occ)
            if (first) an.occur(k, occ)
            put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.Failed, WordsAlerts.titled(title, named(i, v)), text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, k, null), false, false, null, "$title. $text"), first, i.state.prefs.failed)
        }
        items.keys.filter { it.startsWith("sched|${k.value}|") && it !in here }.forEach { remove(it) }
    }

    // ---- the server's own update: once when it first fails, once when it gives up

    private fun serverUpdate(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val id = "supd|${k.value}"
        val f = p.serverUpdate?.failure
        if (f == null) { remove(id); return }
        val which = "${f.release}|${if (f.nextTryAt == null) "gave-up" else "failed"}"
        // Worded as the card Home shows. The card can come a moment before or after the picture: told once both speak of the
        // same failure, or it would come without a sound, or with the sentence of the one before.
        val card = i.troubles[k].orEmpty().firstOrNull { it.kind == TroubleCard.Kind.ServerUpdate && it.dismissKey == "srvupd|${k.value}|$which" } ?: return
        val occ = "supd|$which"
        val first = !an.occurred(k, occ)
        if (first) an.occur(k, occ)
        val text = card.lines.joinToString(" ").ifEmpty { card.title }
        put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.ServerUpdate, card.title, text, false, false, WordsAlerts.lockedNews(v.name),
            emptyList(), app.arrivals.issued(id, Arrival.Kind.ServerUpdateNotice, k, null), first, false, null, text), first, i.state.prefs.updates)
    }

    // ---- an agent's update that was given up, or finds no quiet moment: each once (PROTOCOL §6.11)

    private fun agentUpdates(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val here = HashSet<String>()
        for (n in AgentUpkeep.of(v, app.platform.device.zone)) {
            val id = "aupd|${k.value}|${n.program.wire}"
            here += id
            val first = !an.occurred(k, n.key)
            if (first) an.occur(k, n.key)
            val text = n.lines.joinToString(" ")
            put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.AgentUpdate, n.title, text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.ServerUpdateNotice, k, null), false, false, null, "${n.title}. $text"), first, i.state.prefs.updates)
        }
        items.keys.filter { it.startsWith("aupd|${k.value}|") && it !in here }.forEach { remove(it) }
    }

    // ---- an isolated session in place of a helper whom nobody follows any more (TS-129): one quiet notice, whether it still runs or has ended

    private fun nobodyWaits(i: Inputs, v: ServerView, an: Announce) {
        val k = v.record.key
        val p = v.picture!!
        val here = HashSet<String>()
        for (s in p.sessions.values) {
            val place = s.sealed?.inPlaceOf ?: continue
            val waits = place.waits as? nebrio.model.sealed.InPlaceOf.Waits.Nobody
            val ended = place.given?.takeIf { it.outcome == nebrio.model.sealed.TurnedOutcome.NobodyWaited }
            // News for a day, so a device paired later isn't told of old ones.
            if (waits == null && (ended == null || i.now + p.clock.millis - ended.at > Notices.DAY)) continue
            val id = "nobody|${k.value}|${s.id.value}"
            here += id
            val occ = "nobody|${s.id.value}"
            val first = !an.occurred(k, occ)
            if (first) an.occur(k, occ)
            val text = if (waits != null) WordsAlerts.nobodyWaits(nebrio.manage.WordsCommon.clock(localOf(waits.endsAt, p.clock.millis), app.platform.device.zone)) else WordsAlerts.nobodyWaited
            put(i, PhoneNotification(id, k, s.id, PhoneNotification.Kind.Finished, WordsAlerts.titled(s.name.text, named(i, v)), text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, k, s.id), false, true, null, "${s.name.text}: $text"), first, i.state.prefs.finished)
        }
        items.keys.filter { it.startsWith("nobody|${k.value}|") && it !in here }.forEach { remove(it) }
    }

    // ---- the app on offer: the newest across servers, once per version

    private fun appOffer(i: Inputs, an: Announce) {
        val own = app.platform.identity
        val id = "app|offer"
        val newer = i.views.filter { it.live && !app.platform.device.desktop }.mapNotNull { v -> v.picture?.appOffer?.takeIf { it.updates(own.trial, own.versionCode) }?.let { v to it } }
            .maxByOrNull { it.second.versionCode }
        if (newer == null) {
            // Withdrawn, or no longer newer; while nothing is connected, what was offered stays.
            if (i.views.any { it.live }) remove(id)
            return
        }
        val (v, offer) = newer
        if (offer.versionCode in an.value.appVersionsOffered) {
            // Said once; kept where settings describe the app, not repeated.
            items[id]?.let { if (it.text != WordsAlerts.appOffer(offer.version, v.name)) remove(id) }
            return
        }
        an.set { it.copy(appVersionsOffered = it.appVersionsOffered + offer.versionCode) }
        val text = WordsAlerts.appOffer(offer.version, v.name)
        put(i, PhoneNotification(id, v.record.key, null, PhoneNotification.Kind.AppUpdate, WordsAlerts.appOfferTitle, text, false, false, WordsAlerts.lockedNews(v.name),
            emptyList(), app.arrivals.issued(id, Arrival.Kind.UpdateNotice, v.record.key, null), true, false, null, text), true, i.state.prefs.updates)
    }

    /** Events the picture alone doesn't keep: a device paired. */
    internal fun news(k: ServerKey, e: ServerEvent) {
        if (e !is ServerEvent.DevicesChanged) return
        val d = e.paired ?: return
        if (d.thisDevice) return
        val told = app.store.value.announced.devicePairedNotices[k] ?: emptySet()
        if (d.deviceId.value in told) return
        announcing { s -> s.copy(announced = s.announced.copy(devicePairedNotices = s.announced.devicePairedNotices + (k to (told + d.deviceId.value)))) }
        val v = app.connections.server(k)?.view?.value ?: return
        val id = "dev|${k.value}|${d.deviceId.value}"
        val text = WordsAlerts.devicePaired(d.name, v.name)
        synchronized(lock) {
            val i = app.inputs.value
            put(i, PhoneNotification(id, k, null, PhoneNotification.Kind.DevicePaired, WordsAlerts.devicePairedTitle, text, false, false, WordsAlerts.lockedNews(v.name),
                emptyList(), app.arrivals.issued(id, Arrival.Kind.Notification, k, null), true, false, null, text), true, true)
            publish(i)
        }
    }

    /** Changes what is announced from outside [update], which writes all of it at once: never between its reading and its writing. */
    internal fun announcing(change: (HomeState) -> HomeState) { synchronized(lock) { app.store.update(change) } }

    // ---- placing, taking back, publishing

    /**
     * An item stands. The first time it appears it goes to a banner (app on screen) or a notification; [first] = this
     * is its announcement (sound); [wanted] = its kind is switched on (off: not delivered, now or later).
     */
    private fun put(i: Inputs, n: PhoneNotification, first: Boolean, wanted: Boolean) {
        // A new announcement under an id the person swiped away earlier is news again.
        if (first) swiped.remove(n.id)
        val known = items.containsKey(n.id)
        if (!known && !first && n.id in swiped) return
        val onScreen = app.platform.device.onScreen.value && !app.platform.device.locked.value
        // One more asked in a session that has its notification already is as much news in the app as the first was.
        val oneMore = known && first && onScreen && n.kind == PhoneNotification.Kind.Ask
        if (!known) {
            app.debug?.event(nebrio.manage.AppDebugLog.Kind.Alert, n.kind.name.lowercase(), "length" to n.text.length.toLong())
            // The word before an isolated session's end goes by its switch in the app too: it would come up long after what pushed it aside.
            if (endsSoon(n.id) && first && !(i.state.prefs.all && wanted)) { swiped += n.id; return }
            if (onScreen && first) {
                inApp[n.id] = true
                toBanner(i, n)
            } else {
                if (!(i.state.prefs.all && wanted)) { if (first) swiped += n.id; return }
                inApp[n.id] = false
            }
        }
        // Seen in the app before, and news again while it isn't in front.
        else if (oneMore) toBanner(i, n)
        else if (first && inApp[n.id] == true && i.state.prefs.all && wanted && !app.platform.device.onScreen.value) inApp[n.id] = false
        // Each new occurrence is announced, also under an id still showing (a failed update that then gives up).
        // Never for a kind the person switched off (it may already be showing under another kind, e.g. a limit).
        val sound = first && !oneMore && inApp[n.id] == false && i.state.prefs.all && wanted
        items[n.id] = n.copy(sound = sound, announcement = if (sound) ++announcements else items[n.id]?.announcement ?: 0)
    }

    private fun toBanner(i: Inputs, n: PhoneNotification) {
        val held = bannerHeld[n.kind]
        // Several at once: the most pressing keeps the banner (kinds are listed most pressing first).
        val current = bannerId?.let { items[it] }
        if ((held == null || i.now - held >= BANNER_HOLD_MILLIS) && (current == null || n.kind.ordinal <= current.kind.ordinal)) {
            if (current != null && endsSoon(current.id)) behind += current.id
            bannerId = n.id
        } else if (current != null && endsSoon(n.id)) behind += n.id
    }

    private fun endsSoon(id: String) = id.startsWith("end|")

    private fun remove(id: String) {
        behind.remove(id); items.remove(id); inApp.remove(id); pressStates.remove(id)
        if (bannerId == id) bannerId = null
    }

    /** In the app nothing is offered for a server that isn't connected (CS-62): the banner says so in place of its buttons. Opening it stays. */
    private fun inReach(i: Inputs, n: PhoneNotification): PhoneNotification {
        val v = i.view(n.server) ?: return n
        if (v.live || n.buttons.isEmpty() && n.moreTime == null) return n
        return n.copy(buttons = emptyList(), moreTime = null, state = n.state ?: nebrio.manage.WordsCommon.notConnected(v.name))
    }

    private fun publish(i: Inputs) {
        val phone = if (app.platform.device.desktop) emptyList() else items.values.filter { inApp[it.id] == false && it.id !in swiped }
        notificationsFlow.value = phone
        // Sound only once: after publishing, an item stays posted silently.
        phone.filter { it.sound }.forEach { items[it.id] = it.copy(sound = false) }
        if (bannerId == null && behind.isNotEmpty()) behind.firstOrNull { id -> items[id]?.let { n -> bannerHeld[n.kind].let { it == null || i.now - it >= BANNER_HOLD_MILLIS } } == true }?.let { behind.remove(it); bannerId = it }
        bannerFlow.value = bannerId?.let { id -> items[id]?.let { Banner(id, inReach(i, it), WordsHome.putAway) } }
        keepAliveFlow.value = keepAlive(i)
        titleFlow.value = WordsAlerts.windowTitle(i.waitingForPerson.sumOf { it.second }, i.atWork)
        // The window is in front: what it shows of the news needs no alert when it is left. Who waits still waits then.
        if (app.platform.device.desktop && app.platform.device.onScreen.value) items.values.filter { !waits(it) }.forEach { inApp[it.id] = true }
        desktopFlow.value = if (app.platform.device.desktop && app.platform.notifications.trayAvailable && !app.platform.device.onScreen.value) desktopAlerts(i) else emptyList()
    }

    /** Null on a computer, with "stay connected" off, and once the person disconnected: then nothing stands until they connect again. */
    private fun keepAlive(i: Inputs): KeepAlive? {
        if (app.platform.device.desktop || !i.state.prefs.holdsLine) return null
        val views = i.views.filter { it.reachability != Reachability.DisconnectedByPerson && it.reachability != Reachability.Unpaired }.ifEmpty { return null }
        val live = views.filter { it.live }
        val holds = standing(i, views, live)
        val (says, opens) = holds.firstOrNull() ?: ((if (live.isEmpty()) WordsHome.state(Reachability.Connecting, views.first().name) else WordsAlerts.standingQuiet) to LastScreen.Screen.Home)
        return KeepAlive(says, (holds.size - 1).takeIf { it > 0 }?.let(WordsAlerts::standingMore), allowance(i, live), WordsAlerts.disconnect, opens)
    }

    /** The lines of DESIGN §10.29 that hold now, in its order: what wants something of the person, what only takes time, what is under way. */
    private fun standing(i: Inputs, views: List<ServerView>, live: List<ServerView>): List<Pair<String, LastScreen.Screen>> = buildList {
        val home = LastScreen.Screen.Home
        val waiting = live.flatMap { v -> HangingTree(v, i.ended(v.record.key)).let { t -> t.needing().map { Triple(v, it, t) } } }
        if (waiting.isNotEmpty()) {
            val (v, longest, tree) = waiting.minBy { (v, id, t) -> (t.needs(id).firstOrNull()?.since ?: 0L) - v.picture!!.clock.millis }
            add(WordsAlerts.standingNeeds(waiting.size, waiting.map { it.first }.distinct().map { it.name }, tree.name(longest)!!.text) to
                if (waiting.size == 1) LastScreen.Screen.Session(v.record.key, longest) else home)
        }
        val stopped = live.flatMap { v -> used(v).mapNotNull { a -> (a.account as? AccountStanding.Stopped)?.let { Triple(v, a.agent, it) } } }
        fun trouble(l: List<Triple<ServerView, AgentKind, AccountStanding.Stopped>>) = l.firstOrNull()?.let { (v, agent, st) ->
            val words = WordsHome.trouble(WordsHome.agent(agent), st.trouble, st.says) { at -> WordsHome.moment(localOf(at, v.picture!!.clock.millis), i.now, app.platform.device.zone) }
            add((if (i.views.size > 1) WordsAlerts.standingAgent(words, v.name) else words) to home)
        }
        trouble(stopped.filter { it.third.trouble.let { t -> t is AccountHindrance.SignIn || t is AccountHindrance.Pay || t is AccountHindrance.Held } })
        live.firstNotNullOfOrNull { v -> (v.picture!!.facts.battery as? Battery.Reading)?.takeIf { it.runsOut }?.let { v to it } }?.let { (v, b) ->
            add(WordsAlerts.battery(v.name, b.percent, b.enoughForMinutes, true) to LastScreen.Screen.ServerPage(v.record.key))
        }
        // Without a network it is the phone that is missing, and its own signal says so already.
        val away = views.filter { v -> (v.reachability as? Reachability.Offline)?.let { it.reason != nebrio.model.connection.OfflineReason.PHONE_NO_NETWORK } == true ||
            v.reachability is Reachability.VersionsApart || v.reachability == Reachability.WaitingForKeychain }
        if (away.isNotEmpty()) add(WordsAlerts.standingNotReached(away.map { it.name }) to home)
        trouble(stopped.filter { (v, _, st) -> (st.trouble as? AccountHindrance.Wait)?.let { w -> w.endsAt.let { it == null || localOf(it, v.picture!!.clock.millis) > i.now } } == true })
        i.atWork?.let { add(it.words to home) }
    }

    /** Whoever uses one agent reads nothing of the other. */
    private fun used(v: ServerView) = v.picture!!.sessions.values.map { it.agent }.toSet().let { there -> v.picture.agents.values.filter { it.agent in there }.sortedBy { it.agent.wire } }

    /** There is room for one: that of the agent whose session is under way; of two, or of none, the one that is fuller, since a decision hangs on that. */
    private fun allowance(i: Inputs, live: List<ServerView>): String? {
        val all = live.flatMap { v ->
            val busy = v.picture!!.sessions.values.filter { it.group == Group.Working }.map { it.agent }.toSet()
            val there = used(v).map { it.agent }
            app.standing.allowances(v.record.key).value.filter { it.agent in there && it.standing != null }.map { (it.agent in busy) to it }
        }
        return (all.filter { it.first }.ifEmpty { all }).maxByOrNull { it.second.fill ?: 0.0 }?.second?.standing
    }

    /** What waits for the person as long as it stands; everything else is news, which is told and then known. */
    private fun waits(n: PhoneNotification) = when (n.kind) {
        PhoneNotification.Kind.Ask, PhoneNotification.Kind.YoursNow, PhoneNotification.Kind.WaitingForWords, PhoneNotification.Kind.Account -> true
        else -> false
    }

    /**
     * The desktop raises all a phone is told, with the same switches: who is asking, never what would run (CS-35), nor what an agent
     * said; news only if it came while the window wasn't in front. The word before an isolated session's end has its button.
     */
    private fun desktopAlerts(i: Inputs): List<DesktopAlert> = items.values.mapNotNull { n ->
        val v = i.view(n.server) ?: return@mapNotNull null
        val prefs = i.state.prefs
        val name = n.sessionId?.let { (v.picture?.sessions?.get(it)?.name ?: i.ended(n.server)[it]?.name)?.text }
        if (!prefs.all || n.id in swiped || !waits(n) && inApp[n.id] != false) return@mapNotNull null
        // One for each time it is told; what waits is told once however often it is drawn.
        fun alert(text: String) = DesktopAlert("d|${n.id}|${n.announcement}", n.server, n.sessionId, text, n.opens)
        when (n.kind) {
            PhoneNotification.Kind.Ask, PhoneNotification.Kind.YoursNow, PhoneNotification.Kind.WaitingForWords -> {
                val wanted = when { n.channel == PhoneNotification.Channel.WaitingForYou -> prefs.waitingForYou; n.kind == PhoneNotification.Kind.WaitingForWords -> prefs.waitingForWords; else -> prefs.questions }
                if (!wanted || name == null) null
                else DesktopAlert("d|${n.sessionId.value}|${n.server.value}", n.server, n.sessionId, listOfNotNull(WordsAlerts.desktopAsk(name, v.name), n.whose).joinToString("\n"), n.opens)
            }
            PhoneNotification.Kind.Account -> if (!prefs.accountAndLimits) null else DesktopAlert("d|${n.id}", n.server, null,
                WordsAlerts.desktopAccount(n.title, v.name), n.opens)
            PhoneNotification.Kind.Finished -> {
                val s = n.sessionId?.let { v.picture?.sessions?.get(it) } ?: return@mapNotNull null
                val press = timePress[n.id]
                when {
                    !endsSoon(n.id) && n.id.startsWith("out|") -> alert(WordsAlerts.desktopFinished(s.name.text, v.name,
                        WordsAwaited.failed(s.awaited), WordsAwaited.stillRuns(s.awaited)))
                    !endsSoon(n.id) -> alert("${s.name.text}: ${n.text}")
                    press?.given == true -> null
                    else -> DesktopAlert("d|${n.id}|${timeTold[n.id]}|${press?.said ?: 0}", n.server, n.sessionId, "${s.name.text}: ${press?.takeIf { it.said > 0 }?.state ?: n.text}", n.opens, n.moreTime)
                }
            }
            PhoneNotification.Kind.Failed -> if (n.sessionId == null) alert("${n.title}: ${n.text}")
                else name?.let { alert(WordsAlerts.desktopFailed(it, v.name, (v.picture?.sessions?.get(n.sessionId)?.state as? SessionState.Resting)?.outcome == SessionState.Resting.Outcome.StoppedUnanswered)) }
            // The app's own words about a server, an account, a device or an update.
            else -> alert(if (n.text.startsWith(n.title) || n.sessionId != null) n.text else "${n.title}: ${n.text}")
        }
    }.distinctBy { it.id }

    // =================================================================================================================
    // What the person and the platform do

    /** The person swiped a notification away: it isn't posted again. */
    fun swipedAway(id: String) = synchronized(lock) { swiped += id; publish(app.inputs.value) }

    fun dismissBanner(): Unit = synchronized(lock) {
        val id = bannerId ?: return
        items[id]?.let { bannerHeld[it.kind] = clock.now() }
        bannerId = null
        publish(app.inputs.value)
    }

    /**
     * A press on the banner: it goes, then what it is about opens (the notification's own arrival). It is
     * taken away first, under the lock, so the screen it opens never shows under it.
     */
    fun openBanner() {
        val opens = synchronized(lock) {
            val id = bannerId ?: return
            bannerId = null
            publish(app.inputs.value)
            items[id]?.opens
        } ?: return
        app.arrivals.arrive(opens)
    }

    /** The disconnect button on the notice that keeps the connection: quiet until the person connects again, however often the app is opened. */
    fun disconnect() = app.connections.disconnectByPerson()

    /** A session was opened: its news is read. */
    internal fun opened(k: ServerKey, sessionId: SessionId) = synchronized(lock) {
        items.values.filter { n -> n.server == k && n.sessionId == sessionId && listOf("out|", "wait|", "nobody|").any(n.id::startsWith) }.forEach { remove(it.id) }
        // Read is read: it isn't posted again before the next time it is told so.
        "end|${k.value}|${sessionId.value}".let { if (it in items) { remove(it); swiped += it } }
        publish(app.inputs.value)
    }

    internal fun forgotten(k: ServerKey) = synchronized(lock) {
        items.keys.filter { items[it]!!.server == k }.forEach { remove(it) }
        told.removeAll { it.startsWith("ask|${k.value}|") }
        app.arrivals.forgetPosted(k)
        prev.remove(k); due.keys.removeAll { it.first == k }; turns.keys.removeAll { it.first == k }; stoodSince.keys.removeAll { it.first == k }; saidDoesntCount.keys.removeAll { it.first == k }; providerPrev.keys.removeAll { it.first == k }
        "end|${k.value}|".let { mine -> timePress.keys.removeAll { it.startsWith(mine) }; timeTold.keys.removeAll { it.startsWith(mine) } }
        publish(app.inputs.value)
    }

    /**
     * A notification's button. Only from an arrival the app issued (CS-29); dropped if its server was forgotten (CS-61);
     * not before the phone is unlocked (CS-34); nothing to a server that isn't connected (CS-62); nothing if the ask has
     * moved on (VS-4). The ask shown is what is answered, through [nebrio.talk.AskReplies].
     */
    fun press(arrival: String, press: Press): PressResult {
        val a = app.arrivals.lookup(arrival) ?: return PressResult.Ignored
        val id = app.arrivals.notificationOf(arrival) ?: return PressResult.Ignored
        val k = a.server ?: return PressResult.Ignored
        val v = app.connections.server(k)?.view?.value ?: run { synchronized(lock) { remove(id); publish(app.inputs.value) }; return PressResult.Dropped }
        // NS-12: refusing and keeping on planning let nothing be done, so they need no unlocking.
        if (press.needsUnlock && app.platform.device.locked.value) return PressResult.NeedsUnlock
        // A notification already pressed after a restart takes no second press.
        if (synchronized(lock) { id in told }) return PressResult.Ignored
        // A notification of this process that is no longer shown (its ask moved on) takes no press.
        val n = synchronized(lock) { items[id] } ?: return if (app.arrivals.fromBefore(arrival)) earlier(arrival, id, k, v, press) else PressResult.Ignored
        if (!v.live) { state(id, WordsAlerts.notConnected(v.name), true); return PressResult.NotConnected }
        val ask = Asks.find(v, id.removePrefix("ask|${k.value}|"))
        if (ask == null) { state(id, WordsAlerts.movedOn, false); return PressResult.MovedOn }
        if (n.buttons.none { it.press == press }) return PressResult.Ignored
        val reply = reply(ask, press) ?: return PressResult.Ignored
        // What the rule for answers from outside refuses is never sent, nor called sent (a button posted
        // before can still be pressed).
        if (!nebrio.talk.OutsideAnswers.may(ask, reply, AnsweredVia.Notification)) return PressResult.Ignored
        state(id, WordsAlerts.onItsWay, false)
        app.scope.launch {
            when (val end = app.replies.answer(k, ask, reply, AnsweredVia.Notification)) {
                AnswerEnd.Done -> synchronized(lock) { remove(id); publish(app.inputs.value) }
                AnswerEnd.SettledElsewhere -> state(id, WordsAlerts.settledOnComputer, false)
                is AnswerEnd.NotKnown -> state(id, WordsAlerts.didntGetThrough, true)
                is AnswerEnd.Refused -> state(id, end.says.ifBlank { WordsAlerts.didntGetThrough }, true)
            }
        }
        return PressResult.Sent
    }

    /**
     * The words written in a finished session's notification: they go as a message, only if the
     * agent has said nothing since what was shown (NS-13), only with the phone unlocked (NS-12), once. Whatever stops them
     * (the agent said more, no connection for a minute, the server refuses) puts them in the session's box, and the
     * notification says so. Works also for a notification an earlier process of the app posted.
     */
    fun reply(arrival: String, words: String): PressResult {
        val a = app.arrivals.lookup(arrival) ?: return PressResult.Ignored
        val id = app.arrivals.notificationOf(arrival) ?: return PressResult.Ignored
        val k = a.server ?: return PressResult.Ignored
        val server = app.connections.server(k) ?: run { synchronized(lock) { remove(id); publish(app.inputs.value) }; return PressResult.Dropped }
        val session = a.sessionId ?: return PressResult.Ignored
        if (words.isBlank()) return PressResult.Ignored
        if (app.platform.device.locked.value) return PressResult.NeedsUnlock
        val kept = app.arrivals.posted(arrival)
        synchronized(lock) {
            val n = items[id]
            val still = when {
                n != null -> n.reply?.ifStill
                app.arrivals.fromBefore(arrival) -> kept?.readableAt
                else -> null
            } ?: return PressResult.Ignored
            if (kept != null && !app.arrivals.usePosted(arrival)) return PressResult.Ignored
            // A tap still opens the session: a new arrival, as this one is used.
            val opens = app.arrivals.issued(id, Arrival.Kind.Notification, k, session)
            val name = server.view.value.name
            val shown = (n ?: PhoneNotification(id, k, session, PhoneNotification.Kind.Finished, kept!!.title, kept.text, false, kept.covered, WordsAlerts.lockedNews(name),
                emptyList(), opens, false, true, null, "${kept.title}: ${kept.text}")).copy(opens = opens, reply = null, sound = false, quiet = true, state = WordsAlerts.replyWaits)
            items[id] = shown; if (n == null) inApp[id] = false
            publish(app.inputs.value)
            app.scope.launch { sendReply(server, shown, words, still) }
        }
        return PressResult.Sent
    }

    private suspend fun sendReply(server: nebrio.connection.Server, shown: PhoneNotification, words: String, still: Long) {
        val m = server.outbox.reply(shown.sessionId!!, words, still)
        if (!app.connections.canAct(shown.server)) app.connections.connectAgain(shown.server)
        val end = server.outbox.contents.first { c -> c.messages.none { it.messageId == m && it.state != nebrio.model.sending.OutboxMessage.State.KeptByServer } }
        val back = end.returned.firstOrNull { it.messageId == m }
        synchronized(lock) {
            val now = items[shown.id]
            if (back == null) { if (now?.opens == shown.opens) remove(shown.id) }
            else {
                // Said even when the session's news has gone meanwhile (the agent went on by itself): the words are in its box.
                val says = WordsAlerts.replyNotSent(back.says ?: WordsAlerts.didntGetThrough)
                items[shown.id] = (now ?: shown).copy(state = says, spoken = "${shown.title}. $says", sound = false)
                if (now == null) inApp[shown.id] = false
            }
            publish(app.inputs.value)
        }
    }

    /**
     * A press on a notification an earlier process posted ([Arrivals.Posted]), not posted by this
     * one yet (its server not connected since): used at once and for good (written first), the notification stays and
     * says it waits for the computer; once the computer is back (asked to try now, up to [Arrivals.SERVER_MILLIS]) the
     * press is done if the ask is still open as shown (the same digest) and the rule for answers from outside allows it;
     * otherwise nothing is sent and the notification says what became of it.
     */
    private fun earlier(arrival: String, id: String, k: ServerKey, v0: ServerView, press: Press): PressResult {
        val p = app.arrivals.posted(arrival) ?: return PressResult.Ignored
        if (p.ask == null || pressName(press) !in p.presses) return PressResult.Ignored
        if (!app.arrivals.usePosted(arrival)) return PressResult.Ignored
        synchronized(lock) {
            told += id
            pressStates[id] = WordsAlerts.waitingFor(v0.name) to false
            items[id] = PhoneNotification(id, k, p.sessionId, PhoneNotification.Kind.Ask, p.title, p.text, false, p.covered, WordsAlerts.locked(v0.name),
                emptyList(), arrival, false, true, WordsAlerts.waitingFor(v0.name), nebrio.manage.WordsCommon.sentences("${p.title}: ${p.text}", WordsAlerts.waitingFor(v0.name)))
            inApp[id] = false
            publish(app.inputs.value)
        }
        val deadline = clock.now() + Arrivals.SERVER_MILLIS
        app.scope.launch {
            if (!app.connections.canAct(k)) app.connections.connectAgain(k)
            val view = app.connections.server(k)?.view
            val live = view?.let { f ->
                try { clock.deadline(deadline) { f.first { it.live && it.picture != null } } } catch (_: ClockTimeoutException) { null }
            }
            if (live == null) { state(id, WordsAlerts.notReachedNothingSent(view?.value?.name ?: v0.name), false); return@launch }
            val ask = Asks.find(live, p.ask)
            if (ask == null) { state(id, WordsAlerts.movedOn, false); return@launch }
            val reply = reply(ask, press)
            if (ask.digest != p.digest || reply == null || !nebrio.talk.OutsideAnswers.may(ask, reply, AnsweredVia.Notification)) {
                state(id, WordsAlerts.changedSince, false); return@launch
            }
            state(id, WordsAlerts.onItsWay, false)
            when (val end = app.replies.answer(k, ask, reply, AnsweredVia.Notification)) {
                AnswerEnd.Done -> synchronized(lock) { told -= id; remove(id); publish(app.inputs.value) }
                AnswerEnd.SettledElsewhere -> state(id, WordsAlerts.settledOnComputer, false)
                is AnswerEnd.NotKnown -> state(id, WordsAlerts.didntGetThrough, false)
                is AnswerEnd.Refused -> state(id, end.says.ifBlank { WordsAlerts.didntGetThrough }, false)
            }
        }
        return PressResult.Waiting
    }

    internal fun reply(ask: Ask, press: Press): AskReply? = when (press) {
        Press.Allow -> if (ask is Ask.Tool && ask.whole && AnswerKind.AllowOnce in ask.answers) AskReply.AllowOnce else null
        Press.Refuse -> if (AnswerKind.Refuse in ask.answers) AskReply.Refuse(null) else null
        Press.Approve -> if (ask is Ask.Plan && AnswerKind.PlanIsGood in ask.answers) AskReply.PlanIsGood else null
        Press.PlanOn -> if (ask is Ask.Plan && AnswerKind.PlanOn in ask.answers) AskReply.PlanOn(null) else null
        is Press.Choose -> (ask as? Ask.Questions)?.questions?.singleOrNull()?.takeIf { press.option in it.options.indices }?.let {
            AskReply.Answers(listOf(AskReply.Answers.Given(it.id, listOf(press.option), null)))
        }
    }

    private fun state(id: String, words: String, buttonsBack: Boolean) = synchronized(lock) {
        pressStates[id] = words to buttonsBack
        items[id]?.let { n ->
            items[id] = n.copy(state = words, buttons = if (buttonsBack) (n.buttons.ifEmpty { rebuildButtons(n) }) else emptyList())
        }
        publish(app.inputs.value)
    }

    private fun rebuildButtons(n: PhoneNotification): List<AlertButton> {
        val v = app.connections.server(n.server)?.view?.value ?: return emptyList()
        val ask = Asks.find(v, n.id.removePrefix("ask|${n.server.value}|")) ?: return emptyList()
        return buttons(v, ask)
    }

    /**
     * Notification choices, for all servers, without asking: the settings screen ([nebrio.manage.AppSettingsScreen])
     * changes them through [HomeApp.choices] and asks first before questions are turned off.
     */
    fun prefs(change: (NotificationPrefs) -> NotificationPrefs) { app.store.update { it.copy(prefs = change(it.prefs)) } }

    companion object {
        /** "Finished" waits for a moment of quiet, so that an agent that goes straight on isn't called finished. */
        const val QUIET_MILLIS = 2_000L
        /** What one press gives at most: PROTOCOL §11.13. */
        const val MORE_MINUTES = 15
        /** A dismissed banner doesn't pop straight back: the next of its kind waits this long, enough to finish the sentence one was writing. It is among the notifications meanwhile. */
        const val BANNER_HOLD_MILLIS = 30_000L
        /** Trouble of a provider that passes by itself is told after this long: most is over by then, and nobody could have done anything (PROTOCOL §6.10). */
        const val PASSING_TROUBLE_MILLIS = 15 * 60_000L
        /** After "Doesn't count" the server lets ten seconds of quiet pass before it calls a session at rest (PROTOCOL §11.18), and the word has to travel. */
        const val OWN_WORD_MILLIS = 15_000L
        private const val MINUTE = 60_000L
    }
}

/**
 * Which words (NS-14) of an agent's may stand on a button of a notification: one line of at most 36 characters
 * with nothing hidden in it, that doesn't read like a button of the app's own. One that doesn't fit takes the others with
 * it: the notification then only opens the app, where the choices stand in the agent's own place.
 */
object OptionButtons {
    const val MaxLength = 36
    /** Android gives a notification three buttons. */
    const val Most = 3

    fun fits(label: String): Boolean = label.isNotBlank() && label.length <= MaxLength && label.none { it == '\n' || it == '\r' || it == '\t' } &&
        !nebrio.talk.Visible.reveal(label).found && !mixed(label) && WordsAlerts.ownButtons.none { reads(label, it) }

    /** The same letters whatever their case, width, accents and marks: "PERMIT ONCE!", "Ｐermit once", "Go ahead now" read as the app's. */
    private fun reads(label: String, own: String): Boolean {
        val l = letters(label); val o = letters(own)
        return l == o || l.startsWith("$o ")
    }

    private fun letters(s: String): String = java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFKD)
        .filter { Character.getType(it) != Character.NON_SPACING_MARK.toInt() }.lowercase()
        .map { if (it.isLetterOrDigit()) it else ' ' }.joinToString("").trim().replace(Regex(" +"), " ")

    /** Letters of look-alike alphabets in one line (a Cyrillic "о" in "Permit once"). */
    private fun mixed(s: String): Boolean = s.codePoints().toArray().map { Character.UnicodeScript.of(it) }
        .filter { it == Character.UnicodeScript.LATIN || it == Character.UnicodeScript.CYRILLIC || it == Character.UnicodeScript.GREEK || it == Character.UnicodeScript.CHEROKEE }.toSet().size > 1
}
