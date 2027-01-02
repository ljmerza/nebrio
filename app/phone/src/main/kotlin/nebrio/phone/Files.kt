package nebrio.phone

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.security.SecureRandom
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import nebrio.platform.LocalFiles
import nebrio.platform.Photos
import nebrio.screens.apps.Handed
import nebrio.talk.LocalFileRef

/**
 * Where the app keeps things on the phone (STORAGE §4). Everything the core keeps is under [root], Android's
 * `noBackupFilesDir`, which no backup or transfer ever takes (CS-36); the manifest's rules exclude every other domain too.
 * Only two passing folders are in the cache: a file handed to another app (its link ends, then it goes) and a photo
 * being taken by the camera app.
 */
class PhoneFolders(val root: File, cache: File) {
    /** The core's small files (servers.json, home.json, …). */
    val files = File(root, "files")
    /** The core's bytes (downloads, the app file, pictures being viewed, the debug log). */
    val blobs = File(root, "blobs")
    /** Copies of what is attached: shared in, picked, made ready to send. */
    val local = File(root, "local")
    /** The phone's own few files (the app's mark), beside the core's, never among them. */
    val own = File(root, "phone")
    val handed = File(cache, "handed")
    val shots = File(cache, "shots")

    fun make(): PhoneFolders = also { listOf(files, blobs, local, own, handed, shots).forEach { it.mkdirs() } }

    /** The file of one of the core's bytes, which it knows by a plain name; null for any other, and when it isn't there. */
    fun blob(name: String): File? = if (name.isEmpty() || name.startsWith('.') || name.any { it == '/' || it == '\\' }) null else File(blobs, name).takeIf { it.isFile }

    /** True when [f] is inside the app's own folders (CS-30). */
    fun holds(f: File): Boolean {
        val p = try { f.canonicalPath } catch (_: IOException) { return true }
        return listOf(root, handed.parentFile!!).any { d -> val r = d.canonicalPath; p == r || p.startsWith("$r/") }
    }
}

/**
 * What the person attaches, as the core reads it: local copies, each read by offset so an upload can carry on.
 *
 * - Shared in ([keepShared]): a copy is made at once, kept under the shared address's digest, because Android's leave to
 *   read it ends with the screen and the core keeps the address in the box until the person sends (C-27).
 * - Picked with the system's pickers ([keepPicked]): copied in at once, as `pick:<name>`; no storage permission is used.
 * - Made ready ([prepare]): a photo is drawn again at most [Longest] pixels on its long side, turned upright as its camera
 *   said, and written as a new JPEG that carries none of the original's details (no location, no camera, no time);
 *   anything else is copied as it is, so the original can change meanwhile without changing what is sent.
 */
