package atlas

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp

/** What kind of words an input takes. */
sealed interface InputKind {
    /** One line. */
    data object Line : InputKind
    /** Several lines that grow from [minLines] to [maxLines], then scroll. Two at the least: one alone looks like the field for a name. */
    data class Lines(val minLines: Int = 2, val maxLines: Int = BoxLines) : InputKind
    /** A search: a lens at the start and a key to empty it. */
    data object Search : InputKind
    /** Digits only, with the phone's number keys. */
    data object Digits : InputKind
    /** A secret, hidden until the person shows it. */
    data object Secret : InputKind
}

/**
 * An input with a label, help under it, and an error in place of the help. Its words wrap; a screen
 * reader hears the label, the words, and the error.
 */
@Composable
fun TextInput(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    placeholder: String? = null,
    help: String? = null,
    error: String? = null,
    enabled: Boolean = true,
    kind: InputKind = InputKind.Line,
    code: Boolean = false,
    imeAction: ImeAction = ImeAction.Default,
    /** This many characters before [cursor] (without one: at the end) may still change, because somebody is speaking them: drawn fainter. */
    guessed: Int = 0,
    /** Where the cursor goes, or what is selected, whenever the words were changed from outside. */
    cursor: TextRange? = null,
    /** The person put the cursor here, or selected so much. With it, words changed from outside leave the cursor at their end unless [cursor] says otherwise. */
    onCursor: ((TextRange) -> Unit)? = null,
    /** A key at the end, inside the box. */
    trailing: (@Composable () -> Unit)? = null,
    /** Inside the box, over the words that are typed: e.g. whole words the field holds already. */
    held: (@Composable () -> Unit)? = null,
    /** A search's key at the end empties more than the typed words: it is there, whatever is typed, and does this. */
    onEmpty: (() -> Unit)? = null,
    /** Enter, or the phone's own key for it. */
    onEnter: (() -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    val s = Atlas.strings
    var focused by remember { mutableStateOf(false) }
    var shown by rememberSaveable { mutableStateOf(false) }
    val style = (if (code || kind == InputKind.Digits) t.codeInput else t.input).copy(color = c.words)
    val line = when {
        error != null -> c.stop
        focused -> c.outlineStrong
        else -> c.outline
    }
    val single = kind !is InputKind.Lines
    Column(modifier.fillMaxWidth().disabledAlpha(enabled), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label != null) Text(label, style = t.strong, color = if (error != null) c.stop else c.words)
        Row(
            Modifier.fillMaxWidth().heightIn(min = Atlas.target).background(c.box).border(1.dp, line)
                .focusFrame(focused)
                .onFocusChanged { focused = it.hasFocus }
                .padding(start = 12.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (kind == InputKind.Search) Icon(AtlasIcon.Search, tint = c.second, size = 18.dp)
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                held?.invoke()
                val inHand = rememberHeld(value, cursor, onCursor != null)
                BasicTextField(
                    value = inHand.value,
                    onValueChange = { v -> inHand.typed(v, { w -> onValueChange(if (kind == InputKind.Digits) w.filter { it.isDigit() } else w) }, onCursor) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = Atlas.target).semantics {
                        val name = label ?: placeholder
                        if (name != null) contentDescription = name
                        if (error != null) error(error)
                    },
                    enabled = enabled,
                    textStyle = style,
                    cursorBrush = SolidColor(c.go),
                    singleLine = single,
                    minLines = (kind as? InputKind.Lines)?.minLines ?: 1,
                    maxLines = (kind as? InputKind.Lines)?.maxLines ?: 1,
                    visualTransformation = if (kind == InputKind.Secret && !shown) PasswordVisualTransformation() else asTyped(guessed, cursor?.max, c.quiet, t, style.fontFamily),
                    keyboardOptions = KeyboardOptions(
                        keyboardType = when (kind) {
                            InputKind.Digits -> KeyboardType.Number
                            InputKind.Secret -> KeyboardType.Password
                            else -> KeyboardType.Text
                        },
                        imeAction = if (kind == InputKind.Search) ImeAction.Search else imeAction,
                    ),
                    keyboardActions = if (onEnter == null) KeyboardActions.Default else KeyboardActions { onEnter() },
                    decorationBox = { inner ->
                        // the whole box is the field's target; the words sit 12dp in
                        Box(Modifier.padding(vertical = 14.dp), contentAlignment = Alignment.CenterStart) {
                            if (value.isEmpty() && placeholder != null) {
                                Text(placeholder, Modifier.clearAndSetSemantics { }, style = style, color = c.quiet)
                            }
                            inner()
                        }
                    },
                )
            }
            if (kind == InputKind.Search && (value.isNotEmpty() || onEmpty != null)) {
                IconKey(AtlasIcon.Close, { if (onEmpty != null) onEmpty() else onValueChange("") }, label = s.clearSearch, small = true, bare = true, face = 32.dp, iconSize = 18.dp, tint = c.second)
            }
            trailing?.invoke()
            if (kind == InputKind.Secret) {
                IconKey(
                    if (shown) AtlasIcon.EyeOff else AtlasIcon.Eye, { shown = !shown },
                    label = if (shown) s.hideSecret else s.showSecret, small = true, bare = true, face = 32.dp, iconSize = 18.dp, tint = c.second,
                )
            }
        }
        when {
            error != null -> Text(error, Modifier.clearAndSetSemantics { }, style = t.body, color = c.stop)
            help != null -> Text(help, style = t.body, color = c.second)
        }
    }
}

