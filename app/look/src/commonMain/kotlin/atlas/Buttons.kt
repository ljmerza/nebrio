package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.ceil

/** What a button is for. */
enum class ButtonKind {
    /** Solid, the main action. */
    Main,
    /** Outlined, a second action. */
    Outline,
    /** Outlined in red: refusing, removing, stopping. */
    Danger,
    /** Faint: an action that stays out of the way. */
    Quiet,
}

internal data class ButtonLook(val ground: Color, val groundHeld: Color, val line: Color?, val lineHeld: Color?, val words: Color)

@Composable
internal fun faceOf(kind: ButtonKind): ButtonLook {
    val c = Atlas.colors
    return when (kind) {
        ButtonKind.Main -> ButtonLook(c.go, c.goHeld, null, null, c.onFill)
        ButtonKind.Outline -> ButtonLook(c.page.copy(alpha = 0f), c.boxHeld, c.edge, c.edge, c.words)
        ButtonKind.Danger -> ButtonLook(c.page.copy(alpha = 0f), c.dangerHeld, c.buttonEdge(c.stop), c.buttonEdge(c.stop), c.stop)
        ButtonKind.Quiet -> ButtonLook(c.page.copy(alpha = 0f), c.boxHeld, c.outlineStrong, c.outlineStrong, c.second)
    }
}

/** True for the buttons of an [AnswerRow]: less room beside the words, and the sign goes before a word would. */
internal val LocalAnswering = staticCompositionLocalOf { false }

/**
 * A button. Its words wrap rather than being cut. Held, it darkens; disabled it is drawn at 40%;
 * [busy] shows the working mark, says [AtlasStrings.busy] and ignores presses.
 */
