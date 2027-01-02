package nebrio.talk

import nebrio.model.common.Limits
import nebrio.model.common.LocalAt
import nebrio.model.sessions.BackgroundCommand

/**
 * A session's pages beside the chat: which rules hold, which tool servers it has, what runs on behind it, and what was turned down while
 * nobody looked. Where the pages of the settings say the same thing, their words are used ([nebrio.manage.WordsSetup]).
 */
object WordsTalkPages {
    // ---- the pages' titles and the links to them (the session's "more")
    const val rulesTitle = "Permission rules"
    val toolServersTitle: String get() = nebrio.manage.WordsManageFrame.toolServers
    const val backgroundTitle = "Background commands"
    const val refusedTitle = "Denied unseen"
    fun title(p: SessionPage): String = when (p) {
        SessionPage.Rules -> rulesTitle; SessionPage.ToolServers -> toolServersTitle
        SessionPage.Background -> backgroundTitle; SessionPage.Refused -> refusedTitle
    }
    const val readAgain = "Refresh"
    const val close = "Close"

    // ---- how a page stands
    fun reading(p: SessionPage): String = when (p) {
        SessionPage.Rules -> "Loading permission rules…"; SessionPage.ToolServers -> "Loading MCP servers…"
        SessionPage.Background -> "Loading background commands…"; SessionPage.Refused -> "Loading what was denied…"
    }
    fun empty(p: SessionPage): String = when (p) {
        SessionPage.Rules -> "No permission rules. Whether it asks depends on the permission mode."
        SessionPage.ToolServers -> "This session has no MCP servers."
        SessionPage.Background -> "No background commands."
        SessionPage.Refused -> "Nothing was denied unseen in the last ${WrittenNumbers.of(REFUSED_DAYS)} days."
    }
    fun old(p: SessionPage, server: String): String = "${server.ifBlank { "This computer" }} is too old to show " + when (p) {
        SessionPage.Rules -> "a session's permission rules."; SessionPage.ToolServers -> "a session's MCP servers."
        SessionPage.Background -> "background commands."; SessionPage.Refused -> "what was denied unseen."
    } + " Update Nebrio there."
    fun offline(server: String, readAt: LocalAt?, now: LocalAt): String =
        (readAt?.let { "What you see is from ${nebrio.manage.WordsCommon.inSentence(Words.clockTime(it, now))}" } ?: "Nothing to see yet") + ": there is no connection to ${server.ifBlank { "the computer" }}."
    fun readAt(at: LocalAt, now: LocalAt): String = "As of ${Words.clockTime(at, now)}"
    fun notConnected(server: String): String = "Can't reach ${server.ifBlank { "the computer" }}."
    fun notWhileOld(): String = Words.notOnThisServer()
    const val notRead = "No answer came in time. Refresh once the computer is less busy."

    // ---- 1. the rules in force
    /** Where a rule comes from (the server's `from`), the strongest first. */
    fun ruleFrom(from: String): String = when (from) {
        "managed" -> "From your organisation"; "command_line" -> "Given when the agent was started"
        "local" -> "For this project, on this computer"; "project" -> "For this project, whoever works on it"
        "user" -> "Yours, for every project"; "session" -> "Allowed in this session, and only for it"
        else -> nebrio.home.WordsHome.newer
    }
    /** Why a rule doesn't count (the server's `ignored`). */
    fun ruleIgnored(why: String): String = when (why) {
        "managed_only" -> "Ignored: here only your organisation decides."
        "faulty" -> "Ignored: the agent can't read it."
        else -> "Ignored."
    }
    const val whichWins = "Where two rules match, the stricter one wins: deny before ask, ask before allow, wherever they come from. Ignored ones come last."
    const val managedOnly = "Only your organisation's rules count in this session. The others are listed too."
    /** A settings file that is there and couldn't be read: its rules aren't in the list. [says]: the computer's reason. */
    fun ruleFileNotRead(path: String, from: String, says: String): String = "There may be more rules than these: $path (${ruleFrom(from).replaceFirstChar { it.lowercase() }}) couldn't be read. $says"
    /** [folders]: where a yes to looking holds, with all that lies beneath. */
    fun looksAllowed(folders: List<String>): String? = folders.ifEmpty { null }?.let { l -> "You allowed reading in ${nebrio.home.WordsHome.names(l.map(Visible::line))}: reading and searching there need no approval until this session ends." }
    fun ruleWins(rank: Int, of: Int): String = if (rank == 1) "Comes first" else "$rank of $of"
    const val forReading = "Rules are changed in the agent's setup, or at the computer."
    fun ruleSpoken(list: String, rule: String, from: String, counts: Boolean, why: String?): String =
        listOfNotNull("$list: $rule", from.replaceFirstChar { it.lowercase() }, if (counts) null else why).joinToString(". ") + "."

