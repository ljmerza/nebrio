package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.sin

/** The state of something that works: at work, needing an answer, idle, waiting, ended, failed, out of reach. Each has its own colour, mark, tag word and words. */
enum class WorkState { Run, Ask, Review, Idle, Wait, End, Stopped, Err, Off }

/** A mark for a state, drawn at 10 to 20dp. */
enum class Mark { Working, YoursNow, Resting, Refused, Linked, Looking, Off, NotPaired }

/** How a tag is drawn. */
enum class TagStyle { Filled, Outline }

/** The colour that goes with a state. */
@Composable
fun stateColor(state: WorkState): Color {
    val c = Atlas.colors
    return when (state) {
        WorkState.Run, WorkState.Review -> c.go
        WorkState.Ask, WorkState.Wait -> c.yoursNow
        WorkState.Idle, WorkState.End, WorkState.Stopped, WorkState.Off -> c.resting
        WorkState.Err -> c.stop
    }
}

/** The mark that goes with a state. */
fun stateMark(state: WorkState): Mark = when (state) {
    WorkState.Run -> Mark.Working
    WorkState.Ask -> Mark.YoursNow
    WorkState.Review -> Mark.Linked
    WorkState.Idle, WorkState.Stopped -> Mark.Resting
    WorkState.Wait -> Mark.Looking
    WorkState.End -> Mark.Resting
    WorkState.Err -> Mark.Refused
    WorkState.Off -> Mark.Off
}

/** Filled or outlined: the second shape cue, so colour never carries a state alone. */
fun stateTagStyle(state: WorkState): TagStyle = when (state) {
    WorkState.Run, WorkState.Ask, WorkState.Review, WorkState.Idle, WorkState.Err -> TagStyle.Filled
    WorkState.Wait, WorkState.Stopped, WorkState.End, WorkState.Off -> TagStyle.Outline
}

@Composable
fun markColor(mark: Mark): Color {
    val c = Atlas.colors
    return when (mark) {
        Mark.Working, Mark.Linked, Mark.Looking -> c.go
        Mark.YoursNow -> c.yoursNow
        Mark.Resting, Mark.Off -> c.resting
        Mark.Refused, Mark.NotPaired -> c.stop
    }
}

/**
 * A state mark. Working turns its two arcs once, your turn pulses gently a few times
 * ([Durations]); then both hold still. With less motion or a low battery they never move. [label] null reads [AtlasStrings.mark];
 * pass "" to make it silent when words beside it already say the state.
 */
@Composable
fun StateMark(mark: Mark, modifier: Modifier = Modifier, size: Dp = 16.dp, color: Color = markColor(mark), label: String? = null) {
    require(size in 10.dp..20.dp) { "a mark is 10 to 20dp" }
    val words = label ?: Atlas.strings.mark(mark)
    val turn by runOnClock(mark, if (mark == Mark.Working) Durations.workingTurn else if (mark == Mark.YoursNow) Durations.yoursNowPulse * Durations.yoursNowPulses else 0, Moving.Mark)
    val sem = if (words.isEmpty()) Modifier.clearAndSetSemantics { }
    else Modifier.clearAndSetSemantics { contentDescription = words; role = Role.Image }
    Canvas(modifier.then(sem).size(size)) { drawMark(mark, color, turn) }
}

/** Paints a mark at progress [t] (0..1) of its bounded motion; t = 1 is its still shape. */
fun DrawScope.drawMark(mark: Mark, color: Color, t: Float = 1f) {
    val s = size.minDimension
    val c = Offset(size.width / 2, size.height / 2)
    val line = (s / 12f).coerceAtLeast(1f)
    fun diamond(half: Float, fill: Boolean, dashed: Boolean = false) {
        val p = Path().apply {
            moveTo(c.x, c.y - half); lineTo(c.x + half, c.y); lineTo(c.x, c.y + half); lineTo(c.x - half, c.y); close()
        }
        if (fill) drawPath(p, color)
        else drawPath(
            p, color, style = Stroke(
                width = line,
                pathEffect = if (dashed) PathEffect.dashPathEffect(floatArrayOf(line * 1.6f, line * 1.4f)) else null,
            ),
        )
    }
    when (mark) {
        Mark.Working -> {
            diamond(s * 0.2f, fill = true)
            rotate(360f * t, pivot = c) {
                val r = s / 2 - line
                val arcSize = Size(r * 2, r * 2)
                val tl = Offset(c.x - r, c.y - r)
                val st = Stroke(width = line * 1.3f, cap = StrokeCap.Butt)
                drawArc(color, 125f, 110f, false, tl, arcSize, style = st)
                drawArc(color, -55f, 110f, false, tl, arcSize, style = st)
            }
        }
        Mark.YoursNow -> {
            // The one full square among diamonds and rings, with the diamond left open in it: a place kept for an answer. It is
            // told by its corners and by the hole, at 10dp too and without its colour. As it pulses the hole closes a little and opens again.
            val side = s - 2 * line
            val open = s * 0.27f * (1f - 0.4f * sin(PI.toFloat() * ((t * Durations.yoursNowPulses) % 1f)))
            drawPath(Path().apply {
                fillType = PathFillType.EvenOdd
                addRect(Rect(Offset(c.x - side / 2, c.y - side / 2), Size(side, side)))
                moveTo(c.x, c.y - open); lineTo(c.x + open, c.y); lineTo(c.x, c.y + open); lineTo(c.x - open, c.y); close()
            }, color)
        }
        Mark.Resting -> diamond(s * 0.38f, fill = false)
        Mark.Refused -> {
            diamond(s * 0.38f, fill = false)
            drawLine(color, Offset(s * 0.12f, s * 0.88f), Offset(s * 0.88f, s * 0.12f), strokeWidth = line)
        }
        Mark.Linked -> diamond(s * 0.38f, fill = true)
        Mark.Looking -> {
            diamond(s * 0.16f, fill = true)
            drawCircle(color, radius = s / 2 - line, center = c, style = Stroke(width = line, pathEffect = PathEffect.dashPathEffect(floatArrayOf(line * 2f, line * 1.5f))))
        }
        Mark.Off -> diamond(s * 0.38f, fill = false, dashed = true)
        Mark.NotPaired -> {
            // a diamond split in two along its axis: two halves apart
            val half = s * 0.36f
            val gap = s * 0.08f
            val st = Stroke(width = line)
            drawPath(Path().apply { moveTo(c.x - gap, c.y - half + gap); lineTo(c.x - half, c.y); lineTo(c.x - gap, c.y + half - gap) }, color, style = st)
            drawPath(Path().apply { moveTo(c.x + gap, c.y - half + gap); lineTo(c.x + half, c.y); lineTo(c.x + gap, c.y + half - gap) }, color, style = st)
        }
    }
}

