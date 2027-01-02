package nebrio.screens.parts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import atlas.AtlasPlatform
import atlas.AtlasRoot
import atlas.AtlasTheme
import atlas.FontChoice
import atlas.MotionPolicy
import atlas.Palette
import atlas.desktop.DesktopFonts
import java.io.File
import nebrio.screens.galleryOf
import nebrio.screens.talk.until
import nebrio.screens.uitest.runDesktopComposeUiTest
import nebrio.talk.Block
import nebrio.testing.DiagramSamples
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import org.junit.Test

/** One of each kind of diagram as a phone and a computer show it, written to `gallery/diagrams/`. */
@OptIn(ExperimentalTestApi::class)
class DiagramGalleryTest {
    private val dir = galleryOf("diagrams")

    private fun ComposeUiTest.shoot(name: String) { waitForIdle(); File(dir, "$name.png").writeBytes(Image.makeFromBitmap(onRoot().captureToImage().asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)!!.bytes) }

    private fun shot(name: String, source: String, w: Int = 360, h: Int = 460, large: Boolean = false, palette: Palette = Palette.Dark, type: Float = 1f, font: FontChoice = FontChoice.Jakarta) = runDesktopComposeUiTest(w, h) {
        setContent { CompositionLocalProvider(LocalDensity provides Density(1f, type)) {
            AtlasTheme(ScreenStrings, palette = palette, font = font, platform = AtlasPlatform(fonts = DesktopFonts, motion = MotionPolicy.Still)) { AtlasRoot {
                Box(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp)) { Blocks(listOf(Block.Diagram(source, true)), MdActions({}, null, {})) } } } } }
        until("drawn: $name") { onAllNodesWithTag(DiagramTags.picture).fetchSemanticsNodes().isNotEmpty() }
        if (large) onNodeWithTag(DiagramTags.picture).performClick()
        shoot(name)
    }

    @Test fun `each kind, in a reply on a phone and large in a window`() {
        for ((name, s) in DiagramSamples.each) { shot(name, s); shot("${name}_large", s, 1200, 900, large = true) }
    }

    @Test fun `light, the largest type, another font, and 200 boxes`() {
        shot("light", DiagramSamples.states, palette = Palette.Light); shot("light_columns", DiagramSamples.columns, palette = Palette.Light)
        shot("largest_type", DiagramSamples.flow, 320, 700, type = 2f); shot("largest_type_large", DiagramSamples.flow, 320, 700, large = true, type = 2f)
        shot("noto", DiagramSamples.sequence, font = FontChoice.Noto)
        shot("boxes_200", DiagramSamples.large)
    }
}
