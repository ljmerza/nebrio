package nebrio.phone

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import kotlin.math.roundToInt
import nebrio.screens.apps.Handed

/** Pictures read from their bytes by Android's own decoder, which turns each as its camera said and never holds it larger than asked. */
object Pictures {
    /**
     * [bytes] as a picture, at most [longest] pixels on its long side (0: as large as it is). Cut off on its way, it is shown as far as
     * it came. Null when it isn't a picture this phone can read.
     */
    fun read(bytes: ByteArray, longest: Int): Bitmap? = try {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, about, _ ->
            val wide = about.size.width; val tall = about.size.height; val long = maxOf(wide, tall)
            if (longest in 1 until long) {
                fun part(side: Int) = (side.toFloat() * longest / long).roundToInt().coerceAtLeast(1)
                decoder.setTargetSize(part(wide), part(tall))
            }
            // In the app's own memory: it is pressed again, or drawn into another picture, which one in the graphics chip's can't be.
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setOnPartialImageListener { true }
        }
    } catch (_: IOException) { null }

    /** A photo as it is sent: upright, no longer than [longest], and a JPEG made anew, so nothing the camera wrote beside the picture (where, when, with what) goes along. */
    fun toSend(bytes: ByteArray, longest: Int): ByteArray? {
        val picture = read(bytes, longest) ?: return null
        val out = ByteArrayOutputStream()
        return try { if (picture.compress(Bitmap.CompressFormat.JPEG, Handed.PhotoQuality, out)) out.toByteArray() else null } finally { picture.recycle() }
    }
}
