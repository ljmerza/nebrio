package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.act
import nebrio.manage.press
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.common.AskId
import nebrio.model.common.Confirmation
import nebrio.model.common.LocalAt
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.model.sessions.HistoryItem
import nebrio.model.sessions.Place
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.EndJob
import nebrio.model.wire.HistoryPage
import nebrio.model.wire.RenameSession
import nebrio.model.wire.Request
import nebrio.model.wire.RestartInPlace
import nebrio.model.wire.SearchHistory
import nebrio.model.wire.StartSession
import nebrio.model.wire.StopTurn
import nebrio.model.wire.TakeOff
import nebrio.sending.RequestIds
import nebrio.talk.AnswerEnd
import nebrio.talk.AnswerState
import java.time.Instant

/** A piece of guarded text as shown: the screen draws [cut] and [covered] plainly (VS-2, VS-17). */
data class Shown(val text: String, val cut: Boolean, val covered: Boolean)

/** The person's press on an ask from Home, the widget or a notification, as the same ask is drawn everywhere. */
sealed interface PressState {
    data object OnItsWay : PressState
    data class Ended(val words: String, val buttonsBack: Boolean) : PressState
}

/** The buttons for an ask shown away from its chat. Allow only beside what may be allowed there (CS-32, CS-33). */
data class AskButtons(
    val askId: AskId,
    val short: Shown,
    val allow: String?,
    val refuse: String?,
    val open: String,
    val state: String?,
    val pressing: Boolean,
    /**
     * Why there is no Allow here though the ask can be allowed: on the desktop a cut, covered or cleaned ask is
     * allowed only where it is seen whole (CS-32), and where that is. null when Allow is here, or never.
     */
    val allowWhy: String? = null,
    /** What is asked, also while its server is away: what can be drawn differs, and "Open" is what is left. */
    val kind: Kind = Kind.Unknown,
) {
    /** [Unknown]: named by a server newer than this app. */
    enum class Kind { Outside, Plan, Questions, Tool, Unknown }
    companion object {
        fun kind(a: Ask): Kind = when (a) { is Ask.Outside -> Kind.Outside; is Ask.Plan -> Kind.Plan; is Ask.Questions -> Kind.Questions; is Ask.Tool -> Kind.Tool; is Ask.Unrecognised -> Kind.Unknown }
    }
}

data class HomeCard(
    val server: ServerKey,
    val sessionId: SessionId,
    val group: Group,
    val title: Shown,
    val project: String,
    /** Something short and unique, shown when another card has the same name and project. */
    val shortId: String?,
    /** The computer, when several are paired and shown together. */
    val computer: String?,
    /** The agent, when both kinds are in use. */
    val agent: String?,
    val marks: List<String>,
    /** "What now?" in one line. */
    val now: Shown?,
    val duration: String?,
    val notes: List<String>,
    val stop: String?,
    val unread: Boolean,
    /** Its server isn't connected: dimmed, readable, nothing can be answered, swiped or changed (C-24, CS-62). */
    val faded: Boolean,
    val outOfReach: String?,
    /** What is asked, by it or by whatever stands under it; of several, the one that has waited longest. */
    val ask: AskButtons?,
    val swipeLeft: SwipeAction,
    val swipeRight: SwipeAction,
    val spoken: String,
    /** The model, short ("Opus 5.5"); null = not known. */
    val model: String? = null,
    /** The effort, short ("high"); null = not known. */
    val effort: String? = null,
    /** The time since the session last did anything, in the short form of [WordsHome.agoShort]; null where a card goes without it. */
    val lastActive: String? = null,
    /** How freely it may act, in a word ("Asks before changes"); null = not known. */
    val freedom: String? = null,
    /** The same as a mark to draw (an icon per way of working); null = not known. */
    val freedomMark: nebrio.model.accounts.Caution? = null,
    /** Its state, worded as the session's own bar words it ([SessionStates]). */
    val state: SessionStateLine? = null,
    /**
     * "2 calls refused while nobody looked" (the same words as in [notes]), as something to press: it opens
     * the session on those calls ([Home.openRefused]). null when there are none.
     */
    val refusedCalls: String? = null,
    /** The branch it is on, only where it isn't the project's main one; null otherwise, and where not known. */
    val branch: String? = null,
    /** Who started it, worded, when it was the computer or a schedule (a session: it stands under that one; a device: the usual, not said here). */
    val startedBy: String? = null,
    /** What still works, or waits for a place, under it; null: nothing. */
    val hanging: Hanging? = null,
    /** An isolated session, in words: drawn beside [marks]. null: an ordinary one. */
    val isolated: IsolatedWords? = null,
    /** Its account's name, where the agent has more than one; null: nothing to tell apart, not known, or held up by a limit. */
    val account: String? = null,
    /** "Runs on “X”", of the one list, where that has more than one. */
    val runsOn: String? = null,
    /** "1 command is still running": what runs and the session doesn't wait for, to be drawn dimmed behind [now]; null: nothing, or not known. */
    val nowMore: String? = null,
    /** Doesn't match the field and stands in the list all the same: where it belongs, "elsewhere: basalt, attic-box". null: it matches. */
    val elsewhere: String? = null,
    /** Doesn't match the field and stands there for what is under it, which does. */
    val dimmed: Boolean = false,
    /** What it set going, for its last line: "2 PRs", "shells 4". */
    val pulls: String? = null,
    val shells: String? = null,
    /** What else the card itself has to say under its name, most pressing first; the details have the rest. */
    val also: List<String> = emptyList(),
    /** Two cards have this name, or the list is by project: then the project stands on it. */
    val showsProject: Boolean = false,
    /** Who wants what it asks, where it isn't the session itself: "Sub-agent: Draw the new map". */
    val whose: String? = null,
    /** "and 2 more": what else is asked, to be pressed ([Home.openAsks]); null: nothing else. */
    val moreAsks: String? = null,
)

/** [cards]: the sessions that stand by themselves, each with what hangs under it ([HomeCard.hanging]). [count]: their number, the same folded or open. */
data class GroupSection(val group: Group, val title: String, val count: Int, val folded: Boolean, val cards: List<HomeCard>, val spoken: String,
    /** How many lines under this group's cards wait for the person: said in the heading, also folded. */
    val waitsUnder: Int = 0)

/** What waits for a place on one server and hangs under no session, with how many run. */
data class LineSection(val server: ServerKey, val computer: String?, val title: String, val places: String, val rows: List<HangingRow>, val spoken: String)

data class TopControl(val name: String, val state: String, val route: String?, val old: String?, val waitingElsewhere: String?, val notConnected: String?, val spoken: String)

data class NoticeCard(
    val key: String,
    val server: ServerKey,
    val kind: Kind,
    val title: String,
    val lines: List<String>,
    val countdown: String?,
    val actions: List<NoticeAction>,
    val canPutAway: Boolean,
    val urgent: Boolean,
    val spoken: String,
    /** The agent it is about, for account notices. */
    val agent: nebrio.model.common.AgentKind? = null,
    /**
     * Whether the notices' fold may take it in: false for what must stay in sight (an
     * urgent card, versions apart, no longer paired). One place decides it.
     */
    val folds: Boolean = true,
    /** What the line of a computer that doesn't answer keeps back until somebody looks closer; null: nothing. */
    val closer: Closer? = null,
    /** The person has read it and put it away: it stands as one line at the foot of the list until its matter is over ([Notices.putAway]). */
    val away: Boolean = false,
) {
    /** For each way what was tried and what answered, when it was last heard from, when it is tried next, and what can be done. */
    data class Closer(val label: String, val lines: List<String>, val countdown: String?, val actions: List<NoticeAction>)
    enum class Kind { Offline, VersionsApart, Unpaired, Keychain, Disconnected, Connection, Account, Provider, Health, JobsBehind, SignInEnding, UpdateFailed, DevicePaired,
        /** An agent's update that was given up, or finds no quiet moment. */
        AgentUpdate,
        /** What the server found in its own files, in its words: drawn as text of its, not as the app's. */
        ServerSays,
        /** The system holds notifications back, or will cut the connection to save battery ([NoticeAction.hold]). */
        SystemHold }
}

/** [Does.Trouble]: a button of an account's or a provider's card ([trouble]), done by [nebrio.manage.Standing.act]. */
data class NoticeAction(val label: String, val does: Does, val trouble: nebrio.manage.TroubleAction? = null,
    /** [Does.MendInSystem]: which hold the system's own page mends. */
    val hold: nebrio.platform.SystemHold? = null) {
    enum class Does { TryNow, ConnectionLog, PairAgain, Forget, TryKeychain, OpenUpdate, OpenServerPage, RestartJobs, Trouble,
        /** Opens the place in the system's settings where the hold is mended (the platform says where). */
        MendInSystem }
}

/** A server's whole-screen state (no longer paired), drawn instead of its list. */
data class WholeScreen(val server: ServerKey, val title: String, val next: String, val actions: List<NoticeAction>)
/** A swipe that can be chosen, worded. */
data class SwipeChoice(val action: SwipeAction, val label: String)
data class StartOffer(val label: String, val can: Boolean, val why: String?)
data class Arranging(val orders: List<Pair<HomeArrangement.Order, String>>, val order: HomeArrangement.Order,
    /** What each swipe can be set to ([Home.swipes]), and what they are now. */
    val swipeChoices: List<SwipeChoice> = emptyList(),
    val swipeLeft: SwipeAction = SwipeAction.Natural,
    val swipeRight: SwipeAction = SwipeAction.Natural,
    /** Whether lists show what works under a session ([Home.hanging]). */
    val hanging: HangingSwitch? = null,
    /** What the list can be narrowed to, for the sheet of the filter ([Home.filter]); a kind with nothing to choose isn't there. */
    val filters: List<FilterPart> = emptyList(),
    /** The order, the filter and what is looked for aren't as they are by themselves. */
    val sorted: Boolean = false, val filtered: Boolean = false, val searched: Boolean = false)
/** One kind of things to narrow the list to. */
data class FilterPart(val title: String, val options: List<FilterOption>)
data class FilterOption(val word: FindWord, val on: Boolean)
data class MenuItem(val label: String, val does: Does, val why: String?,
    /** What it is now, where it has one ("Opus 5.5", "high", "Asks before changes"); null otherwise. */
    val value: String? = null,
    /** What of the session it opens ([Home.openOn]); null when it opens nothing of it. */
    val opens: nebrio.talk.SessionOn? = null,
    /** The folder it leads to; null for what isn't about one. */
    val folder: String? = null) {
    val available: Boolean get() = why == null
    enum class Does { Rename,
        /** The files of its folder; what changed in them. */
        Files, Changes,
        /** Offered while there is a turn to stop, as on the session's own page. */
        StopTurn,
        End, Restart, TakeOff, ToolServers, HowFreely, MarkRead,
        /** Opens the session on its model, or its effort. */
        Model, Effort,
        /** Opens the session on its permission rules. */
        Rules }
}
data class CardMenu(val server: ServerKey, val sessionId: SessionId, val title: String, val items: List<MenuItem>,
    /** Goes against the setting for this session alone ([Home.hangingFor]); null: nothing works under it and it follows the setting. */
    val hanging: HangingSwitch? = null)
data class Renaming(val server: ServerKey, val sessionId: SessionId, val text: String, val hint: String, val save: String, val canSave: Boolean)
/** The server asked for an explicit yes: its words in full, then yes or no (PROTOCOL §4.4). */
data class Confirming(val says: String, val command: String?, val warning: String?, val yes: String, val no: String,
    /** The agent asks whether this folder is trusted: [says] are its own words. */
    val folder: String? = null)

data class Found(val server: ServerKey, val sessionId: SessionId, val title: Shown, val project: String, val computer: String?, val extract: String, val marks: List<IntRange>, val who: String, val day: String,
    /** The names of those it stands under, the outermost first: drawn dimmed above it. */ val under: List<String> = emptyList())
/** One that has ended, [depth] deep under the one that started it. [dimmed]: it stands there for what is under it: it doesn't match, or it hasn't ended ([ended]). */
data class EndedItem(val server: ServerKey, val sessionId: SessionId, val title: Shown, val project: String, val computer: String?, val line: String, val last: Shown?,
    val depth: Int = 0, val dimmed: Boolean = false, /** How it ended, for its tag; null: it hasn't. */ val how: SessionStateLine.Kind? = SessionStateLine.Kind.Ended, /** Beside the tag, only what that doesn't say. */ val says: String? = null, /** The one right above it in the tree, by name. */ val under: String? = null)
