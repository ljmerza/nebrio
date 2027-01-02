package nebrio.talk

import nebrio.home.WordsHome
import nebrio.manage.WordsCommon
import nebrio.platform.*
import nebrio.model.common.Limits
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ModelChoice
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.Ask
import nebrio.model.asks.Silence
import nebrio.model.asks.TerminalMenu
import nebrio.model.asks.ToolAction
import nebrio.model.chat.StepState
import nebrio.model.chat.WorkKind
import nebrio.model.common.AgentKind
import nebrio.model.common.AskSettlement
import nebrio.model.common.At
import nebrio.model.common.AtStake
import nebrio.model.common.Confirmation
import nebrio.model.common.LocalAt
import nebrio.model.common.Money
import nebrio.model.common.Refusal
import nebrio.model.common.SessionMove
import nebrio.model.common.SettledBy
import nebrio.model.common.SettledOutcome
import nebrio.model.connection.MachineCan
import nebrio.model.sending.OutboxMessage
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.HelperState
import nebrio.model.sessions.Later
import nebrio.model.sessions.QueuedMessage
import nebrio.model.sessions.SideQuestion
import nebrio.model.sessions.Wall
import nebrio.model.sessions.PutRightFirst
import nebrio.model.wire.ChangeTaken
import java.time.ZoneId
import java.util.Locale

/**
 * What a session's screen says: what the agent does, what it asks, what became of the person's words. Someone reads this between two other
 * things, so each sentence tells what is going on or what a press will do, and says of the person's own words whether they are safe.
 */
object Words {
    /** The zone clock times are told in: the device's own. A test gives it another. */
    @Volatile var zone: ZoneId = ZoneId.systemDefault()

    /** A session that started this one, or that it started: its name and state, for a screen reader. */
    fun relativeSpoken(name: String, state: String?): String = listOfNotNull(name.ifBlank { "A session" }, state).joinToString(", ")
    /** A plan or a scratch file of the session, for a screen reader. */
    fun privateFileSpoken(name: String, plan: Boolean): String = if (plan) "The plan $name" else "The scratch file $name"
    fun privateFilesNote(): String = "Plans and scratch files that came up in this conversation. There may be others on the computer; it doesn't list them."

    // ---- time and amounts

    /** From a minute on without the seconds: nobody acts by them any more. */
    fun seconds(s: Long): String = when {
        s < SECONDS_SAID -> "${s.coerceAtLeast(0)} s"
        s < 3_600 -> "${s / 60} min"
        s < 86_400 -> "${s / 3_600} h" + (if (s % 3_600 >= 60) " ${(s % 3_600) / 60} min" else "")
        else -> (s / 86_400).let { if (it == 1L) "1 day" else "$it days" }
    }

    /** A clock that runs on an open page: it goes on by the second, so that one sees it run. */
    fun running(s: Long): String = if (s in SECONDS_SAID until 3_600 && s % 60 != 0L) "${s / 60} min ${s % 60} s" else seconds(s)
    private const val SECONDS_SAID = 60L

    /** "14:20", "yesterday 09:00", "Friday 19:20", "21 June, 19:20": as everywhere in the app. */
    fun clockTime(at: LocalAt, now: LocalAt): String = WordsCommon.moment(at, now, zone)
    /** The same within a sentence: "at 14:20", "on Friday 19:20". */
    private fun at(at: LocalAt, now: LocalAt): String = WordsCommon.inSentence(clockTime(at, now))

    /** Counted by 1,024, as the contract counts a limit (PROTOCOL.md §1.7). */
    fun bytes(n: Long): String = WordsCommon.size(n)

    fun chars(n: Long): String = "${count(n)} characters long"

    private fun count(n: Long): String = when {
        n < 1_000 -> "$n"
        // From here on one decimal rounds to a thousand of them.
        n < 999_950 -> String.format(Locale.UK, "%.1fk", n / 1e3).replace(".0k", "k")
        else -> String.format(Locale.UK, "%.1fM", n / 1e6).replace(".0M", "M")
    }

    fun tokens(n: Long): String = "about ${count(n)} tokens"
    /** "1h 24m", "3d 4h", "12m": for a row of short facts. */
    fun ranFor(seconds: Long): String { val m = seconds / 60; return when { m < 60 -> "${m}m"; m < 1_440 -> "${m / 60}h ${m % 60}m"; else -> "${m / 1_440}d ${m % 1_440 / 60}h" } }
    fun toolUses(n: Long): String = WordsCommon.plural(n, "tool use")
    fun written(n: Long): String = "about ${count(n)} tokens written"
    fun tokensUsed(fresh: Long, written: Long, reread: Long, output: Long): String =
        "Output ${count(output)}; input ${count(fresh)}, cache read ${count(reread)}, cache write ${count(written)}"

    private fun dollars(m: Money): String {
        val d = m.microUsd / 1e6
        return if (d < 0.01 && m.microUsd > 0) "less than $0.01" else String.format(Locale.US, "$%.2f", d)
    }
    fun cost(m: Money, saidByAgent: Boolean, partlyUnpriced: Boolean): String = when {
        partlyUnpriced -> "more than ${dollars(m)}: the price of a part isn't known"
        saidByAgent -> dollars(m)
        else -> "about ${dollars(m)}"
    }
    fun costMissing(why: String): String = when (why) {
        "other_provider" -> "Billed by its provider."
        "codex" -> "Codex doesn't tell what it costs."
        else -> "What this model costs isn't known."
    }

    // ---- connection and sending

    private fun named(name: String) = name.ifBlank { "the computer" }
    fun serverForgotten(desktop: Boolean = false): String = "Not sent: ${if (desktop) "that computer" else "this computer"} isn't paired with ${nebrio.platform.Here.this_(desktop)} any more."
    fun notConnectedNothingSent(name: String): String = "Not sent: can't reach ${named(name)}."
    fun notSent(why: NotSentWhy, name: String, desktop: Boolean = false): String = if (why == NotSentWhy.Forgotten) serverForgotten(desktop) else notConnectedNothingSent(name)
    fun notLive(name: String, heardAt: LocalAt?, now: LocalAt): String =
        (heardAt?.let { "What you see is as it was ${at(it, now)}" } ?: "What you see may be old") + ": there is no connection to ${named(name)}."
    fun notKnownTryAgain(): String = WordsCommon.notKnown
    fun notOnThisServer(): String = "This computer is too old for this. Update Nebrio there."
    fun loading(): String = "Loading…"
    fun copied(): String = "Copied"
    fun cantChangeNow(): String = "Too late to change this one: it is being sent, or already there."
    fun nothingChanged(): String = "Nothing changed."
    fun confirmationExpired(): String = "Nothing was done: the question expired after a few minutes. Press again to be asked again."

