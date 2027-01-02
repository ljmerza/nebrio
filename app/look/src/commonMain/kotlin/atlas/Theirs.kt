package atlas

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * A name that somebody else chose (an address a session tried to reach, what a link says a computer is called), drawn so
 * that it can't pass for the app's own words: in the font of code, second rank, in a thin frame of its own, on one line of
 * thought, never to be pressed and never a link. What it holds has been cleaned before it comes here; whatever is
 * invisible or turns the direction of reading and came through all the same is shown by its number, so it can't reorder
 * the words around it either.
 */
@Composable
fun TheirWords(words: String, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val shown = remember(words) { plainly(words) }
    Box(modifier.border(1.dp, c.hairline).padding(horizontal = 6.dp, vertical = 2.dp)) {
        Text(shown, style = codeStyle(CodeKind.Id), color = c.second)
    }
}

/** [words] on one line, each character that isn't seen or that turns the reading shown by its number, `⟨U+202E⟩` (PROTOCOL.md §11.17). */
internal fun plainly(words: String): String = buildString {
    var i = 0
    while (i < words.length) {
        val cp = words.codePoint(i)
        val size = width(cp)
        when {
            cp == '\n'.code || cp == '\r'.code || cp == '\t'.code -> append(' ')
            unseen(cp) -> append('⟨').append('U').append('+').append(cp.toString(16).uppercase().padStart(4, '0')).append('⟩')
            else -> append(words, i, i + size)
        }
        i += size
    }
}

/** Controls, and by Unicode's list what is invisible, joins or turns the direction (its bidirectional and default-ignorable characters). */
private fun unseen(code: Int): Boolean =
    code < 0x20 || code in 0x7F..0x9F || code == 0x00AD || code == 0x034F || code == 0x061C || code in 0x115F..0x1160 || code in 0x17B4..0x17B5 ||
        code in 0x180B..0x180F || code in 0x200B..0x200F || code in 0x2028..0x202E || code in 0x2060..0x206F || code == 0x3164 ||
        code == 0xFEFF || code == 0xFFA0 || code in 0xFFF0..0xFFFB || code in 0xD800..0xDFFF ||
        code in 0x1BCA0..0x1BCA3 || code in 0x1D173..0x1D17A || code in 0xE0000..0xE0FFF
