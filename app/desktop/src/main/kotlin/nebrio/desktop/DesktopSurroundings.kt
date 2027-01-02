package nebrio.desktop

import nebrio.screens.PageEnd
import nebrio.window.WordsDesktop
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import atlas.Pointing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import nebrio.platform.Clipboard
import nebrio.screens.Room
import nebrio.screens.Surroundings
import nebrio.talk.LocalFileRef
import java.nio.file.Files
import java.nio.file.Path
import kotlin.coroutines.resume

/**
 * Where the screens run on a computer: room for a list beside what was chosen, a mouse and keyboard, the
 * system's clipboard and browser, its own dialogs for choosing, and the drawn terminal. What a computer doesn't have here
 * is null and the screens say so: no camera to read a code with, no taking a photo, and no view of its own for
 * web pages, which open in the browser. The microphone is the core's to use ([DesktopMicrophone]); the owner is asked in words (the core's default).
 */
class DesktopSurroundings(
    private val clipboard: Clipboard,
    private val opener: Opener,
    private val system: SystemKind,
    /** Takes a link to a server's own page ([WebPages]); false for any other address, which is the browser's. */
    private val serverPage: (String) -> Boolean = { false },
    /** The system's own dialog: the files chosen (pictures only when asked), or none. */
    private val dialog: suspend (pictures: Boolean) -> List<Path>,
) : Surroundings {
    override val room = Room.SideBySide
    override val pointing = Pointing.Pointer
    override val drops = nebrio.screens.Drops()
    override fun copy(label: String, text: String) = clipboard.copy(text)
    override fun openOutside(url: String): Boolean = serverPage(url) || opener.browse(url)

    override suspend fun picture(bytes: ByteArray, longest: Int): ImageBitmap? = withContext(Dispatchers.Default) { Pictures.decode(bytes, longest) }

    override val camera: (@Composable (Modifier, onText: (String) -> Unit, onBroken: () -> Unit) -> Unit)? = null
    override val takePhoto: (suspend () -> LocalFileRef?)? = null
    override val page: (@Composable (url: String, Modifier, onEnd: (PageEnd) -> Unit) -> Unit)? = null

    override val choosePictures: (suspend () -> List<LocalFileRef>)? = { chosen(true) }
    override val chooseFiles: (suspend () -> List<LocalFileRef>)? = { chosen(false) }

    private suspend fun chosen(pictures: Boolean): List<LocalFileRef> =
        dialog(pictures).filter { Files.isRegularFile(it) && Files.isReadable(it) }.map { LocalCopies.refOf(it, picture = pictures || LocalCopies.typeOf(it).startsWith("image/")) }

    /** The keys go to the program in a terminal now, so the window's own (Ctrl+W, Ctrl+Q) leave them alone. */
    @Volatile var keysInTerminal = false; private set
    override val terminal: (@Composable (nebrio.screens.TermSight, Modifier) -> Unit)? = { sight, modifier -> TerminalSurface(sight, modifier, clipboard, system) { keysInTerminal = it } }

    companion object {
        /**
         * The system's own file dialog (AWT's, which is the system's on macOS and Windows and GTK's on Linux), on the
         * window's thread; nothing where there is no screen.
         */
        fun systemDialog(owner: () -> java.awt.Frame?): suspend (Boolean) -> List<Path> = { pictures ->
            if (java.awt.GraphicsEnvironment.isHeadless()) emptyList()
            else suspendCancellableCoroutine { k ->
                java.awt.EventQueue.invokeLater {
                    val got = try {
                        val d = java.awt.FileDialog(owner(), if (pictures) WordsDesktop.choosePictures else WordsDesktop.chooseFiles, java.awt.FileDialog.LOAD)
                        d.isMultipleMode = true
                        if (pictures) d.setFilenameFilter { _, n -> nebrio.talk.Pictures.named(n) }
                        d.isVisible = true
                        d.files.orEmpty().map { it.toPath() }
                    } catch (_: Exception) { emptyList() }
                    if (k.isActive) k.resume(got)
                }
            }
        }
    }
}

/** Pictures' bytes drawn by the same library as the window (any kind it knows: PNG, JPEG, GIF, WebP, BMP). */
object Pictures {
    fun decode(bytes: ByteArray, longest: Int): ImageBitmap? = try {
        val img = org.jetbrains.skia.Image.makeFromEncoded(bytes)
        val big = maxOf(img.width, img.height)
        if (big <= longest || longest <= 0) img.toComposeImageBitmap()
        else {
            val f = longest.toFloat() / big
            val w = (img.width * f).toInt().coerceAtLeast(1); val h = (img.height * f).toInt().coerceAtLeast(1)
            val s = org.jetbrains.skia.Surface.makeRasterN32Premul(w, h)
            s.canvas.drawImageRect(img, org.jetbrains.skia.Rect.makeWH(img.width.toFloat(), img.height.toFloat()), org.jetbrains.skia.Rect.makeWH(w.toFloat(), h.toFloat()), org.jetbrains.skia.SamplingMode.LINEAR, null, true)
            s.makeImageSnapshot().toComposeImageBitmap()
        }
    } catch (_: Exception) { null }
}
