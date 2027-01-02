package atlas

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

/** The chart's geometry, in dp, all in one place. */
object PlateSpec {
    /** The grid's centre sits this far above the screen's top. */
    const val centreAbove = 420f
    /** Where it lies from left to right, 1 being the whole width. */
    const val centreAcross = 0.30f
    const val firstRing = 360f
    const val ringStep = 44f
    const val spokeStep = 7.5f
    const val spokeReach = 60f
    const val gridAlpha = 0.15f
    /** One band dot for each this many square dp. */
    const val dotArea = 26f
    const val dotAlphaMin = 0.22f
    const val dotAlphaMax = 0.34f
    /** Stars on a 360 × 780dp screen; scaled with the area. */
    const val stars = 120
    const val starAlphaMin = 0.27f
    const val starAlphaMax = 0.68f
    /**
     * Behind a screen of text the chart steps back to this. Measured: the quietest words of the dark look keep 4.5:1 (WCAG 1.4.3) over the
     * brightest dot of the band up to 0.387, and those of the light look up to 0.512. `ColorsTest` measures it again. Single stars may be
     * brighter: one is smaller than the stroke of a letter.
     */
    const val behindText = 0.38f

    fun starCount(widthDp: Float, heightDp: Float): Int = (stars * (widthDp * heightDp) / (360f * 780f)).roundToInt()
}

/** Counts how often a chart is actually drawn; for tests. */
object PlateStats {
    var renders: Int = 0
        internal set
}

/** What the chart was last drawn as, so it is drawn once and kept. */
internal class PlateCache {
    var key: Any? = null
    var image: ImageBitmap? = null
}

/** A drawn chart's contents, for tests: the counts that went into it. */
data class PlateCounts(val rings: Int, val spokes: Int, val bandDots: Int, val bandAreaDp: Float, val stars: Int)

/**
 * Paints the chart into a new image of [size] px. Deterministic for a given [seed].
 */
