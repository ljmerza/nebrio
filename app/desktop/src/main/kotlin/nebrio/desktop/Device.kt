package nebrio.desktop

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import nebrio.model.files.Download
import nebrio.platform.Camera
import nebrio.platform.CameraState
import nebrio.platform.Clipboard
import nebrio.platform.Device
import nebrio.platform.InstallEnd
import nebrio.platform.InstalledApp
import nebrio.platform.Installer
import nebrio.platform.LocalFiles
import nebrio.platform.Notifications
import nebrio.platform.Outside
import nebrio.platform.PageInBrowser
import nebrio.platform.Photos
import nebrio.platform.SystemHold
import nebrio.screens.apps.Handed
import nebrio.talk.LocalFileRef
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import java.awt.image.BufferedImage
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.SecureRandom
import java.time.ZoneId
import javax.imageio.ImageIO

/** The desktop as the core sees it: a desktop, its zone, the window on screen or not, free room, what is its own (CS-30). */
class DesktopDevice(
    private val folders: AppFolders,
    override val zone: ZoneId = ZoneId.systemDefault(),
    /** Starting with the computer: only the packaged app has a launcher to start. */
    private val places: SystemPlaces? = null,
) : Device {
    override val desktop: Boolean get() = true
    /** A desktop's screen lock isn't read: notifications here never show what would run anyway (CS-35). */
    override val locked: StateFlow<Boolean> = MutableStateFlow(false)
    /** The window is shown, not minimised, and the one the person is in. Set by the window. */
    val onScreenFlow = MutableStateFlow(false)
    override val onScreen: StateFlow<Boolean> get() = onScreenFlow
    override fun freeBytes(): Long = try { Files.getFileStore(folders.root).usableSpace } catch (_: Exception) { 0L }

    /** Settings' switch and the tray's menu ask the same system: nothing is kept by the app. */
    override val canStartWithComputer: Boolean get() = places?.canStartWithComputer == true
    override val startsWithComputer: Boolean get() = places?.startsWithComputer() == true
    override fun startWithComputer(on: Boolean): Boolean = places?.startWithComputer(on) == true

    /**
     * True for what is this app's own and so refused when shared in (CS-30): a file inside the app's own folder (also
     * through a link), or anything that isn't a file the person handed over. A picture pasted from the clipboard is the
     * person's, kept for them under a `pasted:` name.
     */
    override fun ownFile(uri: String): Boolean {
        if (uri.startsWith(LocalCopies.Pasted)) return !LocalCopies.validName(uri.removePrefix(LocalCopies.Pasted))
        val p = LocalCopies.pathOf(uri) ?: return true
        return folders.holds(p)
    }
}

/** The system's clipboard ([clipboard] is AWT's, or a test's). Read only when the person pressed Paste. */
class DesktopClipboard(private val clipboard: () -> java.awt.datatransfer.Clipboard?) : Clipboard {
    override fun copy(text: String) {
        try { clipboard()?.setContents(StringSelection(text), null) } catch (_: IllegalStateException) { /* busy: the press says nothing was copied */ }
    }
    override fun text(): String? = try {
        clipboard()?.let { c -> if (c.isDataFlavorAvailable(DataFlavor.stringFlavor)) c.getData(DataFlavor.stringFlavor) as? String else null }
    } catch (_: Exception) { null }

    companion object {
        fun system(): DesktopClipboard = DesktopClipboard { try { java.awt.Toolkit.getDefaultToolkit().systemClipboard } catch (_: Exception) { null } }
    }
}

/**
 * What the app hands to the system. Web addresses go to the browser; a server's own pages too, through a door of the app's
 * ([page], set by the host: [WebPages]), since the desktop has no viewer of its own. A downloaded file goes to the person's Downloads folder and is then shown there
 * (share), opened in its program (open in), or saved where the person chooses ([saveAs], the system's dialog).
 */
