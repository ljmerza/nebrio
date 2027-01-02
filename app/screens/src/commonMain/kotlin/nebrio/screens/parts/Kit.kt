package nebrio.screens.parts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Code
import atlas.CodeKind
import atlas.CommandBox
import atlas.Dialog
import atlas.FillFlow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Table
import atlas.TableColumn
import atlas.Text
import nebrio.talk.Offer
import nebrio.talk.WordsTalkFrame

// The small pieces that Home's screens, a session's and the pages all use.

/**
 * How a screen holds the app's Back while something of its own is open (a sheet, a page's own way up): the whole
 * app gives it (`WholeApp` from the core's navigator); alone in a test it holds nothing.
 */
val LocalHoldBack = staticCompositionLocalOf<(() -> Boolean) -> AutoCloseable> { HoldsNothing }

/** Back held by nothing: a screen alone, with no app around it. */
val HoldsNothing: (() -> Boolean) -> AutoCloseable = { AutoCloseable { } }

/** Holds Back while [active]: Back then does [onBack] instead of leaving the screen. */
@Composable
fun BackHold(active: Boolean, onBack: () -> Unit) {
    val hold = LocalHoldBack.current
    val latest = rememberUpdatedState(onBack)
    DisposableEffect(hold, active) {
        val h = if (active) hold { latest.value(); true } else null
        onDispose { h?.close() }
    }
}

/** [now]; while it is null, what it was last: a sheet or a question that goes keeps its words until it is gone. */
@Composable
fun <T : Any> lastOf(now: T?): T? {
    val last = remember { mutableListOf<T>() }
    if (now != null) { last.clear(); last += now }
    return last.firstOrNull()
}

/** What became of something, said once by a screen reader as it appears or changes (a polite live region). */
@Composable
fun Said(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.semantics { liveRegion = LiveRegionMode.Polite }) { content() }
}

/**
 * A note said once to a screen reader when it appears or changes. The look's `Note` is a live region of its own; put
 * inside another one too it would be said twice.
 */
@Composable
fun SaidNote(kind: NoteKind, title: String, modifier: Modifier = Modifier, body: String? = null, action: String? = null, onAction: (() -> Unit)? = null, onDismiss: (() -> Unit)? = null) {
    Note(kind, title, modifier.fillMaxWidth(), body = body, action = action, onAction = onAction, onDismiss = onDismiss)
}

/**
 * What a press came to, the one way every screen says it: nothing while ready or on its way, a quiet line once done,
 * a note when it was refused or isn't known (with a way to try again when the core says it can).
 */
@Composable
fun PressWords(kind: NoteKind?, words: String?, modifier: Modifier = Modifier, onRetry: (() -> Unit)? = null, onDismiss: (() -> Unit)? = null) {
    if (words.isNullOrBlank()) return
    if (kind == null) { Said(modifier.fillMaxWidth()) { Text(words, color = Atlas.colors.second) }; return }
    SaidNote(kind, words, modifier, action = if (onRetry != null) WordsTalkFrame.tryAgain else null, onAction = onRetry, onDismiss = onDismiss)
}

/** Whether anything is drawn for it: it can be pressed, or it is there but dead, saying why. */
val Offer.drawn: Boolean get() = can || why != null

/** A press on a page ([nebrio.manage.Press]) said as [PressWords]. */
@Composable
fun PressNote(press: nebrio.manage.Press, modifier: Modifier = Modifier, onRetry: (() -> Unit)? = null, onDismiss: (() -> Unit)? = null) {
    when (press) {
        nebrio.manage.Press.Ready, nebrio.manage.Press.OnItsWay -> Unit
        is nebrio.manage.Press.Done -> PressWords(NoteKind.Info, press.says, modifier, onDismiss = onDismiss)
        is nebrio.manage.Press.Refused -> PressWords(NoteKind.Error, press.says, modifier, if (press.canRetry) onRetry else null, onDismiss)
        is nebrio.manage.Press.NotKnown -> PressWords(NoteKind.Warning, press.says, modifier, onDismiss = onDismiss)
        is nebrio.manage.Press.CantNow -> PressWords(NoteKind.Warning, press.says, modifier, onDismiss = onDismiss)
    }
}

