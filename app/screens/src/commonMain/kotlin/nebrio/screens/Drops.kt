package nebrio.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.Text
import nebrio.app.App
import nebrio.talk.LocalFileRef
import nebrio.window.Dropped
import nebrio.window.WordsWindow

/**
 * Files dragged over the window with the mouse. The app tells where they are ([over], [left]) and what was let go
 * ([dropped]), in the window's own pixels; what lies there is the screens' to know, and what is done with them the core's.
 */
class Drops {
    internal var at by mutableStateOf<Offset?>(null)
    internal var session by mutableStateOf<Rect?>(null)
    internal var form by mutableStateOf(false)

    fun over(x: Float, y: Float) { at = Offset(x, y) }
    fun left() { at = null }

    /** The new-session form lies over everything while it is open; else the session, where the mouse is over it. */
    fun lands(p: Offset): Dropped = if (form) Dropped.OnNewSession else if (session?.contains(p) == true) Dropped.OnSession else Dropped.Elsewhere

    /** Attached as if chosen, never sent; anywhere else it is said where they can be dropped. */
    fun dropped(app: App, x: Float, y: Float, files: List<LocalFileRef>) { left(); app.window.dropped(lands(Offset(x, y)), files) }
}

/** The session's place, for [Drops]. */
@Composable
internal fun SessionLand(drops: Drops?, modifier: Modifier, content: @Composable () -> Unit) {
    if (drops != null) DisposableEffect(drops) { onDispose { drops.session = null } }
    Box(if (drops == null) modifier else modifier.onGloballyPositioned { drops.session = it.boundsInWindow() }) {
        content()
        if (drops != null && drops.at?.let(drops::lands) == Dropped.OnSession) DropHere(WordsWindow.dropHere)
    }
}

/** What letting go would do here: over the session, over the form ([WordsWindow.dropHere]), or nothing. */
@Composable
internal fun DropHere(words: String) {
    val c = Atlas.colors
    Box(Modifier.fillMaxSize().testTag("drop-here").background(c.page.copy(alpha = 0.88f)).padding(8.dp).border(2.dp, c.go, RectangleShape).semantics { liveRegion = LiveRegionMode.Polite },
        contentAlignment = Alignment.Center) { Text(words, Modifier.padding(24.dp), style = Atlas.type.title) }
}

/** Over the whole window: the form's own, and what a place that takes no files says. */
@Composable
internal fun DropLayer(app: App, drops: Drops?, formOpen: Boolean) {
    if (drops == null) return
    androidx.compose.runtime.SideEffect { drops.form = formOpen }
    when (drops.at?.let(drops::lands)) {
        Dropped.OnNewSession -> DropHere(WordsWindow.dropHere)
        Dropped.Elsewhere -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.BottomCenter) {
            Box(Modifier.testTag("drop-cannot").background(Atlas.colors.box).border(1.dp, Atlas.colors.hairline).padding(horizontal = 16.dp, vertical = 12.dp)) { Text(WordsWindow.dropCannot) }
        }
        else -> Unit
    }
}
