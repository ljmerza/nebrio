package atlas

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.graphics.Color
import atlas.uitest.runComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals

/** One pair of warning points for every meter, so a colour means the same everywhere. */
@OptIn(ExperimentalTestApi::class)
class MeterTest {
    @Test fun `a meter warns from 75 and from 90 percent, and says when all is spent`() {
        for ((used, level) in listOf(0f to MeterLevel.Fine, 0.749f to MeterLevel.Fine, 0.75f to MeterLevel.High, 0.899f to MeterLevel.High,
            0.90f to MeterLevel.NearlyGone, 0.999f to MeterLevel.NearlyGone, 1f to MeterLevel.Spent, 1.2f to MeterLevel.Spent)) assertEquals(level, meterLevel(used), "$used")
        // Whole percents, as every caller has them, fall on the right side of the points.
        assertEquals(MeterLevel.High, meterLevel(75 / 100f)); assertEquals(MeterLevel.NearlyGone, meterLevel(90 / 100f)); assertEquals(MeterLevel.High, meterLevel(0.75.toFloat()))
    }

    @Test fun `its colours are those of needing the person and of stopping, in both looks`() {
        for (palette in listOf(Palette.Dark, Palette.Light)) runComposeUiTest {
            var seen = emptyList<Color>()
            setContent { Themed(palette = palette) { seen = MeterLevel.entries.map { meterColor(it) } } }
            waitForIdle()
            assertEquals(listOf(palette.go, palette.yoursNow, palette.stop, palette.stop), seen)
        }
    }
}
