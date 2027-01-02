package nebrio.screens.parts

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import atlas.Pointing
import nebrio.screens.PageEnd
import nebrio.screens.Room
import nebrio.screens.Surroundings
import nebrio.talk.LocalFileRef
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The one set of surroundings for tests and previews: nothing of the system's own except what a test hands in (pickers,
 * a terminal, a way to draw a picture's bytes). What was copied and what was opened outside are kept, so a
 * test can read them. Pointing is a finger unless told otherwise.
 */
open class PlainSurroundings(
    override val room: Room = Room.One,
    override val choosePictures: (suspend () -> List<LocalFileRef>)? = null,
    override val takePhoto: (suspend () -> LocalFileRef?)? = null,
    override val chooseFiles: (suspend () -> List<LocalFileRef>)? = null,
    override val terminal: (@Composable (nebrio.screens.TermSight, Modifier) -> Unit)? = null,
    override val pointing: Pointing = Pointing.Touch,
    override val ownerAsks: Boolean = true,
    override val drops: nebrio.screens.Drops? = null,
    private val decode: (ByteArray, Int) -> ImageBitmap? = { _, _ -> null },
) : Surroundings {
    val copied = CopyOnWriteArrayList<Pair<String, String>>()
    val opened = CopyOnWriteArrayList<String>()
    /** Whether what is shown is kept out of screenshots now. */
    @Volatile var keptHidden = false
    override fun hidden(on: Boolean) { keptHidden = on }
    override fun copy(label: String, text: String) { copied += label to text }
    override fun openOutside(url: String): Boolean { opened += url; return true }
    override suspend fun picture(bytes: ByteArray, longest: Int): ImageBitmap? = decode(bytes, longest)
    override val camera: (@Composable (Modifier, onText: (String) -> Unit, onBroken: () -> Unit) -> Unit)? = null
    override val page: (@Composable (url: String, Modifier, onEnd: (PageEnd) -> Unit) -> Unit)? = null
}
