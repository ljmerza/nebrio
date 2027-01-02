package nebrio.screens

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import nebrio.window.WindowMind
import nebrio.window.WindowPicture

/**
 * The one place the panes' widths are decided. Which of the three stand side by side, and how wide the list and the pane
 * are, is the core's [WindowMind] to say; it counts in units, and this is where units become the room on the screen:
 * larger words need more room, so a unit grows with the text, by half as much as the words do. What the core doesn't
 * know is decided here: the session's details beside it while no pane is open, and a folder beside its file.
 */
@Stable
class Panes {
    /** What the person dragged the details to; null: as they come. */
    var detailsDragged by mutableStateOf<Dp?>(null)

    /** The width the core keeps for the details, in dp (null: as they come). */
    fun kept(details: Int?) { val d = details?.dp; if (d != detailsDragged) detailsDragged = d }

    /** What stands where now. [room]: whether anything stands beside anything; [list], [pane]: null where that one isn't there. */
    data class Stand(val room: Room, val list: Dp?, val pane: Dp?, val session: Dp, val unit: Float)

    /** Tells the core how large the window is and reads what stands where in it. A device that [offers] one place at a time keeps to one however wide it is. */
    fun stand(win: WindowMind, offers: Room, width: Dp, height: Dp, fontScale: Float): Stand {
        val unit = unitOf(fontScale)
        val w = (width.value / unit).roundToInt().coerceAtLeast(1).let { if (offers == Room.One) it.coerceAtMost(nebrio.model.device.WindowLayout.NarrowUnder - 1) else it }
        val h = (height.value / unit).roundToInt().coerceAtLeast(1)
        if (win.picture.value.layout.let { it.width != w || it.height != h }) win.resized(w, h)
        return stand(win.picture.value, width, unit)
    }

    /** For the session [width] wide that stands beside the list with no pane open: its details beside it, or null when there is no room. */
    fun details(room: Room, width: Dp, fontScale: Float): Dp? {
        if (room == Room.One) return null
        val grow = fontScale.coerceAtLeast(1f)
        // The details give way before the session does: narrower down to their least, then not beside it at all.
        val d = (detailsDragged ?: (Details * grow)).coerceAtMost(minOf(width / 2, width - MinSession * grow))
        return d.takeIf { it >= MinDetails }
    }

    /** For a page that can show the one before it beside it (a folder beside its file), [width] wide: the earlier one's width, as [details]. */
    fun aside(room: Room, width: Dp, fontScale: Float): Dp? = details(room, width, fontScale)

    /** The earlier page's line was dragged [by]: it grows when the line moves to the end side. */
    fun dragAside(by: Dp, now: Dp) { detailsDragged = (now + by).coerceAtLeast(MinDetails) }

    /** The details' line was dragged [by]: the details grow when it moves towards the start side. */
    fun dragDetails(by: Dp, now: Dp) { detailsDragged = (now - by).coerceAtLeast(MinDetails) }

    // Lines move by parts of a unit and the core counts whole ones: what is left over waits for the next move.
    private var listRest = 0f
    private var paneRest = 0f

    /** The list's line was dragged [by] (towards the end side when positive). */
    fun dragList(win: WindowMind, by: Dp, unit: Float) { listRest += by.value / unit; val n = listRest.toInt(); if (n != 0) { listRest -= n; win.dragList(win.picture.value.listWidth + n) } }

    /** The pane's line was dragged [by]: the pane grows when it moves towards the start side. */
    fun dragPane(win: WindowMind, by: Dp, unit: Float) { paneRest -= by.value / unit; val n = paneRest.toInt(); if (n != 0) { paneRest -= n; win.dragPane(win.picture.value.paneWidth + n) } }

    companion object {
        /** The details beside a session, as they come: a label and its value on one line. */
        val Details = 340.dp
        /** Their least: the parts' names still stand side by side, and a button's words on one line. */
        val MinDetails = 260.dp
        /** What a session keeps beside them: some 50 letters to a line of a reply, and an ask's command unbroken as on a phone. */
        val MinSession = 420.dp

        /** How large one of the core's units is: a dp, and more where the words are larger. */
        fun unitOf(fontScale: Float): Float = 1f + (fontScale.coerceAtLeast(1f) - 1f) / 2f

        internal fun stand(p: WindowPicture, width: Dp, unit: Float): Stand = if (p.narrow) Stand(Room.One, null, null, width, unit) else {
            val list = (p.listWidth * unit).dp.takeIf { p.showsList }; val pane = (p.paneWidth * unit).dp.takeIf { p.showsPane }
            Stand(Room.SideBySide, list, pane, width - (list ?: 0.dp) - (pane ?: 0.dp), unit)
        }
    }
}

/** Something that stands beside something else: how wide, what dragging its line does, and what letting go of it does. */
class PaneEdge(val width: Dp, val setFree: () -> Unit = {}, val drag: (Dp) -> Unit)
