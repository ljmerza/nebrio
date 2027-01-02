package nebrio.home

import androidx.compose.runtime.Immutable
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.talk.WrittenNumbers

/**
 * What a session waits for, as it is said everywhere: [words] "Waits for 12 agents and 1 command", [more] what runs and doesn't
 * count, "1 command is still running", to be drawn dimmed behind it, [spoken] both as heard. Numbers alone: no name an agent or a script gave (TS-141).
 */
@Immutable
data class WaitsFor(val words: String, val more: String?, val spoken: String)

/** What is under way over the servers that are connected: [words] "2 working", or for a single one that waits what for. */
@Immutable
data class AtWork(val count: Int, val words: String, val spoken: String)

/**
 * The one place where what a session set going becomes words (DESIGN §10.31): list, card, widget, standing notification, window
 * and tray, and the session's own bar take them from here, so no two of them can disagree.
 */
object WordsAwaited {
    /** A longer list no longer reads as one line. */
    private const val KINDS_NAMED = 2
    /** Up to here a number is heard as a word; above, a voice reads the figures as well as any word. */
    private const val HEARD = 12

    /** null: it isn't known, or nothing counts; then nothing is said, and never "none". */
    fun waits(a: AwaitedNow?): WaitsFor? = waits(a?.counted ?: return null, a.alsoRuns)
    fun waits(counted: List<AwaitedNow.Count>, alsoRuns: List<AwaitedNow.Count> = emptyList()): WaitsFor? {
        val parts = parts(counted).ifEmpty { return null }
        return WaitsFor("Waits for " + list(parts) { "$it" }, stillRuns(alsoRuns), listOfNotNull("Waits for " + list(parts, ::number), stillRuns(alsoRuns, ::number)?.replaceFirstChar { it.uppercase() }).joinToString(". "))
    }

    /** The same for a session: only when its own turn is over; while the agent itself works, what it does stands there. */
    fun waits(s: SessionSummary): WaitsFor? = waits(s.awaited)?.takeIf { (s.state as? SessionState.Working)?.because.let { it != null && it != SessionState.Working.Because.Main } }

    /** What runs beside the agent's own turn, in the same numbers; null: nothing, or it isn't known. */
    fun beside(a: AwaitedNow?): String? {
        val parts = parts(a?.counted ?: return null)
        if (parts.isEmpty()) return stillRuns(a.alsoRuns)
        return listOfNotNull(list(parts) { "$it" } + (if (single(parts)) " runs besides" else " run besides"), stillRuns(a.alsoRuns)).joinToString(" · ")
    }

    /** What runs and the session doesn't wait for: "1 command is still running". null: nothing, or it isn't known. */
    fun stillRuns(a: AwaitedNow?): String? = a?.let { stillRuns(it.alsoRuns) }
    private fun stillRuns(also: List<AwaitedNow.Count>, number: (Int) -> String = { "$it" }): String? =
        parts(also).ifEmpty { null }?.let { list(it, number) + if (single(it)) " is still running" else " are still running" }

    /** "2 of 12 failed", of all that ended since the person last wrote. null: none did, or it isn't known. */
    fun failed(a: AwaitedNow?): String? = a?.takeIf { it.endedBadly > 0 }?.let { "${it.endedBadly} of ${maxOf(it.ended, it.endedBadly)} failed" }

    /** "2 working"; those that wait for what they set going are among them, and a single one says what for. null: nobody is. */
    fun atWork(working: List<SessionSummary?>): AtWork? = atWork(working.size, working.singleOrNull()?.let(::waits))
    fun atWork(count: Int, single: WaitsFor?): AtWork? {
        if (count <= 0) return null
        val one = single?.takeIf { count == 1 }
        return AtWork(count, "$count working" + (one?.let { ". ${it.words}" } ?: ""), "${number(count).replaceFirstChar { it.uppercase() }} working" + (one?.let { ". ${it.spoken}" } ?: ""))
    }

    private class Part(val kind: AwaitedKind, val count: Int)

    /** The kinds as the person asks for them, in the contract's order: whoever works for the agent is an agent. */
    private fun parts(l: List<AwaitedNow.Count>): List<Part> = l.filter { it.count > 0 }.groupBy {
        when (it.kind) { AwaitedKind.Isolated, AwaitedKind.AgentProgram -> AwaitedKind.Helper; else -> it.kind }
    }.map { (k, l) -> Part(k, l.sumOf { it.count }) }.sortedBy { it.kind.ordinal }

    private fun single(parts: List<Part>) = parts.size == 1 && (parts[0].count == 1 || parts[0].kind == AwaitedKind.Unknown)

    private fun list(parts: List<Part>, number: (Int) -> String): String {
        val said = parts.take(KINDS_NAMED).map { say(it, number) }
        return if (parts.size > KINDS_NAMED) said.joinToString(", ") + " and more" else said.joinToString(" and ")
    }

    private fun say(p: Part, number: (Int) -> String): String {
        val (one, many) = when (p.kind) {
            AwaitedKind.Helper, AwaitedKind.Isolated, AwaitedKind.AgentProgram -> "agent" to "agents"
            AwaitedKind.Workflow -> "workflow" to "workflows"
            AwaitedKind.Announced -> "piece of work" to "pieces of work"
            AwaitedKind.Command -> "command" to "commands"
            AwaitedKind.ToolCall -> "tool call" to "tool calls"
            AwaitedKind.Watch -> "thing it watches" to "things it watches"
            AwaitedKind.Unknown -> return "something else"
        }
        return number(p.count) + " " + if (p.count == 1) one else many
    }

    private fun number(n: Int): String = if (n in 1..HEARD) WrittenNumbers.of(n) else "$n"
}
