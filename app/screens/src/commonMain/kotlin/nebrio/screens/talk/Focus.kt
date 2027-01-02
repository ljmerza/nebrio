package nebrio.screens.talk

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Tab and Shift-Tab leave a field of several lines rather than being typed into it: a keyboard alone can go on past the
 * task or the message to Start, the keys and the microphone.
 */
@Composable
internal fun Modifier.tabLeaves(): Modifier {
    val fm = LocalFocusManager.current
    return onPreviewKeyEvent { e ->
        if (e.key != Key.Tab) return@onPreviewKeyEvent false
        if (e.type == KeyEventType.KeyDown) fm.moveFocus(if (e.isShiftPressed) FocusDirection.Previous else FocusDirection.Next)
        true
    }
}

/**
 * The height a sheet of the look's has for what it holds: 90% of the window above the keyboard, less the sheet's own
 * frame (its margins, padding and handle).
 */
@Composable
internal fun sheetRoom(): Dp {
    val d = LocalDensity.current
    val win = LocalWindowInfo.current.containerSize
    val ime = WindowInsets.ime.getBottom(d)
    val h = with(d) { (win.height - ime).coerceAtLeast(0).toDp() }
    return (h * nebrio.screens.parts.Sizes.SheetShare - SheetFrame).coerceAtLeast(nebrio.screens.parts.Sizes.SheetLeast)
}

/** The look's sheet frame: 12dp margin and 8dp padding top and bottom, the handle and its gap, the outline. */
private val SheetFrame = 64.dp

/** Marks a key that opens a sheet: when the sheet closes, focus comes back to it. */
@Composable
internal fun Modifier.focusPlace(ui: PaneState, key: String? = null): Modifier {
    // With a key the requester is the pane's, so a key drawn afresh (a card laid out again) is still found.
    val fr = if (key != null) ui.requesters.getOrPut(key) { FocusRequester() } else remember { FocusRequester() }
    return this.focusRequester(fr).onFocusChanged {
        if (it.isFocused) ui.focusPlace = fr
        if (ui.focusPlace === fr) ui.placeHeld = it.isFocused
    }
}

/** When [open] turns false, focus goes back to the key that had it before (the look's pop-ups take it away). */
@Composable
internal fun ReturnFocus(open: Boolean, held: () -> Boolean, place: () -> FocusRequester?) {
    var was by remember { mutableStateOf(open) }
    LaunchedEffect(open) {
        if (was && !open) {
            // The pop-up layer gives the screen back over its closing frames, and focus can touch the key and be
            // lost again on the way: ask, frame by frame, until the key has kept it over three frames; after a second and a half (90 frames) nobody waits for it any more.
            var kept = 0
            for (i in 0 until 90) {
                withFrameNanos { }
                if (held()) { if (++kept >= 3) break; continue }
                kept = 0
                place()?.let { runCatching { it.requestFocus() } }
            }
        }
        was = open
    }
}

