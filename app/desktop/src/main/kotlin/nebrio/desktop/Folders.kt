package nebrio.desktop

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.AclEntry
import java.nio.file.attribute.AclEntryFlag
import java.nio.file.attribute.AclEntryPermission
import java.nio.file.attribute.AclEntryType
import java.nio.file.attribute.AclFileAttributeView
import java.nio.file.attribute.PosixFilePermissions

/**
 * What lies in the app's own folder ([SystemFolders.data]). Only its owner may enter it (0700, or a list of the owner alone
 * on Windows), and it is marked to be left out of backups and syncing (CS-36): `CACHEDIR.TAG` and `.nobackup` on Linux,
 * Time Machine's exclusion on a Mac.
 */
class AppFolders(val root: Path, /** Where the running app's socket lies. */ val run: Path = root.resolve("run")) {
    constructor(places: SystemFolders) : this(places.data, places.run)

    /** The core's small files ([nebrio.platform.DirectoryFileStore]). */
    val files: Path get() = root.resolve("files")
    /** The core's bytes beside them ([nebrio.platform.DirectoryBlobs]). */
    val blobs: Path get() = root.resolve("blobs")
    /** Copies of what the person attaches, made ready to send (`Photos.prepare`). */
    val copies: Path get() = root.resolve("copies")
    /** Pictures pasted from the clipboard, until they are attached. */
    val pasted: Path get() = root.resolve("pasted")
    /** The desktop's own small files: the window's place, the installation, what was told once. */
    val desktop: Path get() = root.resolve("desktop")
    /** Where there is no keychain: this computer's key ([KeyFile]). */
    val keys: Path get() = root.resolve("keys")
    /** Held by the one app running. */
    val lock: Path get() = root.resolve("instance.lock")

    /** Makes every place, for the owner only, and marks the root as kept out of backups. Twice is once. */
    fun prepare(system: SystemKind, programs: Programs?): AppFolders {
        for (d in listOf(root, files, blobs, copies, pasted, desktop, keys)) { Files.createDirectories(d); ownerOnly(d) }
        when (system) {
            SystemKind.Linux -> {
                write(root.resolve("CACHEDIR.TAG"), CacheDirTag)
                write(root.resolve(".nobackup"), "Nebrio keeps its pairings here; they are not to be backed up or synced.\n")
            }
            SystemKind.Mac -> {
                val mark = desktop.resolve("excluded-from-backups")
                // A computer that is just backing up answers late. Not marked: asked again at the next start.
                if (!Files.exists(mark) && programs?.run("tmutil", listOf("addexclusion", root.toString()), timeoutMillis = 10_000)?.ok == true) write(mark, "")
            }
            SystemKind.Windows -> Unit   // the local folder doesn't roam and isn't synced by OneDrive
        }
        return this
    }

    private fun write(p: Path, text: String) { if (!Files.exists(p)) Files.writeString(p, text) }

    /** Everything in this app's own folder, by its real path (a link that leads in counts as inside). */
    fun holds(p: Path): Boolean {
        val real = try { p.toRealPath() } catch (_: Exception) { p.toAbsolutePath().normalize() }
        val mine = try { root.toRealPath() } catch (_: Exception) { root.toAbsolutePath().normalize() }
        return real.startsWith(mine)
    }

    companion object {
        /** The first line is the mark's own, as backup programs look for it. */
        const val CacheDirTag = "Signature: 8a477f597d28d172789f06886806bc55\n" +
            "# This file marks Nebrio's private folder to be left out of backups (tar --exclude-caches, borg, restic).\n"

        /** Only the owner may read, write or enter [p]. */
        fun ownerOnly(p: Path) {
            try {
                Files.setPosixFilePermissions(p, PosixFilePermissions.fromString(if (Files.isDirectory(p)) "rwx------" else "rw-------"))
                return
            } catch (_: UnsupportedOperationException) { } catch (_: java.io.IOException) { }
            try {
                val view = Files.getFileAttributeView(p, AclFileAttributeView::class.java) ?: return
                val entry = AclEntry.newBuilder().setType(AclEntryType.ALLOW).setPrincipal(view.owner)
                    .setPermissions(AclEntryPermission.entries.toSet())
                    .setFlags(AclEntryFlag.FILE_INHERIT, AclEntryFlag.DIRECTORY_INHERIT).build()
                view.acl = listOf(entry)
            } catch (_: Exception) { }
        }
    }
}
