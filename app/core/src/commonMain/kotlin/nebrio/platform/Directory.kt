package nebrio.platform

import nebrio.model.common.LocalAt
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.io.InputStream
import java.nio.file.attribute.FileAttribute
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom

/** A folder and files only their owner may open, from the moment they are there; where the system knows no such marks, its own rules for the place hold. */
private fun ownerOnly(at: Path, marks: String): Array<FileAttribute<*>> =
    if ("posix" in at.fileSystem.supportedFileAttributeViews()) arrayOf(PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString(marks))) else emptyArray()

/** [dir] and what is above it; one that was there already is closed to others too. */
private fun privateFolder(dir: Path) {
    Files.createDirectories(dir, *ownerOnly(dir, "rwx------"))
    try { Files.setPosixFilePermissions(dir, PosixFilePermissions.fromString("rwx------")) } catch (_: UnsupportedOperationException) { } catch (_: IOException) { }
}

/**
 * The app's private folder on the JVM (Android's `noBackupFilesDir`, the desktop's application-data folder, 0700).
 * Each write: `<name>.tmp-<random>` in the same folder, fsync, rename over the old one, fsync the folder (STORAGE.md §1).
 * A write that fails takes its own `.tmp-` file with it, one stopped half-way leaves it to the next start. [beforeStep] lets a test stop it between steps.
 */
class DirectoryFileStore(private val dir: Path, private val beforeStep: (String) -> Unit = {}) : FileStore {
    private val random = SecureRandom()

    init {
        privateFolder(dir)
        Files.list(dir).use { s -> s.filter { it.fileName.toString().contains(".tmp-") }.forEach { Files.deleteIfExists(it) } }
    }

    override fun read(name: String): ByteArray? {
        val p = path(name)
        return try { Files.readAllBytes(p) } catch (_: java.nio.file.NoSuchFileException) { null }
    }

    override fun write(name: String, bytes: ByteArray) {
        val target = path(name)
        val tmp = dir.resolve("$name.tmp-${java.lang.Long.toHexString(random.nextLong())}")
        beforeStep("tmp")
        try {
            FileChannel.open(tmp, setOf(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE), *ownerOnly(dir, "rw-------")).use { ch ->
                val buf = ByteBuffer.wrap(bytes)
                while (buf.hasRemaining()) ch.write(buf)
                beforeStep("fsync")
                ch.force(true)
            }
            beforeStep("rename")
            try {
                Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING)
            }
        } catch (e: IOException) {
            // Most likely the disk is full: what was begun would only fill it further.
            try { Files.deleteIfExists(tmp) } catch (_: IOException) { }
            throw e
        }
        beforeStep("fsync-dir")
        syncDir()
    }

    override fun delete(name: String) {
        beforeStep("delete")
        Files.deleteIfExists(path(name))
        syncDir()
    }

    override fun setAside(name: String, at: LocalAt) {
        val p = path(name)
        if (!Files.exists(p)) return
        beforeStep("set-aside")
        Files.move(p, dir.resolve("$name.damaged-$at"), StandardCopyOption.REPLACE_EXISTING)
        // The newest three kept (STORAGE.md §1).
        val damaged = Files.list(dir).use { s -> s.filter { it.fileName.toString().startsWith("$name.damaged-") }.collect(java.util.stream.Collectors.toList()) }
            .sortedByDescending { it.fileName.toString().substringAfterLast('-').toLongOrNull() ?: 0L }
        damaged.drop(3).forEach { Files.deleteIfExists(it) }
        syncDir()
    }

    override fun list(): List<String> =
        Files.list(dir).use { s -> s.map { it.fileName.toString() }.filter { !it.contains(".tmp-") }.collect(java.util.stream.Collectors.toList()) }

    private fun path(name: String): Path {
        require(name.isNotEmpty() && !name.contains('/') && !name.contains('\\') && name != "." && name != "..") { "bad file name" }
        return dir.resolve(name)
    }

    private fun syncDir() {
        try { FileChannel.open(dir, StandardOpenOption.READ).use { it.force(true) } } catch (_: IOException) { /* not on every OS */ }
    }
}

/** [Blobs] in a folder of the app's private storage (0700), for Android's files dir and the desktop. */
class DirectoryBlobs(private val root: Path) : Blobs {
    init { privateFolder(root) }
    private fun p(name: String): Path {
        require(name.isNotEmpty() && name.none { it == '/' || it == '\\' } && name != "." && name != "..") { "bad blob name" }
        return root.resolve(name)
    }
    override fun size(name: String): Long? = p(name).let { if (Files.isRegularFile(it)) Files.size(it) else null }
    override fun append(name: String, bytes: ByteArray, off: Int, len: Int) {
        Files.newOutputStream(p(name), StandardOpenOption.CREATE, StandardOpenOption.APPEND).use { it.write(bytes, off, len) }
    }
    override fun write(name: String, bytes: ByteArray) { Files.write(p(name), bytes) }
    override fun read(name: String): ByteArray? = p(name).let { if (Files.isRegularFile(it)) Files.readAllBytes(it) else null }
    override fun open(name: String): InputStream? = p(name).let { if (Files.isRegularFile(it)) Files.newInputStream(it) else null }
    override fun delete(name: String) { Files.deleteIfExists(p(name)) }
    override fun list(): List<String> = Files.list(root).use { s -> s.map { it.fileName.toString() }.collect(java.util.stream.Collectors.toList()) }
}

/**
 * The same, told when the device is out of room: a write that fails with little space left calls [full] (the app says so once, in words), then fails as
 * before, so the core keeps the old file and tries again at the next change.
 */
class FullTellingFileStore(dir: Path, private val free: () -> Long, private val full: () -> Unit, beforeStep: (String) -> Unit = {}) : FileStore {
    private val inner = DirectoryFileStore(dir, beforeStep)
    override fun read(name: String): ByteArray? = inner.read(name)
    override fun write(name: String, bytes: ByteArray) = guard { inner.write(name, bytes) }
    override fun delete(name: String) = inner.delete(name)
    override fun setAside(name: String, at: LocalAt) = guard { inner.setAside(name, at) }
    override fun list(): List<String> = inner.list()

    private fun guard(work: () -> Unit) {
        try { work() } catch (e: IOException) {
            if (isFull(e, free())) full()
            throw e
        }
    }

    companion object {
        /** Less than this free, a failed write is the disk being full: the app's largest small file, a picture of 4 MiB, no longer fits. */
        const val LowRoom = 4L * 1024 * 1024
        fun isFull(e: Throwable, free: Long): Boolean =
            free < LowRoom || generateSequence(e) { it.cause }.any { it.message?.contains("ENOSPC") == true || it.message?.contains("No space left", ignoreCase = true) == true }
    }
}

/** Says that the disk is full, once in [AgainMillis] at most: every change the app would note down fails while it is. */
class FullDiskNote(private val say: () -> Unit) {
    private val last = java.util.concurrent.atomic.AtomicLong(0)
    fun said() {
        val now = System.nanoTime() / 1_000_000
        val before = last.get()
        if (before != 0L && now - before < AgainMillis || !last.compareAndSet(before, now)) return
        try { say() } catch (_: Exception) { }
    }
    /** Said once in this time: whoever looks for the reason finds it, and a disk that stays full doesn't fill the log as well. */
    companion object { const val AgainMillis = 60_000L }
}
