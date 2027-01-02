package nebrio.screens.home

import atlas.AtlasColors
import atlas.Palette
import atlas.contrast
import atlas.mix
import atlas.over
import org.junit.Assert.assertTrue
import org.junit.Test

class FadedTest {
    @Test fun `the quietest words of a dimmed card can still be made out, and it is dimmed no less than that asks`() {
        val seen = listOf(Palette.Dark, Palette.Light).map { p ->
            val card = AtlasColors(p).box.over(p.page)
            contrast(p.page.mix(p.quiet, FADED), p.page.mix(card, FADED))
        }
        assertTrue("$seen", seen.all { it >= 3.0 } && seen.min() < 3.1)
    }
}
