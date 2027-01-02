package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.platform.Clock
import nebrio.connection.ConnectionNote
import nebrio.connection.Connections
import nebrio.connection.News
import nebrio.manage.AppDebugLog
import nebrio.manage.Standing
import nebrio.model.device.NotificationPrefs
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import nebrio.manage.TroubleCard
import nebrio.model.common.AskId
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Scope
import nebrio.model.connection.ServerView
import nebrio.model.device.ReadUpTo
import nebrio.model.sessions.HistoryItem
import nebrio.model.sessions.Lookup
import nebrio.talk.AnswerState
import nebrio.talk.AskReplies
import nebrio.talk.NewSessions

/** What isn't in the design and differs per installation. */
data class HomeConfig(
    /** The command that shows a pairing code on the computer. Not named anywhere in the needs. */
    val pairCommand: String = "nebrio pair",
    /** Where to get the server. Not given anywhere in the needs. */
    val serverDownload: String = "https://nebrio.invalid/get",
    /** How many sessions stand behind the app's icon: Android's launchers show four and drop the rest unasked. */
    val shortcuts: Int = 4,
)

/** Everything the pictures are made of, at one moment. */
data class Inputs(
    val views: List<ServerView>,
    val notes: Map<ServerKey, ConnectionNote>,
    /** Cards from [Standing], per server. */
    val troubles: Map<ServerKey, List<TroubleCard>>,
    val state: HomeState,
    val onTheWay: Map<AskId, AnswerState>,
    val now: LocalAt,
    /** What the system holds back now (notifications, the connection by saving battery). */
    val holds: Set<nebrio.platform.SystemHold> = emptySet(),
    /** The words a server closed its connection with, where this app has none of its own for the reason. */
    val said: Map<ServerKey, String> = emptyMap(),
    /** Starters that are on their server's list no more, as asked for; null: that server doesn't know it either. */
    val starters: Map<ServerKey, Map<SessionId, HistoryItem?>> = emptyMap(),
) {
    /** The starters among the ended ones of [key], by their id. */
    fun ended(key: ServerKey): Map<SessionId, HistoryItem> = starters[key].orEmpty().mapNotNull { (id, h) -> h?.let { id to it } }.toMap()
    fun view(key: ServerKey): ServerView? = views.firstOrNull { it.record.key == key }
    val keys: List<ServerKey> get() = views.map { it.record.key }
    /** The server on screen (the visited one during a visit from the combined view), or null for all together. */
    val chosen: ServerKey? get() = when (val s = state.arrangement?.scope) {
        is Scope.OneServer -> s.key
        is Scope.AllServers -> s.visiting
        null -> null
    }
    val combined: Boolean get() = state.arrangement?.scope is Scope.AllServers && views.size >= 2
    /** On which connected computers how many sessions on the list need the person; those with none aren't there. */
    val waitingForPerson: List<Pair<String, Int>> get() = views.filter { it.live }.map { v -> v.name to HangingTree(v, ended(v.record.key)).needing().size }.filter { it.second > 0 }
    /** Who is at work on the connected computers, counted as the list's heading counts (one that hangs under another isn't), those that wait for what they set going among them; null: nobody. */
    val atWork: AtWork? get() = WordsAwaited.atWork(views.filter { it.live }.flatMap { v ->
        HangingTree(v, ended(v.record.key)).let { t -> t.tops().filter { t.group(it) == nebrio.model.sessions.Group.Working }.map(t::summary) }
    })
    /** The servers Home shows: one, or all in the combined view. */
    val shown: List<ServerView> get() = when (val s = state.arrangement?.scope) {
        is Scope.AllServers -> views
        is Scope.OneServer -> views.filter { it.record.key == s.key }
        null -> views.take(1)
    }
    /** What is on screen: all of them together, the one chosen, or the one visited from there. */
    val onScreen: List<ServerView> get() = if (combined) shown else listOfNotNull(chosen?.let(::view) ?: shown.firstOrNull())
}

/**
 * Home, the ways in and the alerts: one hub per app. Takes time, disk and the platform ([platform], the app's one [ticker])
 * and the connection from outside; the other pieces' offers ([AskReplies], [NewSessions], [Standing]) and the app's one
 * debug log are handed in. Each screen has one immutable picture as a `StateFlow` and functions for all that can be done
 * on it. It offers [Whereabouts] ([nav]), [PassingNotes] ([notes]), [NotificationChoices] and [ReadMarks] ([home]).
 */
