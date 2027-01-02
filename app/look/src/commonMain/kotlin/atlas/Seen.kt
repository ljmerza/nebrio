package atlas

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.TextStyle

/**
 * For tests only: told of every line of text the look draws, with its style and where it is laid out. A screen reader
 * hears a card as one sentence, so its lines aren't in the semantics tree; a test that asks which font a line is in, or
 * which line stands under which, asks this instead. Nothing provides it outside a test, and then nothing is done.
 */
interface TextSeen {
    /** [text] in [style] is laid out at [at] (read it while it is attached); [key] names the line until it goes. */
    fun seen(key: Any, text: String, style: TextStyle, at: LayoutCoordinates)
    /** The line named [key] is no longer drawn. */
    fun gone(key: Any)
}

/** Given only by a test (see [TextSeen]). */
val LocalTextSeen = staticCompositionLocalOf<TextSeen?> { null }

/** Tells a test's [TextSeen] of this line of text; does nothing outside a test. */
@Composable
internal fun Modifier.seenAs(text: String, style: TextStyle): Modifier {
    val seen = LocalTextSeen.current ?: return this
    val key = remember { Any() }
    DisposableEffect(seen, key) { onDispose { seen.gone(key) } }
    return this.onGloballyPositioned { seen.seen(key, text, style, it) }
}
