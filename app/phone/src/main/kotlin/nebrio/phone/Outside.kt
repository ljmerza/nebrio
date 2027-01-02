package nebrio.phone

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import java.security.SecureRandom
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import nebrio.model.files.Download
import nebrio.platform.Outside
import nebrio.screens.apps.Handed

/**
 * What the app hands to the system.
 *
 * - A web address goes to the browser, and only an `https:` or `http:` one (VS-28: the core asked first, showing all
 *   of it). Never `intent:`, `file:`, `content:` or `javascript:`.
 * - From a server's page alone, a place, a mail, a message or a number too ([openFromPage], LISTS §17), each only as a
 *   form in its own app, where the person still presses to send or call.
 * - A server's own page opens in the app's own viewer ([PageActivity], CS-37).
 * - A downloaded file is handed on by a link that ends: copied into the cache, given a content address by the app's
 *   own provider, lent for reading to the app the person picks, and taken back with the copy after [LinkMillis]
 *   (or at the next start). "Save" asks Android where (its own "save as" screen) and writes there.
 */
class PhoneOutside(
    private val context: Context,
    private val bridge: ActivityBridge,
    private val folders: PhoneFolders,
    private val scope: CoroutineScope,
    private val pages: (String) -> Unit = { url -> PageActivity.open(context, bridge, url) },
    private val random: SecureRandom = SecureRandom(),
) : Outside {
    private val main = Handler(Looper.getMainLooper())
    val authority = authority(context)

    override fun openWeb(url: String) {
        val u = webAddress(url) ?: return
        val i = Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)
        start(i)
    }

    /**
     * An address in a server's page the person tapped and then saw whole (CS-37): a web address, or one of [PageKinds].
     * False when it is neither, or no app on the phone takes it.
     */
    override fun openFromPage(url: String): Boolean {
        webAddress(url)?.let { return start(Intent(Intent.ACTION_VIEW, it).addCategory(Intent.CATEGORY_BROWSABLE)) }
        val how = PageKinds[url.substringBefore(':', "").lowercase()] ?: return false
        return start(Intent(how, Uri.parse(url).normalizeScheme()))
    }

    override fun openInApp(url: String) { if (webAddress(url)?.scheme == "https") pages(url) }

    override fun hand(blob: String, name: String, mime: String?, purpose: Download.Purpose): Boolean {
        val from = folders.blob(blob) ?: return false
        val clean = LocalCopies.cleanName(name)
        val type = mime?.takeIf { Regex("[a-z0-9.+-]+/[a-z0-9.+*-]+").matches(it) } ?: LocalCopies.typeOfName(clean)
        if (purpose == Download.Purpose.Save) return saveAs(from, clean, type)
        val uri = lend(from, clean) ?: return false
        val i = when (purpose) {
            Download.Purpose.Share -> Intent.createChooser(
                Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                    .also { it.clipData = ClipData.newRawUri(clean, uri) }
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null)
            else -> Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
        }.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return start(i)
    }

    /** A desktop's folder; a phone has none to show. */
    override fun openFolderOf(blob: String) {}

    /** Copies [from] into the cache as [name] and gives it a content address; null when there is no room. */
    fun lend(from: File, name: String): Uri? {
        val dir = File(folders.handed, newName()).also { it.mkdirs() }
        val to = File(dir, name)
        return try {
            from.copyTo(to, overwrite = true)
            val uri = FileProvider.getUriForFile(context, authority, to)
            main.postDelayed({ end(dir) }, LinkMillis)
            uri
        } catch (_: IOException) { dir.deleteRecursively(); null } catch (_: IllegalArgumentException) { dir.deleteRecursively(); null }
    }

    /** Every link older than [LinkMillis] ends now (at start, and when each one's time is up). */
    fun endOld(now: Long = System.currentTimeMillis()) {
        folders.handed.listFiles()?.filter { now - it.lastModified() >= LinkMillis }?.forEach(::end)
    }

    private fun end(dir: File) {
        dir.listFiles()?.forEach { f ->
            try { context.revokeUriPermission(FileProvider.getUriForFile(context, authority, f), Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (_: Exception) { }
        }
        dir.deleteRecursively()
    }

    private fun saveAs(from: File, name: String, type: String): Boolean {
        if (bridge.activity == null) return false
        scope.launch(Dispatchers.Main) {
            val r = bridge.result(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name))
            val to = r.data?.data?.takeIf { r.resultCode == Activity.RESULT_OK } ?: return@launch
            launch(Dispatchers.IO) {
                try { context.contentResolver.openOutputStream(to, "wt")?.use { out -> from.inputStream().use { it.copyTo(out) } } } catch (_: Exception) { }
            }
        }
        return true
    }

    private fun start(i: Intent): Boolean {
        if (bridge.start(i)) return true
        return try { context.startActivity(Intent(i).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true } catch (_: ActivityNotFoundException) { false } catch (_: SecurityException) { false }
    }

    private fun newName(): String = Handed.freshName(random::nextBytes, bytes = 9)

    companion object {
        /** Under which name the app lends a file to another app: the one its provider has in the manifest. */
        fun authority(context: Context) = "${context.packageName}.lent"

        /** How each of the core's `WebRules.otherApps` is handed over: a mail and a message as a draft, a number put in and not called, a place shown. */
        private val PageKinds = mapOf("geo" to Intent.ACTION_VIEW, "mailto" to Intent.ACTION_SENDTO, "sms" to Intent.ACTION_SENDTO, "tel" to Intent.ACTION_DIAL)

        /** How long another app may read a file handed to it: a mail with it is written and sent, a document read, in an hour. */
        const val LinkMillis = 60 * 60 * 1000L

        /** A web address the browser may have: `https:` or `http:` with a host, nothing else. */
        fun webAddress(url: String): Uri? {
            val u = try { Uri.parse(url.trim()) } catch (_: Exception) { return null }
            val scheme = u.scheme?.lowercase() ?: return null
            if (scheme != "https" && scheme != "http") return null
            if (u.host.isNullOrEmpty()) return null
            return u
        }
    }
}