    /** The server's own sentence when it gave one; otherwise plain words by cause. */
    fun refusal(r: Refusal): String = refusalAlone(r).let { says ->
        // An agent's own words about a folder can stand in it: what to do at the computer then begins a line of its own.
        r.howAtTerminal?.takeIf { it.isNotBlank() }?.let { says + (if ('\n' in says) "\n" else " ") + it } ?: says
    }
    private fun refusalAlone(r: Refusal): String = r.says.takeIf { it.isNotBlank() } ?: when (r.cause) {
        Refusal.Cause.Gone -> "It isn't there any more."
        Refusal.Cause.Busy -> "The computer is busy with your last press. This can follow once that is done."
        Refusal.Cause.WaitFirst -> WordsCommon.tooMuchAtOnce
        Refusal.Cause.ServerTooOld, Refusal.Cause.FeatureOff -> notOnThisServer()
        Refusal.Cause.NotControllable -> onlyWatched()
        Refusal.Cause.TooLarge -> "Too large for this computer."
        Refusal.Cause.MachineCannot -> "This computer isn't able to do that."
        Refusal.Cause.FolderGone -> "Its folder isn't there any more."
        Refusal.Cause.InternetOff -> nebrio.isolated.WordsIsolated.internetOff("this computer")
        Refusal.Cause.NoRoom -> "There is too little space left on the computer's disk."
        Refusal.Cause.ServerBroke -> "Not done: something went wrong on the computer. Trying again may help."
        else -> "The computer didn't do it, and didn't say why."
    }

    // ---- the header and while it works

    fun agent(a: AgentKind): String = WordsHome.agent(a).replaceFirstChar { it.uppercase() }
    fun effort(e: String): String = "${WordsHome.effortShort(e)} effort".replaceFirstChar { it.uppercase() }
    /** Null for one only a newer server knows: nothing is claimed of it. */
    fun caution(c: Caution): String? = c.takeIf { it != Caution.Unknown }?.let(WordsFreedom::name)
    fun cautionDoes(c: Caution): String = WordsFreedom.does(c)
    /** Shown with a way of working in which not everything is asked. */
    fun cautionWarning(c: Caution): String? = when (c) {
        Caution.SkipAsking -> "You find out afterwards. It can change or delete anything you can: this folder, this computer, whatever is signed in on it."
        Caution.OwnJudgement -> "What counts as risky is its own judgement, and that can differ from yours."
        else -> null
    }

    // ---- before it stops asking: what stands at stake here (PROTOCOL §4.4), a line each

    fun atStake(a: AtStake): List<String> = buildList {
        if (a.noRepository) add("What it overwrites or deletes here is lost: the folder isn't a git repository.")
        a.uncommittedFiles?.takeIf { it > 0 }?.let { add(if (it == 1) "1 changed file isn't committed. If it is lost, it can't be restored." else "$it changed files aren't committed. If they are lost, they can't be restored.") }
        a.unpushedCommits?.takeIf { it > 0 }?.let { add(if (it == 1) "1 commit exists on this computer only." else "$it commits exist on this computer only.") }
        if (a.pushesTo.isNotEmpty()) add("From here it can push to ${WordsHome.names(a.pushesTo.map(Visible::line))}.")
        if (a.signedIn.isNotEmpty()) add("Signed in on this computer, and usable by it: ${WordsHome.names(a.signedIn.map(Visible::line))}.")
        a.notKnown.distinct().forEach { add(when (it) {
            AtStake.NotKnown.Repository -> "Whether anything here would be lost for good couldn't be found out in time."
            AtStake.NotKnown.Pushes -> "Where it could push to couldn't be found out in time."
            AtStake.NotKnown.SignIns -> "Which sign-ins it can use couldn't be found out in time."
            AtStake.NotKnown.Unknown -> "One thing about this folder couldn't be found out."
        }) }
        add("It can reach the whole network.")
        add("“Stop” ends its turn at any moment.")
    }.distinct()
    const val atStakeTitle = "At risk here"
    /** Another way to the same work, with less at stake; null for one only a newer server knows. */
    fun safer(s: AtStake.Safer): String? = when (s) {
        AtStake.Safer.Copy -> "Work on a copy instead"
        AtStake.Safer.Isolated -> "Start an isolated session instead"
        AtStake.Safer.Unknown -> null
    }
    fun saferMeans(s: AtStake.Safer): String? = when (s) {
        AtStake.Safer.Copy -> "It doesn't ask there either, and your folder stays as it is until you apply the changes."
        AtStake.Safer.Isolated -> "It doesn't ask there either: it can reach only its own copy and what you give it."
        AtStake.Safer.Unknown -> null
    }

    // ---- what the program blocked after a turn
    const val blockedTitle = "Allow what was denied?"
    fun blockedBy(b: TerminalMenu.AllowBlocked.By) = when (b) {
        TerminalMenu.AllowBlocked.By.OwnJudgement -> "Auto mode denied it as too risky"
        TerminalMenu.AllowBlocked.By.NetworkRule -> "A network rule denied it"
        TerminalMenu.AllowBlocked.By.Unknown -> "The agent denied it"
    }
    fun blockedChoice(c: TerminalMenu.AllowBlocked.Choice) = when (c) {
        TerminalMenu.AllowBlocked.Choice.Once -> WordsHome.allow
        TerminalMenu.AllowBlocked.Choice.ThisSession -> "Allow for this session"
        TerminalMenu.AllowBlocked.Choice.Always -> WordsTalkFrame.always
        TerminalMenu.AllowBlocked.Choice.Leave, TerminalMenu.AllowBlocked.Choice.Unknown -> "Keep denied"
    }
    fun blockedDoes(c: TerminalMenu.AllowBlocked.Choice) = when (c) {
        TerminalMenu.AllowBlocked.Choice.Once -> "Runs this time. Next time it is denied again."
        TerminalMenu.AllowBlocked.Choice.ThisSession -> "Runs without asking until this session ends."
        TerminalMenu.AllowBlocked.Choice.Always -> "Runs without asking in every session from now on."
        TerminalMenu.AllowBlocked.Choice.Leave, TerminalMenu.AllowBlocked.Choice.Unknown -> "It doesn't run."
    }
    const val allowAlwaysOwner = "Always allow this, without asking again?"

