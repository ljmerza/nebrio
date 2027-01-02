package atlas

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection

/**
 * What is drawn in the monospace font, and nothing else: every other word is in the font the person
 * chose. A screen never names a mono style; it draws code with [Code] and says which kind it is.
 */
enum class CodeKind {
    /** A command, as it is run or typed (`npm test`, `/review`). */
    Command,
    /** A path or a file's name on a computer. */
    Path,
    /** Source, a program's output, a change's lines, a rule as the agent writes it (`Bash(npm test *)`). */
    Source,
    /** A number in a table, so the columns stand straight. */
    Table,
    /** The terminal's own cells. */
    Terminal,
    /** An id, a version, an address, a link as written. */
    Id,
    /** Keys to press (`Ctrl N`). */
    Keys,
}

/**
 * A line of code of the [kind] it is, in mono at the body's size, or the size of typed words with [big]; [strong]
 * makes it bold. Wraps unless [softWrap] is false; cut with "…" only when [maxLines] is passed.
 */
@Composable
fun Code(
    text: String,
    kind: CodeKind,
    modifier: Modifier = Modifier,
    color: Color = Atlas.colors.words,
    big: Boolean = false,
    strong: Boolean = false,
    underline: Boolean = false,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
    softWrap: Boolean = true,
) {
    val style = codeStyle(kind, big, strong)
    Text(text, modifier, style = if (underline) style.copy(textDecoration = TextDecoration.Underline) else style, color = color, maxLines = maxLines, overflow = overflow, softWrap = softWrap)
}

/** Lines of code keep their sides in every language: the sign, the number or the prompt at the left of what it belongs to. */
@Composable
internal fun FromTheLeft(content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr, content = content)

/** The style of code of [kind], for a piece that sets its style itself (a row of mixed words and code, a field). */
@Composable
fun codeStyle(kind: CodeKind, big: Boolean = false, strong: Boolean = false): TextStyle {
    val t = Atlas.type
    val style = if (big) t.codeInput else t.code
    return if (strong) style.copy(fontWeight = FontWeight.Bold) else style
}
