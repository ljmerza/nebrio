package nebrio.later

import nebrio.manage.WordsCommon
import nebrio.model.common.Refusal
import nebrio.model.schedules.ScheduleRun
import nebrio.model.schedules.ScheduleState
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.sessions.QueuedMessage
import nebrio.talk.Visible

/** What is set to go later: what will happen, when, and, if it doesn't, what is missing. Nobody is there at that moment, so all is said beforehand. */
object WordsLater {
    const val title = nebrio.home.WordsHomeFrame.iconCalendar
    const val nothing = "Nothing scheduled."
    const val message = "Message"
    const val start = "New session"
    const val unknownWhat = "Needs a newer app"
    const val change = "Edit"
    const val runNow = "Send now"
    const val startNow = "Start now"
    const val pause = "Pause"
    const val startAgain = "Resume"
    const val remove = "Remove"
    const val recall = "Cancel"
    const val open = "Open session"
    const val paused = "Paused"
    const val next = "Next"
    const val setTitle = "Send later"
    const val startTitle = "Start later"
    const val changeTitle = "Edit schedule"
    const val save = "Schedule"
    const val textLabel = message
    const val when_ = "When"
    const val timeLabel = "Time"
    const val dayLabel = "Day"
    const val once = "Once"
    const val limitLifts = "When the usage limit resets"
    const val daily = "Every day"
    const val weekdays = "Monday to Friday"
    const val chosenDays = "Custom days"
    const val wasSet = "Scheduled."
    const val wasRemoved = "Removed."
    const val wasPaused = "Paused."
    const val goesAgain = "Resumed."
    const val wasRun = "Sent."
    const val removeAsk = "Remove this?"
    const val removeSays = "It won't be sent, and can't be restored."
    const val yes = "Schedule"
    const val yesAgain = startAgain
    const val question = "Schedule this?"
    fun day(n: Int): String = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday").getOrElse(n - 1) { nebrio.home.WordsHome.newer }
    fun days(list: List<Int>): String = list.sorted().map { day(it) + "s" }.let { d -> if (d.size <= 1) d.joinToString("") else d.dropLast(1).joinToString(", ") + " and " + d.last() }

    /** How often; [at] is a single time in words, where it is known. */
    fun often(w: ScheduleWhen, at: String? = null): String = when (w) {
        is ScheduleWhen.AtTime -> if (at == null) "Once" else "Once, $at"
        is ScheduleWhen.LimitLifts -> "Once, when the usage limit of ${WordsCommon.agent(w.agent)} resets"
        is ScheduleWhen.Daily -> "Daily at ${w.time}"
        is ScheduleWhen.Weekdays -> "Monday to Friday at ${w.time}"
        is ScheduleWhen.Days -> "${days(w.days)} at ${w.time}"
        is ScheduleWhen.Unrecognised -> nebrio.home.WordsHome.newer
    }
    /** A server's time zone beside its times: its last part, plain ("New York time"). */
    fun zone(id: String): String = id.substringAfterLast('/').replace('_', ' ') + " time"
    fun yourTime(moment: String) = "$moment your time"
    const val zoneUnknown = "Times are the computer's own; its time zone isn't known."
    fun startsIn(project: String, agent: String) = "$agent in $project"
    fun inSession(name: String) = "To “$name”"
    const val sessionUnknown = "To a session that isn't shown"
    fun setBy(device: String) = "Set by ${Visible.line(device)}"
    fun files(n: Int) = "With ${WordsCommon.plural(n.toLong(), "file")}"

