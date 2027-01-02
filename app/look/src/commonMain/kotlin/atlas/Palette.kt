package atlas

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import kotlin.math.pow

/**
 * The ten named colours. Everything else in the library is worked out from these in [AtlasColors],
 * so swapping one value gives another theme.
 */
@Immutable
data class Palette(
    /** The page behind everything. */
    val page: Color = Color(0xFF060A17),
    /** Words. */
    val words: Color = Color(0xFFF1E9D6),
    /** Quiet words. */
    val quiet: Color = Color(0xFF8E8C80),
    /** Hairlines and dividers. */
    val hairline: Color = Color(0xFF252A3A),
    /** Working, yes, and the main action. */
    val go: Color = Color(0xFF6FE0C2),
    /** Your turn. */
    val yoursNow: Color = Color(0xFFFFA63C),
    /** Stopped, errors and refusing. */
    val stop: Color = Color(0xFFEE4468),
    /** Resting. */
    val resting: Color = Color(0xFF7E7D74),
    /** The chart's dots. */
    val chartDots: Color = Color(0xFFE7DAB8),
    /** The brightest highlight (focus, a moment's emphasis). */
    val highlight: Color = Color(0xFFF8F0DC),
) {
    companion object {
        /** On a dark page: what is drawn unless the caller says otherwise. */
        val Dark = Palette()

        /**
         * The same look on a light page: the same roles and hues, each dark enough to be read on it (`contrast.md` has every
         * pair). Which of the two is drawn is the caller's to say.
         */
        val Light = Palette(
            page = Color(0xFFF6F2E8),
            words = Color(0xFF1A2033),
            quiet = Color(0xFF625F55),
            hairline = Color(0xFFD8D2C2),
            go = Color(0xFF0B6651),
            yoursNow = Color(0xFF8A4A00),
            stop = Color(0xFFB0173B),
            resting = Color(0xFF5E5C54),
            chartDots = Color(0xFF6B5E3C),
            highlight = Color(0xFF14204A),
        )
    }
}

/** Plain sRGB mixing: [t] = 0 gives this colour, 1 gives [other]. Alpha is mixed the same way. */
fun Color.mix(other: Color, t: Float): Color = Color(
    red = red + (other.red - red) * t,
    green = green + (other.green - green) * t,
    blue = blue + (other.blue - blue) * t,
    alpha = alpha + (other.alpha - alpha) * t,
)

/** This (possibly translucent) colour laid over an opaque [ground], plain sRGB. */
fun Color.over(ground: Color): Color = ground.copy(alpha = 1f).mix(copy(alpha = 1f), alpha)

/** WCAG 2 relative luminance of an opaque colour. */
fun Color.luminance(): Double {
    fun ch(c: Float): Double = if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    return 0.2126 * ch(red) + 0.7152 * ch(green) + 0.0722 * ch(blue)
}

/** WCAG 2 contrast ratio between two opaque colours. */
fun contrast(a: Color, b: Color): Double {
    val la = a.luminance()
    val lb = b.luminance()
    return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
}

/**
 * Every colour a piece uses, worked out from a [Palette]. [solid] is true inside a pop-up,
 * where every box is opaque.
 */
@Immutable
class AtlasColors(val palette: Palette, val solid: Boolean = false) {
    val page get() = palette.page
    val words get() = palette.words
    val quiet get() = palette.quiet
    val hairline get() = palette.hairline
    val go get() = palette.go
    val yoursNow get() = palette.yoursNow
    val stop get() = palette.stop
    val resting get() = palette.resting
    val chartDots get() = palette.chartDots
    val highlight get() = palette.highlight

    /** A box: the page with 4.5% of the words over it, at 90% so the chart shows through. */
    val box: Color = page.mix(words, 0.045f).copy(alpha = if (solid) 1f else 0.90f)
    /** A box while it is held: 12% at 96%. */
    val boxHeld: Color = page.mix(words, 0.12f).copy(alpha = if (solid) 1f else 0.96f)
    /** A command's box, sunk below the page: a dark page taken 35% to black, a light one 7% to the words. */
    val commandBox: Color = if (page.luminance() < 0.5) page.mix(Color.Black, 0.35f) else page.mix(words, 0.07f)
    /** Second-rank words: quiet taken 42% to the words. */
    val second: Color = quiet.mix(words, 0.42f)
    /** A box's outline: the words at 26% over the page, laid on at 55%. */
    val outline: Color = page.mix(words, 0.26f).copy(alpha = 0.55f)
    /** A stronger outline (a field, a quiet key, an informing note): the words at 55% over a dark page; a light one needs 62% to be seen as well. */
    val outlineStrong: Color = page.mix(words, if (page.luminance() < 0.5) 0.55f else 0.62f)
    /** The outline of an outlined button or an empty tick box: the words at 75% over the page. */
    val edge: Color = page.mix(words, 0.75f)
    /** The box as it is seen over the page. */
    val boxSeen: Color = page.mix(words, 0.045f).let { page.mix(it, 0.9f) }
    /** Ground of a chosen row or a lit key: the box with 10% of [go]. */
    val chosen: Color = boxSeen.mix(go, 0.10f).copy(alpha = if (solid) 1f else 0.94f)
    /** A switch's track when on: the box with 15% of [go]. */
    val trackOn: Color = boxSeen.mix(go, 0.15f)

    /** A coloured outline round a box (your turn, an error note, a chosen row): the colour at 55%. */
    fun accentLine(color: Color): Color = color.copy(alpha = 0.55f)
    /** A coloured button's outline: the colour at 75% over the page. */
    fun buttonEdge(color: Color): Color = page.mix(color, 0.75f)
    /** A danger button's ground while held. */
    val dangerHeld: Color = page.mix(words, 0.12f).mix(stop, 0.21f)
    /** Main action while held: [go] a quarter darker, toward a dark page, or toward the words of a light one. */
    val goHeld: Color = go.mix(if (page.luminance() < 0.5) page else words, 0.25f)
    /** Dims the screen under a pop-up. */
    val scrim: Color = page.copy(alpha = 0.78f)
    /** Text on a filled ground of [go], [yoursNow], [stop], [resting] or [words]. */
    val onFill: Color = page
    /** The ground of a line that a change puts into a file. */
    val addedGround: Color = page.mix(go, 0.06f)
    /** The track of a meter or switch. */
    val track: Color = page.mix(words, 0.12f)

    /** The same colours with opaque boxes, as used inside a pop-up. */
    fun solidified(): AtlasColors = if (solid) this else AtlasColors(palette, solid = true)

    /** Opaque version of a ground as it is actually seen over the page (for contrast checks). */
    fun seen(c: Color): Color = c.over(page)
}
