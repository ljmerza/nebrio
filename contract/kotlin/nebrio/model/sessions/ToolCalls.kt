/**
 * Calls to MCP servers that run now (`ts/tool-calls.ts`; PROTOCOL.md §11.14). Never what a call was given or gave
 * back. null in a summary: not known; then nothing is said, and never "none".
 */
package nebrio.model.sessions

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.HelperId
import nebrio.model.common.ShortText

/** [running]: all of them, those in the [background] too. */
@Immutable
data class ToolCallsNow(val running: Int, val background: Int)

/** [server] and [tool]: names somebody else chose, drawn as text of the session's, never as the app's own words. */
@Immutable
data class ToolCallNow(
    val callId: String, val server: ShortText, val tool: ShortText, val startedAt: At, val where: Where,
    /** null: the session's own. */
    val helperId: HelperId?,
    /** The agent can be asked to stop this one. */
    val canStop: Boolean,
    /** It runs on until the agent has done so. */
    val stopAskedAt: At?,
) {
    /** [Turn]: it ends when the turn is stopped. [Unknown] is shown without a word about where. */
    enum class Where(val wire: String) { Background("background"), Turn("turn"), Unknown("") }
}

/** At most 50 of [total]. */
@Immutable
data class ToolCallsList(val calls: List<ToolCallNow>, val total: Int, val readAt: At)
