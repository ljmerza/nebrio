package nebrio.phone

import android.content.Context
import android.content.pm.PackageManager
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.common.util.concurrent.ListenableFuture
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.LuminanceSource
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The camera looks for a pairing code, and zxing reads it here on the phone; no picture goes anywhere. Only a frame's
 * brightness counts. It is tried twice, the second time with light and dark exchanged, for a terminal often shows the
 * code light on dark.
 */
object CodeReader {
    private val hints = mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.TRY_HARDER to true)

    /** The text of a QR code in a frame's brightness plane ([rowStride] bytes a row), or null. */
    fun read(luma: ByteArray, width: Int, height: Int, rowStride: Int = width): String? {
        val source = PlanarYUVLuminanceSource(luma, rowStride, height, 0, 0, width, height, false)
        return decode(source) ?: decode(source.invert())
    }

    /** The same from a camera's frame: YUV_420_888 has the brightness in its first plane, by itself. */
    fun read(frame: ImageProxy): String? {
        val plane = frame.planes[0]
        // The last row may end without its padding: the reader wants every row as long as the others.
        val luma = ByteArray(plane.rowStride * frame.height)
        plane.buffer.let { it.get(luma, 0, minOf(it.remaining(), luma.size)) }
        return read(luma, frame.width, frame.height, plane.rowStride)
    }

    // The reader throws where it finds no code, or half of one.
    private fun decode(source: LuminanceSource): String? = try { QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), hints).text } catch (_: ReaderException) { null }
}

/** What [coming] brings is given to [take] on [main], or its failing to [broken]; neither once this is closed, though it comes then. */
class Awaited<T>(coming: ListenableFuture<T>, main: Executor, take: (T) -> Unit, broken: () -> Unit) : AutoCloseable {
    private var closed = false

    init {
        coming.addListener({ if (!closed) try { take(coming.get()) } catch (_: Exception) { broken() } }, main)
    }

    /** On [main]'s thread, like the rest. */
    override fun close() { closed = true }
}

/**
 * The camera's picture for scanning (Surroundings.camera): CameraX's preview, and each frame read for a code until one
 * is found ([onText], once). A camera that can't be opened is [onBroken] (the screens offer pasting instead). It is on only
 * while this is in sight: Android may hand the camera over after the person has already gone back, and then it isn't switched on.
 */
@Composable
fun CameraPreview(modifier: Modifier, onText: (String) -> Unit, onBroken: () -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val view = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    DisposableEffect(owner) {
        val main = ContextCompat.getMainExecutor(context)
        val reader = Executors.newSingleThreadExecutor()
        val found = AtomicBoolean(false)
        var cameras: ProcessCameraProvider? = null
        val waiting = Awaited(ProcessCameraProvider.getInstance(context), main, { all ->
            cameras = all
            val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
            // A frame that comes while one is being read is let go: the next shows the same code.
            val frames = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
            frames.setAnalyzer(reader) { frame ->
                val text = frame.use { if (found.get()) null else CodeReader.read(it) }
                if (text != null && found.compareAndSet(false, true)) main.execute { onText(text) }
            }
            all.unbindAll()
            // The one at the back, which a person can point; a tablet or a laptop may have only the one at the front.
            val which = if (all.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
            all.bindToLifecycle(owner, which, preview, frames)
        }, onBroken)
        onDispose {
            waiting.close()
            cameras?.unbindAll()
            reader.shutdown()
        }
    }
    AndroidView(factory = { view }, modifier = modifier)
}

/** Whether this phone has a camera at all (no camera: the screens offer pasting only). */
fun hasCamera(context: Context): Boolean = context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)
