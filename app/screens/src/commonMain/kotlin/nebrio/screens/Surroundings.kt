package nebrio.screens

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import atlas.Pointing
import nebrio.talk.LocalFileRef

/** How a server's page ended without the person leaving it. */
enum class PageEnd {
    /** It took itself somewhere it may not go. */
    WentElsewhere,
    /** It didn't load. */
    NotLoaded,
    /** Whoever answered isn't the paired computer. */
    WrongCertificate,
}

/**
 * What a screen may ask of where it runs. Each app supplies one; `parts/Plain.kt` has the one for tests and
 * previews. The two differences between devices a screen may meet are here and nowhere else: [room] and [pointing].
 * Neither is read by a screen: [Panes] turns the room and the window's width into panes, and the look answers
 * [pointing] (targets, menus, hover, tooltips, scrollbars).
 */
interface Surroundings {
    /** A phone upright, or a window with room for a list and what was chosen from it side by side. */
    val room: Room
    /** What the person points with: a finger, or a mouse or trackpad with a keyboard. */
    val pointing: Pointing
    fun copy(label: String, text: String)
    fun openOutside(url: String): Boolean
    /** A picture's bytes as something to draw, at most this large, off the main thread; null when it isn't one. */
    suspend fun picture(bytes: ByteArray, longest: Int): ImageBitmap?
    /** The system's own ways of choosing and giving: null where there is none. */
    val camera: (@Composable (Modifier, onText: (String) -> Unit, onBroken: () -> Unit) -> Unit)?
    val choosePictures: (suspend () -> List<LocalFileRef>)?
    val takePhoto: (suspend () -> LocalFileRef?)?
    val chooseFiles: (suspend () -> List<LocalFileRef>)?
    /** Whether the device can make sure that it is its owner's hand (its own way, or in words on a computer). Where it can't, what needs that isn't offered. */
    val ownerAsks: Boolean get() = true
    /** While [on], what is on the screen is kept out of screenshots and the list of recent apps (a sign-in's code or address). */
    fun hidden(on: Boolean) {}
    /** A page of a server's inside the app, by the rules of CS-37, told how it ended where the page ends by itself; null: opened outside. */
    val page: (@Composable (url: String, Modifier, onEnd: (PageEnd) -> Unit) -> Unit)?
    /** Files dragged over the window with a mouse; null where nothing can be dropped. */
    val drops: Drops? get() = null
    /** A terminal's cells as drawn text, fed by its channel; keys typed in it go back. */
    val terminal: (@Composable (TermSight, Modifier) -> Unit)?
}

/** What the system allows: one screen at a time (a phone upright), or a window that may hold panes side by side. */
enum class Room { One, SideBySide }
