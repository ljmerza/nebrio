package atlas.desktop

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asSkiaBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import org.jetbrains.skia.EncodedImageFormat
import org.jetbrains.skia.Image
import org.w3c.dom.Element
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import javax.xml.parsers.DocumentBuilderFactory

/** The shapes the icon is asked for in. */
enum class IconForm {
    /** The whole drawing, square to its edges: for whoever cuts it to a shape of their own. */
    Whole,
    /** What a phone shows of it (the middle 72 of its 108 units), with rounded corners: a window, a tray, Linux and Windows. */
    Tile,
    /** The same with the room round it that Apple's icon grid asks for (824 of 1024). */
    MacTile,
    /** The spiral alone in one colour, on nothing. */
    OneColour,
}

/**
 * The program's icon: the owner's spiral, drawn at any size from the three vector files in `atlas/icon/`. They are Android's
 * own format, so the phone uses the files themselves; everything a computer needs is drawn from them here. Nothing of the
 * drawing is repeated in code.
 */
object AppIcon {
    private class Piece(val path: Path, val fill: Brush)

    private const val Grid = 108f
    /** Android shows the middle 72 of an adaptive icon's 108 units. */
    private const val Seen = 72f
    /** From Apple's template for icons: in a square of 1024 the tile takes 824, rounded by 185. */
    private const val MacShare = 824f / 1024f
    private const val Corner = 185f / 824f

    private val ground by lazy { read("nebrio_icon_ground") }
    private val spiral by lazy { read("nebrio_icon_spiral") }
    private val oneColour by lazy { read("nebrio_icon_one_colour") }

    /** The icon, [size] pixels each way. [colour] is the one colour of [IconForm.OneColour]. */
    fun image(size: Int, form: IconForm = IconForm.Tile, colour: Color = Color.White): ImageBitmap {
        val image = ImageBitmap(size, size)
        val whole = size.toFloat()
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(image), Size(whole, whole)) {
            val tile = if (form == IconForm.MacTile) whole * MacShare else whole
            val at = (whole - tile) / 2
            val seen = if (form == IconForm.Whole) Grid else Seen
            val round = if (form == IconForm.Whole || form == IconForm.OneColour) 0f else tile * Corner
            val edge = Path().apply { addRoundRect(RoundRect(Rect(at, at, at + tile, at + tile), CornerRadius(round))) }
            clipPath(edge) {
                withTransform({
                    translate(at, at)
                    scale(tile / seen, tile / seen, pivot = Offset.Zero)
                    translate(-(Grid - seen) / 2, -(Grid - seen) / 2)
                }) {
                    if (form == IconForm.OneColour) for (p in oneColour) drawPath(p.path, colour)
                    else for (p in ground + spiral) drawPath(p.path, p.fill)
                }
            }
        }
        return image
    }

    fun png(size: Int, form: IconForm = IconForm.Tile): ByteArray =
        Image.makeFromBitmap(image(size, form).asSkiaBitmap()).encodeToData(EncodedImageFormat.PNG)!!.bytes

    /** Windows' icon file: PNG pictures in the sizes its shell asks for. */
    fun ico(sizes: List<Int> = listOf(16, 24, 32, 48, 64, 256)): ByteArray {
        val pictures = sizes.map { it to png(it) }
        val out = ByteArrayOutputStream()
        fun two(v: Int) { out.write(v and 0xff); out.write(v shr 8 and 0xff) }
        fun four(v: Int) { two(v and 0xffff); two(v ushr 16) }
        two(0); two(1); two(pictures.size)
        var at = 6 + 16 * pictures.size
        for ((size, bytes) in pictures) {
            // A size of 256 is written as 0.
            repeat(2) { out.write(size and 0xff) }
            two(0); two(1); two(32); four(bytes.size); four(at)
            at += bytes.size
        }
        for ((_, bytes) in pictures) out.write(bytes)
        return out.toByteArray()
    }

    /** The Mac's icon file: PNG pictures under the types Apple gives each size (`ic11` to `ic14` are the double-density ones). */
    fun icns(): ByteArray {
        val types = listOf("ic11" to 32, "ic12" to 64, "ic07" to 128, "ic13" to 256, "ic08" to 256, "ic14" to 512, "ic09" to 512, "ic10" to 1024)
        val body = ByteArrayOutputStream()
        DataOutputStream(body).run { for ((type, size) in types) { val b = png(size, IconForm.MacTile); writeBytes(type); writeInt(8 + b.size); write(b) } }
        val out = ByteArrayOutputStream()
        DataOutputStream(out).run { writeBytes("icns"); writeInt(8 + body.size()); write(body.toByteArray()) }
        return out.toByteArray()
    }

    /** What the desktop's packages take, by file name; kept in `look/icon/`. */
    fun files(): Map<String, ByteArray> = mapOf("nebrio-desktop.png" to png(512), "nebrio-desktop.ico" to ico(), "nebrio-desktop.icns" to icns())

    private const val Android = "http://schemas.android.com/apk/res/android"

    /** Reads what these files hold of Android's vector format: paths filled with one colour or a radial gradient. */
    private fun read(name: String): List<Piece> {
        val file = AppIcon::class.java.getResourceAsStream("/atlas/icon/$name.xml") ?: error("icon $name missing from resources")
        val factory = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        val root = file.use { factory.newDocumentBuilder().parse(it) }.documentElement
        return root.all("path").map { p ->
            val path = PathParser().parsePathString(p.of("pathData")).toPath()
            val gradient = p.all("gradient").firstOrNull()
            Piece(path, if (gradient == null) SolidColor(colour(p.of("fillColor"))) else {
                check(gradient.of("type") == "radial") { "only radial gradients are read" }
                val stops = gradient.all("item").map { it.of("offset").toFloat() to colour(it.of("color")) }
                Brush.radialGradient(*stops.toTypedArray(), center = Offset(gradient.of("centerX").toFloat(), gradient.of("centerY").toFloat()), radius = gradient.of("gradientRadius").toFloat())
            })
        }
    }

    private fun Element.all(tag: String): List<Element> = getElementsByTagName(tag).let { l -> List(l.length) { l.item(it) as Element } }
    private fun Element.of(name: String): String = getAttributeNS(Android, name).ifEmpty { error("$tagName without $name") }
    private fun colour(hex: String) = Color(hex.removePrefix("#").toLong(16).toInt())
}