/** Those that ended today, yesterday, this week or in one month. [more]: how many more ended then than the computer sent, and how they are found; null: all are there. */
data class EndedPart(val title: String, val items: List<EndedItem>, val more: String? = null)
/** The page of ended sessions, with the same field above it as the list. */
data class EndedSide(val parts: List<EndedPart>, val loading: String?, val more: String?, val notes: List<String>, val empty: String?,
    /** What was said inside, asked of the computers: null while fewer letters than that are typed. */
    val said: SaidPart? = null,
    /** The same server by server, each with how it stands, and that in words. */
    val byServer: nebrio.model.device.AllServers<EndedItem> = nebrio.model.device.AllServers(emptyList()), val servers: List<nebrio.connection.ServerSays> = emptyList())
data class SaidPart(val title: String, val found: List<Found>, val searching: String?, val notes: List<String>, val nothing: String?)

data class HomePicture(
    /** Nothing paired: draw the welcome ([Welcome.picture]). */
    val nothingPaired: Boolean,
    val top: TopControl?,
    val side: HomeArrangement.Side,
    val whole: WholeScreen?,
    val notices: List<NoticeCard>,
    val groups: List<GroupSection>,
    /** What is looked for, and the words that narrow the list. */
    val finding: Finding,
    val arranging: Arranging,
    val empty: String?,
    val ended: EndedSide?,
    val start: StartOffer,
    val menu: CardMenu?,
    val renaming: Renaming?,
    val confirming: Confirming?,
    /** The facts of Home's frame: the servers, how each is reached, which are shown, narrowing, swipes. */
    val frame: HomeFrame = HomeFrame.None,
    /** The starts that wait for a place and hang under no card, one part for each server that has any. */
    val line: List<LineSection> = emptyList(),
    /** The list server by server, each with how it stands; [servers] says it in words. */
    val parts: nebrio.model.device.AllServers<HomeCard> = nebrio.model.device.AllServers(emptyList()),
    val servers: List<nebrio.connection.ServerSays> = emptyList(),
    /** Which account a session started afresh goes on with ([Home.chooseAccount], [Home.accountYes], [Home.accountNo]); null: nothing to ask. */
    val account: nebrio.talk.AccountQuestion? = null,
    /** The person's turn, and not what the field asks for: below those that match, each with where it belongs ([HomeCard.elsewhere]). */
    val elsewhere: List<HomeCard> = emptyList(),
    /** Goes up by one whenever the list is asked back to its beginning. */
    val toTop: Int = 0,
)

/**
 * What Home's frame shows around the list: the servers with their names, how each is reached,
 * which are on screen, whether all are shown together, the narrowing and the swipes as kept.
 */
data class HomeFrame(val servers: List<FrameServer>, val together: Boolean, val narrow: nebrio.model.device.Narrowing,
    val swipeLeft: SwipeAction, val swipeRight: SwipeAction) {
    companion object { val None = HomeFrame(emptyList(), false, nebrio.model.device.Narrowing(), SwipeAction.Natural, SwipeAction.Natural) }
}

/** One server in Home's frame. [machine]: what it runs on, worded; [reached]: how it is reached now (null while it isn't); [agents]: those on it. */
data class FrameServer(val key: ServerKey, val name: String, val machine: String, val reached: String?, val live: Boolean, val onScreen: Boolean,
    val chosen: Boolean, val agents: List<nebrio.model.common.AgentKind>,
    /** How it is reached, beyond live or not: the mark of the top bar. */
    val state: ServerMark = ServerMark.Off,
    /** The app and the server are too far apart in versions to talk. */
    val versionsApart: Boolean = false,
    /** [state] worded ([WordsServers.mark]). */
    val stateWords: String = "")

/**
 * A server's mark in Home's frame: [Linked] connected; [Looking] trying to reach it (the
 * first moments, or a try or two that failed); [Off] out of reach; [VersionsApart] too far apart to talk; [Keychain]
 * waiting for the keychain; [Unpaired] it no longer knows this device; [Disconnected] the person disconnected.
 */
enum class ServerMark { Linked, Looking, Off, VersionsApart, Keychain, Unpaired, Disconnected;
    companion object {
        /** The mark of a server that stands as [r]. */
        fun of(r: nebrio.model.connection.Reachability): ServerMark = when (r) {
            is nebrio.model.connection.Reachability.Connected -> Linked
            nebrio.model.connection.Reachability.Connecting, is nebrio.model.connection.Reachability.Reconnecting -> Looking
            is nebrio.model.connection.Reachability.Offline -> Off
            is nebrio.model.connection.Reachability.VersionsApart -> VersionsApart
            nebrio.model.connection.Reachability.WaitingForKeychain -> Keychain
            nebrio.model.connection.Reachability.Unpaired -> Unpaired
            nebrio.model.connection.Reachability.DisconnectedByPerson -> Disconnected
        }
    }
}

/**
 * Home: the sessions in their groups, for one server or all, arranged, found, folded and counted; the
 * notices above them; the page of ended ones. Functions for every press. Answers go through [nebrio.talk.AskReplies].
 */
class Home internal constructor(private val app: HomeApp) {
    private val clock = app.clock
    private val zone get() = app.platform.device.zone
    private val flow = MutableStateFlow(empty())
    private val local = MutableStateFlow(Local())

    private data class History(val days: List<HistoryPage.Day>, val reachedStart: Boolean, val loading: Boolean,
        /** The last page asked for didn't come: said, and asked for again on a press. */
        val failed: Boolean,
        /** What was on the list when its newest days were read: they are read again when that is another by now. null: read again in any case. */
        val listed: Set<SessionId>? = null,
        /** The newest days are being read again, under what stands there. */
        val again: Boolean = false)
    private data class Still(val order: Map<Pair<ServerKey, SessionId>, Int>, val until: LocalAt?)
    private data class Search(val query: String, val typedAt: LocalAt, val sent: Map<ServerKey, String>,
        /** What each computer answered; null: it couldn't look. */
        val answers: Map<ServerKey, SearchHistory.Result?>)
    private data class Local(
        val presses: Map<AskId, PressState> = emptyMap(),
        val menu: CardMenu? = null,
        val renaming: Renaming? = null,
        val confirming: Triple<Confirming, String, suspend (List<String>) -> Unit>? = null,
        /** What a no to it does, where that is something. */
        val refusing: (suspend () -> Unit)? = null,
        /** Typed and not yet taken as a word. */
        val typed: String = "",
        val search: Search? = null,
        /** The order the cards stood in when a finger went down, and how long it holds after the finger went up (null: it is still down). */
        val still: Still? = null,
        val toTop: Int = 0,
        val history: Map<ServerKey, History> = emptyMap(),
        /** Taking entries out of the line, by server and entry. */
        val line: Map<Pair<ServerKey, String>, nebrio.manage.Press> = emptyMap(),
        /** The session to start afresh once an account is chosen. */
        val afresh: Afresh? = null,
    )
    private data class Afresh(val server: ServerKey, val session: SessionId, val chosen: String?)

    val picture: StateFlow<HomePicture> get() = flow

    internal fun start() {
        app.scope.launch { combine(app.inputs, local) { i, l -> i to l }.collect { (i, l) -> flow.value = compute(i, l); follow(i, l) } }
    }

    private fun empty() = HomePicture(true, null, HomeArrangement.Side.Live, null, emptyList(), emptyList(), Finding.None,
        Arranging(emptyList(), HomeArrangement.Order.ByName), null, null, StartOffer(WordsHome.newSession, false, WordsHome.cantStartNone), null, null, null)

    // =================================================================================================================
    // The picture

    private fun compute(i: Inputs, l: Local): HomePicture {
        if (i.views.isEmpty()) return empty()
        val ar = i.state.arrangement ?: return empty()
        val now = i.now
        val several = i.views.size >= 2
        val combined = i.combined
        val onScreen = i.onScreen

        val topControl = top(i, onScreen, combined)
        val whole = if (!combined) onScreen.firstOrNull()?.let { whole(it) } else null
        val notices = onScreen.flatMap { notices(i, it) }.map { n -> if (n.canPutAway && Notices.putAway(n.key, i.state.dismissals.keys)) n.copy(away = true) else n }

        // Cards
        val agentsInUse = onScreen.flatMap { v -> v.picture?.sessions?.values?.map { it.agent } ?: emptyList() }.toSet()
        val trees = onScreen.associate { v -> v.record.key to tree(i, l, v) }
        val there = there(i, onScreen, onScreen.flatMap { v -> v.picture?.sessions?.values.orEmpty().map { it.projectName } }, l)
        val narrows = Finder.narrows(ar.narrow, l.typed)
        // Each tree with what of it the field finds: it is on the list when anything of it is, and it isn't torn apart.
        val tops = onScreen.flatMap { v -> val t = trees.getValue(v.record.key); t.tops().map { id ->
            val found = t.members(id).filter { m -> !narrows || Finder.matches(namesOf(v, t, m), ar.narrow, l.typed, there) }.toSet()
            Top(v, t, id, found, if (narrows) t.sight(id, found) else HangingSight.Whole, t.group(id)) } }
        val shown = tops.filter { it.found.isNotEmpty() }
        // Whose turn is the person's is never lost from sight: it stays, below those that match.
        val apart = tops.filter { it.found.isEmpty() && it.group == Group.Waiting }
        val drawn = (shown + apart).map { it to card(i, l, it, several && combined, agentsInUse.size > 1) }
        val clash = drawn.map { it.second }.groupBy { it.title.text to it.project }.filter { it.value.size > 1 }.keys
        val sameName = drawn.groupingBy { it.second.title.text }.eachCount().filter { it.value > 1 }.keys
        val cards = drawn.associate { (top, c) -> key(c) to (if ((c.title.text to c.project) in clash) c else c.copy(shortId = null)).copy(showsProject = ar.order == HomeArrangement.Order.ByProject || c.title.text in sameName) }
        fun of(l_: List<Top>) = order(l_, ar.order, i, l).map { cards.getValue(it.key) }
        val elsewhere = of(apart).map { c -> WordsHome.elsewhere(c.project, i.view(c.server)?.name?.takeIf { several }).let { w -> c.copy(elsewhere = w, spoken = nebrio.manage.WordsCommon.sentences(c.spoken, w)) } }
        val others = tops.size - shown.size - apart.size
        val groups = Group.entries.mapNotNull { g ->
            val inGroup = of(shown.filter { it.group == g }).ifEmpty { return@mapNotNull null }
            val waits = inGroup.sumOf { it.hanging?.waits ?: 0 }
            // One that holds somebody whose turn is the person's opens by itself (DESIGN §10.35), and folds again when nobody waits.
            val folded = foldedNow(g, ar.folded, waits)
            GroupSection(g, WordsHome.group(g), inGroup.size, folded, if (folded) emptyList() else inGroup,
                WordsHome.groupSpoken(g, inGroup.size, folded) + if (waits > 0) ". " + WordsHanging.under(waits) else "", waits)
        }
        val orders = ORDERS.map { it to WordsHome.order(it) }
        val emptyWords = when {
            tops.isEmpty() -> WordsHome.noSessions
            shown.isEmpty() -> WordsHome.nothingMatches
            else -> null
        }
        val liveTargets = onScreen.filter { it.live }
        val start = when {
            liveTargets.isNotEmpty() -> StartOffer(WordsHome.newSession, true, null)
            onScreen.size == 1 -> StartOffer(WordsHome.newSession, false, WordsHome.cantStart(onScreen[0].name))
            else -> StartOffer(WordsHome.newSession, false, WordsHome.cantStartNone)
        }
        val parts = nebrio.connection.OverServers.of(onScreen) { v -> cards.values.filter { it.server == v.record.key } }
        val lines = onScreen.mapNotNull { v -> lineOf(v, trees.getValue(v.record.key), several && combined) }
        val finding = Finding(l.typed, WordsHome.findHint, Finder.words(ar.narrow, there), Finder.offers(ar.narrow, l.typed, there),
            others.takeIf { it > 0 }?.let(WordsHome::othersHidden))
        val onEnded = ar.side == HomeArrangement.Side.Ended
        return HomePicture(false, topControl, ar.side, whole,
            (notices + holdNotices(i, onScreen)).map(::withFold), groups, finding, Arranging(orders, ar.order,
                SwipeAction.entries.map { SwipeChoice(it, WordsHome.swipe(it)) }, ar.swipeLeft, ar.swipeRight,
                HangingSwitch(WordsHanging.setting, WordsHanging.settingSays, i.state.hanging.shown),
                Finder.parts(ar.narrow, there), ar.order != HomeArrangement.Order.ByName, ar.narrow.copy(words = emptyList()) != nebrio.model.device.Narrowing() || !i.state.hanging.shown, l.typed.isNotBlank() || ar.narrow.words.isNotEmpty()),
            emptyWords, if (onEnded) ended(i, l, onScreen, several && combined, there) else null,
            start, l.menu, l.renaming, l.confirming?.first, frame(i, onScreen, combined, ar), lines, parts, nebrio.connection.OverServers.says(parts, onScreen, now), l.afresh?.let { accountQuestion(i, it) },
            elsewhere, l.toTop)
    }