class LocalCopies(
    private val folders: PhoneFolders,
    private val resolver: ContentResolver,
    private val free: () -> Long,
    private val random: SecureRandom = SecureRandom(),
) : LocalFiles, Photos {
    private val dir get() = folders.local

    override fun length(ref: String): Long? = fileFor(ref)?.takeIf { it.isFile }?.length()

    override fun read(ref: String, offset: Long, max: Int): ByteArray {
        val f = fileFor(ref)?.takeIf { it.isFile } ?: return ByteArray(0)
        return try {
            java.io.RandomAccessFile(f, "r").use { raf ->
                if (offset >= raf.length()) return ByteArray(0)
                val n = minOf(max.toLong(), raf.length() - offset).toInt()
                val buf = ByteArray(n)
                raf.seek(offset)
                var at = 0
                while (at < n) { val r = raf.read(buf, at, n - at); if (r < 0) break; at += r }
                buf.copyOf(at)
            }
        } catch (_: IOException) { ByteArray(0) }
    }

    /** A copy of the app's own is there; a shared address without its copy can't be read any more (Android's leave went with the screen). */
    override fun remains(file: LocalFileRef): Boolean = fileFor(file.ref)?.isFile == true

    override suspend fun prepare(file: LocalFileRef): LocalFileRef? = withContext(Dispatchers.IO) {
        if (file.ref.startsWith(Copy) && fileFor(file.ref)?.isFile == true) return@withContext file
        val size = sizeOf(file.ref)
        if (size != null && !Handed.roomFor(size, free())) return@withContext null
        val name = newName()
        val to = File(dir, "copy-$name")
        try {
            if (file.kind == LocalFileRef.Kind.Photo) {
                val bytes = open(file.ref)?.use { it.readBytes() } ?: return@withContext null
                val jpeg = Pictures.toSend(bytes, Longest) ?: return@withContext null
                to.writeBytes(jpeg)
                return@withContext LocalFileRef(Copy + name, file.name.substringBeforeLast('.').ifEmpty { "photo" } + ".jpg", "image/jpeg", file.kind)
            }
            val input = open(file.ref) ?: return@withContext null
            input.use { s -> to.outputStream().use { s.copyTo(it) } }
            LocalFileRef(Copy + name, file.name, file.contentType, file.kind)
        } catch (_: Exception) { to.delete(); null }
    }

    /**
     * Keeps a copy of a shared file now, while the app may still read it; false when it can't be read or there is no
     * room (then the share refuses it as unreadable when sent).
     */
    fun keepShared(uri: Uri): Boolean {
        val to = File(dir, sharedName(uri.toString()))
        if (to.isFile) return true
        return copyIn(uri, to)
    }

    /** A file the person chose with the system's picker, copied in now: its ref, or null. */
    fun keepPicked(uri: Uri, picture: Boolean): LocalFileRef? {
        val (name, size) = describe(uri)
        if (size != null && !Handed.roomFor(size, free())) return null
        val n = newName()
        val to = File(dir, "pick-$n")
        if (!copyIn(uri, to)) return null
        // What the picker says, else what the name says, else what the bytes are.
        val type = (try { resolver.getType(uri) } catch (_: Exception) { null }) ?: typeOfName(name).takeIf { it != Unknown } ?: sniff(to) ?: Unknown
        val kind = if (picture && type in setOf("image/jpeg", "image/heic", "image/heif")) LocalFileRef.Kind.Photo else LocalFileRef.Kind.File
        return LocalFileRef(Pick + n, name, type, kind)
    }

    /** The camera app has written [shot]; from here it is a picture like any other the person picked. */
    fun keepShot(shot: File): LocalFileRef? {
        if (!shot.isFile || shot.length() == 0L) { shot.delete(); return null }
        val n = newName()
        val to = File(dir, "pick-$n")
        if (!shot.renameTo(to)) { try { shot.copyTo(to) } catch (_: IOException) { return null } finally { shot.delete() } }
        return LocalFileRef(Pick + n, "photo-$n.jpg", "image/jpeg", LocalFileRef.Kind.Photo)
    }

    /** The display name and size a content address says (a stranger's: cleaned, never a path). */
    fun describe(uri: Uri): Pair<String, Long?> {
        var name: String? = null; var size: Long? = null
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 && !c.isNull(it) }?.let { name = c.getString(it) }
                    c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !c.isNull(it) }?.let { size = c.getLong(it) }
                }
            }
        } catch (_: Exception) { }
        return cleanName(name ?: uri.lastPathSegment ?: "file") to size
    }

    /** Copies and picks older than [days] go (an attachment waits at most that long to be sent). */
    fun tidy(nowMillis: Long = System.currentTimeMillis(), days: Long = KeptDays) {
        dir.listFiles()?.filter { it.lastModified() < nowMillis - days * 86_400_000L }?.forEach { it.delete() }
    }

    private fun copyIn(uri: Uri, to: File): Boolean {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT) return false   // never a path from a stranger (CS-30)
        val tmp = File(dir, to.name + ".part")
        return try {
            val input = resolver.openInputStream(uri) ?: return false
            input.use { s -> tmp.outputStream().use { s.copyTo(it) } }
            tmp.renameTo(to)
        } catch (_: Exception) { false } finally { tmp.delete() }   // moved, there is none left
    }

    private fun open(ref: String): InputStream? = fileFor(ref)?.takeIf { it.isFile }?.inputStream()
        ?: if (ref.startsWith("content:")) try { resolver.openInputStream(Uri.parse(ref)) } catch (_: Exception) { null } else null

    private fun sizeOf(ref: String): Long? = fileFor(ref)?.takeIf { it.isFile }?.length()

    private fun fileFor(ref: String): File? = when {
        ref.startsWith(Copy) -> ref.removePrefix(Copy).takeIf(::validName)?.let { File(dir, "copy-$it") }
        ref.startsWith(Pick) -> ref.removePrefix(Pick).takeIf(::validName)?.let { File(dir, "pick-$it") }
        ref.startsWith("content:") -> File(dir, sharedName(ref))
        else -> null
    }

    private fun newName(): String = Handed.freshName(random::nextBytes)

    companion object {
        const val Copy = "copy:"
        const val Pick = "pick:"
        const val Longest = Handed.Longest

        /** As long as a conversation is kept on the phone: what waited longer to be sent has nothing left it was meant for. */
        const val KeptDays = 30L

        fun validName(n: String) = n.isNotEmpty() && n.all { it in '0'..'9' || it in 'a'..'f' }

        fun sharedName(uri: String): String =
            "in-" + MessageDigest.getInstance("SHA-256").digest(uri.toByteArray()).take(16).joinToString("") { "%02x".format(it.toInt() and 0xff) }

        /** A name from outside, safe as a file name (the rule both apps keep, [Handed.cleanName]). */
        fun cleanName(name: String): String = Handed.cleanName(name)

        const val Unknown = Handed.Unknown

        /** The system's type for a name's ending, else the one both apps know ([Handed.typeOfName]). */
        fun typeOfName(name: String): String = android.webkit.MimeTypeMap.getSingleton()
            .getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: Handed.typeOfName(name)

        /** A picture's kind from its first bytes, for a picker that says nothing ([Handed.sniff]). */
        fun sniff(f: File): String? {
            // By hand: InputStream.readNBytes is only on Android 13 and newer.
            val b = ByteArray(12)
            var n = 0
            try { f.inputStream().use { s -> while (n < b.size) { val r = s.read(b, n, b.size - n); if (r < 0) break; n += r } } } catch (_: IOException) { return null }
            return Handed.sniff(b.copyOf(n))
        }
    }
}

/** What others made that is in the app, from the assets, where a release puts it (`notices/`, build.gradle.kts). */
class PhoneNotices(private val assets: android.content.res.AssetManager) : nebrio.platform.NoticesFolder {
    override fun read(path: String): String? = try { assets.open("$Folder/$path").use { it.readBytes().decodeToString() } } catch (_: IOException) { null }
    override fun licences(): List<String> = try { assets.list("$Folder/licences")?.toList().orEmpty() } catch (_: IOException) { emptyList() }
    private companion object { const val Folder = "notices" }
}