    fun waitingFor(w: ScheduleState.Due.WaitingFor): String = "Due; " + when (w) {
        ScheduleState.Due.WaitingFor.SessionBusy -> "sent when this turn is over"
        ScheduleState.Due.WaitingFor.AskOpen -> "sent after you have answered in the session"
        ScheduleState.Due.WaitingFor.WordsInTerminal -> "sent once the text in the session's terminal is gone"
        ScheduleState.Due.WaitingFor.Limit -> "sent when the usage limit resets"
        ScheduleState.Due.WaitingFor.AgentNotReady -> "sent once the agent is ready"
        ScheduleState.Due.WaitingFor.Memory -> "starts once there is enough memory"
        ScheduleState.Due.WaitingFor.Unknown -> "sent as soon as possible"
    }
    fun held(h: QueuedMessage.HeldBecause?): String = when (h) {
        QueuedMessage.HeldBecause.AskOpen -> "Sent after you have answered in the session"
        QueuedMessage.HeldBecause.MenuOpen -> "Sent after a choice is made in the session's terminal"
        QueuedMessage.HeldBecause.WordsInTerminal -> "Sent once the text in the session's terminal is gone"
        QueuedMessage.HeldBecause.TrustQuestion -> "Sent after you have said whether the folder can be trusted"
        QueuedMessage.HeldBecause.TurnRunning -> "Sent when this turn is over"
        QueuedMessage.HeldBecause.BehindHeld -> "Sent after the one before it"
        QueuedMessage.HeldBecause.MayHaveArrived -> "Check its session first: the agent may have this. It is sent again only if you send it"
        QueuedMessage.HeldBecause.Later, QueuedMessage.HeldBecause.Unknown, null -> "Sent as soon as possible"
    }
    const val nextRest = "Once, when this turn is over"
    fun stopped(why: ScheduleState.Stopped.Why, says: String): String = "Stopped: " + says.ifBlank { when (why) {
        ScheduleState.Stopped.Why.Failures -> "it didn't work ${nebrio.talk.WrittenNumbers.of(FAILURES_MOST)} times in a row."
        ScheduleState.Stopped.Why.SetterRemoved -> "the device that scheduled it was removed."
        ScheduleState.Stopped.Why.FilesGone -> "files that go with it aren't there any more."
        ScheduleState.Stopped.Why.InternetOff -> "it needs the internet, and that is off for isolated sessions."
        ScheduleState.Stopped.Why.Unknown -> "why, a newer app can say." } }
    fun ended(why: ScheduleState.Ended.Why, says: String): String = if (why == ScheduleState.Ended.Why.Done) "Completed" else "Ended: " + says.ifBlank { when (why) {
        ScheduleState.Ended.Why.SessionGone -> "its session isn't there any more."
        ScheduleState.Ended.Why.FolderGone -> "its folder isn't there any more."
        else -> "why, a newer app can say." } }
    const val unknownState = "Needs a newer app"
    fun last(r: ScheduleRun.Result, at: String, says: String?): String = when (r) {
        ScheduleRun.Result.Started -> "Started $at"
        ScheduleRun.Result.Sent -> "Sent $at"
        ScheduleRun.Result.SentLate -> "Due $at, sent when the computer was back"
        ScheduleRun.Result.SkippedMissed -> "Missed $at: the computer was away for too long"
        ScheduleRun.Result.SkippedPreviousWaiting -> "Skipped $at: the one before was still waiting"
        ScheduleRun.Result.Failed -> "Failed $at"
        ScheduleRun.Result.Unknown -> "The result of $at needs a newer app"
    } + (says?.takeIf { it.isNotBlank() && r == ScheduleRun.Result.Failed }?.let { ": $it" } ?: "")
    private fun cap(at: String) = at.replaceFirstChar { it.uppercase() }
    /** [n] 0: the server can't tell how many. */
    fun lost(n: Int, server: String) = "Schedule again what you still need on $server: " +
        (if (n <= 0) "what was scheduled there" else if (n == 1) "the one thing scheduled there" else "the $n things scheduled there") + " can't be read any more."
    /** Failures in a row after which the server stops one by itself: daily, that is three days. */
    const val FAILURES_MOST = 3
    fun failures(n: Int) = "Failed ${WordsCommon.plural(n.toLong(), "time")} in a row. After $FAILURES_MOST it isn't tried any more"
    const val alertStopped = "Something you scheduled has stopped"
    const val alertEnded = "Something you scheduled has ended"

    /** The server's own sentence names the folder, the agent or the hour; the app's stands in where there is none. */
    fun refusal(r: Refusal, server: String): String = when (r.cause) {
        Refusal.Cause.WouldAsk -> when (r.wouldAsk) {
            "trust" -> r.says.ifBlank { "Start a session in this folder once, and say whether you trust it. The agent asks that first, and nobody would be there to answer later." }
            "own_questions" -> r.says.ifBlank { "The agent has a question before its first isolated session. Answer it now, for later nobody is there." }
            "confirmation" -> r.says.ifBlank { "Choose another provider: this one asks for confirmation at each start, and nobody is there to give it later." }
            else -> r.says.ifBlank { "It would ask something, and later nobody is there to answer." }
        }
        Refusal.Cause.TooLarge -> if (r.limitUnit == "schedules") "Remove one that you no longer need: $server keeps ${r.limit ?: nebrio.model.common.Limits.SCHEDULES} things for later, and has them." else WordsCommon.refusal(r, server)
        Refusal.Cause.Gone -> r.says.ifBlank { "It isn't there any more." }
        Refusal.Cause.FolderGone -> r.says.ifBlank { "Its folder isn't there any more." }
        Refusal.Cause.Stale -> stale
        else -> WordsCommon.refusal(r, server)
    }
    const val stale = "Nothing was saved: this was changed meanwhile. Load the current version."
    const val toProviders = "Open providers"
    /** Where a refusal can be put right from here. */
    fun wayOut(w: WayOut) = when (w) { WayOut.Providers -> toProviders; WayOut.OwnQuestions -> nebrio.isolated.WordsOwnQuestions.answerThem }
    const val takeNew = "Load current version"
    // ---- what the form says before anything is sent
    const val noText = "Enter a message."
    const val noTime = "Enter a time, for example 09:00."
    const val noDays = "Choose the days."
    const val noDate = "Choose a day and a time."
    const val signsOut = "Signing out everywhere can't be scheduled: do it when you are there."
    const val past = "That time is past. Choose a later one."
    const val neverAsks = "Scheduled with “Bypass permissions” works only in an isolated session."
    const val unknownKind = "A newer app can change this one. Here you can pause or remove it."
}