    /** What the field can be asked for here. The projects of the ended ones read count too: the same words stand on both pages. */
    private fun there(i: Inputs, onScreen: List<ServerView>, projects: List<String>, l: Local) = Finder.There(
        (projects + onScreen.flatMap { v -> l.history[v.record.key]?.days.orEmpty().flatMap { d -> d.items.map { it.projectName } } }).filter { it.isNotBlank() }.toSet(),
        onScreen.associate { it.record.key to it.name },
        onScreen.flatMap { v -> v.picture?.sessions?.values?.map { it.agent }.orEmpty() + v.picture?.agents?.keys.orEmpty() }.filter { it != nebrio.model.common.AgentKind.Unknown }.toSet())

    /** One card's place on the list: its tree, and what of it the field finds. */
    private class Top(val v: ServerView, val tree: HangingTree, val id: SessionId, val found: Set<SessionId>, val sight: HangingSight, val group: Group) {
        val key get() = v.record.key to id
        /** When anything last happened in it or under it. */
        val stirredAt = tree.members(id).maxOf { m -> tree.summary(m)?.stirredAt ?: 0L }
    }

    private fun namesOf(v: ServerView, t: HangingTree, id: SessionId): Names {
        val s = t.summary(id); val h = t.past(id)
        return Names(t.name(id)?.text.orEmpty(), s?.projectName ?: h?.projectName.orEmpty(), v.record.key, v.name, s?.agent ?: h?.agent)
    }

    private fun foldedNow(g: Group, folded: Set<Group>, waits: Int) = g in folded && g != Group.Waiting && waits == 0

    // ---- what hangs under a card

    private fun tree(i: Inputs, l: Local, v: ServerView) = HangingTree(v, i.ended(v.record.key), { k -> l.line[v.record.key to k.removePrefix("line-")] ?: nebrio.manage.Press.Ready },
        i.now, v.name.takeIf { i.combined && i.views.size >= 2 }, app.ticker::at)

    private fun lineOf(v: ServerView, t: HangingTree, showComputer: Boolean): LineSection? {
        val rows = t.ownLine().ifEmpty { return null }
        val places = nebrio.isolated.WordsIsolated.places(v.picture?.sealedLine?.running ?: 0, v.picture?.settings?.sealedLimit)
        return LineSection(v.record.key, if (showComputer) v.name else null, nebrio.isolated.WordsIsolated.lineTitle, places, rows, "${nebrio.isolated.WordsIsolated.lineTitle}: ${rows.size}. $places")
    }

    private fun key(c: HomeCard) = c.server to c.sessionId

    /** The frame's facts, from the same inputs as the list. */
    private fun frame(i: Inputs, onScreen: List<ServerView>, combined: Boolean, ar: HomeArrangement): HomeFrame {
        val shownKeys = onScreen.map { it.record.key }.toSet()
        val servers = i.views.sortedBy { it.record.ordinal }.map { v ->
            val c = v.reachability as? nebrio.model.connection.Reachability.Connected
            // Linked is said only once its first picture is here.
            val mark = ServerMark.of(v.reachability).let { if (it == ServerMark.Linked && !v.live) ServerMark.Looking else it }
            FrameServer(v.record.key, v.name, WordsServers.machineLine(v.picture?.facts?.machine ?: v.record.machine, v.picture?.facts?.version),
                c?.let { WordsHome.route(it.route, WordsPairing.address(it.address)) }, v.live, v.record.key in shownKeys,
                v.record.key == i.chosen && !combined,
                v.picture?.agents?.keys.orEmpty().filter { it != nebrio.model.common.AgentKind.Unknown }.sortedBy { it.ordinal },
                mark,
                v.reachability is nebrio.model.connection.Reachability.VersionsApart,
                WordsServers.mark(mark))
        }
        return HomeFrame(servers, combined, ar.narrow, ar.swipeLeft, ar.swipeRight)
    }

    /**
     * What the system holds back: notifications, or the connection cut to save battery (only
     * while the person asked to stay connected). Not put away while true; it goes as soon as it is mended.
     */
    private fun holdNotices(i: Inputs, onScreen: List<ServerView>): List<NoticeCard> {
        val key = onScreen.firstOrNull()?.record?.key ?: return emptyList()
        return WordsHolds.shown(i.holds, i.state.prefs.holdsLine).map { h ->
            NoticeCard("hold-" + h.name, key, NoticeCard.Kind.SystemHold, WordsHolds.title(h), listOf(WordsHolds.line(h, app.platform.device.desktop)), null,
                listOf(NoticeAction(WordsHolds.mend(h), NoticeAction.Does.MendInSystem, hold = h)), canPutAway = false, urgent = h == nebrio.platform.SystemHold.NotificationsHeld,
                spoken = WordsHolds.title(h) + ". " + WordsHolds.line(h, app.platform.device.desktop))
        }
    }

    /** While the list is touched, and [STILL_MILLIS] after, each card keeps the place it had; one that came meanwhile stands after them. */
    private fun order(tops: List<Top>, order: HomeArrangement.Order, i: Inputs, l: Local): List<Top> {
        fun name(t: Top) = t.tree.name(t.id)?.text.orEmpty().lowercase()
        fun project(t: Top) = (t.tree.summary(t.id)?.projectName ?: t.tree.past(t.id)?.projectName.orEmpty()).lowercase()
        val byName = compareBy<Top>(::name, ::project, { it.id.value }, { it.v.record.key.value })
        val sorted = when (order) {
            // A card stays where the thumb knows it.
            HomeArrangement.Order.ByName -> tops.sortedWith(byName)
            // What happens under one happens in it.
            HomeArrangement.Order.LatestFirst -> tops.sortedWith(compareByDescending<Top> { it.stirredAt }.then(byName))
            HomeArrangement.Order.ByProject -> tops.sortedWith(compareBy<Top>(::project).then(byName))
        }
        val still = l.still?.takeIf { it.until == null || i.now < it.until } ?: return sorted
        still.until?.let { app.ticker.at(it) }
        return sorted.sortedBy { still.order[it.key] ?: Int.MAX_VALUE }
    }

    private fun needs(i: Inputs, v: ServerView) = HangingTree(v, i.ended(v.record.key)).needing().size

    private fun top(i: Inputs, onScreen: List<ServerView>, combined: Boolean): TopControl {
        val now = i.now
        val notConnected = WordsHome.notConnected(i.views.filter { !it.live }.map { it.name })
        if (combined) {
            // The worst state, counts added up from connected servers only; servers not connected are named.
            val worst = i.views.maxBy { rank(it) }
            val state = WordsHome.state(worst.reachability, worst.name)
            val sum = i.views.filter { it.live }.sumOf { needs(i, it) }
            return TopControl(WordsServers.allTogether, state, null, null, null, notConnected,
                WordsHome.topSpoken(WordsServers.allTogether, state, sum, 0, app.platform.device.desktop) + (notConnected?.let { " $it." } ?: ""))
        }
        val v = onScreen.first()
        val r = v.reachability
        val state = WordsHome.state(r, v.name)
        val route = (r as? nebrio.model.connection.Reachability.Connected)?.let { WordsHome.route(it.route, WordsPairing.address(it.address)) }
        val old = if (!v.live) v.picture?.let { WordsHome.lastHeard(it.heardAt, now, zone) } else null
        val elsewhere = i.views.filter { it.record.key != v.record.key && it.live }.sumOf { needs(i, it) }
        return TopControl(v.name, state, route, old, elsewhere.takeIf { it > 0 }?.let { WordsHome.waitingElsewhere(it) }, null,
            WordsHome.topSpoken(v.name, state, if (v.live) needs(i, v) else 0, elsewhere, app.platform.device.desktop))
    }

    /** Worse is higher: removed, versions apart, offline, waiting, reconnecting, connecting, connected. */
    private fun rank(v: ServerView): Int = when (v.reachability) {
        is nebrio.model.connection.Reachability.Connected -> 0
        nebrio.model.connection.Reachability.Connecting -> 1
        is nebrio.model.connection.Reachability.Reconnecting -> 2
        nebrio.model.connection.Reachability.DisconnectedByPerson -> 3
        nebrio.model.connection.Reachability.WaitingForKeychain -> 4
        is nebrio.model.connection.Reachability.Offline -> 5
        is nebrio.model.connection.Reachability.VersionsApart -> 6
        nebrio.model.connection.Reachability.Unpaired -> 7
    }

    private fun whole(v: ServerView): WholeScreen? = if (v.reachability == nebrio.model.connection.Reachability.Unpaired)
        WholeScreen(v.record.key, WordsHome.unpairedTitle(v.name, desktop = app.platform.device.desktop), WordsHome.unpairedNext(v.record.machine),
            listOf(NoticeAction(WordsHome.pairAgain, NoticeAction.Does.PairAgain), NoticeAction(WordsHome.forget, NoticeAction.Does.Forget)))
    else null

    /**
     * The one place that says which notices the fold may take in: never one that is
     * urgent, that says the versions are too far apart, or that the server no longer knows this device.
     */
    private fun withFold(n: NoticeCard): NoticeCard =
        n.copy(folds = !(n.urgent || n.kind == NoticeCard.Kind.VersionsApart || n.kind == NoticeCard.Kind.Unpaired))

    private fun notices(i: Inputs, v: ServerView): List<NoticeCard> =
        Notices.of(v, i.notes[v.record.key], i.troubles[v.record.key] ?: emptyList(), i.state, i.now, zone, app.ticker, app.platform.device.desktop, i.said[v.record.key], only = i.views.size < 2)

    // ---- cards

    private fun card(i: Inputs, l: Local, top: Top, showComputer: Boolean, showAgent: Boolean): HomeCard {
        val v = top.v; val p = v.picture!!
        val s = top.tree.summary(top.id)
        val needs = top.tree.needs(top.id)
        val c = if (s != null) card(i, l, v, s, needs, showComputer, showAgent, i.state.arrangement!!) else endedCard(i, l, v, top.tree.past(top.id)!!, needs, showComputer, showAgent)
        val h = top.tree.hanging(top.id, i.state.hanging, top.sight)
        val iso = s?.let { IsolatedCards.of(it, { at -> localOf(at, p.clock.millis) }, i.now, true) { at -> WordsHome.clock(at, zone) } }
        if (iso != null) {
            s.sealed?.endsAt?.let { nextCountdown(localOf(it, p.clock.millis), i.now) }
            s.sealed?.more?.finishesAt?.let { nextCountdown(localOf(it, p.clock.millis), i.now) }
        }
        // One that wants the person is never dimmed, whatever is looked for.
        val dimmed = top.found.isNotEmpty() && top.sight.dims(top.id)
        return c.copy(hanging = h, isolated = iso, dimmed = dimmed,
            spoken = nebrio.manage.WordsCommon.sentences(c.spoken, iso?.spoken, h?.spoken, if (dimmed) WordsHanging.notFound else null))
    }

