package nebrio.talk

import androidx.compose.runtime.Immutable
import nebrio.model.common.ShortText

/** How one of a session's pages stands: open or not, waiting, empty, refused, offline or too old. */
@Immutable
data class PageStatus(
    val page: SessionPage,
    val title: String,
    val open: Boolean,
    /** Being read now: what to say while waiting; null when not. What was read before stays shown meanwhile. */
    val waiting: String?,
    /** Read, and there is nothing: what to say. */
    val empty: String?,
    /** The last reading didn't come: refused (in the computer's words or ours) or not known. */
    val problem: String?,
    /** Not connected: what is shown is as it was when read (with the time), or nothing was read yet. */
    val offline: String?,
    /** The computer's software is too old for this page: nothing else is shown. */
    val old: String?,
    /** When what is shown was read ("As read at 14:05"); null when nothing was read. */
    val readAt: String?,
    /** Reading again ([PagePart.readAgain]): can, or why not. */
    val again: Offer,
    val spoken: String,
) {
    companion object {
        fun closed(page: SessionPage) = PageStatus(page, WordsTalkPages.title(page), false, null, null, null, null, null, null, Offer(false, null), "")
    }
}

/** 1. The permission rules in force for a session, the one that wins first (VS-21, AS-9). */
@Immutable
data class RulesPicture(
    val status: PageStatus,
    /** The strongest first: refusing, then asking first, then allowing; within each the strongest place first; those that don't count last. */
    val rules: List<RuleLine>,
    /** How rules win over each other, in a sentence; null while nothing is shown. */
    val whichWins: String?,
    /** Only the organisation's rules count (`managedOnly`); null when not so. */
    val managedOnly: String?,
    /** Looking around without asking is allowed for the rest of the session; null when not. */
    val lookups: String?,
    /** For reading only: where rules are changed. */
    val forReading: String,
    /** Above the list: each settings file that is there and couldn't be read, and why. */
    val notRead: List<String> = emptyList(),
) {
    companion object { val Closed = RulesPicture(PageStatus.closed(SessionPage.Rules), emptyList(), null, null, null, WordsTalkPages.forReading) }
}

/** One rule. [rule] is covered where it held a secret: draw [ShortText.covered] and [ShortText.cut] plainly. */
@Immutable
data class RuleLine(
    /** "Refused", "Asks first", "Allowed" (the settings' words for the same lists). */
    val list: String,
    val rule: ShortText,
    val from: String,
    /** The settings file it is in; null for one that has none (this session's own, how the agent was started). */
    val path: String?,
    val counts: Boolean,
    /** Why it doesn't count; null when it does. */
    val why: String?,
    /** 1 = wins over all the others; counted among those that count only; 0 for one that doesn't count. */
    val rank: Int,
    /** "Wins over all the others", "2 of 5"; null for one that doesn't count. */
    val wins: String?,
    val spoken: String,
)

/** 2. A session's tool servers as they are in it now (PROTOCOL `session.tool_servers`). */
@Immutable
data class ToolServersPicture(val status: PageStatus, val servers: List<ToolServerLine>,
    /** The server's question before one not approved here is turned on ([ToolServersPart.yes]/[ToolServersPart.no]). */
    val question: ConfirmView? = null) {
    companion object { val Closed = ToolServersPicture(PageStatus.closed(SessionPage.ToolServers), emptyList()) }
}

@Immutable
data class ToolServerLine(
    /** The server's name (covered by the computer where it looked like a secret). */
    val name: String,
    /** "Connected", "Didn't start", "Needs signing in", "Starting", "Off" (the settings' words for the same states). */
    val state: String,
    val connected: Boolean,
    /** What it offers: "Offers 31 tools". */
    val offers: String,
    val from: String,
    /** "Connect again": can, or why not. */
    val reconnect: Offer,
    val press: Press,
    val spoken: String,
    /** On or off for this session only ([ToolServersPart.switch]); null: this server can't. */
    val switch: ToolSwitch? = null,
)
/** [on]: how it is now; [turn] whether it can be changed, or why not; [keep] names the choice to keep it so for new sessions in this project; null: the agent has no such place (Codex). */
@Immutable data class ToolSwitch(val on: Boolean, val label: String, val turn: Offer, val keep: String?)

/** 3. Commands left running in the background (V-3, V-29). Looked at, never controlled. */
@Immutable
data class BackgroundPicture(
    val status: PageStatus,
    val commands: List<BackgroundLine>,
    /** "1 running, nobody can tell for 1, 1 ended"; null while nothing is shown. */
    val count: String?,
    /** Their output stays on the computer (VS-23). */
    val outputNotRead: String,
) {
    companion object { val Closed = BackgroundPicture(PageStatus.closed(SessionPage.Background), emptyList(), null, WordsTalkPages.outputNotRead) }
}

@Immutable
data class BackgroundLine(
    val id: String,
    val command: ShortText,
    /** "Running", "Ended without trouble", "Ended with code 1", "Nobody can tell". */
    val state: String,
    val running: Boolean,
    /** Nobody can tell whether it runs (its owner has gone): then [why] says so, and it isn't counted as running. */
    val cantTell: Boolean,
    val why: String?,
    val started: String,
    val spoken: String,
)

/** 4. Calls refused while nobody looked (VS-1). */
@Immutable
data class RefusedPicture(
    val status: PageStatus,
    val calls: List<RefusedLine>,
    /** What letting one through means and how long it counts, shown before any press. */
    val letThroughMeans: String,
    /** How long they are kept, and what isn't listed. */
    val keptFor: String,
) {
    companion object { val Closed = RefusedPicture(PageStatus.closed(SessionPage.Refused), emptyList(), WordsTalkPages.letThroughMeans, WordsTalkPages.refusedKeptFor) }
}

@Immutable
data class RefusedLine(
    val id: String,
    val at: String,
    val tool: String,
    /** The whole call, as an ask shows it: never shortened, hidden characters made visible. */
    val call: Undertaking,
    /** The reason, as the agent gave it. */
    val reason: String,
    /** By the agent's own judgement, or because nobody answered in time. */
    val by: String,
    val letThrough: Offer,
    val putAway: Offer,
    /** A press on this line: on its way, failed, not known, or done (with what it did). */
    val press: Press,
    val spoken: String,
)

/** Where a session's pages are reached from its screen, each with a short note; [PageLink.offer] says why not. */
@Immutable
data class PageLink(val page: SessionPage, val label: String, val note: String?, val offer: Offer,
    /** Its short one-word name, for a row of tabs. */
    val short: String = "")
