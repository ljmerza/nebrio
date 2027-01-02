package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.common.Confirmation
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.common.ServerKey
import nebrio.model.wire.Request
import nebrio.sending.RequestIds

/** A press as a screen draws it: on its way, done, refused with why, not known, or not possible now. */
sealed interface Press {
    data object Ready : Press
    data object OnItsWay : Press
    data class Done(val says: String) : Press
    data class Refused(val says: String, val canRetry: Boolean) : Press
    /** It may or may not have got there (PROTOCOL.md §4.3). */
    data class NotKnown(val says: String) : Press
    /** Nothing was sent: there is no connection, or the server is too old for it. */
    data class CantNow(val says: String) : Press

    val busy: Boolean get() = this is OnItsWay
}

/** The server's demand for an explicit yes (PROTOCOL.md §4.4), shown whole. */
data class YesQuestion(
    val title: String,
    /** The server's sentence, whole. */
    val says: String,
    /** The exact command or change, whole, never shortened. */
    val command: String?,
    /** Shown every time. */
    val warning: String?,
    /** What is at stake here, in the app's sentences, before an agent stops asking; empty for every other question. */
    val atStake: List<String>,
    val yes: String,
    val no: String,
)

/** What a request came to, for this piece's screens. */
sealed interface Acted<out T> {
    data class Ok<T>(val value: T, val repeat: Boolean) : Acted<T>
    data class Refused(val refusal: Refusal) : Acted<Nothing>
    data class NeedsYes(val confirmation: Confirmation) : Acted<Nothing>
    data class NotKnown(val why: Outcome.NotKnown.Why) : Acted<Nothing>
    /** Not connected: nothing was sent (accounts-and-usage.md 10.2: nothing is queued for later). */
    data object NotConnected : Acted<Nothing>
    /** The server was forgotten: dropped, nothing sent anywhere (CS-61). */
    data object Forgotten : Acted<Nothing>
}

/**
 * Sends one request bound to [key]. Never sends to a server that isn't connected (CS-62) or was forgotten (CS-61). A
 * `needs_confirmation` refusal comes back as [Acted.NeedsYes]; the yes repeats the same fields with a new request id and
 * the confirmation's id ([confirmed]).
 */
suspend fun <T> ServerLink.act(
    key: ServerKey,
    confirmed: List<String> = emptyList(),
    untilKnown: Boolean = false,
    make: (RequestId, List<String>) -> Request<T>,
): Acted<T> {
    if (view(key) == null) return Acted.Forgotten
    if (!canAct(key)) return Acted.NotConnected
    val request = make(RequestIds.next(), confirmed)
    val outcome = (if (untilKnown) requestUntilKnown(key, request) else request(key, request)) ?: return Acted.Forgotten
    return when (outcome) {
        is Outcome.Succeeded -> Acted.Ok(outcome.value, outcome.repeat)
        is Outcome.NotKnown -> Acted.NotKnown(outcome.why)
        is Outcome.Refused -> {
            val c = outcome.refusal.confirmation
            if (outcome.refusal.cause == Refusal.Cause.NeedsConfirmation && c != null) Acted.NeedsYes(c) else Acted.Refused(outcome.refusal)
        }
    }
}

/**
 * Holds one question for a yes and what the yes does. A screen draws [question] and calls [yes] or [no]. A newer
 * question replaces an older one; an answered one goes.
 */
class YesKeeper {
    private val flow = MutableStateFlow<YesQuestion?>(null)
    private var then: (suspend (List<String>) -> Unit)? = null
    private var id: String? = null
    val question: StateFlow<YesQuestion?> get() = flow

    fun ask(c: Confirmation, title: String, yes: String, no: String = WordsCommon.keepAsIs, then: suspend (confirmed: List<String>) -> Unit) {
        synchronized(this) { this.then = then; id = c.id }
        flow.value = YesQuestion(title, c.says, c.command, c.warning, c.atStake?.let(nebrio.talk.Words::atStake).orEmpty(), yes, no)
    }

    /** A question the app asks by itself before sending anything (signing out, removing, browsing more). */
    fun onceAgreed(q: YesQuestion, then: suspend (confirmed: List<String>) -> Unit) {
        synchronized(this) { this.then = then; id = "" }
        flow.value = q
    }

    /** The person said yes: the request goes again with the confirmation. */
    suspend fun yes() {
        val (t, i) = synchronized(this) { val p = then to id; then = null; id = null; p }
        flow.value = null
        if (t != null && i != null) t(if (i.isEmpty()) emptyList() else listOf(i))
    }

    /** The person said no: nothing is sent. */
    fun no() { synchronized(this) { then = null; id = null }; flow.value = null }
}

/** What a request came to, as a press draws it. A needed yes leaves the press ready (the question is drawn instead). */
fun Acted<*>.press(server: String, done: String): Press = when (this) {
    is Acted.Ok -> Press.Done(done)
    is Acted.Refused -> Press.Refused(WordsCommon.refusal(refusal, server), refusal.offersRetry)
    is Acted.NeedsYes -> Press.Ready
    is Acted.NotKnown -> Press.NotKnown(WordsCommon.notKnownWhy(why))
    Acted.NotConnected -> Press.CantNow(WordsCommon.notConnected(server))
    Acted.Forgotten -> Press.CantNow(WordsCommon.forgotten())
}

/** What a reading says that brought nothing, and whether asking again can help. Nothing was to be changed, so nothing is uncertain either. */
data class NotRead(val says: String, val canRetry: Boolean)

/** Null when it brought something. */
fun Acted<*>.notRead(server: String): NotRead? = when (this) {
    is Acted.Ok -> null
    is Acted.Refused -> NotRead(WordsCommon.refusal(refusal, server), refusal.offersRetry)
    is Acted.NeedsYes -> NotRead(confirmation.says, false)
    is Acted.NotKnown -> NotRead(nebrio.talk.WordsTalkPages.notRead, true)
    Acted.NotConnected -> NotRead(WordsCommon.notConnected(server), true)
    Acted.Forgotten -> NotRead(WordsCommon.forgotten(), false)
}

/**
 * One press at a time: on its way, then what [block] came to. A second tap meanwhile does nothing. A [block] that breaks off leaves it open whether
 * anything was done, and it is said so.
 */
internal fun MutableStateFlow<Press>.go(scope: CoroutineScope, block: suspend () -> Press) {
    val before = value
    if (before.busy || !compareAndSet(before, Press.OnItsWay)) return
    scope.launch { value = try { block() } catch (e: CancellationException) { throw e } catch (_: Exception) { Press.NotKnown(WordsCommon.notKnown) } }
}

/** The same end with [first] said before it: what had been done by then. */
internal fun Press.after(first: String): Press = when (this) {
    is Press.Done -> copy(says = WordsCommon.sentences(first, says))
    is Press.Refused -> copy(says = WordsCommon.sentences(first, says))
    is Press.NotKnown -> copy(says = WordsCommon.sentences(first, says))
    is Press.CantNow -> copy(says = WordsCommon.sentences(first, says))
    Press.Ready, Press.OnItsWay -> Press.Done(first)
}

const val DayMillis = 86_400_000L
