package atlas

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.ceil
import kotlin.time.TimeSource

/** Words of a picture before they are laid out. [most]: how wide a line gets, in dp at the usual size of type. */
data class PictureWords(val text: String, val kind: Kind, val most: Float, val middle: Boolean) { enum class Kind { Plain, Strong, Code } }

/**
 * Lays out the words of a picture in the person's own font and size. Text may be laid out by the thread that draws only, so it
 * is done in the frames themselves, a slice in each. Two of these are equal where they lay out the same.
 */
class DiagramMeasure internal constructor(private val type: AtlasType, val density: Float, private val fontScale: Float, direction: LayoutDirection, fonts: FontFamily.Resolver) {
    private val same = listOf(type, density, fontScale, direction, fonts)
    override fun equals(other: Any?) = other is DiagramMeasure && other.same == same
    override fun hashCode() = same.hashCode()
    private val measurer = TextMeasurer(fonts, Density(density, fontScale), direction, cacheSize = 0)

    /** Every one of [all] laid out; null when [goOn] said no in between. [waited] is told how long each frame was waited for, in ms. */
    suspend fun lay(all: Collection<PictureWords>, waited: (Long) -> Unit, goOn: () -> Boolean): Map<PictureWords, TextLayoutResult>? {
        val out = HashMap<PictureWords, TextLayoutResult>(all.size * 2)
        val left = all.iterator()
        while (left.hasNext()) {
            val asked = TimeSource.Monotonic.markNow()
            withFrameNanos {
                waited(asked.elapsedNow().inWholeMilliseconds)
                val since = TimeSource.Monotonic.markNow()
                while (left.hasNext() && goOn() && since.elapsedNow().inWholeMilliseconds < SLICE) left.next().let { out[it] = one(it) }
            }
            if (!goOn()) return null
        }
        return out
    }

    private fun one(w: PictureWords): TextLayoutResult {
        val style = when (w.kind) { PictureWords.Kind.Plain -> type.body; PictureWords.Kind.Strong -> type.strong; PictureWords.Kind.Code -> type.code }
            .copy(textAlign = if (w.middle) TextAlign.Center else TextAlign.Unspecified)
        val text = type.whole(AnnotatedString(w.text), style.fontFamily)
        // Larger type gets wider lines, so that a label keeps its shape.
        val first = measurer.measure(text, style, constraints = Constraints(maxWidth = ceil(w.most * density * fontScale).toInt()))
        if (first.lineCount < 2) return first
        // A label broken into lines is as wide as its longest, not as it was allowed to be.
        val longest = ceil((0 until first.lineCount).maxOf { first.getLineRight(it) - first.getLineLeft(it) }).toInt() + 1
        return if (longest >= first.size.width) first else measurer.measure(text, style, constraints = Constraints(maxWidth = longest))
    }

    private companion object {
        /** How long words are laid out in one frame, in ms: half of one at 120 pictures a second. */
        const val SLICE = 4L
    }
}

@Composable
fun rememberPictureMeasure(): DiagramMeasure {
    val type = Atlas.type; val d = LocalDensity.current; val direction = LocalLayoutDirection.current; val fonts = LocalFontFamilyResolver.current
    return remember(type, d.density, d.fontScale, direction, fonts) { DiagramMeasure(type, d.density, d.fontScale, direction, fonts) }
}