class DesktopOutside(
    private val folders: AppFolders,
    private val opener: Opener,
    private val downloads: Path,
    /** The system's "Save as": waits for the person without holding a thread (`handOver`). */
    private val saveAs: suspend (suggested: String) -> Path? = { null },
) : Outside {
    private val handedTo = java.util.concurrent.ConcurrentHashMap<String, Path>()

    override fun openWeb(url: String) { opener.browse(url) }
    /** Shows a server's page; it says itself when it can't. */
    @Volatile var page: (String) -> PageInBrowser? = { null }
    override fun openInApp(url: String) { page(url) }
    override fun openInBrowser(url: String): PageInBrowser? = page(url)

    /** The core's way for a finished download: a "Save as" waits for the person, suspended. */
    override suspend fun handOver(blob: String, name: String, mime: String?, purpose: Download.Purpose): Boolean =
        if (purpose != Download.Purpose.Save) withContext(Dispatchers.IO) { hand(blob, name, mime, purpose) }
        else {
            val from = blobPath(blob)?.takeIf { Files.isRegularFile(it) }
            val to = from?.let { saveAs(Handed.cleanName(name, "download")) }
            if (from == null || to == null) false else withContext(Dispatchers.IO) { save(blob, from, to) }
        }

    /** Handing again (and anything not suspended): a "Save as" then waits on this thread. */
    override fun hand(blob: String, name: String, mime: String?, purpose: Download.Purpose): Boolean {
        val from = blobPath(blob) ?: return false
        if (!Files.isRegularFile(from)) return false
        val clean = Handed.cleanName(name, "download")
        return try {
            when (purpose) {
                Download.Purpose.Save -> {
                    val to = runBlocking { saveAs(clean) } ?: return false
                    save(blob, from, to)
                }
                Download.Purpose.Share -> { val to = intoDownloads(from, clean); handedTo[blob] = to; opener.reveal(to); true }
                Download.Purpose.OpenIn -> { val to = intoDownloads(from, clean); handedTo[blob] = to; opener.open(to) }
            }
        } catch (_: java.io.IOException) { false }
    }

    private fun save(blob: String, from: Path, to: Path): Boolean = try { copyOver(from, to); handedTo[blob] = to; true } catch (_: java.io.IOException) { false }

    override fun openFolderOf(blob: String) {
        val p = handedTo[blob] ?: blobPath(blob) ?: return
        opener.reveal(p)
    }

    private fun blobPath(blob: String): Path? = if (blob.isEmpty() || blob.contains('/') || blob.contains('\\') || blob.startsWith(".")) null else folders.blobs.resolve(blob)

    private fun intoDownloads(from: Path, name: String): Path {
        Files.createDirectories(downloads)
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        var to = downloads.resolve(name)
        var n = 1
        while (Files.exists(to)) { to = downloads.resolve("${name.substring(0, dot)} ($n)${name.substring(dot)}"); n++ }
        copyOver(from, to)
        return to
    }

    private fun copyOver(from: Path, to: Path) {
        val tmp = to.resolveSibling(".${to.fileName}.part")
        Files.copy(from, tmp, StandardCopyOption.REPLACE_EXISTING)
        try { Files.move(tmp, to, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING) } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
            Files.move(tmp, to, StandardCopyOption.REPLACE_EXISTING)
        }
    }

    companion object {
        /** A name the server gave, safe as a file name anywhere (the rule both apps keep, [Handed.cleanName]). */
        fun cleanName(name: String): String = Handed.cleanName(name, "download")

        /** The person's Downloads folder (`xdg-user-dir DOWNLOAD` on Linux), or the home folder. */
        fun downloadsFolder(programs: Programs?, home: String = System.getProperty("user.home")): Path {
            // It reads one small file. Where it hangs the home folder does.
            val xdg = programs?.takeIf { it.system == SystemKind.Linux }?.run("xdg-user-dir", listOf("DOWNLOAD"), timeoutMillis = 3_000)
                ?.takeIf { it.ok }?.text?.trim()?.takeIf { it.startsWith("/") && it != home && File(it).isDirectory }
            if (xdg != null) return File(xdg).toPath()
            val d = File(home, "Downloads")
            return (if (d.isDirectory) d else File(home)).toPath()
        }
    }
}

/** A desktop has no camera for scanning: pasting the link is the way. */
object CameraAbsent : Camera {
    override val state: StateFlow<CameraState> = MutableStateFlow(CameraState.None)
    override suspend fun ask(): CameraState = CameraState.None
}

/**
 * Alerts come from the tray where there is one; nothing to ask for. What the system holds back: its
 * "do not disturb" on Linux and Windows' switch for all notifications, read at start and each time the window comes to the
 * front ([recheck]); macOS can't be read ([SystemHolds]). The mend opens the system's notification settings.
 */
class DesktopNotifications(override val trayAvailable: Boolean, private val programs: Programs? = null) : Notifications {
    override val needAsking: Boolean get() = false
    override suspend fun ask(): Boolean = true
    private val held = MutableStateFlow<Set<SystemHold>>(emptySet())
    override val holds: StateFlow<Set<SystemHold>> get() = held
    override fun openMend(hold: SystemHold) { programs?.let(SystemHolds::openNotificationSettings) }

