package atlas

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText

/** What a line, a ground or a word of a picture made of lines is for: the colours are the look's, never the source's. */
enum class PictureInk { Ground, Box, Part, Line, Faint, Words, Quiet, Main }

enum class PictureDash { Solid, Dashed, Dotted }

/** One thing in a [LinePicture], in pixels of the density it was measured in. */
sealed interface PicturePart {
    /** An outline filled with [fill], or as the [series]th of a chart with that one's pattern, and drawn round in [line], [wide] pixels. */
    class Outline(val path: Path, val fill: PictureInk?, val line: PictureInk?, val wide: Float, val dash: PictureDash, val series: Int?) : PicturePart
    /** The line of the [series]th of a chart, dashed as that one is. */
    class Trace(val path: Path, val wide: Float, val series: Int) : PicturePart
    class Written(val words: TextLayoutResult, val at: Offset, val ink: PictureInk) : PicturePart
}

/** A picture of lines, grounds and words. It has nothing that could be pressed, opened or loaded. */
@Immutable
class LinePicture(val width: Float, val height: Float, val parts: List<PicturePart>)

/** The colour of [ink]: words and lines can be told from every ground of a picture, on a dark page and a light one (`PictureTest`). [PictureInk.Faint] only helps the eye. */
fun AtlasColors.of(ink: PictureInk): Color = when (ink) {
    PictureInk.Ground -> boxSeen
    PictureInk.Part -> page.mix(words, 0.08f)
    PictureInk.Box -> page.mix(words, 0.14f)
    PictureInk.Line -> outlineStrong
    PictureInk.Faint -> page.mix(words, 0.30f)
    PictureInk.Words -> words
    PictureInk.Quiet -> second
    PictureInk.Main -> go
}

/** Draws [p] as large as the scope is; [thin]: the least a line is drawn, in pixels of the picture, so that none is lost when it is made small. */
internal fun DrawScope.linePicture(p: LinePicture, c: AtlasColors, thin: Float) {
    for (part in p.parts) when (part) {
        is PicturePart.Outline -> {
            part.fill?.let { drawPath(part.path, c.of(it)) }
            val look = part.series?.let { SeriesLook.of(it) }
            if (look != null) clipPath(part.path) { patterned(part.path.getBounds(), c, look) }
            part.line?.let { drawPath(part.path, c.of(it), style = Stroke(maxOf(part.wide, thin), pathEffect = dash(part.dash, density))) }
        }
        is PicturePart.Trace -> { val look = SeriesLook.of(part.series); drawPath(part.path, c.series(look), style = Stroke(maxOf(part.wide, thin), pathEffect = dashOf(look))) }
        is PicturePart.Written -> drawText(part.words, c.of(part.ink), part.at)
    }
}

private fun dash(d: PictureDash, density: Float): PathEffect? = when (d) {
    PictureDash.Solid -> null
    PictureDash.Dashed -> PathEffect.dashPathEffect(floatArrayOf(5 * density, 4 * density))
    PictureDash.Dotted -> PathEffect.dashPathEffect(floatArrayOf(1.5f * density, 3 * density))
}