    // ---- 2. the tool servers
    fun tools(n: Int, connected: Boolean): String = when {
        n == 1 -> "1 tool"
        n > 1 -> "$n tools"
        connected -> "No tools"
        else -> "Its tools show once it is connected"
    }
    fun toolServerFrom(from: String): String = when (from) {
        "user" -> "One of your own"; "project" -> "From this project"; "local" -> "From this project, on this computer"
        "plugin" -> "From a plugin"; "managed" -> "From your organisation"; else -> nebrio.home.WordsHome.newer
    }
    const val reconnect = "Reconnect"
    const val reconnected = "Connected."
    fun cantReconnect(state: String): String = when (state) {
        "pending" -> "It is starting. It shows as connected once it is through."
        "off" -> "Turn it on first, in the agent's setup."
        else -> "It has to be connected at the computer."
    }
    fun toolServerSpoken(name: String, state: String, offers: String, from: String): String = "$name: $state. $offers. $from."

    // ---- 3. commands in the background
    fun backgroundState(s: BackgroundCommand.State): String = when (s) {
        BackgroundCommand.State.Running -> "Running"
        is BackgroundCommand.State.Ended -> when (val c = s.exitCode) { null -> "Ended"; 0 -> "Completed"; else -> "Exit code $c" }
        BackgroundCommand.State.CantTell -> "Not known"
    }
    const val cantTellWhy = "What started it is gone, so whether it still runs isn't known. It isn't counted as running."
    fun started(at: LocalAt, now: LocalAt): String = "Started ${nebrio.manage.WordsCommon.inSentence(Words.clockTime(at, now))}"
    const val startedNotKnown = "When it started isn't known"
    const val outputNotRead = "Their output stays on the computer, and they are stopped there too."
    fun backgroundCount(running: Int, cantTell: Int, ended: Int): String = listOfNotNull(
        if (running > 0) "$running running" else null,
        if (cantTell > 0) "$cantTell unknown" else null,
        if (ended > 0) "$ended ended" else null,
    ).joinToString(", ").replaceFirstChar { it.uppercase() }.ifEmpty { "None" }
    fun backgroundSpoken(command: String, state: String, started: String?): String = listOfNotNull(command, state, started).joinToString(". ") + "."

    // ---- 4. calls refused while nobody looked
    /** How long the server keeps them: whoever looks once a week still finds them. */
    const val REFUSED_DAYS = 7
    /** How long the person's yes to one waits for the agent: it asks again within its turn, and a long step may lie between. */
    const val LET_THROUGH_MINUTES = 15
    fun refusedBy(byAgent: Boolean): String = if (byAgent) "Auto mode found it too risky" else "Nobody answered in time"
    const val letThrough = "Allow"
    const val putAway = "Dismiss"
    const val letThroughMeans = "The agent is told that you allow exactly this. If it tries the same within $LET_THROUGH_MINUTES minutes, it runs without asking. Nothing else is allowed by it."
    const val letThroughDone = "Allowed. For $LET_THROUGH_MINUTES minutes exactly this runs without asking."
    const val putAwayDone = "Dismissed."
    val refusedKeptFor = "The last ${Limits.REFUSED_CALLS} within ${WrittenNumbers.of(REFUSED_DAYS)} days. What you or your rules denied isn't among them."
    fun refusedAt(at: LocalAt, now: LocalAt): String = Words.clockTime(at, now).replaceFirstChar { it.uppercase() }
    /** Home's card words the same count ([nebrio.home.WordsHome.refusedCalls]): one wording for both. */
    fun refusedLink(n: Int): String = nebrio.home.WordsHome.refusedCalls(n)
    fun refusedSpoken(verb: String, what: String, by: String, at: String): String = "$verb $what. $by. $at."
    val watchedOnly: String get() = Words.onlyWatched()

    // ---- 5. the terminal's menu and what a screen reader hears of it (Copy is WordsTalkFrame.menuCopy)
    const val paste = "Paste"
    const val selectAll = "Select all"
    fun terminalSpoken(lines: String) = "Terminal. $lines"
}
