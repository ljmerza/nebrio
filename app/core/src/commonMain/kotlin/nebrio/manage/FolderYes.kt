package nebrio.manage

import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.WontOpen
import nebrio.model.wire.AllowFolder

/**
 * The yes that a folder beside the projects folder needs before anything in it is seen. It is asked for where somebody
 * wants to look, for the one folder the server names, and holds for every paired device until it is taken back ([nebrio.home.Servers.takeBack]).
 */
internal class FolderYes(private val link: ServerLink, private val server: ServerKey, private val sessionId: SessionId?) {
    private val keeper = YesKeeper()
    val question get() = keeper.question

    /** Asks about the folder that [path] lies in. [opened] once it is open; [says] when it can't be, or nobody could be asked. */
    suspend fun ask(path: String, says: (NotRead) -> Unit, confirmed: List<String> = emptyList(), opened: () -> Unit) {
        val name = link.view(server)?.value?.name ?: WordsCommon.theServer
        when (val a = link.act(server, confirmed) { id, c -> AllowFolder(id, path, sessionId, c) }) {
            is Acted.Ok -> opened()
            is Acted.NeedsYes -> keeper.ask(a.confirmation, WordsFiles.letInTitle, WordsFiles.letIn, WordsFiles.letInNot) { c -> ask(path, says, confirmed + c, opened) }
            else -> says(if (a is Acted.Refused && a.refusal.cause == Refusal.Cause.FileRefused) NotRead(WordsFiles.problem(a.refusal.file, a.refusal.says), false) else a.notRead(name) ?: return)
        }
    }

    suspend fun yes() = keeper.yes()
    fun no() = keeper.no()
}

/** Nothing is wrong with the place: it has no yes yet. */
internal fun Refusal.asksFirst(): Boolean = cause == Refusal.Cause.FileRefused && file?.why == WontOpen.Why.AskFirst