    fun onlyWatched(): String = "Only its own terminal can do this: here you can only watch."
    fun controlUnknown(): String = "Whether messages from here reach it isn't known yet."
    fun nameComing(name: String): String = "Renamed to “$name” once this turn is over."
    fun headerWhere(project: String, server: String?, id: String?): String = listOfNotNull(project, server, id).filter { it.isNotBlank() }.joinToString(" · ")
    fun headerSpoken(title: String, project: String, server: String, extra: String?): String =
        listOf(title.ifBlank { "Session" }, project.takeIf { it.isNotBlank() }?.let { "in $it" }, server.takeIf { it.isNotBlank() }?.let { "on $it" }, extra).filterNotNull().joinToString(", ")
    fun sessionInHistory(folderAway: Boolean): String = if (folderAway) "Completed, and its folder is gone. The conversation can still be read." else "Completed. The conversation can still be read."
    fun sessionGone(): String = "This session is gone from its computer. Go back to the list."
    fun sessionNotOnList(): String = "The computer doesn't list this session at the moment."
    fun sessionLooking(): String = "Loading the session…"

    fun background(running: Int, cantTell: Int): String = listOfNotNull(
        if (running > 0) WordsHome.background(running) else null,
        if (cantTell > 0) "$cantTell not known" else null,
    ).joinToString("; ")
    /** Of the agent's own list. [now]: it is on one of them, which isn't counted. */
    fun stillToCome(n: Int, now: Boolean): String? = when { n == 0 -> null; now -> "$n more after this"; else -> "$n pending" }
    fun andMore(n: Int): String = "and $n more"
    fun helperState(s: HelperState): String = helperStateWord(s.wire)
    fun helperStateWord(s: String): String = when (s) {
        "running" -> "working"; "succeeded" -> "completed"; "failed" -> "failed"; "stopped" -> "stopped"; "ended_unknown" -> "ended, without saying how"
        else -> "needs a newer app"
    }
    fun helperReadOnly(): String = "You are watching a sub-agent. Only the main agent can message it."
    /** Its helpers, each counted for itself. */
    fun workflow(running: Int, done: Int, failed: Int): String = listOfNotNull("$running working".takeIf { running > 0 }, "$done completed".takeIf { done > 0 }, "$failed failed".takeIf { failed > 0 })
        .joinToString(", ").ifEmpty { "not started yet" }
    fun workSpoken(word: String?, doing: String?, turnSeconds: Long?): String =
        listOfNotNull(word ?: "Working", doing, turnSeconds?.let { "for ${seconds(it)}" }).joinToString(", ")
    fun stopAtTerminal(): String = "To stop it, press Esc in its terminal on the computer. From here that isn't possible."
    fun alreadyStopped(): String = "It had already stopped."

    // ---- the chat

    fun chatNotHeld(name: String, desktop: Boolean = false): String = "Can't be read right now: this conversation is on ${named(name)}, which can't be reached, and not on ${nebrio.platform.Here.the(desktop)}."
    fun chatCouldNotFetch(): String = "The conversation couldn't be loaded. It loads as soon as the computer answers."
    fun chatEmpty(): String = "No messages yet."
    fun chatAsItWas(lastAt: LocalAt?, now: LocalAt): String = if (lastAt == null) "As last seen. No connection now." else "As seen ${at(lastAt, now)}. No connection now."
    fun atStart(): String = "Start of the conversation."
    fun olderNotFetched(): String = "Earlier messages couldn't be loaded."
    fun newBelow(n: Int): String = if (n == 1) "1 new message" else "$n new messages"
    fun from(f: String): String = when (f) { "phone" -> "by phone"; "desktop" -> "by the desktop app"; "scheduled" -> "scheduled"; "terminal" -> "typed in the terminal"; "other_device" -> "by another device"; "notification" -> "by a notification"; else -> "from elsewhere" }
    /** Where a command of the `/` list comes from, in words (the server's `from`). */
    fun commandFrom(f: String): String = when (f) {
        "own" -> "Yours"; "project" -> "The project's"; "plugin" -> "A plugin's"; "tool_server" -> "An MCP server's"
        "agent" -> "The agent's"; else -> "From elsewhere"
    }
    fun personSpoken(text: String): String = "You said: $text"
    fun replySpoken(text: String, writing: Boolean): String = (if (writing) "Writing: " else "The agent said: ") + text
    fun thought(s: Int?): String = if (s == null) "Thought" else "Thought for ${seconds(s.toLong())}"
    fun attachmentUnknown(): String = "A file"
    fun stepState(s: StepState): String = when (s) {
        StepState.Running -> "running"; StepState.Succeeded -> "completed"; StepState.Failed -> "failed"; StepState.Stopped -> "stopped"; StepState.Unknown -> "how it ended isn't known"
    }
    fun stepSpoken(summary: String, s: StepState): String = "$summary, ${stepState(s)}"
    fun readAmount(lines: Long?, bytes: Long?): String = listOfNotNull(lines?.let { if (it == 1L) "1 line" else "$it lines" }, bytes?.let(::bytes)).joinToString(", ") + " read"
    fun changeCounts(added: Int, removed: Int): String = "+${WordsCommon.count(added.toLong())} −${WordsCommon.count(removed.toLong())}"
    private fun workWord(k: WorkKind, n: Int): String = when (k) {
        WorkKind.Read -> if (n == 1) "1 file read" else "$n files read"
        WorkKind.Search -> if (n == 1) "1 search" else "$n searches"
        WorkKind.Fetch -> if (n == 1) "1 web page read" else "$n web pages read"
        WorkKind.Edit -> if (n == 1) "1 edit" else "$n edits"
        WorkKind.Write -> if (n == 1) "1 file written" else "$n files written"
        WorkKind.Run -> if (n == 1) "1 command run" else "$n commands run"
        WorkKind.Helper -> if (n == 1) "1 sub-agent started" else "$n sub-agents started"
        WorkKind.Todo -> "tasks updated"
        WorkKind.ToolServer -> if (n == 1) "1 MCP tool call" else "$n MCP tool calls"
        else -> if (n == 1) "1 other step" else "$n other steps"
    }
    fun foldCounts(c: Map<WorkKind, Int>): String = c.entries.sortedByDescending { it.value }.joinToString(", ") { workWord(it.key, it.value) }.replaceFirstChar { it.uppercase() }
    fun foldSpoken(c: Map<WorkKind, Int>): String = "${WordsCommon.plural(c.values.sum().toLong(), "step")}: ${foldCounts(c)}"
    fun askStillOpen(): String = "Needs your answer"
    fun askEnded(): String = "Ended without an answer"
    fun settledRecord(s: AskSettlement, desktop: Boolean = false): String = outcome(s.outcome) + by(s, desktop)
    /** What came of it: what holds from then on (LISTS 19.5). */
    private fun outcome(o: SettledOutcome): String = when (o) {
        SettledOutcome.AllowedOnce -> "Approved"; SettledOutcome.AllowedAlways -> "Always allowed"; SettledOutcome.AllowedLookups -> "Reading allowed"
        SettledOutcome.Refused -> "Denied"; SettledOutcome.Answered -> "Answered"; SettledOutcome.Declined -> "Skipped"
        SettledOutcome.PlanApproved -> "Plan approved"; SettledOutcome.KeptPlanning -> "Kept planning"; SettledOutcome.StoppedUnanswered -> "No answer in time, so it stopped"
        SettledOutcome.Gone -> "No longer asked"; SettledOutcome.Unknown -> "Answered"
    }
    private fun by(s: AskSettlement, desktop: Boolean = false): String = if (s.outcome == SettledOutcome.StoppedUnanswered || s.outcome == SettledOutcome.Gone) "" else when (s.by) {
        SettledBy.ThisDevice -> " on ${nebrio.platform.Here.this_(desktop)}"
        SettledBy.OtherDevice -> s.deviceName?.let { " on $it" } ?: " on another device"
        SettledBy.Computer -> " at the computer"
        SettledBy.Rule -> " by a permission rule"
        else -> ""
    }
    fun event(what: String, by: String?, says: String?): String {
        val who = when (by) { "person" -> " by you"; "other_session" -> " by another session"; "agent_software" -> " by the agent"; else -> "" }
        val base = when (what) {
            "stopped" -> "Stopped$who"
            "condensed" -> "Compacted$who: from here on its context is a summary of what came before"
            "limit_reached" -> "Usage limit reached"
            "limit_lifted" -> "Usage limit reset"
            "message_returned" -> "The agent hasn't read this message: it is back in the message box"
            "started_again" -> "Continued"
            "retrying" -> "Retrying"
            "account_notice" -> "About the account"
            "set_aside" -> "Files set aside"
            "not_sent" -> "Something here couldn't be shown"
            "copied_from" -> "Copied from another conversation"
            "moved_from" -> "Moved here from another conversation"
            "model_changed" -> "Model changed$who"
            "went_back_here" -> "Rewound to here$who"
            else -> WordsHome.newer
        }
        // For these the server's sentence says the whole of it.
        return if (says.isNullOrBlank()) base else if (what == "not_sent" || what == "started_again" || what == "message_returned") says else "$base: $says"
    }
    fun linkSite(w: LinkTarget.Web): String = "Opens ${w.site}" + (w.notTheSite?.let { ". The “$it” before the @ isn't the site" } ?: "")

