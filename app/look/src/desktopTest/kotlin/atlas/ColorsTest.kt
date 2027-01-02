package atlas

import androidx.compose.ui.graphics.Color
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ColorsTest {
    private val c = AtlasColors(Palette())

    private fun hex(color: Color): String {
        val o = color.over(c.page)
        return "#%02X%02X%02X".format((o.red * 255).roundToInt(), (o.green * 255).roundToInt(), (o.blue * 255).roundToInt())
    }

    private fun assertNear(expected: String, actual: Color, ground: Color = c.page, tol: Int = 2) {
        val o = actual.over(ground)
        val e = expected.removePrefix("#").chunked(2).map { it.toInt(16) }
        val a = listOf(o.red, o.green, o.blue).map { (it * 255).roundToInt() }
        for (i in 0..2) assertTrue(abs(e[i] - a[i]) <= tol, "expected $expected got ${hex(actual)} over ground")
    }

    @Test fun derivedColoursAreTheseOnTheDarkPage() {
        assertNear("#10131E", c.box)
        assertNear("#20232D", c.boxHeld, tol = 3)
        assertNear("#2C2E37", c.outline, ground = c.boxSeen)
        assertNear("#8B8982", c.outlineStrong, tol = 5)
        assertNear("#1A282F", c.chosen, tol = 3)
        assertNear("#54AA95", c.goHeld)
        assertNear("#93642E", c.accentLine(c.yoursNow), ground = c.boxSeen)
        assertNear("#8A2E46", c.accentLine(c.stop), ground = c.boxSeen)
        assertNear("#B43654", c.buttonEdge(c.stop), tol = 3)
        assertNear("#1E3237", c.trackOn)
        assertNear("#30605B", c.go.copy(alpha = Metrics.disabledAlpha))
    }

    @Test fun derivationsFollowTheWords() {
        val p = Palette()
        assertEquals(p.page.mix(p.words, 0.045f).copy(alpha = 0.9f), c.box)
        assertEquals(p.page.mix(p.words, 0.12f).copy(alpha = 0.96f), c.boxHeld)
        assertEquals(p.page.mix(Color.Black, 0.35f), c.commandBox)
        assertEquals(p.quiet.mix(p.words, 0.42f), c.second)
        assertEquals(1f, c.solidified().box.alpha)
        assertEquals(1f, c.solidified().boxHeld.alpha)
        // one swapped value gives another theme: every derived colour moves with it
        val other = AtlasColors(p.copy(page = Color(0xFF101010)))
        assertTrue(other.box != c.box && other.commandBox != c.commandBox && other.outline != c.outline)
    }

    /** Every pair of words and ground the library draws, worked out from the colours. */
    private fun pairs(c: AtlasColors): List<Triple<String, Color, Color>> {
        val words = listOf(
            "words" to c.words, "second-rank words" to c.second, "quiet words" to c.quiet, "working/yes" to c.go,
            "your turn" to c.yoursNow, "stopped/refusing" to c.stop, "resting" to c.resting,
        )
        val grounds = listOf(
            "page" to c.page, "box" to c.boxSeen, "held box" to c.seen(c.boxHeld), "command box" to c.commandBox,
            "chosen row" to c.seen(c.chosen), "held danger" to c.seen(c.dangerHeld),
        )
        val out = mutableListOf<Triple<String, Color, Color>>()
        for ((wn, w) in words) for ((gn, g) in grounds) out += Triple("$wn on $gn", w, g)
        // reversed type: the page's colour on a filled ground
        for ((gn, g) in listOf("working/yes" to c.go, "your turn" to c.yoursNow, "stopped/refusing" to c.stop, "resting" to c.resting, "words (chosen segment)" to c.words, "main held" to c.goHeld)) {
            out += Triple("page on $gn", c.onFill, g)
        }
        return out
    }

    @Test fun contrastAgainstWcagAA() {
        val report = StringBuilder("# Contrast, WCAG 2 AA (4.5:1 for words, 3:1 for large words and shapes)\n")
        // Only what is drawn for a moment while it is held, or a mark and not words, may fall short.
        val mayFallShort = setOf(
            "quiet words on held danger", "stopped/refusing on held box", "stopped/refusing on chosen row", "stopped/refusing on held danger",
            "resting on box", "resting on held box", "resting on chosen row", "resting on held danger", "your turn on held danger",
            "quiet words on held box", "your turn on held box", "working/yes on held danger",
        )
        for ((look, palette) in listOf("dark" to Palette.Dark, "light" to Palette.Light)) {
            val colors = AtlasColors(palette)
            val rows = pairs(colors).map { (name, fg, bg) -> name to contrast(fg, bg) }
            report.appendLine("\n## The $look look\n\n| words on ground | ratio | AA |\n|---|---|---|")
            for ((n, r) in rows) report.appendLine("| $n | ${"%.2f".format(r)} | ${if (r >= 4.5) "yes" else "**no**"} |")
            val short = rows.filter { it.second < 4.5 }.map { it.first }.toSet()
            assertTrue((short - mayFallShort).isEmpty(), "$look: ${short - mayFallShort}")
            // Marks and outlines are shapes: 3:1. The focus ring has to be seen on every ground.
            for (g in listOf(colors.page, colors.boxSeen, colors.seen(colors.chosen), colors.commandBox)) {
                for (shape in listOf(colors.go, colors.yoursNow, colors.stop, colors.resting, colors.outlineStrong, colors.edge, colors.highlight)) assertTrue(contrast(shape, g) >= 3.0, "$look: ${hex(shape)} on ${hex(g)}")
            }
        }
        File(galleryDir, "contrast.md").writeText(report.toString())
    }

    @Test fun `behind text the chart is as strong as the quietest words allow`() {
        fun quietOver(p: Palette, behind: Float) = contrast(p.quiet, p.chartDots.copy(alpha = PlateSpec.dotAlphaMax * behind).over(p.page))
        for (p in listOf(Palette.Dark, Palette.Light)) assertTrue(quietOver(p, PlateSpec.behindText) >= 4.5, "quiet words on the brightest dot: ${quietOver(p, PlateSpec.behindText)}")
        assertTrue(quietOver(Palette.Dark, PlateSpec.behindText + 0.01f) < 4.5, "it could be stronger")
    }
}
