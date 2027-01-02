/** The board: a session's helpers and isolated sessions together (`ts/board.ts`; PROTOCOL.md §11.4), and what hangs under a card. */
package nebrio.model.sessions

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.sealed.SealedLess

/** [microUsd] null: no price is known; never nought. */
@Immutable data class BoardUse(val tokens: Long, val microUsd: Long?)

sealed interface BoardRow {
    data class Helper(
        val helperId: HelperId, val name: ShortText, val parent: HelperId?, val state: HelperState,
        /** null: the agent's files don't say when it began. */
        val startedAt: At?, val endedAt: At?, val last: ShortText?, val use: BoardUse?,
    ) : BoardRow
    data class Isolated(
        val sessionId: SessionId, val name: ShortText, val state: State,
        val startedAt: At, val endedAt: At?, val last: ShortText?, val use: BoardUse?, val less: SealedLess? = null,
    ) : BoardRow {
        enum class State(val wire: String) { Waiting("asks_you"), Done("done"), EndedUnknown("ended_unknown"), Failed("failed"), Stopped("stopped"), TimedOut("timed_out"), Working("under_way"), Unknown("") }
    }
    data class Waiting(val waitId: String, val name: ShortText, val place: Int, val joinedAt: At, val less: SealedLess? = null) : BoardRow
    /** Kept as a row: "Needs a newer app" (LISTS.md 19.7). */
    data class Unrecognised(val kind: String) : BoardRow
}

@Immutable
data class Board(val sessionId: SessionId, val readAt: At, val rows: List<BoardRow>, val total: Int)

/**
 * One small line under a card or row, joined to it by the drawn line. What is still at work, wants the person or waits for a place, and what has ended with such a one under it. An
 * isolated session in a helper's place has one line, its own: the server leaves its go-between out of the helpers.
 */
@Immutable
data class HangingLine(val name: ShortText, val says: Says, val opens: Opens) {
    /** [Held]: at rest, stopped by something outside the conversation. */
    enum class Says { Ended, Held, NotKnown, Waiting, WaitingForPlace, Working }
    sealed interface Opens {
        data class HelperPage(val session: SessionId, val helper: HelperId) : Opens
        data class SessionPage(val session: SessionId) : Opens
        data class LineEntry(val waitId: String) : Opens
    }
}
