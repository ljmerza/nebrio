package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/**
 * A card: one thing, one tap. Held, its ground brightens; [onLongClick] makes it holdable.
 * [outline] gives it an outline in a colour, e.g. [AtlasColors.yoursNow] when it is your turn.
 */
@Composable
fun Card(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    onClickLabel: String? = null,
    outline: Color? = null,
    enabled: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val held by heldness(press)
    var m = modifier.fillMaxWidth().disabledAlpha(enabled)
        .background(c.box.mix(c.boxHeld, held))
        .border(1.dp, if (outline != null) c.accentLine(outline) else c.outline)
    if (onClick != null) m = m.pressable(source, press, enabled, onClickLabel = onClickLabel, onLongClick = onLongClick, onClick = onClick)
    Column(
        m.heightIn(min = if (onClick != null) Atlas.target else 0.dp).padding(horizontal = Metrics.cardPadX, vertical = Metrics.cardPadY),
        verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
        content = content,
    )
}

/** A panel: a box that holds facts, rows and buttons but is not pressed itself. */
@Composable
fun Panel(modifier: Modifier = Modifier, outline: Color? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Atlas.colors
    Column(
        modifier.fillMaxWidth().background(c.box)
            .border(1.dp, if (outline != null) c.accentLine(outline) else c.outline)
            .padding(horizontal = Metrics.cardPadX, vertical = Metrics.cardPadX),
        verticalArrangement = Arrangement.spacedBy(Metrics.rowGap),
        content = content,
    )
}

/**
 * A section: its heading (with an optional count or summary at the end and a line under it), then its content. With
 * [folded] set it folds: the heading is a press (its caret says which way, a screen reader hears folded or open) and
 * the content is drawn only while it is open; [onFold] is told the new state. Folding or not, a heading is as tall.
 */
@Composable
fun Section(
    title: String,
    modifier: Modifier = Modifier,
    trailing: String? = null,
    subtitle: String? = null,
    folded: Boolean? = null,
    onFold: ((Boolean) -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        val head = if (folded == null || onFold == null) Modifier.semantics(mergeDescendants = true) { heading() } else {
            val (source, press) = rememberPress()
            Modifier.pressable(source, press, role = Role.Button, onClick = { onFold(!folded) })
                .semantics(mergeDescendants = true) { heading(); stateDescription = if (folded) s.folded else s.unfolded }
        }
        // One that folds is pressed, so it is 48dp high under a finger and a mouse alike, whatever the font.
        // Every section's heading keeps the space above it that makes one that folds a whole target (its title is 19dp,
        // with 4dp below): sections that fold, sections that don't and those with a line under the title stand the same
        // way apart, each title near what it heads.
        Column(Modifier.fillMaxWidth().heightIn(min = Metrics.target).then(head).padding(top = Metrics.target - 23.dp, bottom = 4.dp), verticalArrangement = Arrangement.Bottom) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, Modifier.weight(1f), style = t.title, color = c.words)
                if (trailing != null) Text(trailing, Modifier.padding(start = 8.dp), style = t.body, color = c.quiet)
                if (folded != null && onFold != null) Icon(if (folded) AtlasIcon.CaretEnd else AtlasIcon.CaretDown, Modifier.padding(start = 6.dp), tint = c.quiet, size = 16.dp)
            }
            notAgain(subtitle, title)?.let { Text(it, style = t.body, color = c.second) }
        }
        if (folded != true || onFold == null) content()
    }
}

/** A screen-level heading: heading size, read as a heading. */
@Composable
fun Heading(text: String, modifier: Modifier = Modifier, color: Color = Atlas.colors.words, count: String? = null) {
    val t = Atlas.type
    Row(modifier.fillMaxWidth().semantics(mergeDescendants = true) { heading() }, verticalAlignment = Alignment.Bottom) {
        Text(text, style = t.heading, color = color)
        if (count != null) Text(count, Modifier.padding(start = 6.dp), style = t.heading.copy(fontWeight = null), color = Atlas.colors.quiet)
    }
}

/**
 * A group's heading that folds: its title (in [color], e.g. amber for "Needs input"), a count and a caret.
 * The whole line is one target; a screen reader hears it as a heading and a button, folded or open.
 */
@Composable
fun GroupHeading(
    title: String,
    folded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    count: String? = null,
    color: Color = Atlas.colors.words,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    val (source, press) = rememberPress()
    Row(
        modifier.fillMaxWidth().heightIn(min = Atlas.target)
            .pressable(source, press, role = Role.Button, onClick = onToggle)
            .semantics(mergeDescendants = true) {
                heading()
                stateDescription = if (folded) s.folded else s.unfolded
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, Modifier.weight(1f), style = t.heading, color = color)
        if (count != null) Text(count, Modifier.padding(start = 8.dp), style = t.heading.copy(fontWeight = null), color = c.quiet)
        Icon(if (folded) AtlasIcon.CaretEnd else AtlasIcon.CaretDown, Modifier.padding(start = 2.dp), tint = c.quiet, size = 16.dp)
    }
}

/**
 * What is to be run or opened, whole, in the font of code on the command's darker ground. A small square stands before every
 * line the command itself begins, none before one that only goes on because the box is narrow: a second command under
 * the first can't pass for the end of a long one.
 */