    /** One that its server has taken off its list while something it started still works: as what it is, to be opened and nothing else. */
    private fun endedCard(i: Inputs, l: Local, v: ServerView, h: HistoryItem, needs: List<Need>, showComputer: Boolean, showAgent: Boolean): HomeCard {
        val need = needs.firstOrNull()
        val title = shown(h.name); val last = need?.words ?: h.lastWords?.let(::said)
        val state = SessionStates.of(null, v.live, v.name, ended = true, asks = need != null)
        val more = (needs.size - 1).takeIf { it > 0 }?.let(WordsAlerts::widgetOthers)
        val computer = if (showComputer) v.name else null
        return HomeCard(v.record.key, h.sessionId, if (need != null) Group.Waiting else Group.Resting, title, h.projectName, h.sessionId.value.take(4), computer, if (showAgent) WordsHome.agent(h.agent) else null,
            listOf(WordsHome.ended), last, null, emptyList(), null, false, !v.live, if (!v.live) WordsHome.outOfReach(v.name, desktop = app.platform.device.desktop) else null, need?.ask?.let { askButtons(i, l, v, it) },
            SwipeAction.Nothing, SwipeAction.Nothing, WordsHome.cardSpoken(title.text, h.projectName, computer, state.words, last?.text, listOfNotNull(need?.whose, more)), state = state, also = listOf(WordsHome.ended), whose = need?.whose, moreAsks = more)
    }

    /** A countdown is drawn again when its words change: every minute, and at its end. */
    private fun nextCountdown(at: LocalAt, now: LocalAt) { if (at > now) app.ticker.at(now + ((at - now - 1) % 60_000L) + 1) }

    private fun card(i: Inputs, l: Local, v: ServerView, s: SessionSummary, needs: List<Need>, showComputer: Boolean, showAgent: Boolean, ar: HomeArrangement): HomeCard {
        val p = v.picture!!
        val now = i.now
        val offset = p.clock.millis
        val serverNow = now + offset
        val live = v.live
        // What is asked below it is asked by it.
        val need = needs.firstOrNull()
        val group = if (need != null) Group.Waiting else s.group
        val activity = p.activity[s.id]
        val waits = if (s.over) null else WordsAwaited.waits(s)
        val stillRuns = WordsAwaited.stillRuns(s.awaited)
        val nowLine: Shown? = need?.words ?: when (val st = s.state) {
            is SessionState.Waiting -> Asks.now(s)
            // Its own turn over: what it waits for stands where its last step stands otherwise.
            // One that has ended waits for nobody: what it said last is what there is of it.
            is SessionState.Working -> if (s.over) s.lastWords?.let { said(it) } else waits?.let { Shown(it.words, false, false) } ?: activity?.todo?.let { t -> t.now?.let { Shown(WordsHome.todo(it.text, t.next.size + t.later), it.cut, it.covered) } }
                ?: activity?.doing?.let { shown(it) } ?: Shown(s.workingWord ?: WordsHome.working, false, false)
            is SessionState.Resting -> when (st.outcome) {
                SessionState.Resting.Outcome.Failed -> Shown(WordsHome.failed(st.failure?.text), st.failure?.cut == true, st.failure?.covered == true)
                SessionState.Resting.Outcome.ComputerWentDown -> Shown(WordsHome.withCutText, false, false)
                // Done, and yet something goes on: said before what the agent said last, which would read as "all is over".
                SessionState.Resting.Outcome.Done -> stillRuns?.let { Shown(WordsHome.doneBut(it), false, false) } ?: s.lastWords?.let { said(it) }
                else -> s.lastWords?.let { said(it) }
            }
            is SessionState.Unrecognised -> s.lastWords?.let { said(it) } ?: Shown(WordsHome.stateUnknown, false, false)
        }
        val marks = buildList {
            val st = s.state
            if (st is SessionState.Resting) when (st.outcome) {
                SessionState.Resting.Outcome.Failed -> add(WordsHome.failed(null))
                SessionState.Resting.Outcome.ComputerWentDown -> add(WordsHome.withCutText)
                SessionState.Resting.Outcome.Stopped -> add(WordsHome.stopped)
                SessionState.Resting.Outcome.StoppedUnanswered -> add(WordsHome.pausedUnanswered)
                else -> Unit
            }
            if (st is SessionState.Unrecognised) add(WordsHome.stateUnknown)
            if (s.over) add(WordsHome.ended)
            if (s.id in p.sessionsOld) add(WordsHome.sessionOld)
            WordsHome.caution(s.caution)?.let { add(it) }
            if (s.agentBehind) add(WordsHome.agentBehind)
        }
        val duration = s.turn?.takeIf { s.state is SessionState.Working || s.state is SessionState.Waiting }?.let { t ->
            if (t.startedAt > serverNow) null
            else {
                val waitedFor = t.waitingSince?.let { maxOf(0, serverNow - it) / 1000 } ?: 0
                val worked = (serverNow - t.startedAt) / 1000 - t.waitedSeconds - waitedFor
                // A minute before a running turn's length appears; next change at the next minute.
                app.ticker.at(now + (60 - ((maxOf(0, worked)) % 60)) * 1000)
                if (worked >= 60) WordsHome.forTime(worked, waits = s.state is SessionState.Waiting) else null
            }
        }
        // Where it is known what a session set going, those numbers are shown and never the older ones beside them (PROTOCOL §11.18).
        val known = s.awaited?.takeIf { it.counted.isNotEmpty() || it.alsoRuns.isNotEmpty() }
        val beside = if (s.over || waits != null || s.state is SessionState.Resting && known != null) null
            else if (known != null) WordsAwaited.beside(known) else nebrio.talk.WordsToolCalls.card(if (s.awaited == null) s.behindCount else 0, s.callsOut)
        // Heard with "and" and "running" instead of a dot.
        val besideSpoken = if (known != null) beside?.replace(" · ", ", ") else nebrio.talk.WordsToolCalls.cardSpoken(if (s.awaited == null) s.behindCount else 0, s.callsOut)
        val notes = buildList {
            // What ended badly stands before all else, so that "Done" beside it is never read as "all went well" (TS-144).
            if (s.state is SessionState.Resting) WordsAwaited.failed(s.awaited)?.let { add(it) }
            s.pullRequests?.takeIf { group == Group.PullRequestsWaiting }?.let { add(WordsHome.pullRequests(it.needingYou, it.why)) }
            if (s.queue.isNotEmpty()) add(WordsHome.waitingMessages(s.queue.size))
            if (s.refusedCalls > 0) add(WordsHome.refusedCalls(s.refusedCalls))
            s.pendingName?.let { add(WordsHome.pendingName(it)) }
            beside?.let { add(it) }
            if (!(s.state is SessionState.Resting && s.state.outcome == SessionState.Resting.Outcome.Done)) stillRuns?.takeIf { s.state is SessionState.Resting }?.let { add(it) }
        }
        val stop = s.stop?.takeIf { s.state is SessionState.Resting }?.let { WordsHome.stop(it, now, offset, zone) }
        val seen = i.state.seen[v.record.key]
        val unread = s.lastReadableAt != null && seen != null && s.lastReadableAt > maxOf(seen.marksFrom, seen.seenUpTo[s.id] ?: Long.MIN_VALUE)
        val computer = if (showComputer) v.name else null
        val agent = if (showAgent) WordsHome.agent(s.agent) else null
        val ask = need?.ask?.let { askButtons(i, l, v, it) }
        val more = (needs.size - 1).takeIf { it > 0 }?.let(WordsAlerts::widgetOthers)
        val title = shown(s.name)
        // The model, effort, last moment and way of working, short; each null where it isn't known.
        val model = s.model?.label?.takeIf { it.isNotBlank() }
        val effort = WordsHome.effortOf(s.effort, model)
        val ago = (serverNow - s.stirredAt).coerceAtLeast(0)
        val lastActive = WordsHome.agoShort(ago)
        app.ticker.at(now + nextAgoChange(ago))
        val freedom = WordsHome.freedom(s.caution)
        val freedomMark = s.caution
        val pulls = s.pullRequests?.count?.takeIf { it > 0 }
        val shells = (if (known != null) (known.counted + known.alsoRuns).filter { it.kind == nebrio.model.sessions.AwaitedKind.Command }.sumOf { it.count } else if (s.over) 0 else s.behindCount).takeIf { it > 0 }
        // What only the details say otherwise: what ended badly, what isn't sent, what was denied unseen.
        val also = buildList {
            if (s.state is SessionState.Resting) { WordsAwaited.failed(s.awaited)?.let(::add); marks.filter { it != nowLine?.text && it != WordsHome.caution(s.caution) }.forEach(::add) }
            if (s.queue.isNotEmpty()) add(WordsHome.waitingMessages(s.queue.size))
            if (s.refusedCalls > 0) add(WordsHome.refusedCalls(s.refusedCalls))
        }
        val state = SessionStates.of(s, live, v.name, asks = need != null)
        // The branch only where it isn't the main one (not known: not said), and an unusual starter.
        val branch = s.repo?.takeIf { it.isMain == false }?.let(nebrio.changes.WordsChanges::branch)
        val startedBy = if (s.startedBy == nebrio.model.sealed.StartedBy.Computer || s.startedBy is nebrio.model.sealed.StartedBy.Schedule) StartedBys.words(s, v.picture.schedules) else null
        // With the one list: what it runs on, where there is more than one. Without: its account, where there is more than one.
        val runsOn = nebrio.manage.Entries.name(s, v.picture, always = false)?.let(nebrio.manage.WordsRunsOn::on)
        val account = if (nebrio.manage.Entries.of(v.picture, s.agent) != null) null else nebrio.talk.SessionAccounts.name(s, v.picture)
        val extras = buildList {
            need?.whose?.let { add(it) }; more?.let { add(it) }
            if (unread) add(WordsHome.unread)
            WordsHome.modelSpoken(model, effort)?.let { add(it) }
            freedom?.let { add(it) }
            add(WordsHome.agoSpoken(ago))
            duration?.let { add(it) }
            pulls?.takeIf { group != Group.PullRequestsWaiting }?.let { add(WordsHome.pullsSpoken(it)) }; shells?.takeIf { beside == null && waits == null && stillRuns == null }?.let { add(WordsHome.shellsSpoken(it)) }
            branch?.let { add(nebrio.changes.WordsChanges.onBranch(it)) }; startedBy?.let { add(it) }; account?.let { add(nebrio.talk.WordsSessionAccounts.with(it)) }; runsOn?.let { add(it) }
            // A mark that is what "now" says already (cut off when the computer
            // restarted, a failure with no more to say, a state only a newer server knows) is heard once; [marks] stay as they were.
            addAll(marks.filter { it != nowLine?.text }); addAll(notes.map { if (it == beside) besideSpoken ?: it else it }); stop?.let { add(it) }
            if (!live) add(WordsHome.outOfReach(v.name, desktop = app.platform.device.desktop))
            if (title.cut || nowLine?.cut == true) add(WordsHome.cutMark)
            if (title.covered || nowLine?.covered == true) add(WordsHome.coveredMark)
        }
        return HomeCard(v.record.key, s.id, group, title, s.projectName, s.shortId, computer, agent, marks, nowLine, duration, notes, stop, unread,
            !live, if (!live) WordsHome.outOfReach(v.name, desktop = app.platform.device.desktop) else null, ask,
            if (live) resolveSwipe(ar.swipeLeft, group, true, unread, s.control == nebrio.model.sessions.Control.Watches) else SwipeAction.Nothing,
            if (live) resolveSwipe(ar.swipeRight, group, false, unread, s.control == nebrio.model.sessions.Control.Watches) else SwipeAction.Nothing,
            WordsHome.cardSpoken(title.text, s.projectName, computer, if (s.over || need != null) state.words.replaceFirstChar(Char::lowercase) else WordsHome.state(s.state), if (need != null) nowLine?.text else waits?.spoken ?: nowLine?.text, extras),
            model, effort, lastActive, freedom, freedomMark, state, if (s.refusedCalls > 0) WordsHome.refusedCalls(s.refusedCalls) else null, branch = branch, startedBy = startedBy, account = account, nowMore = waits?.more?.takeIf { need == null }, runsOn = runsOn, pulls = pulls?.let(WordsHome::pullsShort), shells = shells?.let(WordsHome::shellsShort), also = also, whose = need?.whose, moreAsks = more)
    }

    /** Millis until the short "how long ago" next reads differently: the next whole minute, hour or day. */
    private fun nextAgoChange(ago: Long): Long {
        val step = when {
            ago < 3_600_000L -> 60_000L
            ago < 86_400_000L -> 3_600_000L
            else -> 86_400_000L
        }
        return step - (ago % step)
    }