    /** Reads the system again (its programs: off the window's thread). Only a tray's alerts can be held back. */
    fun recheck() {
        val p = programs ?: return
        held.value = if (trayAvailable && SystemHolds.notificationsHeld(p) == true) setOf(SystemHold.NotificationsHeld) else emptySet()
    }
}

/** The desktop doesn't install its own update: the core's settings say what to do instead. */
class DesktopInstaller(override val applicationId: String = DesktopName) : Installer {
    override fun canInstallApps(): Boolean = false
    override fun openPermissionPage() {}
    override fun inspect(blob: String): InstalledApp? = null
    override suspend fun install(blob: String): InstallEnd = InstallEnd.Failed(InstallEnd.Failed.Why.Forbidden, null)
}

/**
 * The local copies of what is attached: a file the person chose or dropped (`file:` URI), a picture pasted from
 * the clipboard (`pasted:<name>`), and the copy made ready to send (`copy:<name>`), each read by offset so an upload can
 * carry on where it stopped. A photo is made [Longest] pixels on its long side at most; anything else is copied as it is, so
 * the file can move or change meanwhile without changing what is sent.
 */
class LocalCopies(private val folders: AppFolders, private val random: SecureRandom = SecureRandom()) : LocalFiles, Photos {
    override fun length(ref: String): Long? = pathFor(ref)?.let { if (Files.isRegularFile(it)) Files.size(it) else null }

    override fun read(ref: String, offset: Long, max: Int): ByteArray {
        val p = pathFor(ref) ?: return ByteArray(0)
        return try {
            java.nio.channels.FileChannel.open(p).use { ch ->
                if (offset >= ch.size()) return ByteArray(0)
                val buf = java.nio.ByteBuffer.allocate(minOf(max.toLong(), ch.size() - offset).toInt())
                var at = offset
                while (buf.hasRemaining()) { val n = ch.read(buf, at); if (n < 0) break; at += n }
                buf.array().copyOf(buf.position())
            }
        } catch (_: java.io.IOException) { ByteArray(0) }
    }

    override suspend fun prepare(file: LocalFileRef): LocalFileRef? = withContext(Dispatchers.IO) {
        if (file.ref.startsWith(Copy) && pathFor(file.ref)?.let(Files::isRegularFile) == true) return@withContext file
        val from = pathFor(file.ref) ?: return@withContext null
        if (!Files.isRegularFile(from) || !Files.isReadable(from)) return@withContext null
        val size = try { Files.size(from) } catch (_: java.io.IOException) { return@withContext null }
        val free = try { Files.getFileStore(folders.copies).usableSpace } catch (_: Exception) { Long.MAX_VALUE }
        if (!Handed.roomFor(size, free)) return@withContext null
        val name = newName()
        val to = folders.copies.resolve(name)
        try {
            val reduced = if (file.kind == LocalFileRef.Kind.Photo) reduce(from) else null
            if (reduced != null) {
                Files.write(to, reduced)
                AppFolders.ownerOnly(to)
                return@withContext LocalFileRef(Copy + name, file.name.substringBeforeLast('.') + ".jpg", "image/jpeg", file.kind)
            }
            Files.copy(from, to)
            AppFolders.ownerOnly(to)
            LocalFileRef(Copy + name, file.name, file.contentType, file.kind)
        } catch (_: Exception) { Files.deleteIfExists(to); null }
    }

    /** Keeps a pasted picture's bytes as PNG; its `pasted:` ref. */
    fun keepPasted(image: java.awt.Image): String? {
        val bi = toBuffered(image) ?: return null
        val name = newName() + ".png"
        val to = folders.pasted.resolve(name)
        return try { ImageIO.write(bi, "png", to.toFile()); AppFolders.ownerOnly(to); Pasted + name } catch (_: Exception) { null }
    }

    /** Copies and pasted pictures older than [days] go (an attached file waits at most that long to be sent). */
    fun tidy(nowMillis: Long = System.currentTimeMillis(), days: Long = KeptDays) {
        for (d in listOf(folders.copies, folders.pasted)) try {
            Files.list(d).use { s -> s.toList() }.filter { Files.getLastModifiedTime(it).toMillis() < nowMillis - days * 86_400_000L }.forEach { Files.deleteIfExists(it) }
        } catch (_: java.io.IOException) { }
    }

