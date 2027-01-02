package nebrio.speaking

import androidx.compose.runtime.Immutable
import nebrio.model.common.ServerKey

/** What a small box shows: its own words, or [SpeakingBox.shown] while somebody speaks to it. */
@Immutable data class FieldPicture(val text: String, val speaking: SpeakingBox) {
    override fun toString() = "FieldPicture(${text.length}, $speaking)"
}

/**
 * A box beside the message box that is typed in and spoken into alike: an answer in one's own words, a note to a refusal, a side
 * question. Its words belong to what is asked just now, so they can't be sent later: a device set to that says so (DESIGN.md §10.6).
 */
class WordsField internal constructor(private val speaking: Speaking, override val key: String, override val server: ServerKey?,
                                      private val get: () -> String, private val put: (String) -> Unit) : SpokenBox {
    override fun read() = get()
    override fun write(text: String) = put(text)
    fun type(text: String) { if (!speaking.edited(this, text)) put(text) }
    /** The cursor is in the box: a computer that is to listen gets ready. */
    fun writing() = speaking.opened(this)
    fun cursor(place: TextPlace) = speaking.cursor(this, place)
    /** The key that sends was held: speaks, or a line says why not. Nothing is sent. */
    fun hold() = speaking.hold(this, later = null)
    /** The microphone's own key was pressed: speaks, or a line says why not. */
    fun speak() = speaking.speak(this)
    /** The key that sends was pressed and nothing is written. */
    fun pressedEmpty() = speaking.pressedEmpty(this)
    /** Somebody speaks to it: nothing of it goes until they have finished. */
    val listening: Boolean get() = speaking.holds(key)
    /** The box is gone from the screen: what is being said is heard to its end and stands in it, and no more is listened to. */
    fun leave() { if (listening) speaking.stop() }
    internal fun picture() = FieldPicture(get(), speaking.on(this))
}