    private fun shown(t: nebrio.model.common.ShortText) = Shown(t.text, t.cut, t.covered)
    /** The last words of a session, with a diagram among them only named: a card has no room for one (DESIGN §10.28). */
    private fun said(t: nebrio.model.common.ShortText) = shown(nebrio.diagram.WordsDiagram.named(t))

    /**
     * Natural swipes: nothing at all for a session at work, so a slip can't stop it; take off or mark read at rest;
     * open or mark read when it needs the person. A swipe the person chose is done as chosen.
     */
    private fun resolveSwipe(a: SwipeAction, g: Group, left: Boolean, unread: Boolean, watched: Boolean = false): SwipeAction = when (a) {
        // Starting afresh only where the menu offers it: never at work, never a session only watched.
        SwipeAction.Restart -> if (g == Group.Working || watched) SwipeAction.Nothing else SwipeAction.Restart
        SwipeAction.Natural -> when (g) {
            Group.Working -> SwipeAction.Nothing
            Group.Resting -> if (left) SwipeAction.TakeOff else if (unread) SwipeAction.MarkRead else SwipeAction.Nothing
            Group.Waiting, Group.PullRequestsWaiting -> if (left) SwipeAction.Open else if (unread) SwipeAction.MarkRead else SwipeAction.Nothing
        }
        else -> a
    }

    /**
     * A tool ask can be allowed or refused on the card; a cut or covered one looks so and the whole is one tap away.
     * The desktop allows from a card only beside the whole, uncleaned action. Questions, plans and asks
     * only a newer server knows only open. An offline server offers nothing (CS-62).
     */
    private fun askButtons(i: Inputs, l: Local, v: ServerView, ask: Ask): AskButtons {
        val short = Shown(nebrio.diagram.WordsDiagram.short(ask).text, ask.short.cut, ask.short.covered)
        val press = l.presses[ask.id]
        val way = i.onTheWay[ask.id]
        val pressing = way == AnswerState.OnItsWay || press == PressState.OnItsWay
        val state = when {
            pressing -> WordsHome.onItsWay
            press is PressState.Ended -> press.words
            way == AnswerState.DidntGetThrough -> WordsHome.didntGetThrough
            else -> null
        }
        if (!v.live) return AskButtons(ask.id, short, null, null, WordsHome.open, state, false, kind = AskButtons.kind(ask))
        val ended = press is PressState.Ended && !press.buttonsBack
        val (allow, refuse) = Asks.cardButtons(ask, app.platform.device.desktop)
        return AskButtons(ask.id, short, if (pressing || ended) null else allow, if (pressing || ended) null else refuse, WordsHome.open, state, pressing,
            Asks.allowWhy(ask, app.platform.device.desktop), AskButtons.kind(ask))
    }

    // ---- the ended ones, and what was said in them

    private fun searchable(v: ServerView) = v.picture?.facts?.features?.contains(Feature.Search) == true

    /** What the computers are asked for: the words of the field, but not the whole ones that name a project, a computer or an agent. */
    private fun asked(i: Inputs, l: Local) = (i.state.arrangement?.narrow?.words.orEmpty() + l.typed.trim()).filter { it.isNotBlank() }.joinToString(" ")

    private fun date(at: LocalAt) = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()

    /** Today, yesterday, the days since Monday, then the month: what people remember of something past. */
    private fun partTitle(at: LocalAt, now: LocalAt): String {
        val a = date(at); val n = date(now)
        return when {
            a >= n -> WordsHome.today
            a == n.minusDays(1) -> WordsHome.yesterday
            a >= n.with(java.time.temporal.TemporalAdjusters.previousOrSame(java.time.DayOfWeek.MONDAY)) -> WordsHome.thisWeek
            else -> WordsHome.month(at, now, zone)
        }
    }

    private fun dayTitle(at: LocalAt, now: LocalAt): String = when (date(at)) { date(now) -> WordsHome.today; date(now).minusDays(1) -> WordsHome.yesterday; else -> WordsHome.day(at, zone) }

    private fun said(i: Inputs, l: Local, onScreen: List<ServerView>, showComputer: Boolean, there: Finder.There): SaidPart? {
        val q = asked(i, l)
        if (q.isEmpty()) return null
        if (q.length < nebrio.model.common.Limits.SEARCH_FROM) return SaidPart(WordsHome.saidTitle, emptyList(), null, listOf(WordsHome.searchTooShort), null)
        val s = l.search?.takeIf { it.query == q }
        val whole = i.state.arrangement!!.narrow.copy(words = emptyList())
        val found = s?.answers.orEmpty().filterKeys { k -> onScreen.any { it.record.key == k } }.flatMap { (k, r) ->
            val v = i.view(k) ?: return@flatMap emptyList()
            val offset = v.picture?.clock?.millis ?: 0
            val agents = l.history[k]?.days.orEmpty().flatMap { it.items }.associate { it.sessionId to it.agent }
            // A hit doesn't say whose it is; where nobody knows, it isn't left out in silence.
            r?.hits.orEmpty().filter { h -> Finder.matches(Names(h.name.text, h.project, k, v.name, v.picture?.sessions?.get(h.sessionId)?.agent ?: agents[h.sessionId] ?: whole.agents.firstOrNull()), whole, "", there) }.map { h ->
                Found(k, h.sessionId, shown(h.name), h.project, if (showComputer) v.name else null, h.extract, h.marks,
                    if (h.byPerson) WordsHome.byPerson else (v.picture?.sessions?.get(h.sessionId)?.agent?.let { WordsHome.byAgent(it) } ?: WordsHome.agentSaid),
                    dayTitle(localOf(h.at, offset), i.now), above(i, l, v, h.sessionId)) to h.at }
        }.sortedByDescending { it.second }.map { it.first }
        val searching = onScreen.any { v -> v.live && searchable(v) && s?.answers?.containsKey(v.record.key) != true }
        val failed = onScreen.filter { v -> s?.answers?.let { v.record.key in it && it[v.record.key] == null } == true }.map { it.name }
        val notes = buildList {
            if (s?.answers.orEmpty().any { it.value?.incomplete == true }) add(WordsHome.mayHaveMissed)
            if (failed.isNotEmpty()) add(WordsHome.searchFailed(failed))
            val namesOnly = onScreen.filter { !it.live || !searchable(it) }.map { it.name }
            if (namesOnly.isNotEmpty()) add(if (onScreen.size == 1) WordsHome.searchedPhoneOnly(app.platform.device.desktop) else WordsHome.searchedPhoneOnlyFor(namesOnly, desktop = app.platform.device.desktop))
        }
        return SaidPart(WordsHome.saidTitle, found, if (searching) WordsHome.searching else null, notes, if (!searching && found.isEmpty() && failed.isEmpty()) WordsHome.noResults else null)
    }

    private fun ended(i: Inputs, l: Local, onScreen: List<ServerView>, showComputer: Boolean, there: Finder.There): EndedSide {
        val n = i.state.arrangement!!.narrow
        val narrows = Finder.narrows(n, l.typed)
        val offline = onScreen.filter { !it.live }.map { it.name }
        val trees = onScreen.associate { v -> v.record.key to endedTrees(i, l, v, showComputer, n, there) }
        // How many the computer left out of a day: said under the part that day lies in, and nowhere once the field narrows, since nobody can say how many of them match.
        val left = if (narrows) emptyMap() else onScreen.flatMap { v ->
            val offset = v.picture?.clock?.millis ?: 0
            l.history[v.record.key]?.days.orEmpty().filter { (it.more ?: 0) > 0 && it.items.isNotEmpty() }.map { d -> localOf(d.items.maxOf { it.endedAt }, offset).let { at -> partTitle(at, i.now) to (at to d.more!!) } }
        }.groupBy({ it.first }, { it.second })
        val byTime = trees.values.flatten().sortedByDescending { it.at }.groupBy { partTitle(it.at, i.now) }
        // A part of which all that came stands under others has its number all the same.
        val parts = (byTime.mapValues { (_, l) -> l.first().at } + left.filterKeys { it !in byTime }.mapValues { (_, l) -> l.maxOf { it.first } }).entries.sortedByDescending { it.value }.map { (title, _) ->
            EndedPart(title, byTime[title].orEmpty().flatMap { it.items }, left[title]?.sumOf { it.second }?.takeIf { it > 0 }?.let(WordsHome::moreThen))
        }
        val loading = onScreen.any { l.history[it.record.key]?.loading == true }
        val more = onScreen.any { v -> v.live && l.history[v.record.key]?.let { !it.reachedStart && !it.loading } == true }
        val failed = onScreen.filter { it.live && l.history[it.record.key]?.failed == true }.map { it.name }
        val byServer = nebrio.connection.OverServers.of(onScreen, asking = { l.history[it.record.key]?.loading == true }) { v -> trees.getValue(v.record.key).sortedByDescending { it.at }.flatMap { it.items } }
        return EndedSide(parts, if (loading) WordsHome.endedLoading else null, if (failed.isNotEmpty()) WordsHome.endedAgain else if (more) WordsHome.loadMore else null,
            listOfNotNull(offline.takeIf { it.isNotEmpty() }?.let(WordsHome::endedOffline), failed.takeIf { it.isNotEmpty() }?.let(WordsHome::endedNotFetched)),
            if (parts.isNotEmpty() || loading || failed.isNotEmpty()) null else if (narrows) WordsHome.nothingMatches else WordsHome.noEnded,
            said(i, l, onScreen, showComputer, there), byServer, nebrio.connection.OverServers.says(byServer, onScreen, i.now))
    }

    private class EndedTree(val at: LocalAt, val items: List<EndedItem>)

    /**
     * The ended ones of one server, each under the one that started it. That one stands there dimmed when it doesn't match, or hasn't ended. A tree
     * stands where the latest of it that was looked for ended.
     */
    private fun endedTrees(i: Inputs, l: Local, v: ServerView, showComputer: Boolean, n: nebrio.model.device.Narrowing, there: Finder.There): List<EndedTree> {
        val k = v.record.key; val offset = v.picture?.clock?.millis ?: 0
        val sessions = v.picture?.sessions.orEmpty(); val tree = HangingTree(v, i.ended(k))
        val past = LinkedHashMap<SessionId, HistoryItem>()
        // One that is over has left the list before the computer calls it history.
        for (s in sessions.values) if (tree.left(s.id)) past[s.id] = asPast(s)
        for (h in l.history[k]?.days.orEmpty().flatMap { it.items }) past.putIfAbsent(h.sessionId, h)
        fun starter(id: SessionId): SessionId? = (past[id]?.starter?.sessionId ?: sessions[id]?.let(StartedBys::session) ?: tree.past(id)?.starter?.sessionId)?.takeIf { it != id }
        val named = past.values.mapNotNull { it.starter }.associate { it.sessionId to it.name }
        fun name(id: SessionId) = past[id]?.name ?: tree.name(id) ?: named[id]
        val found = past.values.filter { h -> Finder.matches(Names(h.name.text, h.projectName, k, v.name, h.agent), n, l.typed, there) }.map { it.sessionId }.toSet()
        /** From [id] up to the first one nobody knows; a circle is walked once. */
        fun above(id: SessionId): List<SessionId> { val seen = linkedSetOf(id); var at = starter(id); while (at != null && name(at) != null && seen.add(at)) at = starter(at); return seen.toList() }
        val under = LinkedHashMap<SessionId?, LinkedHashSet<SessionId>>()
        for (id in found) above(id).let { path -> if (path.last().let { r -> starter(r) in path }) under.getOrPut(null) { linkedSetOf() } += id
            else path.forEachIndexed { x, s -> under.getOrPut(path.getOrNull(x + 1)) { linkedSetOf() } += s } }
        fun latest(id: SessionId): LocalAt = maxOf(if (id in found) localOf(past.getValue(id).endedAt, offset) else Long.MIN_VALUE, under[id].orEmpty().maxOfOrNull(::latest) ?: Long.MIN_VALUE)
        fun items(id: SessionId, depth: Int, above: SessionId?): List<EndedItem> {
            val h = past[id]; val s = sessions[id]; val title = shown(name(id)!!)
            val item = EndedItem(k, id, title, h?.projectName ?: s?.projectName ?: tree.past(id)?.projectName.orEmpty(), if (showComputer) v.name else null,
                if (h != null) WordsHome.endedItem(h.outcome, h.folderAway) else SessionStates.of(s, v.live, v.name, ended = s == null).words, h?.lastWords?.let { said(it) },
                depth, id !in found, when { h == null && s != null -> null; h?.outcome == "failed" -> SessionStateLine.Kind.Failed; h?.outcome == "stopped" -> SessionStateLine.Kind.Stopped; else -> SessionStateLine.Kind.Ended },
                h?.let { WordsHome.endedSays(it.outcome, it.folderAway) }, above?.let { name(it)!!.text })
            return listOf(item) + under[id].orEmpty().sortedByDescending(::latest).flatMap { items(it, depth + 1, id) }
        }
        return under[null].orEmpty().map { EndedTree(latest(it), items(it, 0, null)) }
    }

