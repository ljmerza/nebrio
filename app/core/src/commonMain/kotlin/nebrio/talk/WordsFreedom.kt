package nebrio.talk

import nebrio.model.accounts.Caution

/**
 * The permission mode, by the name the agent's own program has for it. The sentence is built alike for all, so that they can be compared:
 * first when the person is asked, then what happens without them.
 */
object WordsFreedom {
    /** [agent]: Codex has names of its own for two of them, and they stand on its own screen. */
    fun name(c: Caution, agent: nebrio.model.common.AgentKind? = null): String = when (c) {
        Caution.Ask -> "Manual"
        Caution.PlanFirst -> "Plan"
        Caution.AcceptEdits -> "Accept edits"
        Caution.OwnJudgement -> "Auto"
        Caution.RefuseUnasked -> "Don't ask"
        Caution.ReadOnly -> "Read only"
        Caution.SkipAsking -> if (agent == nebrio.model.common.AgentKind.Codex) "Full access" else "Bypass permissions"
        Caution.Unknown -> nebrio.home.WordsHome.newer
    }
    fun does(c: Caution): String = when (c) {
        Caution.Ask -> "Asks before each change and each command. Reads without asking."
        Caution.PlanFirst -> "Asks you to approve its plan. Reads and plans without asking."
        Caution.AcceptEdits -> "Asks before commands. Edits files in its folder without asking."
        Caution.OwnJudgement -> "Asks where it sees a risk. Does what it considers safe without asking, commands included."
        Caution.RefuseUnasked -> "Never asks. Does only what your permission rules allow."
        Caution.ReadOnly -> "Asks before anything but reading. Changes nothing without asking."
        Caution.SkipAsking -> "Never asks. Edits files and runs any command on its own."
        Caution.Unknown -> "A newer app can say what this one does."
    }
}
