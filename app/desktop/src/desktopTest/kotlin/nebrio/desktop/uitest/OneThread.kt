package nebrio.desktop.uitest

import androidx.compose.runtime.Composable
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.unit.Density
import kotlinx.coroutines.CoroutineDispatcher
import java.awt.image.BufferedImage
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.coroutines.CoroutineContext

/**
 * A drawn scene whose effects run on the thread that draws it, as the app's window does (AWT's one thread). The scene's own
 * way, and `Dispatchers.Unconfined`, go on with an effect on whatever thread woke it: the terminal then read what the
 * connection's thread brought while the test's thread drew it, which no window does (failed once in three full runs).
 */
class OneThreadScene(width: Int, height: Int, content: @Composable () -> Unit) : AutoCloseable {
    private class Here : CoroutineDispatcher() {
        private val waiting = ConcurrentLinkedQueue<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { waiting += block }
        /** Runs what waits, and what that brings; not without end when another thread keeps bringing more. */
        fun run() { repeat(10_000) { (waiting.poll() ?: return).run() } }
    }

    private val here = Here()
    val scene = ImageComposeScene(width, height, Density(1f), coroutineContext = here, content = content)
    private var t = 0L

    /** One frame: what came since the last one is taken in, then drawn; then what drawing began goes on. */
    fun frame(): BufferedImage {
        here.run()
        t += 20_000_000
        val img = scene.render(t)
        here.run()
        return img.toComposeImageBitmap().toAwtImage()
    }

    override fun close() = scene.close()
}