    // ---- asks

    fun askTitle(a: Ask): String = when (a) {
        is Ask.Outside -> when (a.what) {
            Ask.Outside.What.Helper -> "Let a sub-agent work outside, on the computer itself?"
            Ask.Outside.What.Workflow -> "Let a workflow run outside, on the computer itself?"
            Ask.Outside.What.MoreWork, Ask.Outside.What.Unknown -> "Let more work happen outside, on the computer itself?"
        }
        is Ask.Plan -> "Approve this plan?"
        is Ask.Questions -> if (a.questions.size == 1) "Question" else "${a.questions.size} questions"
        is Ask.Tool -> when (a.action) {
            is ToolAction.Run -> "Run this command?"; is ToolAction.Edit -> "Change this file?"; is ToolAction.Write -> "Write this file?"
            is ToolAction.Fetch -> "Open this web page?"; is ToolAction.Read -> "Read this file?"; else -> "Use ${a.tool}?"
        }
        is Ask.Unrecognised -> WordsHome.newer
    }
    fun askWhy(text: String, fromAgent: Boolean): String = if (fromAgent) "It says: “$text”" else text
    fun outsideMeans(): String = "Everything else here is isolated; this wouldn't be. If you approve, it may do whatever the agent itself may, this one time."
    fun outsideAtTerminal(): String = "See it at the computer: only part of the task came through, and a part can't be approved."
    fun outsideTask(): String = "Its task, in the agent's words"
    /** The app's own sentence first, then the agent's claim, marked as one (PROTOCOL.md §11.3). */
    fun outsideWhy(need: Ask.Outside.Need?, reason: String?): String? = listOfNotNull(when (need) {
        null, Ask.Outside.Need.Unknown -> null
        Ask.Outside.Need.Docker -> "The agent gives as a reason that it needs Docker."
        Ask.Outside.Need.RealFolder -> "The agent gives as a reason that a copy of the folder won't do."
        Ask.Outside.Need.HomeNetwork -> "The agent gives as a reason that it needs your home network."
        Ask.Outside.Need.SignIn -> "The agent gives as a reason that it needs one of your sign-ins."
    }, reason?.takeIf { it.isNotBlank() }?.let { askWhy(it, true) }).takeIf { it.isNotEmpty() }?.joinToString(" ")
    fun actionRun(): String = "Command"
    fun actionEdit(): String = "Change to"
    fun actionWrite(size: String): String = "New content, $size"
    fun actionFetch(): String = "Web page"
    fun actionRead(): String = "File"
    fun actionUnknown(tool: String): String = tool
    /** The buttons (LISTS 19.5). [looksIn]: the folder a yes to looking would cover; the button always names it. */
    fun answerLabel(k: AnswerKind, looksIn: String? = null): String = when (k) {
        AnswerKind.AllowOnce -> WordsHome.allow; AnswerKind.Refuse -> WordsHome.refuse; AnswerKind.AllowAlways -> WordsTalkFrame.always
        AnswerKind.AllowLookups -> "Allow reading in ${looksIn?.let(::folderName) ?: "its folder"} for this session"
        AnswerKind.Answer -> "Send"; AnswerKind.Decline -> "Skip"
        AnswerKind.PlanIsGood -> "Approve plan"; AnswerKind.PlanOn -> "Keep planning"; AnswerKind.Unknown -> WordsHome.newer
    }
    private fun folderName(path: String): String = Visible.line(path.trimEnd('/').substringAfterLast('/').ifEmpty { path })
    fun answerDoes(k: AnswerKind, a: Ask): String = when (k) {
        AnswerKind.AllowOnce -> "This one time. Next time it asks again."
        AnswerKind.Refuse -> "It doesn't run. The agent is told and looks for another way."
        AnswerKind.AllowAlways -> "Adds a permission rule. What the rule covers runs without asking from then on."
        AnswerKind.AllowLookups -> "Reading and searching in ${(a as? Ask.Tool)?.looksIn?.let(Visible::line) ?: "its folder"} and below need no approval until the session ends. Nothing is changed by them."
        AnswerKind.Answer -> "It gets your answer and continues."
        AnswerKind.Decline -> "It continues without an answer."
        AnswerKind.PlanIsGood -> "It starts working on the plan."
        AnswerKind.PlanOn -> "It revises the plan and changes nothing yet."
        AnswerKind.Unknown -> ""
    }
    /** [since]: when it was asked. The first two are another server's: with ours no question has an end. */
    fun silence(s: Silence, now: LocalAt, since: LocalAt, local: (At) -> LocalAt): String? = when (s) {
        is Silence.Refused -> "Denied by itself ${local(s.at).let { if (it <= now) "now" else "in ${seconds((it - now) / 1000)}" }}, unless you answer."
        is Silence.TerminalKeeps -> "You can answer here until ${clockTime(local(s.at), now)}. Afterwards only its terminal can."
        // That it waits, and since when, the session's band says.
        Silence.Waits -> null
        is Silence.Unrecognised -> null
    }
    fun leftStack(): String = "From earlier: it has moved on since."
    fun answerAtTerminal(): String = "This one is answered in its terminal, on the computer."
    fun askFromNewer(): String = "A newer app can show this question. Until then, answer it at the computer."
    fun askAloud(a: Ask): String = askTitle(a) + " " + a.short.text
    fun askBelowAloud(whose: String, words: String): String = nebrio.manage.WordsCommon.sentences(whose, words)
    fun answerEveryQuestion(): String = "One of them has no answer yet."
    fun answerTaken(k: AnswerKind): String = when (k) {
        AnswerKind.Refuse -> outcome(SettledOutcome.Refused); AnswerKind.AllowOnce -> outcome(SettledOutcome.AllowedOnce); AnswerKind.AllowAlways -> outcome(SettledOutcome.AllowedAlways)
        AnswerKind.AllowLookups -> outcome(SettledOutcome.AllowedLookups); AnswerKind.PlanIsGood -> outcome(SettledOutcome.PlanApproved); AnswerKind.PlanOn -> outcome(SettledOutcome.KeptPlanning)
        AnswerKind.Decline -> outcome(SettledOutcome.Declined); else -> outcome(SettledOutcome.Answered)
    }
    fun answeredElsewhereShort(): String = "Already answered"
    fun settledElsewhere(s: AskSettlement, desktop: Boolean = false): String = "Already answered. ${settledRecord(s, desktop)}."
    fun askGone(): String = "It no longer asks this. Nothing was sent."
    fun askMovedOn(): String = "Nothing was sent: it asks something else by now. Read it again."
    fun answerNotOffered(): String = "Nothing was sent: this question doesn't take that answer."
    fun alreadyOnItsWay(): String = "It is already on its way."
    fun answerNotKnown(): String = "Your answer may not have arrived, so the question is shown again. Check whether the session has moved on."
    fun lastingNotHere(): String = "“${WordsTalkFrame.always}” is only offered in the app, where the whole command is shown."
    fun openToAnswer(): String = "Open the app to answer."
    fun cutAtTerminal(): String = "Only part of it came through. Approve it in its terminal, where all of it is shown."
    fun notWholeCantAllow(): String = "Only part of it came through, and a part can't be approved."
    fun desktopOpenToAllow(): String = "Hidden characters were found in this. See it in the app before you approve it."
    fun allowManyLabel(n: Int, leftOut: Int): String = "Approve all $n" + if (leftOut > 0) ". $leftOut more need a look of their own" else ""
    fun allowedMany(allowed: Int, notDone: Int): String = "$allowed approved" + if (notDone > 0) "; $notDone had changed or ended before" else ""

