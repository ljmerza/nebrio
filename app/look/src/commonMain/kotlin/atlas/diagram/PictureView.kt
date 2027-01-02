package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventTimeoutCancellationException
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Drawn at [fit] of its own size, no larger than its room. */
@Composable
private fun Lines(p: LinePicture, fit: Float, modifier: Modifier = Modifier) {
    val c = Atlas.colors; val d = LocalDensity.current
    Canvas(modifier.size(with(d) { (p.width * fit).toDp() }, with(d) { (p.height * fit).toDp() })) {
        scale(fit, Offset.Zero) { linePicture(p, c, LEAST_LINE / fit) }
    }
}

/** The least width a line is drawn with, in pixels of the screen: one narrower fades. */
private const val LEAST_LINE = 1f

/**
 * A picture of lines in a text: the whole of it, made smaller where it has no room. [said] is heard in its place; a press
 * ([openLabel]) opens it large. A finger that rests on it is left to what is around it, which may have a menu for that.
 */
@Composable
fun PictureInText(p: LinePicture, said: String, openLabel: String, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val open by rememberUpdatedState(onOpen)
    var focused by remember { mutableStateOf(false) }
    BoxWithConstraints(
        modifier.fillMaxWidth().background(c.of(PictureInk.Ground)).border(1.dp, c.outline).focusFrame(focused).heightIn(min = Atlas.target)
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    val up = try { withTimeout(viewConfiguration.longPressTimeoutMillis) { waitForUpOrCancellation() } } catch (_: PointerEventTimeoutCancellationException) { null }
                    if (up != null) { up.consume(); open() }
                }
            }
            .onFocusChanged { focused = it.isFocused }
            .onKeyEvent { if (it.type == KeyEventType.KeyDown && (it.key == Key.Enter || it.key == Key.NumPadEnter || it.key == Key.Spacebar)) { open(); true } else false }
            .focusable()
            .semantics(mergeDescendants = true) { contentDescription = said; role = Role.Image; onClick(openLabel) { open(); true } },
        contentAlignment = Alignment.Center,
    ) {
        val room = with(LocalDensity.current) { maxWidth.toPx() to PictureTall.toPx() }
        Lines(p, minOf(1f, room.first / p.width, room.second / p.height))
    }
}

/** The tallest a picture gets in a text: half a phone's page, so that the words it belongs to stay in sight. Large it is one press away. */
val PictureTall: Dp = 420.dp

/**
 * [content] over the whole app, for what is worth all the room there is. [title] names it, [keys] stand beside; Back, Escape
 * and the back key close it.
 */
@Composable
fun WholePage(visible: Boolean, title: String, onDismiss: () -> Unit, keys: @Composable RowScope.() -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val c = Atlas.colors
    Overlay(visible) { p ->
        // It takes the presses that land beside what it holds: nothing behind it is pressed through it.
        Column(Modifier.fillMaxSize().graphicsLayer { alpha = p }.background(c.page).pointerInput(Unit) { detectTapGestures { } }.pane(title, onDismiss)) {
            TopBar(title = title, onBack = onDismiss, keys = keys)
            content()
        }
    }
}

/**
 * [p] as large as its page, and larger: as [zooms] says (a double press goes to its own size), by the arrows and by plus and
 * minus, or by the keys the caller draws, which get the [Zoom] through [onZoom]. The largest is twice its own size, however
 * small it is as a whole: its words are then read from as far as a poster's, and past it there is nothing more to see.
 */
@Composable
fun PictureOnPage(p: LinePicture, said: String, onZoom: (Zoom) -> Unit, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    var focused by remember { mutableStateOf(false) }
    BoxWithConstraints(modifier.fillMaxSize().background(c.of(PictureInk.Ground)).clipToBounds(), contentAlignment = Alignment.Center) {
        val room = with(LocalDensity.current) { Size(maxWidth.toPx(), maxHeight.toPx()) }
        val fit = minOf(1f, room.width / p.width, room.height / p.height).coerceAtLeast(0.001f)
        val zoom = remember(p, fit) { Zoom(maxOf(Zoom.LARGEST, 2 / fit)) }
        SideEffect { zoom.fits(Size(p.width * fit, p.height * fit), room); onZoom(zoom) }
        Box(
            Modifier.fillMaxSize().focusFrame(focused)
                .zooms(zoom, pressed = maxOf(1 / fit, 2f), wheelMoves = true)
                .onFocusChanged { focused = it.isFocused }
                .onKeyEvent {
                    if (it.type != KeyEventType.KeyDown || it.isCtrlPressed || it.isMetaPressed) return@onKeyEvent false
                    when (it.key) {
                        Key.DirectionLeft -> zoom.move(Offset(Zoom.STEP, 0f))
                        Key.DirectionRight -> zoom.move(Offset(-Zoom.STEP, 0f))
                        Key.DirectionUp -> zoom.move(Offset(0f, Zoom.STEP))
                        Key.DirectionDown -> zoom.move(Offset(0f, -Zoom.STEP))
                        Key.Plus, Key.Equals, Key.NumPadAdd -> zoom.by(PICTURE_PRESSED)
                        Key.Minus, Key.NumPadSubtract -> zoom.by(1 / PICTURE_PRESSED)
                        else -> return@onKeyEvent false
                    }
                    true
                }
                .focusable()
                .semantics { contentDescription = said; role = Role.Image },
        ) {
            // Drawn anew at each size, not a small picture made larger: its letters stay sharp.
            Canvas(Modifier.fillMaxSize()) {
                val s = fit * zoom.scale
                translate((room.width - p.width * s) / 2 + zoom.offset.x, (room.height - p.height * s) / 2 + zoom.offset.y) {
                    scale(s, Offset.Zero) { linePicture(p, c, LEAST_LINE / s) }
                }
            }
        }
    }
}

/** One press of the key for larger: three of them from the whole to where a phone's page of boxes is read. */
const val PICTURE_PRESSED = 1.5f