    private fun newName(): String = Handed.freshName(random::nextBytes)

    private fun pathFor(ref: String): Path? = when {
        ref.startsWith(Copy) -> ref.removePrefix(Copy).takeIf(::validName)?.let { folders.copies.resolve(it) }
        ref.startsWith(Pasted) -> ref.removePrefix(Pasted).takeIf(::validName)?.let { folders.pasted.resolve(it) }
        else -> pathOf(ref)
    }

    /** A photo larger than [Longest] on its long side, made smaller as JPEG; null to send it as it is. */
    private fun reduce(from: Path): ByteArray? {
        val img = try { Files.newInputStream(from).use { ImageIO.read(it) } } catch (_: Exception) { null } ?: return null
        val long = maxOf(img.width, img.height)
        if (long <= Longest) return null
        val k = Longest.toDouble() / long
        val w = maxOf(1, (img.width * k).toInt()); val h = maxOf(1, (img.height * k).toInt())
        val out = BufferedImage(w, h, BufferedImage.TYPE_INT_RGB)
        val g = out.createGraphics()
        g.setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION, java.awt.RenderingHints.VALUE_INTERPOLATION_BILINEAR)
        g.setRenderingHint(java.awt.RenderingHints.KEY_RENDERING, java.awt.RenderingHints.VALUE_RENDER_QUALITY)
        g.drawImage(img, 0, 0, w, h, null); g.dispose()
        val bytes = java.io.ByteArrayOutputStream()
        val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
        val param = writer.defaultWriteParam.apply { compressionMode = javax.imageio.ImageWriteParam.MODE_EXPLICIT; compressionQuality = Handed.PhotoQuality / 100f }
        ImageIO.createImageOutputStream(bytes).use { s -> writer.output = s; writer.write(null, javax.imageio.IIOImage(out, null, null), param) }
        writer.dispose()
        return bytes.toByteArray()
    }

    private fun toBuffered(image: java.awt.Image): BufferedImage? {
        if (image is BufferedImage) return image
        val w = image.getWidth(null); val h = image.getHeight(null)
        if (w <= 0 || h <= 0) return null
        return BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB).also { val g = it.createGraphics(); g.drawImage(image, 0, 0, null); g.dispose() }
    }

    companion object {
        const val Copy = "copy:"
        const val Pasted = "pasted:"
        const val Longest = Handed.Longest
        /** How long an attached file may wait to be sent. */
        const val KeptDays = 30L

        fun validName(n: String) = n.isNotEmpty() && n.all { it.isLetterOrDigit() || it == '.' } && !n.startsWith(".")

        /** The file a `file:` URI or a plain absolute path names; null for anything else. */
        fun pathOf(uri: String): Path? = try {
            when {
                uri.startsWith("file:") -> Path.of(java.net.URI(uri))
                File(uri).isAbsolute -> Path.of(uri)
                else -> null
            }
        } catch (_: Exception) { null }

        /** The type a file's name says (the system's guess first). */
        fun typeOf(p: Path): String = try { Files.probeContentType(p) } catch (_: Exception) { null } ?: Handed.typeOfName(p.fileName.toString())

        /** A chosen or dropped file as the core takes it: a photo when it is a JPEG picture, a file otherwise. */
        fun refOf(p: Path, picture: Boolean): LocalFileRef {
            val type = typeOf(p)
            val kind = if (picture && type == "image/jpeg") LocalFileRef.Kind.Photo else LocalFileRef.Kind.File
            return LocalFileRef(p.toAbsolutePath().toUri().toString(), p.fileName.toString(), type, kind)
        }
    }
}

/**
 * What others made that is in the app: `resources/notices/` beside the app's files, where its package has it (packaging/src/build.ts). The launcher says
 * where the resources lie; an app started from its build has none.
 */
class NoticesBeside(resources: String? = System.getProperty("compose.application.resources.dir")) : nebrio.platform.NoticesFolder {
    private val folder: Path? = resources?.let { Path.of(it, "notices") }
    override fun read(path: String): String? = try { folder?.resolve(path)?.takeIf(Files::isRegularFile)?.let(Files::readString) } catch (_: java.io.IOException) { null }
    override fun licences(): List<String> = try { folder?.resolve("licences")?.takeIf(Files::isDirectory)?.let { d -> Files.list(d).use { s -> s.map { it.fileName.toString() }.toList() } }.orEmpty() } catch (_: java.io.IOException) { emptyList() }
}