@Composable
fun Button(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Outline,
    icon: AtlasIcon? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    onLongClick: (() -> Unit)? = null,
    /** As [pressable]'s. */
    holdLabel: String? = null,
    /** It answers a question: as high as every answer ([Metrics.answerKey]), its words a little larger, its sign smaller. In an [AnswerRow] every button does. */
    answer: Boolean = LocalAnswering.current,
) {
    val look = faceOf(kind)
    val (source, press) = rememberPress()
    val held by heldness(press)
    val ground = look.ground.mix(look.groundHeld, held)
    val busyWords = Atlas.strings.busy
    val t = Atlas.type
    val crowded = LocalAnswering.current
    var m = modifier
        .defaultMinSize(minWidth = Atlas.target, minHeight = if (answer) Metrics.answerKey else Atlas.target)
        .disabledAlpha(enabled)
        .background(ground)
    if (look.line != null) m = m.border(1.dp, look.line.mix(look.lineHeld!!, held))
    m = m.pressable(source, press, enabled = enabled && !busy, onLongClick = onLongClick, holdLabel = holdLabel, onClick = onClick)
    if (busy) m = m.semantics { stateDescription = busyWords }
    if (!enabled) m = m.semantics { disabled() }
    Row(
        m.padding(horizontal = if (crowded) 2.dp else 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(if (answer) 7.dp else 8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val sign: (@Composable () -> Unit)? = if (busy) ({ StateMark(Mark.Working, size = 14.dp, color = look.words, label = "") })
            else if (icon != null) ({ Icon(icon, tint = look.words, size = if (answer) Metrics.answerSign else 18.dp) }) else null
        val words = @Composable { Text(text, style = if (answer) t.answer else t.button, color = look.words, align = TextAlign.Center) }
        if (crowded) Layout({ Box { sign?.invoke() }; Box { words() } }, measurePolicy = SignIfRoom) else { sign?.invoke(); words() }
    }
}

/** A sign and the words after it; where both don't fit in one line, the words alone, drawn a little smaller before they are too wide for their key. */
private object SignIfRoom : MeasurePolicy {
    private val Apart = 7.dp
    /** As small as that and no smaller: letters set to one and a half times are still larger than the usual ones. */
    private const val Least = 0.85f
    override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult {
        val (sign, words) = measurables
        val before = sign.maxIntrinsicWidth(Constraints.Infinity).let { if (it == 0) 0 else it + Apart.roundToPx() }
        val long = words.maxIntrinsicWidth(Constraints.Infinity)
        val s = if (before + long <= constraints.maxWidth) sign.measure(Constraints()) else null
        val small = (constraints.maxWidth / long.coerceAtLeast(1).toFloat()).coerceAtMost(1f)
        val whole = small >= Least
        val t = words.measure(Constraints(maxWidth = if (whole) maxOf(long, constraints.maxWidth) else constraints.maxWidth))
        val wide = if (whole) (t.width * small).toInt() else t.width
        val h = maxOf(s?.height ?: 0, t.height)
        return layout(wide + if (s != null) before else 0, h) {
            s?.placeRelative(0, (h - s.height) / 2)
            t.placeWithLayer(if (s != null && layoutDirection == LayoutDirection.Ltr) before else 0, (h - t.height) / 2) { if (whole) { scaleX = small; scaleY = small }; transformOrigin = TransformOrigin(0f, 0.5f) }
        }
    }
    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int) =
        // Wrapped they aren't drawn smaller, so then the widest word needs its whole width.
        minOf(ceil(measurables[1].maxIntrinsicWidth(height) * Least).toInt(), measurables[1].minIntrinsicWidth(height))
}

/**
 * How far a key's drawn face stands in from the edge of its larger target: a bar or a foot lets the target reach that
 * much past its edge, so the face lines up with what is above or under it. The same for the small key; none under a
 * pointer, where the face is the whole target.
 */
@Composable
@ReadOnlyComposable
internal fun keyHang(): Dp = ((Atlas.target - Metrics.keyFace) / 2).coerceAtLeast(0.dp)

/** The foot of a key that is there to be held: thick enough to be told from its outline. */
private val FootHeight = 3.dp

/**
 * A key that is only an icon. [bare] draws no box round it (a close ×, a field's own key). Its face is 36dp ([small]: 32dp) inside a 48dp target (small: 44dp).
 * [lit] marks it as on (outlined in the main colour), [point] adds a small dot at its corner.
 * [toHold]: holding is what it is there for now, so it stands on a foot in the main colour, which rises through the face as it is held.
 * [label] is what a screen reader says (defaults to the icon's word); under a pointer it is also shown as a tip,
 * with [shortcut] (the key that does the same) beside it. Its target follows [Atlas.target].
 */
@Composable
fun IconKey(
    icon: AtlasIcon,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    lit: Boolean = false,
    point: Boolean = false,
    small: Boolean = false,
    enabled: Boolean = true,
    tint: Color? = null,
    face: Dp = if (small) Metrics.smallKeyFace else Metrics.keyFace,
    bare: Boolean = false,
    iconSize: Dp = face * 0.5f,
    onLongClick: (() -> Unit)? = null,
    /** As [pressable]'s. */
    holdLabel: String? = null,
    toHold: Boolean = false,
    shortcut: String? = null,
    /** Its face is its whole target, as large as it is laid out: beside a button ([KeysAndMain]). */
    fills: Boolean = false,
) {
    val c = Atlas.colors
    val words = label ?: Atlas.strings.icon(icon)
    val (source, press) = rememberPress()
    val held by heldness(press)
    val target = if (small) Atlas.smallTarget else Atlas.target
    // Under a pointer the face never grows past the 32dp target: the whole key is what is aimed at.
    val shown = if (Atlas.pointing == Pointing.Pointer) minOf(face, Metrics.pointerTarget) else face
    val ground = (if (lit) c.chosen else c.box).mix(c.boxHeld, held)
    val line = if (lit) c.accentLine(c.go) else c.outline.mix(c.outlineStrong, held)
    Box(
        modifier
            .size(maxOf(target, shown))
            .tip(words, shortcut)
            .disabledAlpha(enabled)
            .pressable(source, press, enabled = enabled, onLongClick = onLongClick, holdLabel = holdLabel, onClick = onClick)
            .semantics {
                contentDescription = words
                if (lit) selected = true
                if (!enabled) disabled()
            },
        contentAlignment = Alignment.Center,
    ) {
        val faceBox = if (fills) Modifier.fillMaxSize().background(if (lit) c.go else ground).border(1.dp, line)
        else if (bare) Modifier.size(shown).background(c.boxHeld.copy(alpha = c.boxHeld.alpha * held))
        else Modifier.size(shown).background(ground).border(1.dp, line)
        Box(faceBox, contentAlignment = Alignment.Center) {
            if (toHold) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(FootHeight + (shown - FootHeight) * held).background(c.go.copy(alpha = 1f - 0.7f * held)))
            Icon(icon, tint = tint ?: if (lit && fills) c.onFill else if (lit) c.go else c.words, size = iconSize)
        }
        if (point) {
            Box(
                Modifier.align(Alignment.Center).offset(x = shown / 2, y = -shown / 2)
                    .size(6.dp).background(c.go),
            )
        }
    }
}
