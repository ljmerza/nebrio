package nebrio.phone

import android.app.Activity
import android.content.Intent
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.core.content.FileProvider
import atlas.Pointing
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import nebrio.screens.PageEnd
import nebrio.screens.Room
import nebrio.screens.Surroundings
import nebrio.talk.LocalFileRef

/**
 * Where the screens run on this phone: one screen at a time upright, side by side where there is room
 * (a tablet, an unfolded phone, a phone on its side), a finger (a mouse where the phone has no touch screen); the
 * system's clipboard, browser and pickers; the camera with zxing; the app's own page viewer and
 * terminal. Speaking and making sure of the owner are the core's, through the parts the phone gives it ([PhoneParts]).
 * Pictures and files come from Android's own pickers, which need no storage permission.
 */
class PhoneSurroundings(private val phone: Phone, override val room: Room, override val pointing: Pointing) : Surroundings {
    private val context get() = phone.context
    private val bridge get() = phone.bridge
    private val copies get() = phone.parts.copies

    override fun copy(label: String, text: String) = phone.parts.clipboard.copy(text, PhoneClipboard.looksSecret(text))

    override fun openOutside(url: String): Boolean {
        if (PhoneOutside.webAddress(url) == null) return false
        phone.parts.outside.openWeb(url)
        return true
    }

    override suspend fun picture(bytes: ByteArray, longest: Int): ImageBitmap? = withContext(Dispatchers.Default) { Pictures.read(bytes, longest)?.asImageBitmap() }

    override val camera: (@Composable (Modifier, onText: (String) -> Unit, onBroken: () -> Unit) -> Unit)? =
        if (hasCamera(phone.context)) { modifier, onText, onBroken -> CameraPreview(modifier, onText, onBroken) } else null

    /** Android's photo picker (Android 11+ through Google Play's backport, else the documents picker): no permission. */
    override val choosePictures: (suspend () -> List<LocalFileRef>)? = {
        val contract = ActivityResultContracts.PickMultipleVisualMedia(MaxPick)
        val r = bridge.result(contract.createIntent(context, PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)))
        val uris = contract.parseResult(r.resultCode, r.data)
        withContext(Dispatchers.IO) { uris.take(MaxPick).mapNotNull { copies.keepPicked(it, picture = true) } }
    }

    override val chooseFiles: (suspend () -> List<LocalFileRef>)? = {
        val contract = ActivityResultContracts.OpenMultipleDocuments()
        val r = bridge.result(contract.createIntent(context, arrayOf("*/*")))
        val uris = contract.parseResult(r.resultCode, r.data)
        withContext(Dispatchers.IO) { uris.take(MaxPick).mapNotNull { copies.keepPicked(it, picture = false) } }
    }

    /**
     * The camera app takes the photo into the app's cache (its own content address, lent for writing only for this).
     * The app declares the camera permission (for scanning), so Android asks the person for it first here too.
     */
    override val takePhoto: (suspend () -> LocalFileRef?)? = if (!hasCamera(phone.context)) null else ({ takePhotoNow() })

    private suspend fun takePhotoNow(): LocalFileRef? {
        if (bridge.permission(android.Manifest.permission.CAMERA) != true) { phone.app.home.notes.say(nebrio.manage.WordsFiles.cameraRefused); return null }
        val shot = File(phone.parts.folders.shots, "shot-${System.nanoTime()}.jpg")
        val uri = FileProvider.getUriForFile(context, phone.parts.outside.authority, shot)
        val i = Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE).putExtra(android.provider.MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val r = bridge.result(i)
        try { context.revokeUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: Exception) { }
        return if (r.resultCode != Activity.RESULT_OK) { shot.delete(); null } else withContext(Dispatchers.IO) { copies.keepShot(shot) }
    }

    /** Drawn anew when a screen lock was set or taken away meanwhile. */
    override val ownerAsks: Boolean get() = secured.value
    private val secured = mutableStateOf(phone.parts.owner.can.value)
    suspend fun followOwner() { phone.parts.owner.can.collect { secured.value = it } }

    /** Kept out of screenshots and the list of recent apps while a sign-in's code or address is shown (`FLAG_SECURE`). */
    override fun hidden(on: Boolean) {
        val w = bridge.activity?.window ?: return
        if (on) w.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) else w.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    }

    override val page: (@Composable (url: String, Modifier, onEnd: (PageEnd) -> Unit) -> Unit)? = { url, modifier, onEnd -> WebPage(url, modifier, onEnd, phone) }

    override val terminal: (@Composable (nebrio.screens.TermSight, Modifier) -> Unit)? = { sight, modifier -> TerminalSurface(sight, modifier, phone.parts.clipboard) }

    companion object {
        const val MaxPick = nebrio.model.common.Limits.ATTACHMENTS
    }
}
