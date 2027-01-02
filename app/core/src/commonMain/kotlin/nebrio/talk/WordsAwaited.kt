package nebrio.talk

import nebrio.home.WordsAwaited as Said
import nebrio.manage.WordsCommon
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.AwaitedThing
import nebrio.model.sessions.SessionSummary

/** What a session set going and waits for, one by one. An empty list is never said as "none" unless somebody looked (T-19.1). */
object WordsAwaited {
    const val title = "Background tasks"
    const val reading = "Loading background tasks…"
    const val nothing = "No background tasks."
    const val nothingSeen = "Background tasks can't be seen from here"
    const val notCounted = "Don't wait for this"
    const val ended = "Ended"
    const val thisOne = "Only this one"
    const val countsAfterAll = "Wait for this again"
    const val onlyThis = "This stops nothing. The session just counts as completed while it runs."
    const val notKnownSaid = "Whether that arrived isn't certain. Check the list again."

    // ---- the bar

    /** Everything the session's bar says of it, on one line; the sentence itself is [nebrio.home.WordsAwaited]'s. */
    fun bar(s: SessionSummary): String? {
        val w = Said.waits(s.awaited)
        return listOfNotNull(w?.words ?: Said.stillRuns(s.awaited), w?.more, Said.failed(s.awaited)).takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }
    fun barSpoken(s: SessionSummary): String? =
        listOfNotNull(Said.waits(s.awaited)?.spoken ?: Said.stillRuns(s.awaited), Said.failed(s.awaited)).takeIf { it.isNotEmpty() }?.joinToString(". ")

    // ---- the list

    const val command = "Command"

    /** What a row is. The names below it are the agent's or a script's. */
    fun kind(t: AwaitedThing): String = when (t.kind) {
        AwaitedKind.Helper -> "Sub-agent"
        AwaitedKind.Workflow -> "Workflow"
        AwaitedKind.Isolated -> "Isolated session"
        AwaitedKind.AgentProgram -> when (t.program) {
            AwaitedThing.Program.ClaudeCode -> "Claude Code"; AwaitedThing.Program.Codex -> "Codex"; AwaitedThing.Program.Copilot -> "Copilot"
            AwaitedThing.Program.Unknown, null -> "Agent"
        }
        AwaitedKind.Announced -> "Announced by a script"
        AwaitedKind.Command -> command
        AwaitedKind.ToolCall -> "Tool call"
        AwaitedKind.Watch -> "Monitor"
        AwaitedKind.Unknown -> "Other"
    }

    /** null for what simply runs: that it stands among what is waited for says so. */
    fun state(s: AwaitedThing.State): String? = when (s) {
        AwaitedThing.State.Running -> null
        AwaitedThing.State.AsksYou -> "Needs input"
        AwaitedThing.State.InLine -> "In line"
        AwaitedThing.State.Succeeded -> "Completed"
        AwaitedThing.State.Failed -> "Failed"
        AwaitedThing.State.Stopped -> "Stopped"
        AwaitedThing.State.EndedUnknown -> "Ended, result unknown"
        AwaitedThing.State.Unknown -> nebrio.home.WordsHome.newer
    }

    fun whyNot(w: AwaitedThing.WhyNot): String = when (w) {
        AwaitedThing.WhyNot.Person -> "You said not to wait for this."
        AwaitedThing.WhyNot.Alike -> "You said so for another one like it."
        AwaitedThing.WhyNot.TooLong -> "It has run for so long that nothing seems to depend on it."
        AwaitedThing.WhyNot.NobodyTold -> "The command that started it has ended."
        AwaitedThing.WhyNot.Unknown -> "The session doesn't depend on it."
    }

    fun since(time: String): String = "since $time"
    fun endedAt(time: String): String = "ended $time"
    fun progress(done: Int, of: Int): String = "$done of $of"
    fun under(n: Int): String = if (n == 1) "1 under it" else "$n under it"
    fun more(n: Int): String = if (n == 1) "And 1 more." else "And $n more."

    /** What the button does, with those it holds for too. */
    fun doesntCount(under: Int): String = if (under > 0) "Don't wait for this, nor for the $under under it" else notCounted
    fun allLike(project: String): String = if (project.isBlank()) "This and all like it in this project" else "This and all like it in $project"

    /** What of this session can't be told from outside; an empty list is never taken for "nothing runs". */
    fun cantSee(c: List<AwaitedList.CantSee>): String? {
        if (c.isEmpty()) return null
        val what = c.map { when (it) {
            AwaitedList.CantSee.AgentPrograms -> "agents that a command started"
            AwaitedList.CantSee.Commands -> "commands that run on"
            AwaitedList.CantSee.LeftRunning -> "what a command left running"
            AwaitedList.CantSee.Unknown -> "some other things"
        } }.distinct()
        return "There may be more. Not visible from here: " + (if (what.size == 1) what[0] else what.dropLast(1).joinToString(", ") + " and " + what.last()) + "."
    }

    fun spoken(parts: List<String?>): String = WordsCommon.sentences(parts)
}
