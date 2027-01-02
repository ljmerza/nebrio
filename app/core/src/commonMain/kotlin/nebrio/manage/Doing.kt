package nebrio.manage

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.model.common.Confirmation
import nebrio.model.common.ServerKey

/**
 * The presses of one page: each by a key of its own, one at a time, with the server's demand for a yes between.
 * What the page asks the person is in [question]; what each press came to in [presses].
 */
internal class Doing(private val scope: CoroutineScope, private val link: ServerLink, private val server: ServerKey) {
    private val flow = MutableStateFlow<Map<String, Press>>(emptyMap())
    val keeper = YesKeeper()
    val presses: StateFlow<Map<String, Press>> get() = flow
    val question: StateFlow<YesQuestion?> get() = keeper.question
    val serverName: String get() = link.view(server)?.value?.name ?: WordsCommon.theServer

    fun of(key: String): Press = flow.value[key] ?: Press.Ready
    /**
     * The presses as they stand at this moment, for one drawing: read one by one, a press may end in between, and the page
     * would say that it is done beside a button that still can't be pressed.
     */
    fun still(): Still = Still(flow.value)
    class Still(private val presses: Map<String, Press>) { fun of(key: String): Press = presses[key] ?: Press.Ready }

    fun put(key: String, p: Press) = flow.update { it + (key to p) }
    fun clear(vararg keys: String) = flow.update { it - keys.toSet() }

    /** False when [key] is already on its way: two taps are one. */
    fun take(key: String): Boolean {
        while (true) {
            val m = flow.value
            if (m[key]?.busy == true) return false
            if (flow.compareAndSet(m, m + (key to Press.OnItsWay))) return true
        }
    }

    /**
     * Does [f] once for [key]. [ask] words the server's demand for a yes; [before] runs after that yes and before the request goes
     * again (making sure of the owner): false leaves everything as it was. [ended] sees every end but a question.
     */
    fun <T> go(key: String, done: (T) -> String, ask: (Confirmation) -> Triple<String, String, String>, confirmed: List<String> = emptyList(),
               before: (suspend () -> Boolean)? = null, ended: suspend (Acted<T>) -> Unit = {}, /** This page's own words for a refusal; null: the usual ones. */ refused: ((nebrio.model.common.Refusal) -> String?)? = null, f: suspend (List<String>) -> Acted<T>) {
        if (!take(key)) return
        scope.launch {
            if (confirmed.isNotEmpty() && before != null && !before()) { put(key, Press.Ready); return@launch }
            val a = f(confirmed)
            val own = (a as? Acted.Refused)?.let { r -> refused?.invoke(r.refusal)?.let { Press.Refused(it, r.refusal.offersRetry) } }
            put(key, own ?: a.press(serverName, (a as? Acted.Ok)?.let { done(it.value) } ?: ""))
            if (a is Acted.NeedsYes) {
                val (title, yes, no) = ask(a.confirmation)
                keeper.ask(a.confirmation, title, yes, no) { c -> go(key, done, ask, confirmed + c, before, ended, refused, f) }
            } else ended(a)
        }
    }

    fun yes() { scope.launch { keeper.yes() } }
    fun no() = keeper.no()
}