class HomeApp(
    val connections: Connections,
    val platform: AppPlatform,
    val ticker: Ticker,
    val replies: AskReplies,
    val newSessions: NewSessions,
    val standing: Standing,
    val scope: CoroutineScope,
    val config: HomeConfig = HomeConfig(),
    /** The app's one debug log: alerts and arrivals note their kind and length there. */
    val debug: AppDebugLog? = null,
    /** A session's pages: the card menu's "tool servers" and the note of refused calls lead there. */
    val pages: nebrio.talk.SessionPages? = null,
    /** A session's sheets: the card menu's model, effort and "how freely it acts" open there. */
    val sheets: nebrio.talk.SessionSheets? = null,
    /** The one way to open a session on its model, effort, freedom, rules or tool servers. */
    val opener: nebrio.talk.SessionOpener? = null,
    /** Where the share sheet waiting for its server is kept while the system may end the app; none: it isn't. */
    val saved: nebrio.platform.SavedParts? = null,
    /** The way to a helper's own page, for the lines under a card. */
    val helperPage: (ServerKey, nebrio.model.common.SessionId, nebrio.model.common.HelperId) -> Unit = { _, _, _ -> },
) {
    val clock: Clock get() = platform.clock
    val store = HomeStore(platform.files, platform.clock)
    private val noteMap = MutableStateFlow<Map<ServerKey, ConnectionNote>>(emptyMap())
    private val saidMap = MutableStateFlow<Map<ServerKey, String>>(emptyMap())
    private val troubleMap = MutableStateFlow<Map<ServerKey, List<TroubleCard>>>(emptyMap())
    private val starterMap = MutableStateFlow<Map<ServerKey, Map<SessionId, HistoryItem?>>>(emptyMap())
    /** Which starters were asked for, and when. */
    private val starterAsked = HashMap<Pair<ServerKey, SessionId>, LocalAt>()
    private val watching = HashMap<ServerKey, Job>()
    private val inputsFlow = MutableStateFlow(Inputs(emptyList(), emptyMap(), emptyMap(), store.value, emptyMap(), clock.now()))

    /** The latest inputs; every picture is made from these. */
    val inputs: StateFlow<Inputs> get() = inputsFlow

    /** [PassingNotes]: the notes at the bottom. */
    val notes = Notes(clock, ticker, scope)
    /** [Whereabouts]: where the app is, back, the last screen. */
    val nav = Navigator(this)
    val welcome = Welcome(this)
    val home = Home(this)
    val servers = Servers(this)
    val alerts = Alerts(this)
    val widget = Widget(this)
    val arrivals = Arrivals(this)
    /** [NotificationChoices]: kept in `home.json`, used by [alerts]; the settings screen changes them through this. */
    val choices: NotificationChoices = object : NotificationChoices {
        override val prefs: StateFlow<NotificationPrefs> = store.state.map { it.prefs }.stateIn(scope, SharingStarted.Eagerly, store.value.prefs)
        override fun set(prefs: NotificationPrefs) { store.update { it.copy(prefs = prefs) } }
    }
    /** [ReadMarks]: what a session's screen showed at the end of its chat counts as seen. */
    val readMarks: ReadMarks = ReadMarks { server, session, upTo -> home.seen(server, session, upTo) }

    private var started = false

    /** Starts watching. The connection hub must already be started. */
    fun start(): HomeApp {
        if (started) return this
        started = true
        scope.launch {
            combine(connections.views, noteMap, troubleMap, store.state, replies.onTheWay, ticker.now, platform.notifications.heldBack(scope), saidMap, starterMap) { a ->
                @Suppress("UNCHECKED_CAST")
                Inputs(a[0] as List<ServerView>, a[1] as Map<ServerKey, ConnectionNote>, a[2] as Map<ServerKey, List<TroubleCard>>,
                    a[3] as HomeState, a[4] as Map<AskId, AnswerState>, clock.now(), a[6] as Set<nebrio.platform.SystemHold>, a[7] as Map<ServerKey, String>,
                    a[8] as Map<ServerKey, Map<SessionId, HistoryItem?>>)
            }.collect { i ->
                watch(i.views)
                askStarters(i)
                if (keepUp(i)) inputsFlow.value = i
            }
        }
        nav.start(); welcome.start(); home.start(); servers.start(); alerts.start(); widget.start(); arrivals.start()
        return this
    }

    /** Fixes what the inputs need before showing them (arrangement, counting since); false when a change follows. */
    private fun keepUp(i: Inputs): Boolean {
        val keys = i.keys
        val ar = i.state.arrangement
        if (keys.isNotEmpty()) {
            val first = i.views.minBy { it.record.ordinal }.record.key
            val fix = when {
                ar == null -> HomeState.defaultArrangement(first)
                ar.scope is Scope.OneServer && ar.scope.key !in keys -> ar.copy(scope = Scope.OneServer(first))
                ar.scope is Scope.AllServers -> {
                    val s = ar.scope
                    when {
                        keys.size < 2 -> ar.copy(scope = Scope.OneServer(if (s.lastChosen in keys) s.lastChosen else first))
                        s.lastChosen !in keys || (s.visiting != null && s.visiting !in keys) ->
                            ar.copy(scope = Scope.AllServers(if (s.lastChosen in keys) s.lastChosen else first, s.visiting?.takeIf { it in keys }))
                        else -> null
                    }
                }
                else -> null
            }
            if (fix != null) { store.update { it.copy(arrangement = fix) }; return false }
        }
        val over = i.views.flatMap { Notices.over(it, i.notes[it.record.key], i.state.dismissals.keys.keys) }.toSet()
        if (over.isNotEmpty()) { store.update { it.copy(dismissals = nebrio.model.device.Dismissals(it.dismissals.keys - over)) }; return false }
        // On a phone's first day with a server, everything already there counts as read.
        val missing = i.views.filter { it.live && it.record.key !in i.state.seen }
        if (missing.isNotEmpty()) {
            store.update { s -> s.copy(seen = s.seen + missing.associate { v ->
                val serverNow = i.now + v.picture!!.clock.millis
                v.record.key to ReadUpTo(v.record.key, serverNow, emptyMap())
            }) }
            return false
        }
        return true
    }

    /**
     * A starter that its server doesn't list: ours keeps it there while anything under it works, so this is for one that doesn't, or for
     * a starter nobody knows. Asked for once; again after [ASK_AGAIN_MILLIS] where no answer came.
     */
    private fun askStarters(i: Inputs) = synchronized(starterAsked) {
        starterAsked.keys.removeAll { it.first !in i.keys }
        for (v in i.views) {
            if (!v.live) continue
            val k = v.record.key; val sessions = v.picture!!.sessions; val known = i.starters[k].orEmpty()
            for (id in sessions.values.mapNotNull { s -> StartedBys.session(s)?.takeIf { it != s.id } }.toSet() + known.values.mapNotNull { it?.starter?.sessionId }) {
                if (id in sessions || id in known) continue
                val before = starterAsked[k to id]
                if (before != null && i.now - before < ASK_AGAIN_MILLIS) continue
                starterAsked[k to id] = i.now
                ticker.at(i.now + ASK_AGAIN_MILLIS)
                scope.launch {
                    val said = (connections.request(k, nebrio.model.wire.LookUpSession(nebrio.sending.RequestIds.next(), id)) as? Outcome.Succeeded)?.value ?: return@launch
                    // On the list after all: it comes with the picture.
                    if (said !is Lookup.Listed) starterMap.update { m -> m + (k to m[k].orEmpty() + (id to (said as? Lookup.History)?.item)) }
                }
            }
        }
    }

    /** One watcher per server: its connection note, the trouble cards for each agent, and its news for the alerts. */
    private fun watch(views: List<ServerView>) = synchronized(watching) {
        val keys = views.map { it.record.key }.toSet()
        for (gone in watching.keys - keys) {
            watching.remove(gone)?.cancel()
            noteMap.update { it - gone }
            saidMap.update { it - gone }
            troubleMap.update { it - gone }
            starterMap.update { it - gone }
        }
        for (key in keys - watching.keys) {
            val server = connections.server(key) ?: continue
            // The news is listened to from here on, not from whenever a thread gets to it (it isn't kept).
            watching[key] = scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) {
                launch { server.connection.note.collect { n -> noteMap.update { if (n == null) it - key else it + (key to n) } } }
                launch { server.connection.said.collect { s -> saidMap.update { if (s == null) it - key else it + (key to s) } } }
                launch { standing.cards(key).collect { c -> troubleMap.update { it + (key to c) } } }
                launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { server.connection.news.collect { n -> if (n is News.Event) { (n.event as? nebrio.model.wire.ServerEvent.ServerChanged)?.let { said(key, it.notices) }; alerts.news(key, n.event) } } }
            }
        }
    }

    /** What a server found in its own files (PROTOCOL §3.3): each is told once, also when the server says it again, or was told by an earlier run of the app. */
    private fun said(key: ServerKey, notices: List<nebrio.model.connection.ServerNotice>) {
        if (notices.isEmpty()) return
        fun name(n: nebrio.model.connection.ServerNotice) = "said|${n.kind}|${n.at}|${n.says.hashCode()}"
        alerts.announcing { s ->
            val told = s.announced.troubleOccurrences[key].orEmpty()
            val new = notices.distinct().filter { name(it) !in told }
            if (new.isEmpty()) return@announcing s
            // Those of a card that was put away have been read: only what is new stands on the next one.
            val before = s.serverSaid[key].orEmpty().let { l -> if (l.isNotEmpty() && s.dismissals.keys.keys.any { it.startsWith("${key.value}|${Notices.saidKey(l)}") }) emptyList() else l }
            s.copy(serverSaid = s.serverSaid + (key to (before + new).takeLast(HomeState.keepServerSaid)),
                announced = s.announced.copy(troubleOccurrences = s.announced.troubleOccurrences + (key to told + new.map(::name))),
                announcedAt = s.announcedAt + (key to s.announcedAt[key].orEmpty() + new.associate { name(it) to clock.now() }))
        }
    }

    /** A server is forgotten on this device: everything Home kept for it goes too. */
    internal fun forgotten(key: ServerKey) {
        store.forget(key)
        alerts.forgotten(key)
        arrivals.forgotten(key)
        nav.forgotten(key)
    }

    private companion object {
        /** A look-up is one small answer: whoever has given none for a minute isn't about to, and asking oftener would only add to what holds it up. */
        const val ASK_AGAIN_MILLIS = 60_000L
    }
}
