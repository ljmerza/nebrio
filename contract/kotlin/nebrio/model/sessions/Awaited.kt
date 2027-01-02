/**
 * What a session set going and waits for (`ts/awaited.ts`; PROTOCOL.md §11.18). Never what a command printed. null in
 * a summary: not known; then nothing is said, and never "none".
 */
package nebrio.model.sessions

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText

/** In the order in which they are named to the person. [Unknown]: counted and shown as "something else". */
enum class AwaitedKind(val wire: String) {
    Helper("helper"), Workflow("workflow"), Isolated("isolated"), AgentProgram("agent_program"), Announced("announced"), Command("command"),
    ToolCall("tool_call"), Watch("watch"), Unknown("")
}

/** [counted]: what the session waits for; empty: nothing. [alsoRuns]: runs and doesn't count. [ended]: all that ended since the person last wrote; [endedBadly]: how many of those failed or ended without a word. */
@Immutable
data class AwaitedNow(val counted: List<Count>, val alsoRuns: List<Count>, val ended: Int, val endedBadly: Int) {
    @Immutable data class Count(val kind: AwaitedKind, val count: Int)
}

/** [name] and [last]: what the agent or a script wrote, drawn as text of theirs, never as the app's own words, a link or a button. */
@Immutable
data class AwaitedThing(
    val thingId: String, val kind: AwaitedKind, val name: ShortText, val state: State, val startedAt: At?, val endedAt: At?,
    val last: ShortText?, val lastAt: At?, val progress: Progress?,
    val counts: Boolean,
    /** Not null exactly when it hasn't ended and doesn't count. */
    val whyNot: WhyNot?,
    val canSay: Boolean,
    /** What else the person's word can hold for; null: for this one alone. */
    val alike: ShortText?,
    /** The [thingId] of what it runs under. */
    val under: String?,
    val program: Program?,
    val helperId: HelperId?, val sessionId: SessionId?, val callId: String?,
) {
    /** [EndedUnknown]: over, nobody said how; never shown as done. [Unknown]: neither as running nor as done. */
    enum class State(val wire: String) {
        Running("running"), AsksYou("asks_you"), InLine("in_line"), Succeeded("succeeded"), Failed("failed"), Stopped("stopped"), EndedUnknown("ended_unknown"), Unknown("")
    }

    enum class WhyNot(val wire: String) { Alike("alike"), NobodyTold("nobody_told"), Person("person"), TooLong("too_long"), Unknown("") }

    enum class Program(val wire: String) { ClaudeCode("claude_code"), Codex("codex"), Copilot("copilot"), Unknown("") }

    @Immutable data class Progress(val done: Int, val of: Int)
}

/** At most 200 of [total]. [cantSee]: said in the list, so that an empty one isn't taken for "nothing runs". */
@Immutable
data class AwaitedList(val things: List<AwaitedThing>, val total: Int, val readAt: At, val cantSee: List<CantSee>) {
    enum class CantSee(val wire: String) { AgentPrograms("agent_programs"), Commands("commands"), LeftRunning("left_running"), Unknown("") }
}
