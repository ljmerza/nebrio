package nebrio.phone

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.AdaptiveIconDrawable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The app's icon as Android draws it: the look's one drawing, whole within what a launcher may cut, and small in the status bar. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class IconTest {
    private val context get() = Kit.context
    private fun drawn(d: android.graphics.drawable.Drawable, size: Int) = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888).also { d.setBounds(0, 0, size, size); d.draw(Canvas(it)) }
    private fun Bitmap.filled() = (0 until width).flatMap { x -> (0 until height).filter { y -> Color.alpha(getPixel(x, y)) > 128 }.map { x to it } }

    @Test fun `the launcher's icon is the look's drawing in three layers, its shape inside what every launcher shows`() {
        val icon = context.getDrawable(R.mipmap.ic_launcher) as AdaptiveIconDrawable
        assertNotNull("one colour for themed icons", icon.monochrome)
        for (layer in listOf("ground", "spiral", "one_colour"))
            assertEquals(File("../look/src/desktopMain/resources/atlas/icon/nebrio_icon_$layer.xml").readText(), File("build/generated/res/iconFromLook/drawable/nebrio_icon_$layer.xml").readText())
        // A circle of 66 of the 108 is never cut.
        val shape = drawn(icon.monochrome!!, 216).filled()
        assertTrue(shape.size > 1_000)
        assertTrue(shape.all { (x, y) -> Math.hypot(x - 107.5, y - 107.5) <= 67.0 })
        val whole = drawn(icon, 432)
        File("../gallery/phone").also { it.mkdirs() }.resolve("icon.png").outputStream().use { whole.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun `the status bar's mark uses the room it is given, in one colour`() {
        val mark = drawn(context.getDrawable(R.drawable.ic_notify)!!, 96)
        val at = mark.filled()
        assertTrue("wide enough to be made out", at.maxOf { it.first } - at.minOf { it.first } > 70 && at.maxOf { it.second } - at.minOf { it.second } > 70)
        assertEquals(setOf(Color.WHITE), at.map { (x, y) -> mark.getPixel(x, y) or (0xff shl 24) }.toSet())
        // On the bar's dark ground, large enough to look at.
        val shown = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.DKGRAY) }
        Canvas(shown).drawBitmap(drawn(context.getDrawable(R.drawable.ic_notify)!!, 192), 0f, 0f, null)
        File("../gallery/phone/status_mark.png").outputStream().use { shown.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