@Composable
fun CommandBox(command: String, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val t = Atlas.type
    var laid by remember(command) { mutableStateOf<TextLayoutResult?>(null) }
    val mark = c.quiet
    Box(
        modifier.fillMaxWidth().background(c.commandBox).border(1.dp, c.outline)
            .padding(horizontal = 10.dp, vertical = 8.dp)
            .semantics(mergeDescendants = true) { },
    ) {
        FromTheLeft {
            Text(command, Modifier.fillMaxWidth().drawBehind {
                val l = laid ?: return@drawBehind
                val side = 4.dp.toPx()
                for (n in beginnings(l)) drawRect(mark, Offset(0f, (l.getLineTop(n) + l.getLineBottom(n) - side) / 2), Size(side, side))
            }.padding(start = 12.dp), style = t.codeInput, color = c.words, onTextLayout = { laid = it })
        }
    }
}

/** The drawn lines at which a line of the text itself begins. */
internal fun beginnings(l: TextLayoutResult): List<Int> {
    val words = l.layoutInput.text
    return (0 until l.lineCount).filter { n -> l.getLineStart(n).let { it == 0 || words[it - 1] == '\n' } }
}

/** What a note is saying. */
enum class NoteKind { Info, Warning, Error }

/** The colour that goes with a note. */
@Composable
fun noteColor(kind: NoteKind): Color = when (kind) {
    NoteKind.Info -> Atlas.colors.words
    NoteKind.Warning -> Atlas.colors.yoursNow
    NoteKind.Error -> Atlas.colors.stop
}

/**
 * A note that informs, warns or says an error: a bar and a tag in its colour, a title, words, an optional
 * action and an optional way to put it away. Errors are announced at once, the others politely.
 */
@Composable
fun Note(
    kind: NoteKind,
    title: String,
    modifier: Modifier = Modifier,
    body: String? = null,
    action: String? = null,
    onAction: (() -> Unit)? = null,
    onDismiss: (() -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    val col = noteColor(kind)
    val line = if (kind == NoteKind.Info) c.outlineStrong else c.accentLine(col)
    val bar = Metrics.accentBar
    Row(
        modifier.fillMaxWidth().background(c.box).border(1.dp, line)
            .drawBehind {
                val w = bar.toPx()
                val x = if (layoutDirection == LayoutDirection.Rtl) size.width - w else 0f
                drawRect(col, Offset(x, 0f), Size(w, size.height))
            }
            .padding(start = bar + 12.dp, end = 4.dp, top = 4.dp, bottom = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(
            Modifier.weight(1f).padding(top = 8.dp)
                .semantics(mergeDescendants = true) {
                    liveRegion = if (kind == NoteKind.Error) LiveRegionMode.Assertive else LiveRegionMode.Polite
                },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Between({ Tag(s.noteTag(kind), col, spoken = s.noteKind(kind)) }, { Text(title, style = t.strong, color = c.words) }, {}, gap = 8.dp)
            notAgain(body, title)?.let { Text(it, style = t.body, color = c.second) }
            if (action != null && onAction != null) {
                Button(action, onAction, Modifier.padding(top = 6.dp), kind = if (kind == NoteKind.Error) ButtonKind.Danger else ButtonKind.Outline)
            }
        }
        if (onDismiss != null) {
            IconKey(AtlasIcon.Close, onDismiss, label = s.close, small = true, bare = true, face = 32.dp, iconSize = 18.dp, tint = c.second)
        } else Box(Modifier.padding(end = 8.dp))
    }
}

/** An empty state: an icon, a line saying what isn't there yet, a line on what will be, and an action. */
@Composable
fun EmptyState(
    title: String,
    modifier: Modifier = Modifier,
    icon: AtlasIcon? = AtlasIcon.Clock,
    body: String? = null,
    action: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    Column(
        modifier.fillMaxWidth().background(c.box).border(1.dp, c.outline).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) Icon(icon, tint = c.second, modifier = Modifier.padding(bottom = 8.dp))
        Text(title, style = t.title, color = c.second, heading = true)
        if (body != null) Text(body, style = t.body, color = c.quiet)
        if (action != null && onAction != null) Button(action, onAction, Modifier.padding(top = 12.dp), kind = ButtonKind.Outline)
    }
}

/** A thin line between things. */
@Composable
fun Divider(modifier: Modifier = Modifier, vertical: Boolean = false, length: Dp = 16.dp) {
    val c = Atlas.colors
    val shape = if (vertical) Modifier.width(1.dp).height(length) else Modifier.fillMaxWidth().height(1.dp)
    Box(modifier.then(shape).background(c.hairline).clearAndSetSemantics { })
}

/** A quoted or code block with the main colour's bar at its leading edge (as in the chat). */
@Composable
fun CodeBlock(code: String, modifier: Modifier = Modifier, label: String? = null) {
    val c = Atlas.colors
    val t = Atlas.type
    val bar = Metrics.accentBar
    val barColor = c.go.copy(alpha = 0.6f)
    Box(
        modifier.fillMaxWidth().background(c.commandBox).border(1.dp, c.outline)
            .drawBehind {
                val w = bar.toPx()
                val x = if (layoutDirection == LayoutDirection.Rtl) size.width - w else 0f
                drawRect(barColor, Offset(x, 0f), Size(w, size.height))
            }
            .padding(start = bar + 12.dp, end = 12.dp, top = 8.dp, bottom = 8.dp)
            .semantics(mergeDescendants = true) { if (label != null) contentDescription = label },
    ) { Text(code, style = t.codeInput, color = c.words) }
}
