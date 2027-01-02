package nebrio.manage

import nebrio.home.WordsHome
import nebrio.platform.*
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.setup.Counts
import nebrio.model.setup.Level
import nebrio.model.setup.SetupFile
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

/** Two pages: what was done over some weeks, told as sentences with a figure each, and how an agent is set up, where it matters whom a setting binds and from when. */
object WordsSetup {
    /** Which folder the setup is seen from: its project and local levels are that folder's. */
    fun seenFrom(folder: String?): String = if (folder == null) "For work anywhere on this computer." else "For work in $folder"
    fun folderName(folder: String?): String = folder?.trimEnd('/')?.substringAfterLast('/')?.ifEmpty { folder } ?: "Home folder"

    // ---- activity report
    fun period(wire: String) = when (wire) {
"fortnight" -> "2 weeks"; "year" -> "A year"; else -> WordsHome.newer
    }
    /** A day the server named; its year too where that isn't the one of [today]. */
    fun day(iso: String, today: LocalDate): String = try {
        val d = LocalDate.parse(iso)
        "${d.dayOfMonth} ${d.month.getDisplayName(TextStyle.FULL, Locale.ENGLISH)}" + (if (d.year != today.year) " ${d.year}" else "")
    } catch (_: Exception) { iso }
    fun worked(seconds: Long) = "${WordsCommon.workTime(seconds).replaceFirstChar { it.uppercase() }} of agent work"
    fun sessionsBegun(n: Int) = "${WordsCommon.plural(n.toLong(), "session")} started"
    /** The last seven days beside the middle one of the weeks before them. */
    fun besideUsual(last: Long, usual: Long) = "The last 7 days had ${WordsCommon.workTime(last)} . An average week has ${WordsCommon.workTime(usual)}."
    fun bar(iso: String, seconds: Long, week: Boolean, today: LocalDate) = "${if (week) "Week from ${day(iso, today)}" else day(iso, today)}: ${if (seconds == 0L) "nothing" else WordsCommon.workTime(seconds)}."
    const val otherProjects = "Others"
    const val kindsTitle = "Steps"
    fun steps(kind: String) = when (kind) {
        "changes" -> "Edited a file"; "commands" -> "Ran a command"; "reading" -> "Read something"; "web" -> "Searched the web"; else -> "Something else"
    }
    fun helpers(steps: Long, all: Long) = "Sub-agents took ${WordsCommon.count(steps)} of these ${WordsCommon.count(all)}."
    const val agentsTitle = "By agent"
    fun ranOut(agent: AgentKind, n: Int, seconds: Long) = "${WordsCommon.agent(agent)} reached its usage limit ${WordsCommon.plural(n.toLong(), "time")} and paused for ${WordsCommon.workTime(seconds)}."
    const val noLimit = "No usage limit was reached."
    fun tokens(read: Long, written: Long) = ReportPart("Tokens", listOf("Input" to WordsCommon.tokens(read), "Output" to WordsCommon.tokens(written)),
        listOf("For every step the conversation is read again, and counts again."))
    fun you(messages: Int, waits: Int, waited: Long) = ReportPart("Your part", listOf("Messages sent" to WordsCommon.count(messages.toLong()), "Times an agent needed input" to WordsCommon.count(waits.toLong())),
        if (waits > 0) listOf("They waited ${WordsCommon.workTime(waited)} in all.") else emptyList())
    /** [several]: other computers may have counted before. */
    fun countedFrom(iso: String, several: Boolean, today: LocalDate) = if (several) "Complete from ${day(iso, today)} on. Before that, not every computer counted." else "Counted from ${day(iso, today)} on. What was before that isn't known."
    fun missing(names: List<String>, why: String) = "Without ${WordsHome.names(names)}: $why."
    const val missingOffline = "no connection"
    const val missingOld = "too old for this, update Nebrio there"
    const val missingFailed = "no answer"
    fun summed(n: Int) = "${WordsCommon.plural(n.toLong(), "computer")} together. An hour in which two of them worked counts twice, and each has its own midnight."
    const val nothingRan = "No activity in this time."
    fun keptFrom(at: LocalAt, now: LocalAt) = "As read ${WordsCommon.ago(at, now)}. Newer data couldn't be loaded."