    fun menuChanged(): String = "Nothing was chosen: the menu has changed."
    fun menuNotKnown(): String = "Check the menu before you press again: your choice may have arrived or not."
    fun menuAtTerminalWatched(): String = "Choose at its terminal: here you can only watch this session."
    fun menuUnreadable(): String = "There is a choice to make, but it can't be read from here. Its terminal shows it."
    fun menuMore(): String = "There is more to choose from in its terminal."
    fun menuSpoken(m: TerminalMenu.Choices): String = m.question.text + ". " + m.options.joinToString(", ") { it.label.text }

    // ---- the box

    fun nothingToSend(): String = "The message box is empty."
    fun messageTooLong(max: Int): String = "Too long for one message: ${WordsCommon.count(max.toLong())} characters fit."
    fun tooManyFiles(n: Int): String = "One message takes $n files. Send the others with the next."
    fun attachNeedsConnection(name: String): String = "Can't reach ${named(name)}, and files go there at once. Add them when it is back."
    fun fileUnreadable(name: String, desktop: Boolean = false): String = "${nebrio.platform.Here.This(desktop)} doesn't let Nebrio read “$name”."
    fun fileEmpty(name: String): String = "There is nothing in “$name”."
    fun fileTooLarge(name: String, size: Long, limit: Long): String = "“$name” has ${bytes(size)}. Up to ${bytes(limit)} go with a message."
    fun uploadFailedFirst(): String = "Can't send yet: a file hasn't been uploaded."
    fun uploadFailed(says: String): String = "Upload failed: $says"
    fun uploadUnknown(): String = "Upload not confirmed"
    fun uploaded(): String = "Ready"
    fun uploading(sent: Long, size: Long): String = if (size <= 0) "Uploading" else "Uploading, ${(sent * 100 / size).coerceIn(0, 100)}%"
    fun sharedWaits(): String = "Goes with the message"
    fun onComputer(): String = "On the computer"
    fun sessionEndedStartNew(): String = "This session is completed. What is in the message box can start a new one."
    fun watchedCantType(): String = "Here you can only watch this session. Resume it to write to it, or type in its terminal."
    fun laterNotOnServer(): String = "This computer is too old to hold a message until later. Update Nebrio there."
    fun commandAtTerminal(name: String): String = "Type ${SlashCommands.written(name)} in its terminal: it only works there."
    fun signsOutEverywhere(text: String): String = "${SlashCommands.nameAndRest(text)?.let { SlashCommands.written(it.name) } ?: text.substringBefore(' ')} signs the agent out for every session on that computer. If that is what you want, send it once more."
    fun noCommandsHere(): String = "This agent has no commands."
    /** A command that needs words after its name, sent without them. */
    fun commandNeedsWords(name: String, takes: String?): String = "Say more after ${SlashCommands.written(name)}: ${takes ?: "what it is about"}."
    fun noCommandMatches(): String = "No command matches. Send it as typed, or go back to / for the whole list."
    fun willWaitForComputer(name: String): String = "You can write: it is sent once ${named(name)} is connected."
    fun lostByComputer(): String = "The computer no longer has this message, and the conversation doesn't show it. Put it in the message box to send it again."
    fun conversationMoved(): String = "Not delivered: a newer session has replaced the one you wrote to. Cancel the message, then send it there."
    fun terminalHasWords(words: String): String = "There is unsent text in the terminal: “$words”. Your message can replace it."
    fun outboxState(s: OutboxMessage.State, live: Boolean, later: Boolean): String = when (s) {
        OutboxMessage.State.Waiting -> if (later) "Scheduled" else if (live) "Sending" else "Sent once the computer is connected. After 12 hours you are asked first"
        OutboxMessage.State.Overslept -> "The computer was offline for long. Still send this?"
        OutboxMessage.State.Sending -> "Sending"
        OutboxMessage.State.NotKnown -> if (live) "Checking whether it arrived" else "May have arrived. Checked once the computer is connected"
        OutboxMessage.State.KeptByServer -> "Queued on the computer"
        is OutboxMessage.State.Refused -> refusal(s.refusal)
        is OutboxMessage.State.SessionGone -> "Not sent: the session ended first"
        is OutboxMessage.State.Moved -> "Held back: the conversation has moved to a new session"
        is OutboxMessage.State.TerminalHasWords -> "Held back: somebody is typing in the terminal"
    }
    fun later(l: Later, local: (At) -> LocalAt, now: LocalAt): String = when (l) {
        Later.NextRest -> WordsTalkFrame.laterNextRest
        Later.LimitLifts -> WordsTalkFrame.laterLimitLifts
        is Later.AtTime -> at(local(l.at), now).replaceFirstChar { it.uppercase() }
        is Later.Unrecognised -> "Later"
    }
    fun queueWhere(q: QueuedMessage, local: (At) -> LocalAt, now: LocalAt): String {
        val base = if (q.where == QueuedMessage.Where.AgentQueue) "The agent takes it next" else when (q.heldBecause) {
            QueuedMessage.HeldBecause.AskOpen -> "Queued until its question is answered"
            QueuedMessage.HeldBecause.MenuOpen -> "Queued until a choice is made in the terminal"
            QueuedMessage.HeldBecause.TurnRunning -> "Queued until this turn is over"
            QueuedMessage.HeldBecause.Later -> q.later?.let { "Queued: " + later(it, local, now).replaceFirstChar { c -> c.lowercase() } } ?: "Queued for later"
            QueuedMessage.HeldBecause.BehindHeld -> "Queued after the one before it, which is being edited"
            QueuedMessage.HeldBecause.MayHaveArrived -> "Check the chat first: the agent may have this. It is sent again only if you open it and send it"
            else -> "Queued on the computer"
        }
        return base + (q.heldBy?.let { ". ${it.deviceName} is changing it" } ?: "")
    }
    fun queueEditNotOnServer(): String = "This computer is too old to change a message that waits. Update Nebrio there."
    fun queueAgentHasIt(): String = "The agent has read this already."
    fun queueNotChangeable(): String = "Too late to change this one."
    fun queueHeldBy(name: String): String = "$name is changing it."
    fun sideNotOnServer(): String = "This computer is too old for side questions. Update Nebrio there."
    fun sideOneAtATime(): String = "Wait for the answer to your last question, then ask the next."
    fun sideState(s: SideQuestion.State): String = when (s) {
        SideQuestion.State.Asking -> "Sending…"; SideQuestion.State.Answering -> "Answering…"; SideQuestion.State.Answered -> "Answered"
        SideQuestion.State.Failed -> "No answer came"; SideQuestion.State.AnsweredElsewhere -> "Its answer went to another device"
    }
    fun promptsFull(): String = "${WrittenNumbers.of(Limits.SAVED_PROMPTS).replaceFirstChar { it.uppercase() }} prompts can be saved. Remove one to make room."

