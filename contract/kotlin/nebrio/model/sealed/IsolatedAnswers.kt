/**
 * What the agent asks for itself before it works in an isolated session, and what the person answered (`ts/isolated-answers.ts`;
 * PROTOCOL.md §11.15). The app shows the agent's own words, whole; it never answers by itself.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.At

/** [Unknown]: shown as a question this app can't answer; update the app, or answer it in the session's terminal. */
enum class OwnQuestion(val wire: String) { Welcome("welcome"), WorksUnasked("works_unasked"), Unknown("") }

/** [says]: the program's sentence above [words], which are the agent's. [answered] null: no isolated session of this agent starts before. */
@Immutable
data class OwnQuestionAsked(
    val question: OwnQuestion, val says: String, val words: String, val choices: List<Choice>, val digest: String, val answered: Answered?,
) {
    @Immutable data class Choice(val id: String, val label: String)
    @Immutable data class Answered(val at: At, val by: StartedBy, val choice: String?)
}

/** Trusted for isolated sessions, and for nothing else. */
@Immutable
data class TrustedFolder(val folder: String, val at: At, val by: StartedBy)

/** [questions] empty: the agent asks in its own terminal. [folders]: at most 100 of [foldersTotal]. */
@Immutable
data class OwnAnswers(val agent: AgentKind, val version: String?, val questions: List<OwnQuestionAsked>, val folders: List<TrustedFolder>, val foldersTotal: Int)

/** What is taken back. Sessions that run keep what they began with. */
sealed interface Withdraw {
    data class Question(val question: OwnQuestion) : Withdraw
    data class Folder(val folder: String) : Withdraw
    data object AllFolders : Withdraw
}