/**
 * How far a box for words grows over a talk. A phone of 360 × 800 dp has some 465 of its height left above its keyboard (the status bar takes 24,
 * the keyboard with its row of suggestions about 310); the bar and the band of state above the talk take 95, which leaves 370. A third of that,
 * 123, is the box's, so that what it answers stays twice as large; without its edges of 14 above and below, 95: five lines of 19.
 */
const val BoxLines = 5

/**
 * The chat's message box: a key at each side (e.g. attach, and send), a `>` prompt,
 * and the words, growing to [maxLines], then scrolling.
 */
@Composable
fun MessageBox(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    maxLines: Int = BoxLines,
    prompt: String = ">",
    /** What a screen reader says for the empty box, where [placeholder] points at something by its picture. */
    spoken: String? = null,
    /** These three as [TextInput]'s. */
    guessed: Int = 0,
    cursor: TextRange? = null,
    onCursor: ((TextRange) -> Unit)? = null,
) {
    val c = Atlas.colors
    val t = Atlas.type
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().heightIn(min = Atlas.target + 4.dp).background(c.box)
            .border(1.dp, if (focused) c.outlineStrong else c.outline),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leading != null) {
            leading()
            Divider(vertical = true, length = 28.dp)
        }
        val held = rememberHeld(value, cursor, onCursor != null)
        BasicTextField(
            held.value, { v -> held.typed(v, onValueChange, onCursor) },
            Modifier.weight(1f).heightIn(min = Atlas.target).focusFrame(focused).onFocusChanged { focused = it.hasFocus }
                .semantics { contentDescription = spoken ?: placeholder },
            textStyle = t.input.copy(color = c.words),
            cursorBrush = SolidColor(c.go),
            maxLines = maxLines,
            visualTransformation = asTyped(guessed, cursor?.max, c.quiet, t, t.input.fontFamily),
            decorationBox = { inner ->
                Row(Modifier.padding(horizontal = 12.dp, vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(prompt, Modifier.clearAndSetSemantics { }, style = t.codeInput, color = c.yoursNow)
                    Box(Modifier.weight(1f)) {
                        if (value.isEmpty()) Text(placeholder, Modifier.clearAndSetSemantics { }, style = t.input, color = c.quiet)
                        inner()
                    }
                }
            },
        )
        if (trailing != null) trailing()
    }
}

/** A field's words with the cursor in them, which the caller's plain words don't have. */
private class Held(first: TextFieldValue) {
    var value by mutableStateOf(first)
    fun typed(v: TextFieldValue, onWords: (String) -> Unit, onCursor: ((TextRange) -> Unit)?) {
        val before = value
        value = v
        if (v.text != before.text) onWords(v.text)
        if (v.text != before.text || v.selection != before.selection) onCursor?.invoke(v.selection)
    }
}

/** [follows]: whoever changes the words from outside means the cursor to stand at their end, unless [cursor] says where. */
@Composable
private fun rememberHeld(words: String, cursor: TextRange?, follows: Boolean): Held {
    fun placed(old: TextRange): TextRange = (cursor ?: if (follows) TextRange(words.length) else old).let { TextRange(it.start.coerceIn(0, words.length), it.end.coerceIn(0, words.length)) }
    val held = remember { Held(TextFieldValue(words, placed(TextRange.Zero))) }
    if (held.value.text != words) held.value = TextFieldValue(words, placed(held.value.selection))
    return held
}

/** The words as they are, letters the font lacks in Noto Sans, and the [guessed] characters before [end] in [color]. */
private data class AsTyped(val guessed: Int, val end: Int?, val color: Color, val type: AtlasType, val family: FontFamily?) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val whole = if (type.lacksSome(text.text, family)) type.whole(text, family) else text
        val drawn = if (guessed <= 0) whole else buildAnnotatedString {
            append(whole)
            val to = (end ?: text.length).coerceIn(0, text.length)
            addStyle(SpanStyle(color = color), (to - guessed).coerceAtLeast(0), to)
        }
        return TransformedText(drawn, OffsetMapping.Identity)
    }
}

@Composable
private fun asTyped(guessed: Int, end: Int?, color: Color, type: AtlasType, family: FontFamily?): VisualTransformation =
    remember(guessed, end, color, type, family) { AsTyped(guessed, end, color, type, family) }
