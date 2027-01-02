package nebrio.home

import nebrio.model.sessions.Group
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary

/**
 * A session's state as one line: Home's card and the session's own bar both take it from [SessionStates.of],
 * so the two can never disagree. [words] is the short state ("Needs input", "Working"), [word] Claude Code's own playful
 * word while it works ("Percolating…"), [spoken] the sentence for a screen reader. [waits]: its own turn is over and it waits for what
 * it set going; what for, in the sentence every other place has.
 */
data class SessionStateLine(val kind: Kind, val words: String, val word: String?, val spoken: String, val waits: WaitsFor? = null) {
    /** By the alphabet: none of them stands above another. */
    enum class Kind {
        /** No longer on the list: in history, or gone. */
        Ended,
        /** It ended badly. */
        Failed,
        /** At rest, held by something outside the conversation (an allowance, a sign-in, credit). */
        HeldBack,
        YoursNow,
        /** Its computer isn't connected: what shows is as it was last seen. */
        OutOfReach,
        Resting,
        /** Its turn is over, and its pull requests wait for the person. */
        Review,
        /** Somebody stopped it, or the computer went down. */
        Stopped,
        /** A state from a newer server. */
        Unknown,
        Working,
    }
}

/** The one place a session's state is worded for its card and its bar. */
object SessionStates {
    /**
     * [s] = the session as listed (null when it isn't on the list); [live] = its server is connected now; [ended] = it is
     * known to be in history or gone; [asks] = something is asked in it or under it ([HangingTree.needs]). Out of reach wins: nothing shown of it is current then.
     */
    fun of(s: SessionSummary?, live: Boolean, serverName: String, ended: Boolean = false, asks: Boolean = false): SessionStateLine {
        if (!live) return line(SessionStateLine.Kind.OutOfReach, null, serverName)
        if (asks) return line(SessionStateLine.Kind.YoursNow, null, serverName)
        if (s == null) return if (ended) line(SessionStateLine.Kind.Ended, null, serverName) else line(SessionStateLine.Kind.Unknown, null, serverName)
        // It stands there for what it started, and does nothing itself any more.
        if (s.over) return line(SessionStateLine.Kind.Ended, null, serverName)
        return when (s.state) {
            is SessionState.Waiting -> line(SessionStateLine.Kind.YoursNow, null, serverName)
            is SessionState.Working -> WordsAwaited.waits(s).let { w ->
                // The word is the agent's own turn's; one that waits has none.
                if (w == null) line(SessionStateLine.Kind.Working, s.workingWord?.takeIf { it.isNotBlank() }, serverName)
                else line(SessionStateLine.Kind.Working, null, serverName).let { it.copy(spoken = "${it.spoken}. ${w.spoken}", waits = w) }
            }
            is SessionState.Resting -> if (s.stop != null && s.group == Group.Resting) line(SessionStateLine.Kind.HeldBack, null, serverName)
                else line(when {
                    s.group == Group.PullRequestsWaiting -> SessionStateLine.Kind.Review
                    s.state.outcome == SessionState.Resting.Outcome.Failed -> SessionStateLine.Kind.Failed
                    s.state.outcome == SessionState.Resting.Outcome.Stopped || s.state.outcome == SessionState.Resting.Outcome.StoppedUnanswered || s.state.outcome == SessionState.Resting.Outcome.ComputerWentDown -> SessionStateLine.Kind.Stopped
                    else -> SessionStateLine.Kind.Resting
                }, null, serverName)
            is SessionState.Unrecognised -> line(SessionStateLine.Kind.Unknown, null, serverName)
        }
    }

    private fun line(kind: SessionStateLine.Kind, word: String?, serverName: String) =
        SessionStateLine(kind, WordsHome.stateLine(kind), word, WordsHome.stateLineSpoken(kind, word, serverName))
}