    /** One that is over, as the computer will have it among the ended ones. */
    private fun asPast(s: SessionSummary) = HistoryItem(s.id, s.agent, s.name, s.projectFolder, s.projectName, s.stirredAt, s.lastWords,
        when ((s.state as? SessionState.Resting)?.outcome) { SessionState.Resting.Outcome.Failed -> "failed"; SessionState.Resting.Outcome.ComputerWentDown -> "computer_went_down"; SessionState.Resting.Outcome.Stopped -> "stopped"; else -> "done" }, false)

    /** Whom a session stands under, by name, the outermost first, as far as the list and the ended ones read know. */
    private fun above(i: Inputs, l: Local, v: ServerView, id: SessionId): List<String> {
        val t = HangingTree(v, i.ended(v.record.key))
        if (t.summary(id) != null) return t.above(id).map { it.second.text }
        val h = l.history[v.record.key]?.days.orEmpty().firstNotNullOfOrNull { d -> d.items.firstOrNull { it.sessionId == id } }?.starter ?: return emptyList()
        return (if (h.sessionId == id) emptyList() else t.above(h.sessionId).map { it.second.text }) + h.name.text
    }

    /** Fetches what the picture shows as coming: ended pages for the side, searches after the pause. */
    private fun follow(i: Inputs, l: Local) {
        if (i.state.arrangement?.side != HomeArrangement.Side.Ended) return
        // One that ended since, or was taken up again, changes the newest days: they are read again as long as the page is looked at.
        i.onScreen.filter { v -> v.live && l.history[v.record.key].let { it == null || behind(v, it) && !it.loading && !it.again && !it.failed } }.forEach { loadHistory(it) }
        val q = asked(i, l)
        if (q.length < nebrio.model.common.Limits.SEARCH_FROM) return
        val s = l.search?.takeIf { it.query == q } ?: Search(q, clock.now(), emptyMap(), emptyMap()).also { new -> local.update { it.copy(search = new) } }
        val due = s.typedAt + nebrio.model.common.Limits.SEARCH_PAUSE_MS
        if (i.now < due) { app.ticker.at(due); return }
        for (v in i.onScreen) {
            val k = v.record.key
            if (!v.live || !searchable(v) || s.sent[k] == q) continue
            local.update { it.copy(search = it.search?.takeIf { ss -> ss.query == q }?.let { ss -> ss.copy(sent = ss.sent + (k to q)) } ?: it.search) }
            app.scope.launch {
                val o = app.connections.request(k, SearchHistory(RequestIds.next(), q))
                local.update { lo ->
                    val ss = lo.search ?: return@update lo
                    if (ss.query != q) return@update lo
                    lo.copy(search = ss.copy(answers = ss.answers + (k to (o as? Outcome.Succeeded)?.value)))
                }
            }
        }
    }

    private fun behind(v: ServerView, h: History) = h.listed != v.picture?.sessions?.keys.orEmpty()

    /** The newest days, or ([before]) those before that one. The newest take the place of what is known of the same days. */
    private fun loadHistory(v: ServerView, before: String? = null) {
        val k = v.record.key; val listed = v.picture?.sessions?.keys.orEmpty()
        local.update { l ->
            val h = l.history[k] ?: History(emptyList(), false, false, false)
            val again = before == null && h.days.isNotEmpty()
            l.copy(history = l.history + (k to h.copy(loading = !again, failed = false, again = again)))
        }
        app.scope.launch {
            val o = app.connections.request(k, HistoryPage(RequestIds.next(), HISTORY_DAYS, before))
            local.update { l ->
                val h = l.history[k] ?: History(emptyList(), false, false, false)
                val got = (o as? Outcome.Succeeded)?.value
                l.copy(history = l.history + (k to when {
                    got == null -> h.copy(loading = false, failed = true, again = false)
                    before != null -> h.copy(days = h.days + got.days, reachedStart = got.reachedStart, loading = false, failed = false, again = false)
                    else -> {
                        val oldest = got.days.lastOrNull()?.day
                        val older = if (got.reachedStart || oldest == null) emptyList() else h.days.filter { it.day < oldest }
                        History(got.days + older, if (older.isEmpty()) got.reachedStart else h.reachedStart, false, false, listed)
                    }
                }))
            }
        }
    }

    // =================================================================================================================
    // What the person can do

    /** From the sessions to the ended ones or the settings, and back. */
    fun side(s: HomeArrangement.Side) {
        if (app.store.value.arrangement?.side == s) return
        if (s == HomeArrangement.Side.Ended) local.update { l -> l.copy(history = l.history.mapValues { it.value.copy(listed = null, failed = false) }) }
        arrange { it.copy(side = s) }
    }

    /** Open a session: on its own server, for as long as the visit lasts (C-25). */
    fun open(server: ServerKey, sessionId: SessionId) = app.nav.open(LastScreen.Screen.Session(server, sessionId))

    /** Opens the session with everything listed that is asked in it and under it. */
    fun openAsks(server: ServerKey, sessionId: SessionId) { app.opener?.open(server, sessionId, nebrio.talk.SessionOn.Asks) ?: open(server, sessionId) }

    /** The session was shown (opened, or its chat shown to the end up to [upTo]): its reply counts as seen on this phone. */
    internal fun seen(server: ServerKey, sessionId: SessionId, upTo: nebrio.model.common.At? = null) {
        val at = upTo ?: app.connections.server(server)?.view?.value?.picture?.sessions?.get(sessionId)?.lastReadableAt ?: return
        app.store.update { s ->
            val m = s.seen[server] ?: return@update s
            s.copy(seen = s.seen + (server to m.copy(seenUpTo = m.seenUpTo + (sessionId to maxOf(at, m.seenUpTo[sessionId] ?: 0)))))
        }
    }

    /** Clear the unread mark without opening. */
    fun markRead(server: ServerKey, sessionId: SessionId) = seen(server, sessionId)

    /** Allow or refuse the card's ask (only what the card offered: never a lasting permission). */
    fun answer(server: ServerKey, askId: AskId, allow: Boolean) {
        val v = app.connections.server(server)?.view?.value ?: return
        if (!v.live) { app.notes.say(WordsHome.notConnectedNow(v.name)); return }
        val s = v.picture?.sessions?.values?.firstOrNull { it.asks.any { a -> a.id == askId } } ?: run { app.notes.say(WordsHome.askGone); return }
        val ask = s.asks.first { it.id == askId }
        val (allowL, refuseL) = Asks.cardButtons(ask, app.platform.device.desktop)
        if ((allow && allowL == null) || (!allow && refuseL == null)) return
        val reply = if (allow) AskReply.AllowOnce else AskReply.Refuse(null)
        local.update { it.copy(presses = it.presses + (askId to PressState.OnItsWay)) }
        app.scope.launch {
            val end = app.replies.answer(server, ask, reply, if (app.platform.device.desktop) AnsweredVia.Desktop else AnsweredVia.App)
            local.update { it.copy(presses = it.presses + (askId to Asks.ended(end))) }
        }
    }

    fun swipe(server: ServerKey, sessionId: SessionId, left: Boolean) {
        val card = flow.value.let { p -> p.groups.flatMap { it.cards } + p.elsewhere }.firstOrNull { it.server == server && it.sessionId == sessionId } ?: return
        if (card.faded) return
        when (if (left) card.swipeLeft else card.swipeRight) {
            SwipeAction.Natural, SwipeAction.Nothing -> Unit
            SwipeAction.Open -> open(server, sessionId)
            SwipeAction.MarkRead -> markRead(server, sessionId)
            SwipeAction.TakeOff -> takeOff(server, sessionId)
            SwipeAction.Stop -> stopTurn(server, sessionId)
            SwipeAction.Rename -> local.update { it.copy(renaming = Renaming(server, sessionId, card.title.text, WordsHome.renameHint, WordsHome.save, true)) }
            // A thumb's slip mustn't start a session afresh: asked first, in the app's words; the server may ask too.
            SwipeAction.Restart -> {
                val ask = Confirming(WordsHome.restartAsk(card.title.text), null, null, WordsHome.confirm, WordsHome.dontConfirm)
                if (!askedAccount(server, sessionId)) local.update { it.copy(confirming = Triple(ask, "") { _ -> restart(server, sessionId, null) }) }
            }
        }
    }

    private fun stopTurn(k: ServerKey, id: SessionId) = request(k, { c -> StopTurn(RequestIds.next(), id, c) }) { app.notes.say(WordsHome.stoppedIt) }
    /** What each swipe does, chosen by the person (kept on the phone). */
    fun swipes(left: SwipeAction, right: SwipeAction) = arrange { it.copy(swipeLeft = left, swipeRight = right) }

    /** The less common things, each offered only where it can apply, or saying why. */
    fun longPress(server: ServerKey, sessionId: SessionId) {
        val v = app.connections.server(server)?.view?.value ?: return
        val s = v.picture?.sessions?.get(sessionId) ?: return
        local.update { it.copy(menu = CardMenu(server, sessionId, s.name.text, Asks.menu(v, s), run {
            val at = nebrio.model.device.SessionAt(server, sessionId); val prefs = app.store.state.value.hanging
            if (at !in prefs.against && tree(app.inputs.value, it, v).rows(s.id).isEmpty()) null else prefs.shownFor(at).let { on -> HangingSwitch(if (on) WordsHanging.hideHere else WordsHanging.showHere, null, on) }
        })) }
    }

    // ---- what hangs under a session

    /** The setting for all lists. A session that goes against it keeps going against what it is set to now. */
    fun hanging(shown: Boolean) = app.store.update { s -> if (s.hanging.shown == shown) s else s.copy(hanging = s.hanging.copy(shown = shown)) }
    /** For this session of this server alone, and stronger than the setting. */
    fun hangingFor(server: ServerKey, sessionId: SessionId, shown: Boolean) {
        val at = nebrio.model.device.SessionAt(server, sessionId)
        app.store.update { s -> s.copy(hanging = s.hanging.copy(against = if (s.hanging.shown == shown) s.hanging.against - at else s.hanging.against + at, folded = if (shown) s.hanging.folded - at else s.hanging.folded)) }
        local.update { it.copy(menu = null) }
    }
    /** The small mark pressed. Folded stays folded over a restart of the app. */
    fun foldHanging(server: ServerKey, sessionId: SessionId, folded: Boolean) {
        val at = nebrio.model.device.SessionAt(server, sessionId)
        app.store.update { s -> s.copy(hanging = s.hanging.copy(folded = if (folded) s.hanging.folded + at else s.hanging.folded - at)) }
    }
    /** A line pressed: the helper's page at its newest, the session, or nothing for one that only waits. */
    fun open(row: HangingRow) = when (val o = row.line.opens) {
        is nebrio.model.sessions.HangingLine.Opens.SessionPage -> open(row.server, o.session)
        is nebrio.model.sessions.HangingLine.Opens.HelperPage -> { open(row.server, o.session); app.helperPage(row.server, o.session, o.helper) }
        is nebrio.model.sessions.HangingLine.Opens.LineEntry -> Unit
    }
    /** Takes a waiting start out of the line of [server], and of no other. Nothing is lost that ran: no question. */
    fun removeWaiting(server: ServerKey, waitId: String) {
        val key = server to waitId
        var mine = false
        local.update { l -> if (l.line[key]?.busy == true) { mine = false; l } else { mine = true; l.copy(line = l.line + (key to nebrio.manage.Press.OnItsWay)) } }
        if (!mine) return
        app.scope.launch {
            val a = with(nebrio.manage.ConnectionsLink(app.connections)) { act(server, untilKnown = true) { id, y -> nebrio.model.wire.RemoveFromSealedLine(id, waitId, y) } }
            val name = app.connections.server(server)?.view?.value?.name ?: nebrio.manage.WordsCommon.theServer
            local.update { it.copy(line = it.line + (key to a.press(name, nebrio.isolated.WordsIsolated.takenOut))) }
        }
    }

