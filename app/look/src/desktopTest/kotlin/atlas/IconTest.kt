package atlas

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.unit.dp
import atlas.desktop.AppIcon
import atlas.desktop.IconForm
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** T-14.3: the icon is the owner's spiral; every size and form is drawn from their files. */
class IconTest {
    @Test fun `every form shows the spiral, bright on its dark ground, at every size it is asked for`() {
        for (size in listOf(16, 32, 48, 128, 512)) for (form in listOf(IconForm.Whole, IconForm.Tile, IconForm.MacTile)) {
            val m = AppIcon.image(size, form).toPixelMap()
            assertTrue(m[size / 2, size / 2].luminance() > 0.7f, "$form $size: the hot core")
            assertEquals(1f, m[size / 2, size / 2].alpha)
            assertEquals(if (form == IconForm.Whole) 1f else 0f, m[0, 0].alpha, "$form $size: its corner")
        }
        // The arms turn: half a turn brings the drawing onto itself (but for the ground's and glow's rounding), a quarter doesn't.
        val m = AppIcon.image(216, IconForm.Whole).toPixelMap()
        fun off(turned: (Int, Int) -> Color) = (0 until 216 step 4).flatMap { x -> (0 until 216 step 4).map { y -> abs(m[x, y].luminance() - turned(x, y).luminance()) } }.average()
        assertTrue(off { x, y -> m[215 - x, 215 - y] } < 0.01); assertTrue(off { x, y -> m[215 - y, x] } > 0.02)
    }

    @Test fun `the mark at the head of a page is the spiral of the icon in one colour, path for path`() {
        val file = File("src/desktopMain/resources/atlas/icon/nebrio_icon_one_colour.xml").readText()
        assertEquals(Regex("android:pathData=\"([^\"]*)\"").findAll(file).map { it.groupValues[1] }.toList(), SpiralPaths)
    }

    @Test fun `in one colour it is a shape of that colour on nothing`() {
        val m = AppIcon.image(96, IconForm.OneColour, Color.Red).toPixelMap()
        val seen = (0 until 96).flatMap { x -> (0 until 96).map { y -> m[x, y] } }
        assertTrue(seen.filter { it.alpha == 1f }.all { it == Color.Red }); assertEquals(0f, m[2, 2].alpha)
        assertTrue(seen.count { it.alpha > 0.5f } in 1500..5000)
    }

    @Test fun `the packages' files hold the sizes each system asks for`() {
        val ico = ByteBuffer.wrap(AppIcon.ico()).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(1, ico.getShort(2)); assertEquals(6, ico.getShort(4))
        for (i in 0 until 6) { val at = ico.getInt(6 + 16 * i + 12); assertEquals(0x474E5089, ico.getInt(at), "picture $i is a PNG"); assertTrue(at + ico.getInt(6 + 16 * i + 8) <= ico.capacity()) }
        val icns = ByteBuffer.wrap(AppIcon.icns())
        assertEquals("icns", String(icns.array(), 0, 4)); assertEquals(icns.capacity(), icns.getInt(4))
        var at = 8; var n = 0
        while (at < icns.capacity()) { at += icns.getInt(at + 4); n++ }
        assertEquals(icns.capacity(), at); assertEquals(8, n)
    }

    /** The pixels, not the bytes: another version of the PNG writer packs the same picture otherwise. */
    @Test fun `the files that are kept are what the drawing gives`() {
        val made = File("build/icon").also { it.mkdirs() }
        for ((name, bytes) in AppIcon.files()) File(made, name).writeBytes(bytes)
        for (name in AppIcon.files().keys) assertTrue(File("icon", name).isFile, "copy look/build/icon/$name to look/icon/")
        fun picture(f: File) = javax.imageio.ImageIO.read(f).let { i -> List(i.width * i.height) { i.getRGB(it % i.width, it / i.width) } }
        val old = picture(File("icon/nebrio-desktop.png")); val new = picture(File(made, "nebrio-desktop.png"))
        assertEquals(new.size, old.size)
        val far = old.indices.count { i -> (0..24 step 8).any { s -> abs((old[i] ushr s and 0xff) - (new[i] ushr s and 0xff)) > 24 } }
        assertTrue(far < new.size / 200, "the drawing changed: copy look/build/icon/ to look/icon/ ($far pixels)")
    }

    @Test fun gallery() {
        renderPng("icon", widthDp = 600) {
            Column(Modifier.background(Color(0xFF8A8F98)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                for (form in IconForm.entries) Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Bottom) {
                    for (s in listOf(256, 128, 48, 32, 24, 16)) Image(AppIcon.image(s, form), null)
                }
            }
        }
    }
}