    // ---- setup
    fun level(l: Level) = when (l) {
        Level.Managed -> "from your organisation"; Level.User -> "for all your projects"; Level.Project -> "for this project, whoever works on it"
        Level.Local -> "for this project, on this computer"; Level.CodexConfig -> "from Codex's settings"; Level.Unknown -> "from a place that needs a newer app to name"
    }
    fun counts(c: Counts) = when (c) {
        Counts.Now -> "Takes effect now."; Counts.NewSessions -> "Applies to new sessions."; Counts.NextCommand -> "Takes effect with the next command."
        Counts.NextUpdate -> "Takes effect with the next update."; Counts.Restart -> "Sessions have it once they are restarted."; Counts.Unknown -> "When it takes effect isn't known."
    }
    fun fileState(f: SetupFile): String? = when (f.state) {
        SetupFile.State.Ok, SetupFile.State.Missing -> null
        SetupFile.State.Broken -> "Fix this file on the computer: it isn't valid."
        SetupFile.State.ReadOnly -> "This file is read-only."
        SetupFile.State.Link -> "This only points to another file. Change that one."
        SetupFile.State.Unknown -> "Changing this file needs a newer app."
    }
    fun everyday(key: String, model: String?) = when (key) {
        "default_model" -> "Model for new sessions"
        "effort_for_model" -> "Effort for ${model ?: "the model"}"
        "permission_mode", "default_caution" -> "Permission mode for new sessions"
        "sandbox" -> "Codex sandbox"
        "web_search" -> "Codex web search"
        "update_channel" -> "Update channel"
        else -> key
    }
    const val hidden = "Hidden, since it may be a secret. It stays until you enter another."
    const val wouldBeIgnored = "Claude Code doesn't understand a rule like this and would ignore it."
    fun envWins(wins: Boolean) = if (wins) "This one is used." else "Another one of this name is used instead."
    fun leftOut(n: Int) = if (n == 0) null else "${WordsCommon.plural(n.toLong(), "more", "more")} not shown."
    fun fixedBy(by: String) = "${when (by) { "organisation" -> "Your organisation"; "author" -> "Its author"; "plugin" -> "A plugin"; else -> "Where it comes from" }} decides this."
    /** A rule's list, in words (the server's `allow`, `ask`, `deny`). */
    fun ruleList(list: String) = when (list) { "allow" -> "Allow"; "ask" -> "Ask"; "deny" -> "Deny"; else -> WordsHome.newer }
    /** A tool server's state, in words. */
    fun toolServerState(state: String) = when (state) {
        "connected" -> "Connected"; "failed" -> "Failed"; "needs_sign_in" -> "Needs authentication"; "pending" -> "Starting"
        "off" -> "Off"; "not_approved" -> "Needs your approval"; else -> WordsHome.newer
    }
    /** A skill's state, in words. */
    fun skillState(state: String) = when (state) {
        "on" -> "On"; "name_only" -> "Name only"; "user_only" -> "Only when you use it"; "off" -> "Off"; else -> WordsHome.newer
    }
    fun unknownSetting() = "Newer than this app, so the agent's own name for it is shown. You are asked before it changes."
    fun changed(c: Counts) = "Changed. ${counts(c)}"
    const val undone = "Undone."
    fun stale() = "Nothing was saved: this file was changed meanwhile. Here is the current version."
    fun brokenFile() = "This file can only be changed at the computer."
    fun neverOn() = "This can only be turned off here. Turn it on at the computer."
    const val riskyTitle = "Change this?"
    const val riskyYes = nebrio.talk.WordsTalkFrame.change
    fun reread() = "The files were changed. Here is the current version."
    fun pluginTokens(t: Long?) = t?.let { "Uses about ${WordsCommon.tokens(it)} tokens in every session." }
    fun pluginBrings(commands: Int, skills: Int, helpers: Int, servers: Int) = listOfNotNull(
        commands.takeIf { it > 0 }?.let { WordsCommon.plural(it.toLong(), "command") }, skills.takeIf { it > 0 }?.let { WordsCommon.plural(it.toLong(), "skill") },
        helpers.takeIf { it > 0 }?.let { WordsCommon.plural(it.toLong(), "sub-agent") }, servers.takeIf { it > 0 }?.let { WordsCommon.plural(it.toLong(), "MCP server") },
    ).takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "With ", postfix = ".")
    fun noPlugins(q: String) = "No plugin matches “$q”."
    /** The plugin search. */
    const val pluginSearchTitle = "Search plugins"
    fun pluginsFound(n: Int) = if (n == 1) "1 plugin found" else "$n plugins found"
    fun pluginFoundSpoken(name: String, marketplace: String, description: String?) = listOfNotNull(name, "from $marketplace", description).joinToString(". ") + "."

    // ---- health
    fun problems(n: Int, more: Int) = if (n + more == 0) "No problems found." else "${WordsCommon.plural((n + more).toLong(), "problem")} found."
    fun cantReport(v: String) = "Claude Code $v can't check itself. A newer one can."
    fun healthAge(at: LocalAt, now: LocalAt) = "Read ${WordsCommon.ago(at, now)}."
    fun healthKept(at: LocalAt, now: LocalAt) = "As read ${WordsCommon.ago(at, now)}. A newer check failed."
    const val reading = "Claude Code is checking itself. That can take 20 seconds…"

    const val updateAvailable = "An update is available."
    fun ofAccount(name: String) = "Settings of the account “$name”"
    fun follows(parts: List<String>) = "Change this in your default folder: ${WordsHome.names(parts)} ${if (parts.size == 1) "is" else "are"} always the same as there."
    fun marketplaceUpdated(ago: String) = "Updated $ago"
    fun healthVersion(v: String) = "Claude Code $v"
    fun healthModel(m: String) = "Model: $m"
    fun healthSettings(level: String, path: String) = "Settings $level: $path"
}
