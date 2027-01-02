package atlas

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import kotlin.math.roundToInt

/**
 * A piece that can be swiped sideways: past [Metrics.swipeShare] of its width it does [onLeft] or [onRight]. It always takes a
 * sideways drag, even when nothing is to happen, so a swipe never turns into a press. A screen reader gets the
 * same as actions named [leftLabel] and [rightLabel] (when given), so nothing rests on swiping alone.
 *
 * Under a pointer nothing is swiped, by whatever hand: not by the mouse, a touchpad or a finger on a laptop's screen. The piece
 * stays where it is, and what it does belongs in its menu ([asksMenu]).
 */
@Composable
fun Swipeable(
    enabled: Boolean,
    onLeft: (() -> Unit)?,
    onRight: (() -> Unit)?,
    modifier: Modifier = Modifier,
    leftLabel: String? = null,
    rightLabel: String? = null,
    content: @Composable () -> Unit,
) {
    var dx by remember { mutableFloatStateOf(0f) }
    var width by remember { mutableFloatStateOf(1f) }
    val on by rememberUpdatedState(enabled)
    val left by rememberUpdatedState(onLeft)
    val right by rememberUpdatedState(onRight)
    val drag = rememberDraggableState { d ->
        val next = dx + d
        dx = when {
            !on -> 0f
            next < 0 && left == null -> 0f
            next > 0 && right == null -> 0f
            else -> next
        }
    }
    val actions = buildList {
        if (enabled && onLeft != null && leftLabel != null) add(CustomAccessibilityAction(leftLabel) { onLeft(); true })
        if (enabled && onRight != null && rightLabel != null) add(CustomAccessibilityAction(rightLabel) { onRight(); true })
    }
    if (Atlas.pointing == Pointing.Pointer) {
        Box(modifier.dragsToNothing().then(if (actions.isEmpty()) Modifier else Modifier.semantics { customActions = actions })) { content() }
        return
    }
    Box(
        modifier
            .onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }
            .draggable(drag, Orientation.Horizontal, onDragStopped = {
                if (on) { if (dx < -width * Metrics.swipeShare) left?.invoke() else if (dx > width * Metrics.swipeShare) right?.invoke() }
                dx = 0f
            })
            .then(if (actions.isEmpty()) Modifier else Modifier.semantics { customActions = actions })
            .offset { IntOffset(dx.roundToInt(), 0) },
    ) { content() }
}

/**
 * A drag over this piece does nothing, and isn't taken for a press of it when it ends there. A mouse's in any direction, from
 * [Metrics.dragBegins] on; a finger's only sideways, since up and down it scrolls what the piece stands in.
 */
private fun Modifier.dragsToNothing(): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        if (down.type == PointerType.Mouse) {
            var dragged = false
            while (true) {
                val now = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                if ((now.position - down.position).getDistance() >= Metrics.dragBegins.toPx()) dragged = true
                if (dragged) now.consume()
                if (!now.pressed) break
            }
        } else if (awaitHorizontalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } != null) horizontalDrag(down.id) { it.consume() }
    }
}