/**
 * A small tag of a few capital letters, in reversed type ([TagStyle.Filled]) or an outline. With [wrap] its words
 * wrap instead of running past a narrow place (a small mark of plain words on a card: shortened, a secret hidden).
 * [spoken] is what a screen reader says instead (defaults to [text]).
 */
@Composable
fun Tag(text: String, color: Color, modifier: Modifier = Modifier, style: TagStyle = TagStyle.Filled, spoken: String? = null, textStyle: TextStyle = Atlas.type.tag, wrap: Boolean = false) {
    val c = Atlas.colors
    val ground = if (style == TagStyle.Filled) Modifier.background(color) else Modifier.border(1.dp, color)
    Box(
        modifier.then(ground).padding(horizontal = 6.dp, vertical = 1.dp)
            .semantics(mergeDescendants = true) { if (spoken != null) contentDescription = spoken },
        contentAlignment = Alignment.Center,
    ) {
        Letters(text, Modifier.seenAs(text, textStyle), style = textStyle.copy(color = if (style == TagStyle.Filled) c.onFill else color), softWrap = wrap)
    }
}

/** A state as a tag: [AtlasStrings.tag] is its word, [AtlasStrings.tagShort] where it is [short]; either is read aloud as [AtlasStrings.state]. */
@Composable
fun StateTag(state: WorkState, modifier: Modifier = Modifier, style: TagStyle = stateTagStyle(state), short: Boolean = false) {
    val s = Atlas.strings
    Tag(if (short) s.tagShort(state) else s.tag(state), stateColor(state), modifier, style, spoken = s.state(state))
}

/** A line of state in words: the mark, then the words in the state's colour, e.g. "Your turn · Bash". */
@Composable
fun StateLine(state: WorkState, words: String, modifier: Modifier = Modifier, detail: String? = null) {
    val col = stateColor(state)
    val t = Atlas.type
    Row(modifier.semantics(mergeDescendants = true) { }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        StateMark(stateMark(state), size = 12.dp, color = col, label = "")
        Text(if (detail == null) words else "$words · $detail", style = t.strong, color = col)
    }
}

/**
 * The first line of a card: the title, where it is (a quiet name), an age and an unread point.
 * The title wraps unless [cutTitle] (then one line with "…", still read whole), and goes under the rest when a word of it
 * wouldn't fit beside them.
 */
@Composable
fun CardFirstLine(
    title: String,
    modifier: Modifier = Modifier,
    place: String? = null,
    age: String? = null,
    unread: Boolean = false,
    cutTitle: Boolean = false,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    Between(
        modifier = modifier, gap = 8.dp, align = Alignment.Top,
        lead = {
            if (unread) {
                Box(
                    Modifier.padding(top = 7.dp).size(7.dp).background(c.go)
                        .semantics { contentDescription = s.unread },
                )
            }
        },
        main = {
            Text(
                title, style = t.title, color = c.words,
                maxLines = if (cutTitle) 1 else Int.MAX_VALUE, overflow = if (cutTitle) TextOverflow.Ellipsis else TextOverflow.Clip,
                heading = false,
            )
        },
        tail = {
            if (place != null) Text(place, style = t.body, color = c.quiet, modifier = Modifier.padding(top = 1.dp).sizeIn(maxWidth = 120.dp))
            if (age != null) Text(age, style = t.body, color = c.quiet, modifier = Modifier.padding(top = 1.dp))
        },
    )
}

/** A state as a small square in its colour, before the name of something in a list. Silent: the state stands beside it in words. */
@Composable
fun StateSquare(state: WorkState, modifier: Modifier = Modifier) = Box(modifier.clearAndSetSemantics { }.size(8.dp).background(stateColor(state)))
