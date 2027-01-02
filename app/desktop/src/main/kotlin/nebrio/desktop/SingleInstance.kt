package nebrio.desktop

import jdk.net.ExtendedSocketOptions
import nebrio.window.OpenedLinks
import java.io.IOException
import java.net.StandardProtocolFamily
import java.net.UnixDomainSocketAddress
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.channels.FileLock
import java.nio.channels.ServerSocketChannel
import java.nio.channels.SocketChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.UserPrincipal

/**
 * One app at a time. The first start holds a lock in the app's own folder and listens on a socket in the user's runtime
 * folder (STORAGE.md §4.3: 0600 in a folder of the user's alone, no port). A second start finds the lock held, has the first
 * show itself, hands it its link, and ends. Each side makes sure that the other is this user's before it says or takes
 * anything ([same], TS-30): a pairing link is as good as a key until it is used.
 */
class SingleInstance(private val folders: AppFolders) {
    sealed interface Claim {
        /** This is the one app: [listen] to hear the others. */
        class First internal constructor(val instance: SingleInstance) : Claim
        /** Another is running and was told; this start ends. [told]: it answered. */
        data class Second(val told: Boolean) : Claim
    }

    /** What a later start asked for. */
    sealed interface Ask {
        data object Show : Ask
        /** The one pairing link it was started with, as it came over the socket: the core reads it (TS-30). */
        class Link(val bytes: ByteArray) : Ask { override fun equals(other: Any?) = other is Link && bytes.contentEquals(other.bytes); override fun hashCode() = bytes.contentHashCode() }
    }

    private var lockChannel: FileChannel? = null
    private var lock: FileLock? = null
    private var server: ServerSocketChannel? = null
    @Volatile private var closed = false

    val socket: Path get() = socketPath(folders)

    /** Takes the lock, or tells the one that has it: [link] (what [OpenedLinks.of] made of the command line), else to show itself. */
    fun claim(link: ByteArray?, triesMillis: Long = 5_000): Claim {
        Files.createDirectories(folders.root)
        val ch = FileChannel.open(folders.lock, StandardOpenOption.CREATE, StandardOpenOption.WRITE)
        val l = try { ch.tryLock() } catch (_: java.nio.channels.OverlappingFileLockException) { null } catch (_: IOException) { null }
        if (l != null) { lockChannel = ch; lock = l; return Claim.First(this) }
        ch.close()
        val message = link ?: Show
        // The first may be starting and not yet listening: tried for longer than a start takes (NUMBERS.md: some two seconds).
        val until = System.nanoTime() + triesMillis * 1_000_000
        while (true) {
            if (tell(message)) return Claim.Second(true)
            if (System.nanoTime() > until) return Claim.Second(false)
            Thread.sleep(200)
        }
    }

    /** Listens for later starts; each [Ask] goes to [heard] (on the listening thread). */
    fun listen(heard: (Ask) -> Unit) {
        val path = socket
        Files.createDirectories(path.parent)
        AppFolders.ownerOnly(path.parent)
        // Another user's folder of that name (in the temp folder): nothing is said into it.
        if (Files.getOwner(path.parent) != Files.getOwner(folders.root)) return
        Files.deleteIfExists(path)   // left by a start that ended without closing: the lock says nobody else is here
        val s = ServerSocketChannel.open(StandardProtocolFamily.UNIX).bind(UnixDomainSocketAddress.of(path))
        AppFolders.ownerOnly(path)
        server = s
        Thread({
            while (!closed) {
                val c = try { s.accept() } catch (_: IOException) { break }
                try { c.use { if (same(it)) read(it)?.let { a -> respond(it); heard(a) } } } catch (_: Exception) { }
            }
        }, "single-instance").apply { isDaemon = true }.start()
    }

    fun close() {
        closed = true
        try { server?.close() } catch (_: IOException) { }
        try { Files.deleteIfExists(socket) } catch (_: IOException) { }
        try { lock?.release(); lockChannel?.close() } catch (_: IOException) { }
    }

    private fun tell(message: ByteArray): Boolean = try {
        SocketChannel.open(StandardProtocolFamily.UNIX).use { c ->
            c.connect(UnixDomainSocketAddress.of(socket))
            if (!same(c)) return false
            c.write(ByteBuffer.wrap(message))
            c.shutdownOutput()
            val b = ByteBuffer.allocate(16)
            var n = 0
            while (n >= 0 && b.position() < 3) n = c.read(b)
            String(b.array(), 0, b.position()).startsWith("ok")
        }
    } catch (_: Exception) { false }

    /** The other end is this user's own program. Where the system doesn't say who it is, the folder's rights are what holds. */
    private fun same(c: SocketChannel): Boolean {
        val who = try { c.getOption(ExtendedSocketOptions.SO_PEERCRED).user() } catch (_: UnsupportedOperationException) { return true } catch (_: IOException) { return false }
        return mine(who, Files.getOwner(folders.root))
    }

    private fun read(c: SocketChannel): Ask? {
        // One byte more than a link may have, so a longer message is seen to be one and dropped whole.
        val b = ByteBuffer.allocate(OpenedLinks.LinkMost + 1)
        while (b.hasRemaining()) { if (c.read(b) < 0) break }
        val got = b.array().copyOf(b.position())
        return if (got.contentEquals(Show)) Ask.Show else if (OpenedLinks.one(got) != null) Ask.Link(got) else null
    }

    private fun respond(c: SocketChannel) { c.write(ByteBuffer.wrap("ok\n".toByteArray())) }

    companion object {
        /** The other thing that may be said over the socket: a start without a link. Everything else is dropped. */
        private val Show = "show".toByteArray()

        internal fun mine(who: UserPrincipal, owner: UserPrincipal) = who == owner

        /** In the folder for it; one too deep for a socket's name (about 100 bytes) uses one of the user's in the temp folder. */
        fun socketPath(folders: AppFolders): Path {
            val p = folders.run.resolve("link.sock").toAbsolutePath()
            if (p.toString().toByteArray().size <= 100) return p
            val user = (System.getProperty("user.name") ?: "user").filter { it.isLetterOrDigit() }.take(32)
            val hash = Integer.toHexString(folders.root.toAbsolutePath().toString().hashCode())
            return Path.of(System.getProperty("java.io.tmpdir"), "$DesktopName-$user-$hash", "link.sock")
        }
    }
}
