package atlas

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp

/**
 * Words. They wrap; they are cut with "…" only when the caller passes [maxLines] (a screen reader still
 * hears them whole). [heading] marks them as a heading for a screen reader.
 */
@Composable
fun Text(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = Atlas.type.body,
    color: Color = Atlas.colors.words,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
    align: TextAlign? = null,
    heading: Boolean = false,
    softWrap: Boolean = true,
    /** Told how the words were laid out: for what is drawn beside their lines. */ onTextLayout: ((TextLayoutResult) -> Unit)? = null,
) {
    val m = (if (heading) modifier.semantics { this.heading() } else modifier).seenAs(text, style)
    Letters(text, m, style.copy(color = color, textAlign = align ?: style.textAlign), maxLines, overflow, softWrap, onTextLayout)
}

/** The one place plain words are drawn: a letter the font lacks comes from Noto Sans ([wholeLetters]). */
@Composable
internal fun Letters(text: String, modifier: Modifier, style: TextStyle, maxLines: Int = Int.MAX_VALUE, overflow: TextOverflow = TextOverflow.Clip, softWrap: Boolean = true, onTextLayout: ((TextLayoutResult) -> Unit)? = null) {
    val whole = wholeLetters(text, style)
    if (whole == null) BasicText(text, modifier, style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap, onTextLayout = onTextLayout)
    else BasicText(whole, modifier.asWritten(AnnotatedString(text)), style = style, maxLines = maxLines, overflow = overflow, softWrap = softWrap, onTextLayout = onTextLayout)
}

/** What a pressable piece knows about itself while drawing. */
class PressState(pressed: State<Boolean>, focused: State<Boolean>, private val forced: Boolean = false, hovered: State<Boolean>? = null) {
    private val p by pressed
    val pressed: Boolean get() = forced || p
    val focused by focused
    private val h = hovered
    /** A pointer rests on it (never true under a finger). */
    val hovered: Boolean get() = h?.value ?: false
}

/** Forces the held look on, for galleries and previews. */
val LocalForcePressed = staticCompositionLocalOf { false }

/** Remembers an interaction source and reads pressed and focused from it. */
@Composable
fun rememberPress(source: MutableInteractionSource = remember { MutableInteractionSource() }): Pair<MutableInteractionSource, PressState> {
    val p = source.collectIsPressedAsState()
    val f = source.collectIsFocusedAsState()
    val h = source.collectIsHoveredAsState()
    val forced = LocalForcePressed.current
    return source to remember(source, forced) { PressState(p, f, forced, h) }
}

/**
 * Makes a piece pressable (and held, when [onLongClick] is given), focusable from the keyboard, with
 * its role, a light buzz from the platform, and the focus ring drawn when focused. Under a pointer it lights
 * faintly while the pointer rests on it. No ripple: each
 * piece draws its own held look from [PressState].
 */
@Composable
fun Modifier.pressable(
    source: MutableInteractionSource,
    state: PressState,
    enabled: Boolean = true,
    role: Role? = Role.Button,
    onClickLabel: String? = null,
    onLongClick: (() -> Unit)? = null,
    /** What holding does, as an action's name for a screen reader; whoever gives one says itself when it has happened, so it isn't felt here. */
    holdLabel: String? = null,
    onClick: () -> Unit,
): Modifier {
    val haptics = Atlas.platform.haptics
    val pointer = Atlas.pointing == Pointing.Pointer
    val light = Atlas.colors.words.copy(alpha = 0.07f)
    val host = LocalOverlay.current
    // A key that can't be pressed just now can still be held where that does another thing.
    val held = holdLabel != null && onLongClick != null
    val piece = remember { arrayOfNulls<LayoutCoordinates>(1) }
    return this
        .then(if (pointer) Modifier.onGloballyPositioned { piece[0] = it } else Modifier)
        .focusFrame(state.focused)
        .then(
            if (pointer) Modifier.hoverable(source, enabled).drawWithContent {
                drawContent()
                if (state.hovered && !state.pressed) drawRect(light)
            } else Modifier,
        )
        .combinedClickable(
            interactionSource = source,
            indication = null,
            enabled = enabled || held,
            onClickLabel = onClickLabel,
            role = role,
            onLongClickLabel = holdLabel,
            onLongClick = onLongClick?.let { l -> { if (holdLabel == null) haptics.perform(HapticKind.LongPress); l() } },
            hapticFeedbackEnabled = holdLabel == null,
            onClick = { if (enabled) { haptics.perform(HapticKind.Press); host?.openedBy(piece[0]); onClick() } },
        )
}

/**
 * For a small key in a line of words: it takes no more height in its line than it shows, and can still be hit over a whole target, half
 * of what is missing above and half below. Whoever puts it somewhere leaves that much free of other keys.
 */
@Composable
fun Modifier.hitBeyond(): Modifier {
    val target = Atlas.target
    return layout { m, cons ->
        val least = target.roundToPx()
        val shown = m.minIntrinsicHeight(cons.maxWidth)
        val p = m.measure(Constraints(minWidth = least.coerceAtMost(cons.maxWidth), maxWidth = cons.maxWidth, minHeight = maxOf(shown, least)))
        layout(p.width, shown) { p.place(0, (shown - p.height) / 2) }
    }
}

/** Draws the focus ring, the brightest highlight, inside the piece's own bounds so it never overlaps a neighbour. */
@Composable
fun Modifier.focusFrame(focused: Boolean, width: Dp = Metrics.focusFrame): Modifier {
    val color = Atlas.colors.highlight
    return drawWithContent {
        drawContent()
        if (focused) {
            val w = width.toPx()
            drawRect(color, topLeft = Offset(w / 2, w / 2), size = Size(size.width - w, size.height - w), style = Stroke(w))
        }
    }
}

/** Dims a disabled piece to 40%. */
fun Modifier.disabledAlpha(enabled: Boolean): Modifier =
    if (enabled) this else this.alpha(Metrics.disabledAlpha)
