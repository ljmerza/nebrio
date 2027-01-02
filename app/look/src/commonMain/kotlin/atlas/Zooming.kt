package atlas

import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isCtrlPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.center
import androidx.compose.ui.unit.toOffset
import androidx.compose.ui.unit.toSize

/**
 * How much larger than whole a picture is drawn, and how far its middle stands from the middle of its room; shared with the
 * keys the caller draws for it. Whoever draws it says how large room and picture are ([fits]), and it is never moved
 * further than its own edge.
 */
@Stable
class Zoom(/** How far it goes at most. */ private val largest: Float = LARGEST) {
    var scale by mutableFloatStateOf(1f)
    var offset by mutableStateOf(Offset.Zero)
        private set
    private var room = Size.Zero
    private var picture = Size.Zero

    /** Zooms by [f], between whole (1) and the largest; what lies at [at], measured from the middle, stays under the finger. */
    fun by(f: Float, at: Offset = Offset.Zero) {
        val was = scale
        scale = (was * f).coerceIn(1f, largest)
        stand(at + (offset - at) * (scale / was))
    }

    /** Moves it as far as [by] says and its edge allows. */
    fun move(by: Offset) = stand(offset + by)

    /** Back to the whole picture. */
    fun whole() {
        scale = 1f
        offset = Offset.Zero
    }

    /** The [picture], as large as it is when whole, is looked at in this [room]. */
    internal fun fits(picture: Size, room: Size) {
        this.picture = picture
        this.room = room
        stand(offset)
    }

    private fun stand(at: Offset) {
        // What is over on each side of the room; where nothing is, it stands in the middle.
        fun within(v: Float, picture: Float, room: Float): Float {
            val over = (picture * scale - room) / 2
            return if (over <= 0f) 0f else v.coerceIn(-over, over)
        }
        val to = Offset(within(at.x, picture.width, room.width), within(at.y, picture.height, room.height))
        if (to != offset) offset = to
    }

    companion object {
        /** How much larger than fitted a picture can be drawn: the smallest print people photograph (6 points, on an A4 page) then looks like a book's. */
        const val LARGEST = 6f
        /** What a double press goes to: ordinary print of a page, which is fitted at 0.30 of its size, at its own size again. */
        const val PRESSED = 3.3f
        /** One notch of the wheel: eight from the whole picture to the largest, one sweep of a finger over it. */
        const val NOTCH = 1.25f
        /** How far one press of an arrow or one notch of the wheel moves it, in pixels: some three lines of a drawing's words. */
        internal const val STEP = 48f
    }
}

/**
 * What hands do to a picture: two fingers or a drag, a double press ([pressed] times larger, or whole again), the wheel with
 * Ctrl. [wheelMoves]: the wheel alone moves it, on a page that has nothing else to scroll; elsewhere it is left to the page.
 */
internal fun Modifier.zooms(zoom: Zoom, pressed: Float, wheelMoves: Boolean = false): Modifier = this
    .pointerInput(zoom) { detectTransformGestures { at, pan, by, _ -> zoom.by(by, at - size.center.toOffset()); zoom.move(pan) } }
    .pointerInput(zoom, pressed) { detectTapGestures(onDoubleTap = { if (zoom.scale > 1f) zoom.whole() else zoom.by(pressed, it - size.center.toOffset()) }) }
    .pointerInput(zoom) {
        awaitPointerEventScope {
            while (true) {
                val e = awaitPointerEvent()
                val at = e.changes.firstOrNull()?.takeIf { e.type == PointerEventType.Scroll } ?: continue
                if (e.keyboardModifiers.isCtrlPressed) {
                    if (at.scrollDelta.y != 0f) zoom.by(if (at.scrollDelta.y < 0) Zoom.NOTCH else 1 / Zoom.NOTCH, at.position - size.center.toOffset())
                } else if (wheelMoves) zoom.move(at.scrollDelta * -Zoom.STEP)
                else continue
                e.changes.forEach { it.consume() }
            }
        }
    }

/** A photo or a picture file that can be made larger ([zooms]), also by the keys the caller draws ([zoom] is shared with them). */
@Composable
fun ZoomablePicture(bitmap: ImageBitmap, description: String, zoom: Zoom, modifier: Modifier = Modifier) {
    Box(
        modifier.fillMaxWidth().heightIn(min = Metrics.pictureLeast).clipToBounds()
            .onSizeChanged {
                val fit = minOf(it.width.toFloat() / bitmap.width, it.height.toFloat() / bitmap.height)
                zoom.fits(Size(bitmap.width * fit, bitmap.height * fit), it.toSize())
            }
            .zooms(zoom, Zoom.PRESSED),
        contentAlignment = Alignment.Center,
    ) {
        Image(bitmap, description, Modifier.fillMaxWidth().graphicsLayer {
            scaleX = zoom.scale; scaleY = zoom.scale; translationX = zoom.offset.x; translationY = zoom.offset.y
        }, contentScale = ContentScale.Fit)
    }
}
