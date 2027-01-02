/** An agent's setup, all of it (`ts/setup.ts`; PROTOCOL.md §10.4). */
package nebrio.model.setup

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.At
import nebrio.model.common.ShortText

/** What this agent has no way to do, said before the person tries. */
@Immutable
data class CannotDo(val change: String, val says: String)

/** An MCP server described by a form. Values are write-only: never sent back. */
sealed interface ToolServerForm {
    data class Address(val url: String, val transport: String, val headers: List<Pair<String, String>>) : ToolServerForm {
        /** An address can carry a key and a header's value is one: neither is in any log. */
        override fun toString() = "Address(transport=$transport, headers=${headers.size})"
    }
    data class Command(val command: String, val args: List<String>, val env: List<Pair<String, String>>) : ToolServerForm {
        /** As above: arguments and variables carry keys. */
        override fun toString() = "Command(args=${args.size}, env=${env.size})"
    }
}

/** [readOnly]/[destructive]: the MCP server's own claims, never a permission; null: it didn't say. */
@Immutable
data class ToolInfo(val name: String, val description: ShortText?, val takes: String?, val readOnly: Boolean?, val destructive: Boolean?)

sealed interface ToolServerDetails {
    val name: String
    data class Known(
        override val name: String, val state: String, val learntIn: String, val readAt: At, val tools: List<ToolInfo>,
        val prompts: List<Prompt>, val resources: List<Resource>, val instructions: ShortText?,
    ) : ToolServerDetails {
        @Immutable data class Prompt(val name: String, val description: ShortText?)
        @Immutable data class Resource(val name: String, val uri: String?, val description: ShortText?)
    }
    /** Nothing running knows it; nothing is started to find out. */
    data class NotKnown(override val name: String, val why: String) : ToolServerDetails
}

@Immutable
data class ToolServerSignIn(val attemptId: String, val agent: AgentKind, val name: String, val startedAt: At, val endsAt: At, val step: Step) {
    sealed interface Step {
        data object Starting : Step
        /** [catchPrefix]: where the browser will be sent back; an app that can catch it finishes by itself. */
        data class OpenPage(val url: String, val catchPrefix: String?) : Step
        data object Checking : Step
        data class Done(val at: At) : Step
        data class Failed(val why: String, val says: String?) : Step
        data class Unrecognised(val kind: String) : Step
    }
}
