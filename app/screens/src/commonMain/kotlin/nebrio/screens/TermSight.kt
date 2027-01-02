package nebrio.screens

import nebrio.window.TerminalText
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import nebrio.screens.apps.TerminalWire
import nebrio.screens.apps.TermLooking
import nebrio.talk.TerminalPicture

/**
 * A terminal as the screens hand it to what draws it ([Surroundings.terminal]): the way to the core's, what is looked at
 * in it, the size of its text, and the finding. Kept by the joint, so that the box to find in and the drawn cells speak
 * of the same thing; the drawing only draws it, brings what is written ([take], [feed]) and hands in presses.
 */
@Stable
class TermSight(val link: TerminalWire, /** Another size chosen here (Ctrl and the wheel). */ val resizeText: (Int) -> Unit = {}) {
    val look = TermLooking()
    /** The person's size for its text, before their size of all text. */
    var textSize by mutableIntStateOf(TerminalText.First)
    /** Grows with everything that has to be drawn again. */
    var drawn by mutableLongStateOf(0L); private set
    /** The box to find in is open. */
    var finding by mutableStateOf(false)
    /** Grows when the keys are to go into the terminal again (a question over it was answered). */
    var focusAsked by mutableIntStateOf(0)

    fun changed() { drawn++ }
    /** What is written and what is drawn may be two threads' (a window drawn for a picture): one at a time. */
    fun <T> alone(f: () -> T): T = synchronized(look) { f() }
    /** The core's whole screen. */
    fun take(p: TerminalPicture): Boolean = alone { look.take(p).also { if (it) written() } }
    /** What the terminal wrote. */
    fun feed(s: String) = alone { look.vt.feed(s); look.lookSide(0); written() }
    private fun written() { if (look.query.isNotEmpty()) look.search(); changed() }

    fun find(words: String) { alone { look.find(words) }; changed() }
    fun findStep(by: Int) { alone { look.findStep(by) }; changed() }
    fun closeFind() { finding = false; look.find(""); focusAsked++; changed() }
}
