@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.unit.dp
import atlas.uitest.runDesktopComposeUiTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Pictures made of lines and words: their colours, the measuring of their words, and how they are pressed, moved and made larger. */
class PictureTest {
    /** A box 2000 by 1000: larger than every page here. */
    private val large = LinePicture(2000f, 1000f, listOf(PicturePart.Outline(Path().apply { moveTo(10f, 10f); lineTo(1990f, 990f) }, null, PictureInk.Line, 1f, PictureDash.Solid, null)))

    @Test fun `words and lines of a picture are seen on each of its grounds, dark and light`() {
        for ((name, palette) in listOf("dark" to Palette.Dark, "light" to Palette.Light)) { val c = AtlasColors(palette)
            for (g in listOf(PictureInk.Ground, PictureInk.Part, PictureInk.Box)) {
                for (w in listOf(PictureInk.Words, PictureInk.Quiet)) assertTrue(contrast(c.of(w), c.of(g)) >= 4.5, "$name: $w on $g is ${contrast(c.of(w), c.of(g))}")
                for (l in listOf(PictureInk.Line, PictureInk.Main)) assertTrue(contrast(c.of(l), c.of(g)) >= 3.0, "$name: $l on $g is ${contrast(c.of(l), c.of(g))}")
            } }
    }

    @Test fun `words are measured in the person's size, a broken label as wide as its longest line, and given up when nobody waits`() = runDesktopComposeUiTest(400, 400) {
        val sizes = HashMap<Float, androidx.compose.ui.text.TextLayoutResult>(); var given: Any? = "not asked"; val measures = ArrayList<DiagramMeasure>()
        val long = PictureWords("A label that is much too long for a single line of it", PictureWords.Kind.Plain, 120f, true)
        setContent { for (scale in listOf(1f, 2f)) Themed(fontScale = scale) { val m = rememberPictureMeasure(); LaunchedEffect(m) { measures += m; sizes[scale] = m.lay(listOf(long), {}) { true }!!.getValue(long); given = m.lay(listOf(long), {}) { false } } } }
        waitUntil(timeoutMillis = 5_000) { sizes.size == 2 && given == null }
        val one = sizes.getValue(1f); assertTrue(one.lineCount > 1); assertTrue(one.size.width <= 120)
        assertTrue((0 until one.lineCount).maxOf { one.getLineRight(it) - one.getLineLeft(it) } >= one.size.width - 2)
        assertTrue(sizes.getValue(2f).size.height > 1.6f * one.size.height, "twice the size"); assertTrue(measures[0] != measures[1])
        assertNull(given)
    }

    @Test fun `in a text the whole is shown, and a tap, Enter and a reader open it while a long press is left to what is round it`() = runDesktopComposeUiTest(300, 500) {
        var opened = 0
        setContent { Themed { Box(Modifier.width(300.dp)) { PictureInText(large, "A line", "Open it large", { opened++ }, Modifier.testTag("picture")) } } }
        val p = onNodeWithTag("picture")
        p.assertHeightIsEqualTo(150.dp)
        p.performClick(); waitForIdle(); assertEquals(1, opened)
        p.performTouchInput { longClick() }; waitForIdle(); assertEquals(1, opened)
        p.performSemanticsAction(SemanticsActions.RequestFocus); p.performKeyInput { pressKey(Key.Enter) }; waitForIdle(); assertEquals(2, opened)
        p.performSemanticsAction(SemanticsActions.OnClick); waitForIdle(); assertEquals(3, opened)
        onNodeWithContentDescription("A line").assert(SemanticsMatcher("says what a press does") { it.config[SemanticsActions.OnClick].label == "Open it large" })
    }

    @Test fun `on its page it is made larger, moved by the arrows, never out of sight, and whole again`() = runDesktopComposeUiTest(400, 400) {
        var zoom: Zoom? = null
        setContent { Themed { Box(Modifier.fillMaxSize()) { PictureOnPage(large, "A line", { zoom = it }) } } }
        waitForIdle(); val z = assertNotNull(zoom)
        val p = onNodeWithContentDescription("A line")
        p.performSemanticsAction(SemanticsActions.RequestFocus)
        p.performKeyInput { pressKey(Key.DirectionRight) }; waitForIdle(); assertEquals(0f, z.offset.getDistance(), "whole, there is nowhere to go")
        p.performKeyInput { pressKey(Key.Equals) }; waitForIdle(); assertEquals(PICTURE_PRESSED, z.scale, 0.001f)
        repeat(20) { p.performKeyInput { pressKey(Key.DirectionRight) } }; waitForIdle(); assertEquals(-(400 * PICTURE_PRESSED - 400) / 2, z.offset.x, 0.5f)
        repeat(20) { p.performKeyInput { pressKey(Key.Equals) } }; waitForIdle()
        // 2000 on a page of 400: whole at a fifth, so ten times that is twice its own size.
        assertEquals(10f, z.scale, 0.01f)
        runOnIdle { z.whole() }; assertEquals(1f, z.scale); assertEquals(Offset.Zero, z.offset)
    }
}