    // ---- which account a session started afresh goes on with

    private fun restart(k: ServerKey, id: SessionId, account: String?) = request(k, { c, t -> RestartInPlace(RequestIds.next(), id, c, account, t) },
        { q -> Confirming(q.words, null, if (app.connections.view(k)?.value?.picture?.sessions?.get(id)?.sealed != null) nebrio.isolated.WordsIsolated.trustOnlyIsolated else null, nebrio.talk.Words.trustYes(), nebrio.talk.Words.trustNo(), q.folder) }) { r ->
        app.notes.say(if ((r as? nebrio.model.common.Done)?.handedOver == true) nebrio.isolated.WordsIsolated.handedOver else WordsHome.done) }
    private fun accountQuestion(i: Inputs, a: Afresh): nebrio.talk.AccountQuestion? {
        val v = i.view(a.server)?.takeIf { it.live } ?: return null; val s = v.picture?.sessions?.get(a.session) ?: return null
        return nebrio.talk.SessionAccounts.question(s, v.picture, WordsHome.restartAsk(s.name.text), a.chosen)
    }
    private fun askedAccount(k: ServerKey, id: SessionId): Boolean {
        val a = Afresh(k, id, null)
        if (accountQuestion(app.inputs.value, a) == null) return false
        local.update { it.copy(afresh = a) }
        return true
    }
    fun chooseAccount(accountId: String) = local.update { l -> l.copy(afresh = l.afresh?.let { a -> if (accountQuestion(app.inputs.value, a)?.choices?.any { it.accountId == accountId && it.offer.can } == true) a.copy(chosen = accountId) else a }) }
    /** Yes to [drawn], the question as it was on the screen: one that reads differently by now sends nothing (TS-32). */
    fun accountYes(drawn: nebrio.talk.AccountQuestion) {
        val a = local.value.afresh ?: return; val now = accountQuestion(app.inputs.value, a)
        if (now == drawn && !now.go.can) return
        local.update { it.copy(afresh = null) }
        if (now == drawn) restart(a.server, a.session, nebrio.talk.SessionAccounts.toSend(drawn)) else app.notes.say(nebrio.talk.WordsSessionAccounts.changed)
    }
    fun accountNo() = local.update { it.copy(afresh = null) }

    fun closeMenu() = local.update { it.copy(menu = null, renaming = null) }

    fun choose(item: MenuItem) {
        val m = local.value.menu ?: return
        if (!item.available) return
        local.update { it.copy(menu = null) }
        val (k, id) = m.server to m.sessionId
        when (item.does) {
            MenuItem.Does.MarkRead -> markRead(k, id)
            MenuItem.Does.Files -> item.folder?.let { app.nav.open(LastScreen.Screen.Folder(k, it)) }
            // A page over the one that is there: whoever draws opens it (HomeWays.changes).
            MenuItem.Does.Changes -> {}
            MenuItem.Does.Rename -> local.update { it.copy(renaming = Renaming(k, id, m.title, WordsHome.renameHint, WordsHome.save, true)) }
            MenuItem.Does.TakeOff -> takeOff(k, id)
            MenuItem.Does.StopTurn -> stopTurn(k, id)
            MenuItem.Does.End -> request(k, { c -> EndJob(RequestIds.next(), id, c) }) { app.notes.say(WordsHome.done) }
            MenuItem.Does.Restart -> if (!askedAccount(k, id)) restart(k, id, null)
            // Shown on the session's own screens: opened there, on that part.
            MenuItem.Does.ToolServers, MenuItem.Does.HowFreely, MenuItem.Does.Model, MenuItem.Does.Effort, MenuItem.Does.Rules ->
                Asks.opens(item.does)?.let { openOn(k, id, it) }
        }
    }

    /**
     * Opens a session on its model, effort, how freely it acts, rules or tool servers: the one way
     * from Home, through [nebrio.talk.SessionOpener].
     */
    fun openOn(server: ServerKey, sessionId: SessionId, on: nebrio.talk.SessionOn) {
        val o = app.opener
        if (o != null) { o.open(server, sessionId, on); return }
        open(server, sessionId)
        when (on) {
            nebrio.talk.SessionOn.Model -> app.sheets?.open(server, sessionId, nebrio.talk.SessionSheet.Model)
            nebrio.talk.SessionOn.Effort -> app.sheets?.open(server, sessionId, nebrio.talk.SessionSheet.Effort)
            nebrio.talk.SessionOn.Freedom -> app.sheets?.open(server, sessionId, nebrio.talk.SessionSheet.Freedom)
            nebrio.talk.SessionOn.Rules -> app.pages?.show(server, sessionId, nebrio.talk.SessionPage.Rules)
            nebrio.talk.SessionOn.ToolServers -> app.pages?.show(server, sessionId, nebrio.talk.SessionPage.ToolServers)
            nebrio.talk.SessionOn.Refused -> app.pages?.show(server, sessionId, nebrio.talk.SessionPage.Refused)
            nebrio.talk.SessionOn.Background -> app.pages?.show(server, sessionId, nebrio.talk.SessionPage.Background)
            nebrio.talk.SessionOn.Asks -> app.sheets?.open(server, sessionId, nebrio.talk.SessionSheet.Asks)
        }
    }

    /** A card's note of calls refused while nobody looked, pressed: the session opens on those calls. */
    fun openRefused(server: ServerKey, sessionId: SessionId) {
        open(server, sessionId)
        app.pages?.show(server, sessionId, nebrio.talk.SessionPage.Refused)
    }

    fun renameText(text: String) = local.update { l -> l.copy(renaming = l.renaming?.copy(text = text, canSave = text.isNotBlank() && text.length <= nebrio.model.common.Limits.SESSION_NAME)) }

    fun saveName() {
        val r = local.value.renaming ?: return
        if (!r.canSave) return
        local.update { it.copy(renaming = null) }
        request(r.server, { c -> RenameSession(RequestIds.next(), r.sessionId, r.text.trim(), c) }) { res ->
            app.notes.say(if ((res as? RenameSession.Result)?.taken == RenameSession.Taken.Later) WordsHome.renamedLater else WordsHome.done)
        }
    }

    private fun takeOff(k: ServerKey, id: SessionId) = request(k, { c -> TakeOff(RequestIds.next(), id, c) }) { res ->
        if ((res as? TakeOff.Result)?.stillRunsInTerminal == true) app.notes.say(WordsHome.stillRunsInTerminal(
            app.connections.server(k)?.view?.value?.picture?.sessions?.get(id)?.name?.text ?: "It"))
        else staysFor(k, id)?.let { app.notes.say(it) }
    }

    /** What one just taken off is still there for; null: nothing works under it, and it goes. */
    private fun staysFor(k: ServerKey, id: SessionId): String? {
        val i = app.inputs.value; val v = i.view(k) ?: return null
        val t = HangingTree(v, i.ended(k))
        return if (t.members(id).size > 1) WordsHome.staysFor(t.name(id)?.text ?: "It") else null
    }

    /** Sends a change bound to [server] (CS-61); a demand for a yes is shown in full and sent again only on yes. */
    internal fun request(server: ServerKey, make: (List<String>) -> Request<*>, done: (Any?) -> Unit) = request(server, { c, _ -> make(c) }, null, done)

    /** [trusting]: how the agent's question about the folder is asked, where the request can carry the answer (PROTOCOL §6.3). */
    private fun request(server: ServerKey, make: (List<String>, StartSession.Trust?) -> Request<*>, trusting: ((nebrio.model.common.TrustQuestion) -> Confirming)?, done: (Any?) -> Unit) {
        val v = app.connections.server(server)?.view?.value ?: run { app.notes.say(WordsHome.serverGone(app.platform.device.desktop)); return }
        if (!v.live) { app.notes.say(WordsHome.notConnectedNow(v.name)); return }
        app.scope.launch { send(server, make, emptyList(), null, trusting, done) }
    }

    private suspend fun send(server: ServerKey, make: (List<String>, StartSession.Trust?) -> Request<*>, confirmed: List<String>, trust: StartSession.Trust?, trusting: ((nebrio.model.common.TrustQuestion) -> Confirming)?, done: (Any?) -> Unit) {
        @Suppress("UNCHECKED_CAST")
        when (val o = app.connections.request(server, make(confirmed, trust) as Request<Any?>)) {
            null -> app.notes.say(WordsHome.serverGone(app.platform.device.desktop))
            is Outcome.Succeeded -> done(o.value)
            is Outcome.NotKnown -> app.notes.say(WordsHome.notKnownWhether)
            is Outcome.Refused -> {
                val c: Confirmation? = o.refusal.confirmation
                if (o.refusal.cause == Refusal.Cause.NeedsConfirmation && c != null) {
                    val ask = Confirming(c.says, c.command, c.warning, WordsHome.confirm, WordsHome.dontConfirm)
                    local.update { it.copy(confirming = Triple(ask, c.id) { ids -> send(server, make, confirmed + ids, trust, trusting, done) }) }
                } else if (o.refusal.cause == Refusal.Cause.NeedsTrust && o.refusal.trust != null && trusting != null) {
                    val q = o.refusal.trust
                    local.update { it.copy(confirming = Triple(trusting(q), "") { _ -> send(server, make, confirmed, StartSession.Trust(q.id, q.digest), trusting, done) },
                        // What was begun waits with this question on the list: a no ends it.
                        refusing = q.sessionId?.let { id -> suspend { app.connections.request(server, EndJob(RequestIds.next(), id)); Unit } }) }
                } else app.notes.say(Asks.refusalWords(o.refusal))
            }
        }
    }

    /** The answer to a [Confirming]. */
    fun confirm(yes: Boolean) {
        val c = local.value.confirming ?: return
        val no = local.value.refusing
        local.update { it.copy(confirming = null, refusing = null) }
        if (!yes) no?.let { app.scope.launch { it() } }
        if (yes) app.scope.launch { c.third(if (c.second.isEmpty()) emptyList() else listOf(c.second)) }
    }

    fun fold(g: Group, folded: Boolean) = arrange { it.copy(folded = if (folded) it.folded + g else it.folded - g) }
    fun order(o: HomeArrangement.Order) = arrange { it.copy(order = o) }

    // ---- finding (DESIGN §10.35). Another field is another list: it is read from its beginning.

    /** Typing in the field: the list follows at once; what was said in ended ones is asked for after a pause. */
    fun find(text: String) = local.update { it.copy(typed = text, toTop = it.toTop + 1) }.also { app.ticker.at(clock.now() + nebrio.model.common.Limits.SEARCH_PAUSE_MS) }
    /** Enter: what was typed stays in the field as a word. */
    fun keep() { val t = local.value.typed.trim(); if (t.isNotEmpty()) take(FindWord(FindWord.Kind.Words, t, t)) }
    /** A whole word was chosen: it takes the place of what was being typed for it. */
    fun take(w: FindWord) {
        // The word first: the other way round the field is empty for a moment, and the whole list flashes up.
        arrange { it.copy(narrow = Finder.with(it.narrow, w)) }
        local.update { it.copy(typed = if (w.kind == FindWord.Kind.Words) "" else Finder.rest(it.typed), toTop = it.toTop + 1) }
    }
    /** The filter's sheet: one thing of a kind, or none of it. What is being typed stays as it is. */
    fun filter(w: FindWord, on: Boolean) { local.update { it.copy(toTop = it.toTop + 1) }; arrange { it.copy(narrow = if (on) Finder.with(it.narrow, w) else Finder.without(it.narrow, w)) } }
    /** The filter as it is by itself: every project, agent and computer, with what works under each. */
    fun unfilter() { local.update { it.copy(toTop = it.toTop + 1) }; arrange { it.copy(narrow = nebrio.model.device.Narrowing(words = it.narrow.words)) }; hanging(true) }
    fun takeOut(w: FindWord) { local.update { it.copy(toTop = it.toTop + 1) }; arrange { it.copy(narrow = Finder.without(it.narrow, w)) } }
    /** The field empty, the whole list there. */
    fun widen() { local.update { it.copy(typed = "", toTop = it.toTop + 1) }; arrange { it.copy(narrow = nebrio.model.device.Narrowing()) } }
    /** Back takes away what was typed and not chosen, never a finished narrowing. false: nothing was typed. */
    internal fun untype(): Boolean { val had = local.value.typed.isNotEmpty(); if (had) local.update { it.copy(typed = "") }; return had }

