/**
 * Helpers that become isolated sessions by themselves (`ts/turned.ts`; PROTOCOL.md §11.3). The app shows such a
 * session under the one that asked, in the helper's place, and never the go-between beside it.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText

/** How it stands with a turned call, from the server's own record. Only [Finished] is ever shown as done; [Unknown] as "not known". */
enum class TurnedOutcome(val wire: String) {
    Asks("asks"), Failed("failed"), Finished("finished"), NobodyWaited("nobody_waited"), NotKnown("not_known"),
    NotStarted("not_started"), OutOfTime("out_of_time"), Refused("refused"), StillRuns("still_runs"), Stopped("stopped"), Unknown("")
}

/** This session does the work an agent asked a helper for. [askedAs]: the agent's own few words, shown as such. */
@Immutable
data class InPlaceOf(
    val askedAs: ShortText,
    /** null: the agent named none. */
    val helperType: String?,
    /** The helper that asked. null: the main agent. */
    val askedBy: HelperId?,
    /** null: it has ended. */
    val waits: Waits?,
    /** null: nothing was handed back yet. */
    val given: Given?,
) {
    sealed interface Waits {
        data object Asker : Waits
        data class Person(val since: At) : Waits
        /** Shown with the countdown to [endsAt] and "Stop"; a message to it makes it the person's. */
        data class Nobody(val endsAt: At) : Waits
        data class Unrecognised(val kind: String) : Waits
    }
    @Immutable data class Given(val outcome: TurnedOutcome, val at: At, val how: How)
    /** [Beside]: the go-between said something else, and both texts are with the agent. */
    enum class How(val wire: String) { Beside("beside"), InPlace("in_place"), ToCome("to_come"), Unknown("") }
}

/** On a helper's entry in the chat: a tap opens [sessionId]. null: none was started, or it waits for a place. */
@Immutable
data class TurnedInto(val sessionId: SessionId?, val outcome: TurnedOutcome?)

/** With "always" on: the agent's own workflows. */
enum class IsolatedWorkflows(val wire: String) { Ask("ask"), Off("off"), Unknown("") }