    // ---- changing

    fun nameRule(max: Int): String = "A name has 1 to $max characters."
    fun nameLater(): String = "It is renamed once this turn is over."
    /** From when a change holds (LISTS 19.6). */
    fun applies(w: ChangeTaken.TurnUnderway): String? = when (w) {
        ChangeTaken.TurnUnderway.Follows -> "From here on."
        ChangeTaken.TurnUnderway.KeepsOld -> "Takes effect from the next turn."
        ChangeTaken.TurnUnderway.Unknown -> null
    }
    /** One word for each thing the person would otherwise wonder about, as the server's own question has it. How much goes is no reason for or against it, so nothing is counted. */
    fun goBackPreview(willStop: List<String>, filesKeep: Boolean): String = listOfNotNull(
        if (filesKeep) "Kept: all changes in files." else null,
        "Removed: the conversation from this message on.",
        if (willStop.isNotEmpty()) "Stopped: ${WordsHome.names(willStop.map(Visible::line))}." else null,
        "Yours to edit: this message, in the message box.",
    ).joinToString("\n")
    fun bothRemain(): String = "You have both now: this one and the original."
    fun movedAsCopy(): String = "A copy was made. This one stays where it was."
    fun stillInTerminal(): String = "Removed from the list, but still running in its terminal."
    fun endOnlyJobs(): String = "End it in its terminal: from here only sessions the computer runs by itself can be ended."
    fun watchedPickUpFirst(): String = "Resume it first: until then you can only watch it from here."
    fun providersClaudeOnly(): String = "Other providers are for sessions of Claude Code."
    fun defaultModel(label: String): String = "Default ($label)"
    fun modelNotes(m: ModelChoice): String? = listOfNotNull(
        m.weekAtLimit?.takeIf { it }?.let { "weekly limit reached" },
        m.weekUsedPercent?.takeIf { m.weekAtLimit != true }?.let { "$it% of the week used" },
        if (m.free) "costs nothing" else null,
        if (m.hasNewer) "older" else null,
    ).joinToString(", ").ifEmpty { null }
    fun toolsNotRead(): String = "Your MCP servers couldn't be listed right now."
    fun modelsNotRead(): String = "The models couldn't be listed right now. The agent uses its default."
    fun confirmYes(k: Confirmation.Kind): String = when (k) {
        Confirmation.Kind.EndJob -> "End session"; Confirmation.Kind.InterruptWork -> "Interrupt"; Confirmation.Kind.GoBack -> "Rewind"
        Confirmation.Kind.TakeOffRunningJob -> "Remove"; Confirmation.Kind.PaidModel, Confirmation.Kind.PaidProvider -> "Use paid usage"
        Confirmation.Kind.SkipAskingMode -> "Choose “${WordsFreedom.name(nebrio.model.accounts.Caution.SkipAsking)}”"; Confirmation.Kind.OtherAccount, Confirmation.Kind.OtherEntry, Confirmation.Kind.HandOver -> "Switch"; else -> "Continue"
    }
    fun confirmNo(): String = "Cancel"
    /** Where a conversation went, the same in a list, a refusal and a notice. [to]: the agent it moved to. */
    fun continuedAs(h: SessionMove.How, to: AgentKind? = null): String = when (h) {
        SessionMove.How.WentBack -> "This was rewound. Continue in the conversation started from there."
        SessionMove.How.Cleared -> "This was cleared. Continue in the conversation started after it."
        SessionMove.How.MovedAgent -> "${if (to == null || to == AgentKind.Unknown) "The other agent" else agent(to)} has taken this over. Continue in its session."
        SessionMove.How.Copied -> "This was removed from the list. Continue in its copy."
        SessionMove.How.MovedProvider -> "This moved to another provider. Continue in the session under its name."
        SessionMove.How.MovedAccount -> "This moved to another account. Continue in the session under its name."
        SessionMove.How.Unknown -> "A newer session has replaced this. Continue in the one started last."
    }
    fun cameFrom(h: SessionMove.How): String = when (h) {
        SessionMove.How.WentBack -> "Started by rewinding an earlier conversation."
        SessionMove.How.Cleared -> "Started when an earlier conversation was cleared."
        SessionMove.How.MovedAgent -> "Switched from the other agent."
        SessionMove.How.Copied -> "Started as a copy of another conversation."
        SessionMove.How.MovedProvider -> "Moved from another provider."
        SessionMove.How.MovedAccount -> "Moved from another account."
        SessionMove.How.Unknown -> "Started from another conversation."
    }
    /** The share alone, for the band after its key "Context". */
    fun memoryBrief(p: Int, certain: Boolean): String = (if (certain) "" else "about ") + "$p%"
    fun memoryShare(p: Int, certain: Boolean): String = "Context ${memoryBrief(p, certain)} used"
    fun memoryUnknown(why: String): String = if (why == "just_condensed") "Context not known until the next reply: it was just compacted." else "Context not known yet."
    fun usesPlanWindows(): String = "Counts toward the plan's usage limits."

