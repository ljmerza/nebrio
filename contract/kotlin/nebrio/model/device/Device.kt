/**
 * What belongs to this device alone: its identity, how Home is arranged, what has been seen and announced,
 * notification choices, card dismissals, the widget's picture, the app's own debug log and last crash
 *. Never sent to a server except the debug log on a press.
 */
package nebrio.model.device

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.At
import nebrio.model.common.AppMark
import nebrio.model.common.LocalAt
import nebrio.model.common.ProviderId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.sessions.Group

/** This installation. Made at first start; kept until uninstalled; never in backups. */
@Immutable
data class Installation(
    val appMark: AppMark,
    /** Alias of the one device key in the protected store (AndroidKeyStore; the keychain on the desktop). Serves every pairing; deleted with the last one. */
    val keyAlias: String,
    val createdAt: LocalAt,
)

/** How Home is arranged. Kept on the device. */
@Immutable
data class HomeArrangement(
    val scope: nebrio.model.connection.Scope,
    val side: Side,
    val order: Order,
    val narrow: Narrowing,
    /** Groups put out of the way; one that holds a session whose turn is the person's opens by itself. */
    val folded: Set<Group>,
    val swipeLeft: SwipeAction,
    val swipeRight: SwipeAction,
) {
    enum class Side { Live, Ended, Settings }
    /** By name by default, so cards stay put. */
    enum class Order { ByName, ByProject, LatestFirst }
}

/**
 * What stands in the field above the list (DESIGN.md §10.35). All of it has to match; empty: the whole list. It can't hide a session whose turn is the
 * person's, and the list says how many others it leaves out. The same for the ended ones.
 */
@Immutable
data class Narrowing(
    /** Words typed and kept, looked for in the names. */
    val words: List<String> = emptyList(),
    val agents: Set<AgentKind> = emptySet(), val computers: Set<ServerKey> = emptySet(), val projects: Set<String> = emptySet(),
)

/** [Natural] does the natural thing for the card's group, and nothing for a session at work. */
enum class SwipeAction { Natural, Nothing, Open, TakeOff, MarkRead, Stop, Rename, Restart }

/** Unread marks: per server, since when this device has been counting, and per session when it last showed a reply. */
@Immutable
data class ReadUpTo(val server: ServerKey, val marksFrom: At, val seenUpTo: Map<SessionId, At>)

/** Notification choices, valid for all servers. Switching off touches only notifications; nothing suppressed is delivered later. */
@Immutable
data class NotificationPrefs(
    val all: Boolean,
    /** Asks (switching this off asks first: agents would wait unseen). */
    val questions: Boolean,
    val finished: Boolean,
    val failed: Boolean,
    val waitingForWords: Boolean,
    /** Limits, account, credit and battery are one kind. */
    val accountAndLimits: Boolean,
    val updates: Boolean,
    val holdsLine: Boolean,
    /** The channel "Message held back" (DESIGN.md §9.6). */
    val waitingForYou: Boolean = true,
)

/**
 * What has already been announced, so a restart doesn't announce it again: ask ids, session finish/fail occurrences,
 * account and provider trouble occurrences (latest few), app versions offered, battery warnings given per server.
 */
@Immutable
data class Announced(
    val asks: Map<ServerKey, Set<AskId>>,
    val sessionOutcomes: Map<ServerKey, Map<SessionId, At>>,
    val troubleOccurrences: Map<ServerKey, List<String>>,
    /** App versions already offered (one notice per version). */
    val appVersionsOffered: Set<Long>,
    /** Battery warnings given and not yet taken back by a charge above [nebrio.model.common.Limits.BATTERY_ANEW]: each once. */
    val batteryWarned: Map<ServerKey, Set<BatteryLevel>>,
    val devicePairedNotices: Map<ServerKey, Set<String>>,
) {
    enum class BatteryLevel { RunsShort, RunsOut }
}

/**
 * A card on Home, derived by the app from the picture. [dismissKey] is computed from what the card says, so a new trouble
 * is never hidden by an old dismissal. One put away stands as a line under "Put away" at the foot of the list, and a press brings it back.
 */
sealed interface HomeNotice {
    val server: ServerKey
    val dismissKey: String

    data class Account(override val server: ServerKey, val agent: AgentKind, override val dismissKey: String, val needsPerson: Boolean) : HomeNotice
    data class ProviderHindrance(override val server: ServerKey, val providerId: ProviderId, override val dismissKey: String) : HomeNotice
    data class SignInEnding(override val server: ServerKey, val agent: AgentKind, val earliest: At, val warning: Boolean, override val dismissKey: String) : HomeNotice
    data class HealthProblems(override val server: ServerKey, val count: Int, override val dismissKey: String) : HomeNotice
    data class JobsBehind(override val server: ServerKey, val agent: AgentKind, val count: Int, override val dismissKey: String) : HomeNotice
    data class Offline(override val server: ServerKey, override val dismissKey: String) : HomeNotice
    data class ServerUpdateFailed(override val server: ServerKey, override val dismissKey: String) : HomeNotice
    /** An update of an agent or of Copilot that failed, was given up, or finds no quiet moment. */
    data class AgentUpdate(override val server: ServerKey, val program: nebrio.model.accounts.KeptCurrent, override val dismissKey: String) : HomeNotice
    data class DevicePaired(override val server: ServerKey, val deviceName: String, override val dismissKey: String) : HomeNotice
}

