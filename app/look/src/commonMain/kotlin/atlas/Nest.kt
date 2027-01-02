package atlas

import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/**
 * The person's own choices over everything inside: [font] for the words (code, commands and the terminal keep the mono
 * font), [textScale] for the size of text (null: the system's), and [scale] for everything, text and room alike (a
 * desktop's "larger" and "smaller"). Every piece inside reads them at once; nothing has to be drawn again by hand.
 */
@Composable
fun AtlasChoices(font: FontChoice, textScale: Float?, scale: Float = 1f, content: @Composable () -> Unit) {
    val fonts = LocalPlatform.current.fonts
    val type = remember(fonts, font) { AtlasType.of(fonts, font) }
    val d = LocalDensity.current
    val density = remember(d.density, d.fontScale, textScale, scale) { Density(d.density * scale, textScale ?: d.fontScale) }
    CompositionLocalProvider(LocalType provides type, LocalDensity provides density, content = content)
}

/**
 * Something that belongs to the row above it: drawn [Metrics.nestIndent] in from the start, and joined to the one above
 * by a thin line that comes down through the [gapAbove] between them and turns in to this row. With [lineBelow] the line
 * goes on down, to the next such row (which draws its own turn). For anything with children: the look knows nothing of
 * what they are. A screen reader hears the row as it is: whose it is must be in its own words.
 */
@Composable
fun Nested(lineBelow: Boolean, modifier: Modifier = Modifier, gapAbove: Dp = Metrics.rowGap, content: @Composable () -> Unit) =
    TreeBox(listOf(lineBelow), modifier, gapAbove, content)

/**
 * One row of a small tree under the thing above it, as [Nested] with any depth; the line turns in at half the row's height.
 * [through] has, from the outermost depth to this row's own, whether a row of that depth still follows below. Rows of one
 * tree stand on each other without room between: [gapAbove] is for the first, whose line crosses the room to the thing above.
 */
@Composable
fun TreeRow(through: List<Boolean>, modifier: Modifier = Modifier, gapAbove: Dp = 0.dp, content: @Composable () -> Unit) =
    Joined(through, gapAbove, modifier, { tall -> tall / 2 }, content)

/**
 * A box of its own under the box it belongs to, at any depth ([through] as [TreeRow]'s): [Metrics.nestIndent] further in, its end edge in
 * line with every other, and joined by the line that comes down from the one above and turns in at the height of its first words.
 */
@Composable
fun TreeBox(through: List<Boolean>, modifier: Modifier = Modifier, gapAbove: Dp = Metrics.rowGap, content: @Composable () -> Unit) {
    val words = Atlas.type.title.lineHeight
    Joined(through, gapAbove, modifier, { tall -> minOf(tall / 2, Metrics.cardPadY.toPx() + words.toPx() / 2) }, content)
}

/** [content] with the lines of a tree before it, one for each depth of [through]; the last is its own and turns in to it at [turn] of its height. */
@Composable
private fun Joined(through: List<Boolean>, gapAbove: Dp, modifier: Modifier, turn: Density.(tall: Float) -> Float, content: @Composable () -> Unit) {
    val line = Atlas.colors.outlineStrong
    Box(
        modifier.fillMaxWidth().drawBehind {
            val step = Metrics.nestIndent.toPx()
            fun draw(x: Float, y: Float, toX: Float, toY: Float) {
                fun side(v: Float) = if (layoutDirection == LayoutDirection.Rtl) size.width - v else v
                drawLine(line, Offset(side(x), y), Offset(side(toX), toY), Metrics.hairline.toPx())
            }
            val at = turn(size.height)
            through.forEachIndexed { depth, goesOn ->
                val own = depth == through.lastIndex
                val x = step * depth + step / 2
                if (own || goesOn) draw(x, -gapAbove.toPx(), x, if (goesOn) size.height else at)
                if (own) draw(x, at, step * (depth + 1), at)
            }
        }.padding(start = Metrics.nestIndent * through.size),
    ) { content() }
}

/**
 * A row that can be moved up and down its list, three ways that do the same: dragged up or down (a row's height a
 * step), Alt with Up or Down while it or anything in it has focus, and its own two arrow keys. A screen reader gets
 * "Move up" and "Move down" as actions. [canEarlier] and [canLater] say which ways it can go; [onMove] gets `true` for
 * earlier. The list moves it: this only asks.
 */
@Composable
fun MovableRow(canEarlier: Boolean, canLater: Boolean, onMove: (earlier: Boolean) -> Unit, modifier: Modifier = Modifier,
    content: @Composable RowScope.() -> Unit) {
    val s = Atlas.strings
    val c = Atlas.colors
    val move by rememberUpdatedState(onMove)
    val up by rememberUpdatedState(canEarlier)
    val down by rememberUpdatedState(canLater)
    var dy by remember { mutableFloatStateOf(0f) }
    var height by remember { mutableFloatStateOf(1f) }
    val drag = rememberDraggableState { d ->
        dy += d
        // Past half a row, the row has gone one place: ask, and keep the rest of the drag for the next step.
        if (dy < -height / 2 && up) { move(true); dy += height }
        else if (dy > height / 2 && down) { move(false); dy -= height }
        else if ((dy < 0 && !up) || (dy > 0 && !down)) dy = 0f
    }
    val earlierLabel = s.icon(AtlasIcon.ArrowUp)
    val laterLabel = s.icon(AtlasIcon.ArrowDown)
    val actions = buildList {
        if (canEarlier) add(CustomAccessibilityAction(earlierLabel) { move(true); true })
        if (canLater) add(CustomAccessibilityAction(laterLabel) { move(false); true })
    }
    Between(
        modifier = modifier.fillMaxWidth()
            .onSizeChanged { height = it.height.toFloat().coerceAtLeast(1f) }
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown || !e.isAltPressed) return@onPreviewKeyEvent false
                when (e.key) {
                    Key.DirectionUp -> { if (up) move(true); true }
                    Key.DirectionDown -> { if (down) move(false); true }
                    else -> false
                }
            }
            .semantics { if (actions.isNotEmpty()) customActions = actions },
        lead = {
            // The handle: what is dragged. It lifts while it moves.
            Box(
                Modifier.size(Atlas.target).graphicsLayer { translationY = dy }
                    .draggable(drag, Orientation.Vertical, onDragStopped = { dy = 0f }),
                contentAlignment = Alignment.Center,
            ) { Icon(AtlasIcon.ListBullets, tint = c.second) }
        },
        main = { Row(verticalAlignment = Alignment.CenterVertically, content = content) },
        tail = {
            IconKey(AtlasIcon.ArrowUp, { move(true) }, label = earlierLabel, enabled = canEarlier)
            IconKey(AtlasIcon.ArrowDown, { move(false) }, label = laterLabel, enabled = canLater)
        },
    )
}