    // ---- a session that stands still: first what the person has to do or not (LISTS 19.3, 19.4), as Home's card has it

    /** A trouble the app has no word for: a title, so without its full stop. What the server said of it, or what to do, stands below. */
    fun troubleUnknown(a: AgentKind): String = "${agent(a)} has a problem, cause not known"
    /** What the agent lacks: a title, so without its full stop. */
    fun accountSays(a: AgentKind, t: AccountHindrance, says: String?, local: (At) -> LocalAt, now: LocalAt): String =
        WordsHome.trouble(agent(a), t, says?.let(Visible::line)) { clockTime(local(it), now) }.removeSuffix(".")
    fun signIn(): String = WordsHome.signIn
    fun openAccounts(): String = nebrio.manage.WordsAccounts.openAccounts
    fun modelWallTitle(label: String): String = "$label isn't available"
    /** Only why, or until when: that another model may be chosen is the button beside it. */
    fun modelWall(why: Wall.Model.Why, ends: LocalAt?, now: LocalAt): String = when (why) {
        Wall.Model.Why.WeekUsed -> "Its usage limit resets ${ends?.let { WordsCommon.inSentence(clockTime(it, now)) } ?: "with the next week"}."
        Wall.Model.Why.NotInPlan -> "Your plan doesn't include it."
        Wall.Model.Why.NeedsCredits -> "It needs extra usage, which the plan doesn't have."
        Wall.Model.Why.Unknown -> "Until when and why isn't known."
    }
    fun otherModel(): String = "Choose another model"
    fun byAnotherProvider(): String = nebrio.manage.WordsAccounts.moveToProvider
    fun providerWallTitle(name: String): String = "$name has a problem"
    fun providerTroubleShort(k: ProviderHindrance.Kind): String = when (k) {
        ProviderHindrance.Kind.KeyTurnedDown -> "needs another key"; ProviderHindrance.Kind.AddressWrong -> "its address doesn't lead to a service for this agent"
        ProviderHindrance.Kind.Empty -> "needs credit"; ProviderHindrance.Kind.CapReached -> "reached your spending limit"
        ProviderHindrance.Kind.Paused -> "is overloaded"; ProviderHindrance.Kind.Silent -> "doesn't answer"; ProviderHindrance.Kind.Other -> "has a problem of its own"
        ProviderHindrance.Kind.Unknown -> "can't be used at the moment"
    }
    fun providerSays(k: ProviderHindrance.Kind, until: LocalAt?, now: LocalAt): String = when (k) {
        ProviderHindrance.Kind.KeyTurnedDown -> "Enter a new key: the old one is no longer accepted."
        ProviderHindrance.Kind.AddressWrong -> "On its own site, find the address it gives for this agent, and enter that one."
        ProviderHindrance.Kind.Empty -> "Add credit there. What was there is used up."
        ProviderHindrance.Kind.CapReached -> "Raise the spending limit you set there. It is reached."
        ProviderHindrance.Kind.Paused -> "It is overloaded and takes no more requests for a while."
        ProviderHindrance.Kind.Silent -> "It doesn't answer."
        ProviderHindrance.Kind.Other, ProviderHindrance.Kind.Unknown -> "The problem is on its side."
    } + (until?.let { " It should be back ${at(it, now)}." } ?: "")
    fun providerGoneTitle(name: String): String = "$name was removed"
    fun providerGone(): String = "Choose another provider; the conversation stays."
    fun stopUnknown(): String = "A newer app can say what keeps it."
    /** [maySleep]: the computer may be asleep when the moment comes, and then nothing starts by itself. */
    fun willGoOn(c: WhatNext.ByItself, at: LocalAt?, now: LocalAt, maySleep: Boolean = false): String =
        WordsHome.startsAgain(c, at?.let { clockTime(it, now) }) + if (maySleep) " If the computer is asleep then, it waits for you to resume it." else ""
    /** Why it doesn't start by itself is the server's to say; until when the person can start it stands after that. */
    fun ready(c: WhatNext.Ready, lapses: LocalAt, now: LocalAt): String = WordsCommon.sentences(c.says, "Resume it by ${WordsCommon.inSentence(clockTime(lapses, now))}.")
    fun somethingFirst(f: PutRightFirst): String = WordsHome.first(f)
    fun notFromHere(says: String?): String = "Only its own terminal can resume it." + (says?.let { " There it says: “$it”" } ?: "")
    fun startNow(): String = "Resume now"
    fun callOff(): String = "Keep it stopped"
    fun arrange(): String = "Resume automatically"
    fun stopSpoken(title: String, lines: List<String>, carry: String?): String = WordsCommon.sentences(listOf(title) + listOfNotNull(carry) + lines)

