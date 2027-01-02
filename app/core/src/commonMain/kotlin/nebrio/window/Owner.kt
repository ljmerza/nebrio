package nebrio.window

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.device.OwnerAskedBy
import nebrio.platform.OwnerHand

/** The question that stands in for the finger. The yes is never what Enter presses: [enterDoes] says so to the drawer. */
@Immutable
data class OwnerQuestion(val title: String, val says: String, val yes: String, val no: String, val enterDoes: EnterDoes = EnterDoes.Nothing, val spoken: String = "$title. $says") {
    enum class EnterDoes { Nothing }
}

/**
 * The one way the app makes sure of the owner. With a finger the system asks; where it can't, or on a
 * desktop, [question] is drawn over everything until [yes] or [no]. There is no third way: a device that can't do either
 * leaves the thing undone.
 */
class OwnerMind(private val hand: OwnerHand) {
    private val flow = MutableStateFlow<OwnerQuestion?>(null)
    private var waiting: CompletableDeferred<Boolean>? = null
    val question: StateFlow<OwnerQuestion?> get() = flow
    val how: OwnerAskedBy get() = hand.how

    /** True only when the owner said so for [title] just now. [says]: what is about to be done, whole. */
    suspend fun sure(title: String, says: String, yes: String): Boolean {
        if (hand.how == OwnerAskedBy.Fingerprint) when (hand.sure(title)) {
            OwnerHand.Answer.Yes -> return true
            OwnerHand.Answer.No -> return false
            OwnerHand.Answer.CantAsk -> Unit
        }
        val mine = CompletableDeferred<Boolean>()
        synchronized(this) {
            // A newer question takes the older one's place, which is then a no.
            waiting?.complete(false)
            waiting = mine
            flow.value = OwnerQuestion(title, says, yes, WordsWindow.ownerNo)
        }
        try { return mine.await() } finally { synchronized(this) { if (waiting === mine) { waiting = null; flow.value = null } } }
    }

    /** The person pressed the yes itself. [byEnter]: it came from the Enter key, which presses nothing here. */
    fun yes(byEnter: Boolean = false) { if (!byEnter) end(true) }
    fun no() = end(false)
    private fun end(b: Boolean) = synchronized(this) { waiting?.complete(b); waiting = null; flow.value = null }
}