/** Dismissed cards, by key, with when; kept on disk across restarts. A card comes back by itself when its matter or its buttons are others, when it turns from a notice into a warning, or when its notification is opened. No clock brings it back (STORAGE.md). */
@Immutable
data class Dismissals(val keys: Map<String, LocalAt>)

/**
 * The widget's last picture, masked as the widget shows it, with the moment it was last known true. When nothing feeds
 * it, rows only open the app, expired requests are dropped, and unreachable servers are named.
 */
@Immutable
data class WidgetPicture(val takenAt: LocalAt, val servers: List<WidgetServer>) {
    @Immutable data class WidgetServer(val server: ServerKey, val name: String, val reachable: Boolean, val rows: List<WidgetRow>, /** Sessions at work. */ val atWork: Int = 0, /** What they wait for, added up over them, in the order of [nebrio.model.sessions.AwaitedKind]. */ val waits: List<nebrio.model.sessions.AwaitedNow.Count> = emptyList())
    /** One row per session that stands by itself, oldest wait first: what has waited longest in it or in what it started, with a count of the others. */
    @Immutable
    data class WidgetRow(
        val sessionId: SessionId,
        val sessionName: ShortText,
        val askId: AskId?,
        val digest: String?,
        val kind: Kind,
        val short: ShortText,
        val othersWaiting: Int,
        /** When it lapses (Codex's refusal), if it does. */
        val lapsesAt: At?,
        val waitingSince: At,
        val answer: AnswerState?,
        /** Who wants it, where that isn't the session itself. */
        val whose: String? = null,
    ) {
        enum class Kind { Menu, Plan, Question, Tool, Words }
        enum class AnswerState { OnItsWay, DidntGetThrough }
        /** A tool row can be allowed or refused there; a cut or covered one looks so, and a tap opens the session. */
        val answerableHere: Boolean get() = kind == Kind.Tool
    }
}

/** The app's own debug log: off until switched on; ends itself, even across a restart, after a day. */
@Immutable
data class DebugLogNow(val on: Boolean, val endsAt: LocalAt?, val sizeBytes: Long, val kinds: List<String>, val lastSent: Sent?) {
    @Immutable data class Sent(val server: ServerKey, val serverName: String, val savedAt: String, val at: LocalAt)
}

/** The last crash: kept regardless (can't be switched on afterwards). No conversation, command, name or path in it. */
@Immutable
data class CrashRecord(val at: LocalAt, val appVersion: String, val exceptionClass: String, val frames: List<String>)

/** What the back button does next, for the "press twice to leave" rule (2 s). */
@Immutable
data class BackState(val warnedAt: LocalAt?)

/**
 * The screen the person was on, saved when the app goes to the background, so that after Android closes the app they
 * come back to it (connection open question 1). Older than [keepFor] → Home. A session screen is bound to
 * its server by key; a forgotten server or a gone session lands on Home with a short note.
 */
@Immutable
data class LastScreen(val screen: Screen, val savedAt: LocalAt) {
    sealed interface Screen {
        data object Home : Screen
        data class Session(val server: ServerKey, val sessionId: SessionId) : Screen
        data class Folder(val server: ServerKey, val path: String) : Screen
        data class ServerPage(val server: ServerKey) : Screen
        data class Accounts(val server: ServerKey, val agent: AgentKind) : Screen
        data object Settings : Screen
        /** Of one server when opened from its page, of all of them where [server] is null. */
        data class ConnectionLog(val server: ServerKey? = null) : Screen
        /** What waits for the person: at one server, or with null at all of them. */
        data class Waiting(val server: ServerKey? = null) : Screen
        /** An agent's accounts and what is left of each. */
        data class AgentAccounts(val server: ServerKey, val agent: AgentKind) : Screen
    }
    companion object { const val keepFor: Long = 60 * 60 * 1000L }
}

/**
 * Something opened from outside the app (notification, widget, icon shortcut, share). Bound to the server it was made
 * for by key; consumed once so returning from recent apps doesn't replay it.
 */
@Immutable
data class Arrival(val id: String, val server: ServerKey?, val sessionId: SessionId?, val kind: Kind, val consumed: Boolean, val stage: Stage) {
    enum class Kind { Notification, Widget, Shortcut, Share, PairingLink, UpdateNotice, AccountNotice, ServerUpdateNotice }
    /** Waits for the server and then for the session (10 seconds, then 4); ends at the session, "gone", or "not answering". */
    enum class Stage { WaitingForServer, WaitingForSession, Arrived, SessionGone, ServerNotAnswering, ServerForgotten }
}