/** A press in a session ([nebrio.talk.Press]) said as [PressWords]. [onRestart]: where only a restart helps, that is the button beside it. */
@Composable
fun PressNote(press: nebrio.talk.Press, modifier: Modifier = Modifier, onRestart: (() -> Unit)? = null) {
    when (press) {
        is nebrio.talk.Press.Failed -> {
            PressWords(NoteKind.Error, press.says, modifier)
            if (press.restart && onRestart != null) Button(WordsTalkFrame.restart, onRestart, icon = AtlasIcon.Restart)
        }
        is nebrio.talk.Press.NotKnown -> PressWords(NoteKind.Warning, press.says, modifier)
        is nebrio.talk.Press.Done -> PressWords(null, press.says, modifier)
        else -> Unit
    }
}

/**
 * A question for a plain yes, the one way every screen asks it (a server's demand before a change, forgetting a
 * server, clearing a log, the app's own): its sentence as the heading, the exact command never shortened, the
 * warning every time, then what else there is to know before a yes ([more]). Focus lands on [no];
 * the dangerous [yes] is outlined in red at the end. No sends nothing.
 */
@Composable
fun Question(
    visible: Boolean,
    says: String,
    yes: String,
    no: String,
    onYes: () -> Unit,
    onNo: () -> Unit,
    body: String? = null,
    command: String? = null,
    warning: String? = null,
    outline: Color? = Atlas.colors.yoursNow,
    more: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val noFocus = remember { FocusRequester() }
    BackHold(visible) { onNo() }
    Dialog(visible, onNo, title = says, outline = outline, initialFocus = noFocus) {
        Text(says, style = Atlas.type.title, heading = true)
        // A question whose body is its heading again (the core has some) says it once.
        if (!body.isNullOrBlank() && body != says) Text(body)
        command?.let { CommandBox(it) }
        warning?.let { Note(NoteKind.Warning, it) }
        more?.invoke(this)
        Spacer(Modifier.size(4.dp))
        Answers(
            no = { Button(no, onNo, Modifier.fillMaxWidth().focusRequester(noFocus)) },
            yes = { Button(yes, onYes, Modifier.fillMaxWidth(), ButtonKind.Danger) },
        )
    }
}

/** Buttons side by side in equal boxes, on a new line rather than squeezed. */
@Composable
fun Buttons(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    atlas.EqualGrid(modifier.fillMaxWidth()) { content() }
}

/** A phrase of the core's that stands alone in its line, not inside a sentence: it begins with a capital, no word changes. */
fun asLine(words: String): String = words.replaceFirstChar { it.uppercase() }

/** A short line of quiet words. */
@Composable
fun Quiet(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, color = Atlas.colors.second)
}

/** What begins a line and what stands at its end, or under it where both don't fit whole: no word is broken for the other's sake. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Apart(modifier: Modifier = Modifier, start: @Composable () -> Unit, end: @Composable () -> Unit) =
    FlowRow(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.padding(end = Metrics.factGap)) { start() }
        end()
    }

/** A label and its value, apart; heard as one. */
@Composable
fun LabelValue(label: String, value: String, modifier: Modifier = Modifier, valueColor: Color? = null, code: CodeKind? = null) {
    Apart(modifier.semantics(mergeDescendants = true) { }, { Text(label) }) {
        // Words, unless the value is code of a kind (a version, a setting's value, numbers in a table).
        if (code != null) Code(value, code, color = valueColor ?: Atlas.colors.words) else Text(value, color = valueColor ?: Atlas.colors.words)
    }
}

/** Names and their numbers: the look's one table, without headings, since the section's title says what they are. */
@Composable
fun NameNumbers(pairs: List<Pair<String, String>>) =
    Table(listOf(TableColumn(""), TableColumn("", numbers = true)), pairs.map { it.toList().map(::AnnotatedString) }, wide = true)

/** A sheet's title over its first words, drawn one way on every sheet. */
@Composable
fun SheetTitle(words: String) = Text(words, style = Atlas.type.title, heading = true)