    /** A finger is on the list, or has gone up: within a group nothing moves until [STILL_MILLIS] after. */
    fun touched(down: Boolean) = local.update { l ->
        val order = l.still?.takeIf { it.until == null || clock.now() < it.until }?.order
            ?: flow.value.let { p -> p.groups.flatMap { it.cards } + p.elsewhere }.map(::key).distinct().withIndex().associate { it.value to it.index }
        l.copy(still = Still(order, if (down) null else clock.now() + STILL_MILLIS))
    }.also { if (!down) app.ticker.at(clock.now() + STILL_MILLIS) }

    private fun arrange(change: (HomeArrangement) -> HomeArrangement) = app.store.update { s -> s.copy(arrangement = s.arrangement?.let(change)) }

    fun moreEnded() {
        for (v in app.inputs.value.onScreen) {
            val h = local.value.history[v.record.key] ?: continue
            if (!v.live || h.loading || h.again) continue
            if (h.failed && behind(v, h)) loadHistory(v) else if (!h.reachedStart) loadHistory(v, h.days.lastOrNull()?.day)
        }
    }

    /** The person has read a notice: it goes to the foot of the list, where [bringBack] is one press away for as long as the matter lasts. */
    fun putAway(key: String): Boolean {
        val n = flow.value.notices.firstOrNull { it.key == key } ?: return false
        if (!n.canPutAway || n.away) return false
        val now = clock.now()
        // The others that are still to be seen stay; what belongs to none of them is dropped once it is old, so that the file doesn't grow for ever.
        val there = flow.value.notices.map { it.key }
        app.store.update { s -> s.copy(dismissals = nebrio.model.device.Dismissals(s.dismissals.keys.filter { (k, at) -> now - at < HomeState.goneKeepMillis || there.any { Notices.putAway(it, mapOf(k to at)) } } + (key to now))) }
        return true
    }

    /** From the foot of the list to its place above it, and the list goes there: what was asked for is on screen. */
    fun bringBack(key: String): Boolean {
        val had = Notices.putAway(key, app.store.value.dismissals.keys)
        app.store.update { s -> s.copy(dismissals = nebrio.model.device.Dismissals(s.dismissals.keys.filterKeys { !Notices.putAway(key, mapOf(it to 0L)) })) }
        if (had) local.update { it.copy(toTop = it.toTop + 1) }
        return had
    }

    /** The person opened the notification [id] ([PhoneNotification.id]): the card about the same matter, if put away, is back on Home. */
    internal fun restore(server: ServerKey, id: String) {
        val k = server.value
        val about = id.removePrefix(id.substringBefore('|') + "|$k|")
        val card = when (id.substringBefore('|')) {
            "acct" -> "acct|$k|$about|"
            "prov" -> "provider|$k|$about|"
            "supd" -> "srvupd|$k|"
            "aupd" -> "upkeep|$about|"
            "dev" -> "device|$about"
            else -> return
        }
        app.store.update { s -> s.copy(dismissals = nebrio.model.device.Dismissals(s.dismissals.keys.filterKeys { !it.startsWith("$k|$card") })) }
    }

    /** A notice's button. */
    fun act(notice: NoticeCard, action: NoticeAction) {
        val k = notice.server
        when (action.does) {
            NoticeAction.Does.TryNow -> app.connections.connectAgain(k)
            NoticeAction.Does.TryKeychain -> app.connections.retryKeychain()
            NoticeAction.Does.ConnectionLog -> app.servers.openLog(k)
            NoticeAction.Does.PairAgain -> app.welcome.addAnother(scan = true)
            NoticeAction.Does.Forget -> app.servers.confirmForget(k)
            NoticeAction.Does.OpenServerPage -> app.nav.open(LastScreen.Screen.ServerPage(k))
            NoticeAction.Does.OpenUpdate -> app.nav.open(LastScreen.Screen.Settings)
            NoticeAction.Does.RestartJobs -> {
                // It interrupts their work: asked here first.
                val agent = Notices.whichAgent(notice) ?: return
                val ask = Confirming(notice.title + ". " + WordsHome.jobsBehindNext, null, null, WordsHome.restartJobs, WordsHome.dontConfirm)
                local.update { it.copy(confirming = Triple(ask, "") { _ ->
                    request(k, { c -> nebrio.model.wire.RestartBehindJobs(RequestIds.next(), agent, c) }) { app.notes.say(WordsHome.done) }
                }) }
            }
            NoticeAction.Does.Trouble -> action.trouble?.let { app.standing.act(k, it) }
            NoticeAction.Does.MendInSystem -> action.hold?.let { app.platform.notifications.openMend(it) }
        }
    }

    /** New session: on the server on screen if connected; in the combined view the sheet asks which (connected only). */
    fun newSession() {
        val p = flow.value
        if (!p.start.can) { p.start.why?.let { app.notes.say(it) }; return }
        val i = app.inputs.value
        val server = if (i.combined) null else i.chosen
        app.newSessions.begin(server, null, null, emptyList())
    }

    companion object {
        /** Long enough for a thumb that has just let go to find its card where it was. */
        const val STILL_MILLIS = 3_000L
        /** As offered: the one that stands still first. */
        private val ORDERS = listOf(HomeArrangement.Order.ByName, HomeArrangement.Order.LatestFirst, HomeArrangement.Order.ByProject)
        /** So many days of ended sessions are asked for at a time. */
        const val HISTORY_DAYS = 7
    }
}

/** What Home decides about asks shown away from their chat, in one place for cards, notifications and the widget. */
internal object Asks {
    /** What a session waits for the person with, in one line; null: it doesn't. */
    fun now(s: SessionSummary): Shown? {
        val st = s.state as? SessionState.Waiting ?: return null
        val ask = s.asks.firstOrNull()
        return when {
            ask != null -> asked(ask)
            st.question != null -> Shown(st.question.text, st.question.cut, st.question.covered)
            st.by == SessionState.Waiting.By.Menu -> Shown(s.menu?.let { (it as? nebrio.model.asks.TerminalMenu.Choices)?.question?.text } ?: WordsHome.menuAtTerminal, false, false)
            else -> Shown(WordsHome.waitingForYou, false, false)
        }
    }

    /** The ask [id] wherever it is open. */
    fun find(v: ServerView?, id: String): Ask? = v?.picture?.sessions?.values?.firstNotNullOfOrNull { s -> s.asks.firstOrNull { it.id.value == id } }

    /** What one ask wants, short; who asks stands beside it. */
    fun asked(ask: Ask): Shown = Shown(nebrio.diagram.WordsDiagram.short(ask).text, ask.short.cut, ask.short.covered)

    /** Since when it stands still for the person. Null where the server doesn't say. */
    fun waitsSince(s: SessionSummary): nebrio.model.common.At? = if (s.state !is SessionState.Waiting) null else s.waitsSince ?: s.asks.minOfOrNull { it.openedAt }

    /** Allow and refuse on a card: tool asks only; never beside a part (not whole); on the desktop only beside the whole, clean text. */
    fun cardButtons(ask: Ask, desktop: Boolean): Pair<String?, String?> {
        if (ask !is Ask.Tool) return null to null
        val canAllow = AnswerKind.AllowOnce in ask.answers && ask.whole &&
            (!desktop || (!ask.cleaned && !ask.short.cut && !ask.short.covered))
        val canRefuse = AnswerKind.Refuse in ask.answers
        return (if (canAllow) WordsHome.allow else null) to (if (canRefuse) WordsHome.refuse else null)
    }

    /**
     * Why a card on the desktop has no Allow though the ask can be allowed: it is cut, covered or
     * cleaned, and SAFETY lets the desktop allow it only where it is seen whole (CS-32). null otherwise.
     */
    fun allowWhy(ask: Ask, desktop: Boolean): String? {
        if (!desktop || ask !is Ask.Tool || AnswerKind.AllowOnce !in ask.answers || !ask.whole) return null
        return if (ask.cleaned || ask.short.cut || ask.short.covered) WordsHome.allowWhereWhole else null
    }

    fun ended(end: AnswerEnd): PressState = when (end) {
        AnswerEnd.Done -> PressState.Ended(WordsHome.done, false)
        AnswerEnd.SettledElsewhere -> PressState.Ended(WordsHome.settledElsewhere, false)
        is AnswerEnd.NotKnown -> PressState.Ended(WordsHome.didntGetThrough, true)
        is AnswerEnd.Refused -> PressState.Ended(end.says.ifBlank { WordsHome.didntGetThrough }, true)
    }

    fun refusalWords(r: Refusal): String = r.says.ifBlank { WordsHome.didntGetThrough }

    fun menu(v: ServerView, s: SessionSummary): List<MenuItem> {
        val off = if (!v.live) WordsHome.notConnectedNow(v.name) else null
        val watches = s.control == nebrio.model.sessions.Control.Watches
        val atWork = s.state is SessionState.Working
        // Each item whole, with its value where it has one and what of the session it opens.
        // Of the session at hand, and asked of its card: two of one project may lie in two folders, and nobody has to look for the project first.
        val look = nebrio.talk.ProjectFiles.offer(s, v.live, v.name).let { o -> if (s.projectFolder.isBlank()) emptyList() else listOf(
            MenuItem(WordsHomeFrame.openFiles, MenuItem.Does.Files, off ?: o.why, folder = s.projectFolder),
            MenuItem(nebrio.changes.WordsChanges.title, MenuItem.Does.Changes, off ?: o.why, folder = s.projectFolder)) }
        val stop = if (s.over || !atWork && s.turn == null) emptyList() else listOf(
            MenuItem(nebrio.talk.WordsToolCalls.stopTurn, MenuItem.Does.StopTurn, off ?: if (s.canStop) null else s.howToStop ?: nebrio.talk.Words.stopAtTerminal()))
        return listOf(MenuItem(WordsHome.rename, MenuItem.Does.Rename, off)) + look + stop + listOf(
            MenuItem(WordsHome.end, MenuItem.Does.End, off ?: if (s.place != Place.BackgroundJob) WordsHome.onlyJobsEnd else null),
            MenuItem(WordsHome.restart, MenuItem.Does.Restart, off ?: if (watches) WordsHome.atTerminalOnly else if (atWork) WordsHome.workingCantRestart else null),
            MenuItem(WordsHome.toolServers, MenuItem.Does.ToolServers, null, opens = opens(MenuItem.Does.ToolServers)),
            MenuItem(WordsHomeFrame.rules, MenuItem.Does.Rules, null, opens = opens(MenuItem.Does.Rules)),
            MenuItem(WordsHome.model, MenuItem.Does.Model, off ?: if (watches) WordsHome.atTerminalOnly else null,
                s.model?.label?.takeIf { it.isNotBlank() }, opens(MenuItem.Does.Model)),
            MenuItem(WordsHome.effort, MenuItem.Does.Effort, off ?: if (watches) WordsHome.atTerminalOnly else null,
                s.effort?.takeIf { it.isNotBlank() }?.let(WordsHome::effortShort), opens(MenuItem.Does.Effort)),
            MenuItem(WordsHome.howFreely, MenuItem.Does.HowFreely, off ?: if (watches) WordsHome.atTerminalOnly else null,
                WordsHome.freedom(s.caution), opens(MenuItem.Does.HowFreely)),
            MenuItem(WordsHome.markRead, MenuItem.Does.MarkRead, null),
            // What takes the session away stands last, apart from the rest.
        ) + (if (s.over) emptyList() else listOf(MenuItem(WordsHome.takeOff, MenuItem.Does.TakeOff, off)))
    }

    /** What of a session a menu item opens. */
    fun opens(d: MenuItem.Does): nebrio.talk.SessionOn? = when (d) {
        MenuItem.Does.Model -> nebrio.talk.SessionOn.Model
        MenuItem.Does.Effort -> nebrio.talk.SessionOn.Effort
        MenuItem.Does.HowFreely -> nebrio.talk.SessionOn.Freedom
        MenuItem.Does.Rules -> nebrio.talk.SessionOn.Rules
        MenuItem.Does.ToolServers -> nebrio.talk.SessionOn.ToolServers
        else -> null
    }
}