    // ---- starting

    /** What the server's standard means today, for a model or an effort that is left to it. */
    fun standardNow(label: String): String = "Default ($label)"
    fun pickServer(): String = "Computer"
    fun takeFolder(): String = "Folder"
    fun pickCaution(): String = "Permission mode"
    fun noAgentReady(): String = "Set up an agent on this computer first. None is ready."
    fun agentNotReady(a: AgentKind): String = "${agent(a)} isn't set up on this computer."
    fun sealedNoFiles(desktop: Boolean = false): String = "Start it first, then add files: an isolated session gets nothing from ${nebrio.platform.Here.the(desktop)} before it runs."
    fun sealedNote(max: Int): String = "It works in a container of its own and sees nothing else of the computer. You can let it read up to $max more folders."
    /** What a start set for later may reach, or has set besides, and this sheet can't change. */
    fun reachStays(): String = "It can reach less than the default. That stays so."
    fun restStays(): String = "More is set for this start than this page shows. That stays so."
    fun copyChangesNoOther(): String = "It works on a copy, and from there no other folder can be changed."
    fun homeNetworkImpossible(): String = "On this computer an isolated session can't be let into the home network."
    fun sealedImpossible(why: MachineCan.Sealed.Impossible.Why): String = when (why) {
        MachineCan.Sealed.Impossible.Why.NotLinux -> "Isolated sessions run on Linux only."
        MachineCan.Sealed.Impossible.Why.Container -> nebrio.sealing.WordsSealing.inContainer
        MachineCan.Sealed.Impossible.Why.NoContainerTool -> "Install Docker on the computer first: isolated sessions run in it."
        MachineCan.Sealed.Impossible.Why.TurnedOff -> "Isolated sessions are turned off on this computer."
        MachineCan.Sealed.Impossible.Why.CannotIsolateNetwork -> "This computer can't keep a session off its network."
        MachineCan.Sealed.Impossible.Why.Unknown -> "Isolated sessions don't run on this computer."
    }
    fun trustYes(): String = "Trust the folder"
    fun trustNo(): String = "Don't start"
    fun startFailed(says: String): String = (if ('\n' in says) "\n" else " ").let { "It didn't start. Your task is kept in “New session”.$it$says" }
    fun startNotKnown(): String = "Check the list before you press again: the session may be there already. Your task is kept in “New session”."
    fun projectNameEmpty(): String = "Enter a project name."
    fun projectNameLong(max: Int): String = "Too long: a project's name has up to $max characters."
    fun projectNameSlash(): String = "Leave out / and \\: the name is used for a folder."
    fun projectNameDot(): String = "Don't start with a dot: such folders are hidden."
    fun projectNameControl(): String = "This name has invisible characters in it. Type it again."

    // ---- the terminal

    fun terminalDidntOpen(): String = "The terminal couldn't be opened."
    fun terminalClosed(): String = "The connection to the terminal was lost."
    fun terminalEnded(why: String, desktop: Boolean = false): String = when (why) {
        "session_ended" -> "The terminal closed when its session was over."
        "device_removed" -> deviceRemoved(desktop)
        "closed_unwatched" -> "The terminal was closed because nobody had looked at it for a long time. The conversation can be resumed."
        "server_stopping" -> "Nebrio is being stopped on the computer."
        else -> "The terminal has ended."
    }
    /** The same wherever it is noticed: in a terminal, while speaking. */
    fun deviceRemoved(desktop: Boolean): String = "Pair again to get back in: ${nebrio.platform.Here.this_(desktop)} was removed on the computer."
    fun sizeFrom(s: String, desktop: Boolean = false): String = when (s) { "this_device" -> "As wide as ${nebrio.platform.Here.this_(desktop)}"; "computer" -> "As wide as on the computer"; "other_device" -> "As wide as on another device"; else -> "" }

    // ---- files

    fun filesClosed(): String = "The computer keeps this folder closed."
    /** A file the person sent from a device: the computer keeps it for the agent only. */
    fun uploadNotOpenable(): String = "You sent this along. The computer keeps it for the agent, and it can't be opened from here."
    fun fileNotOpenableName(): String = "Open it at the computer: its name has characters in it that can't be sent from here."

    /** A chat whose newest message is old ([ChatPart.QuietAfter]) says how old, so that it isn't read as fresh. */
    fun lastMessageAgo(millis: Long): String {
        val h = millis / 3_600_000L
        val d = millis / 86_400_000L
        return "Nothing new for " + when {
            d >= 2 -> "$d days"
            d == 1L -> "a day"
            h == 1L -> "an hour"
            else -> "$h hours"
        }
    }

    /** Sending later: a day to offer, by how far from today. */
    fun laterDay(index: Int, date: java.time.LocalDate): String = when (index) {
        0 -> "Today"
        1 -> "Tomorrow"
        in 2..6 -> date.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, Locale.UK) + " " + date.dayOfMonth
        else -> "${date.dayOfMonth} " + date.month.getDisplayName(java.time.format.TextStyle.FULL, Locale.UK)
    }
    fun laterChosen(index: Int, date: java.time.LocalDate, hour: Int, minute: Int): String = laterDay(index, date) + ", " + "%02d:%02d".format(hour, minute)
    fun laterPast(): String = "That time is past. Choose a later one."
    fun laterNote(desktop: Boolean = false): String = "Time on ${nebrio.platform.Here.this_(desktop)}."
    fun laterPick(): String = "Choose a day and a time."

    /** Choosing a model with a search. */
    fun modelsFound(n: Int, of: Int): String = "$n of $of models"
    fun noModelMatches(q: String): String = "No model matches “$q”."
    fun searchModels(): String = "Search models"

    // Handing over to the other agent: how much of this it may be told.
    const val tellTitle = "Carry over the conversation?"
    const val tellAll = "All of it"
    const val tellFrom = "From one of my messages on"
    const val tellNothing = "Nothing"
    const val tellNothingMeans = "It works in the same folder and starts with empty context."
    /** Before the server's own question, which names who reads it and how much it is. */
    const val tellMeans = "Keys and passwords are covered. You are asked once more before it reads anything."
    const val tellFromOlder = "Older messages show here once you have scrolled up to them in the chat."
    fun tellFromSpoken(words: String): String = "From “$words”"
}