fun renderPlate(size: IntSize, density: Density, palette: Palette, seed: Int = 7): Pair<ImageBitmap, PlateCounts> {
    PlateStats.renders++
    val img = ImageBitmap(size.width.coerceAtLeast(1), size.height.coerceAtLeast(1))
    val canvas = Canvas(img)
    var counts = PlateCounts(0, 0, 0, 0f, 0)
    CanvasDrawScope().draw(density, LayoutDirection.Ltr, canvas, Size(size.width.toFloat(), size.height.toFloat())) {
        val dp = density.density
        val wDp = size.width / dp
        val hDp = size.height / dp
        val rnd = Random(seed)
        val grid = palette.words.copy(alpha = PlateSpec.gridAlpha)
        val cx = wDp * PlateSpec.centreAcross * dp
        val cy = -PlateSpec.centreAbove * dp
        val centre = Offset(cx, cy)
        val far = maxOf(hypot(cx, this.size.height - cy), hypot(this.size.width - cx, this.size.height - cy))
        val hair = Stroke(width = 1f)
        var rings = 0
        var r = PlateSpec.firstRing * dp
        while (r <= far) {
            drawCircle(grid, r, centre, style = hair); rings++
            r += PlateSpec.ringStep * dp
        }
        var spokes = 0
        var a = -PlateSpec.spokeReach
        while (a <= PlateSpec.spokeReach + 0.001f) {
            val rad = a * PI.toFloat() / 180f
            val end = Offset(cx + far * sin(rad), cy + far * cos(rad))
            drawLine(grid, centre, end, strokeWidth = 1f); spokes++
            a += PlateSpec.spokeStep
        }

        // The band: a winding path from lower left to upper right, thicker in its middle.
        fun centreAt(t: Float): Offset {
            val x = (-0.05f + 1.10f * t) * wDp
            val y = (0.95f - 0.93f * t) * hDp
            val wig = 0.07f * wDp * sin(2f * PI.toFloat() * 1.1f * t)
            // offset across the band's own direction
            val dx = 1.10f * wDp; val dy = -0.93f * hDp
            val len = sqrt(dx * dx + dy * dy)
            return Offset(x + wig * (-dy / len), y + wig * (dx / len))
        }
        fun halfWidth(t: Float) = (0.07f + 0.15f * sin(PI.toFloat() * t)) * wDp
        val steps = 200
        var area = 0f
        val seg = FloatArray(steps)
        for (i in 0 until steps) {
            val t0 = i / steps.toFloat(); val t1 = (i + 1) / steps.toFloat()
            val p0 = centreAt(t0); val p1 = centreAt(t1)
            val l = hypot(p1.x - p0.x, p1.y - p0.y)
            seg[i] = l * 2f * halfWidth((t0 + t1) / 2)
            area += seg[i]
        }
        val dotColor = palette.chartDots
        var drawn = 0
        for (i in 0 until steps) {
            val n = (seg[i] / PlateSpec.dotArea).let { it.toInt() + if (rnd.nextFloat() < it - it.toInt()) 1 else 0 }
            val t0 = i / steps.toFloat()
            for (k in 0 until n) {
                val t = t0 + rnd.nextFloat() / steps
                val p = centreAt(t)
                val p2 = centreAt(t + 0.001f)
                val tx = p2.x - p.x; val ty = p2.y - p.y
                val tl = hypot(tx, ty)
                val nx = -ty / tl; val ny = tx / tl
                // denser toward the band's spine: a triangular spread across it
                val across = (rnd.nextFloat() + rnd.nextFloat() - 1f) * halfWidth(t) * 1.2f
                val along = (rnd.nextFloat() - 0.5f) * 4f
                val x = (p.x + nx * across + tx / tl * along) * dp
                val y = (p.y + ny * across + ty / tl * along) * dp
                val alpha = PlateSpec.dotAlphaMin + rnd.nextFloat() * (PlateSpec.dotAlphaMax - PlateSpec.dotAlphaMin)
                drawCircle(dotColor.copy(alpha = alpha), radius = (0.45f + 0.25f * rnd.nextFloat()) * dp, center = Offset(x, y))
                drawn++
            }
        }

        // Single stars, on the band and off it.
        val starRnd = Random(seed * 31 + 1)
        val stars = PlateSpec.starCount(wDp, hDp)
        for (i in 0 until stars) {
            val x = starRnd.nextFloat() * this.size.width
            val y = starRnd.nextFloat() * this.size.height
            val alpha = PlateSpec.starAlphaMin + starRnd.nextFloat() * (PlateSpec.starAlphaMax - PlateSpec.starAlphaMin)
            val rad = (0.5f + 0.5f * starRnd.nextFloat()) * dp
            drawCircle(dotColor.copy(alpha = alpha), radius = rad, center = Offset(x, y))
        }
        counts = PlateCounts(rings, spokes, drawn, area, stars)
    }
    return img to counts
}

/**
 * The star chart behind every screen. Drawn once for a size and kept: nothing moves and no frame is
 * asked for at rest. It says nothing of the work or the account, and so is the same whatever happens. [recede] steps
 * it back ([PlateSpec.behindText]) behind a screen of text. Silent to a screen reader.
 */
@Composable
fun AtlasPlate(modifier: Modifier = Modifier, recede: Boolean = false, seed: Int = 7) {
    val palette = Atlas.colors.palette
    val cache = remember { PlateCache() }
    Spacer(
        modifier.fillMaxSize().clearAndSetSemantics { }.drawBehind {
            val key = listOf(size.width.toInt(), size.height.toInt(), density, palette, seed)
            if (cache.key != key) {
                cache.image = renderPlate(IntSize(size.width.toInt(), size.height.toInt()), Density(density, fontScale), palette, seed).first
                cache.key = key
            }
            cache.image?.let { drawImage(it, alpha = if (recede) PlateSpec.behindText else 1f) }
        },
    )
}
