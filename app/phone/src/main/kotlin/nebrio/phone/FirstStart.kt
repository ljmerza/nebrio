package nebrio.phone

import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.Context
import android.content.Intent
import androidx.core.content.pm.ShortcutManagerCompat
import nebrio.connection.FolderMark
import nebrio.platform.FileStore
import java.io.File
import java.nio.file.Files
import java.nio.file.Path

/**
 * The app's first start (DESIGN §10.11, T-9.5). The older Nebrio's app has the same id and another key, so it was taken off
 * before this one came, and Android took what it had kept with it. Should there be anything all the same (files, keys,
 * notifications, channels, shortcuts), it isn't this app's: without the app's own mark in its files ([FolderMark]) all of
 * it is deleted, unread, and the app begins with pairing.
 *
 * It runs before anything of the app reads or writes, and the mark is written last: stopped on the way (the phone switched
 * off, the process ended), the next start begins again instead of keeping a half.
 */
class FirstStart(private val context: Context, private val folders: PhoneFolders, private val keys: KeystoreAccess) {
    /** True when the phone's folders weren't this app's, and are now. */
    fun begin(files: FileStore, own: FileStore): Boolean {
        if (FolderMark.FILE in files.list()) {
            if (KeysLeft in own.list() && deleteKeys(all = false)) own.delete(KeysLeft)
            return false
        }
        clearShown()
        clearFiles()
        val keysGone = deleteKeys(all = true)
        folders.make()
        if (!keysGone) own.write(KeysLeft, ByteArray(0))
        FolderMark.claim(files)
        return true
    }

    /** What stands outside the app: each may be refused by Android on its own, and none keeps the rest from going. */
    private fun clearShown() {
        val nm = context.getSystemService(NotificationManager::class.java)
        quietly { nm.cancelAll() }
        quietly { nm.notificationChannels.filterNot { it.id.startsWith(Notifier.ChannelPrefix) }.forEach { nm.deleteNotificationChannel(it.id) } }
        quietly { nm.notificationChannelGroups.forEach { nm.deleteNotificationChannelGroup(it.id) } }
        quietly { ShortcutManagerCompat.removeAllDynamicShortcuts(context) }
        // One the person pinned to the home screen can't be taken away, only switched off.
        quietly {
            val pinned = ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_PINNED).map { it.id }
            if (pinned.isNotEmpty()) ShortcutManagerCompat.disableShortcuts(context, pinned, null)
        }
        quietly { context.getSystemService(JobScheduler::class.java)?.cancelAll() }
        quietly { context.packageManager.packageInstaller.let { i -> i.mySessions.forEach { s -> quietly { i.abandonSession(s.sessionId) } } } }
        quietly {
            context.contentResolver.persistedUriPermissions.forEach { p ->
                val modes = (if (p.isReadPermission) Intent.FLAG_GRANT_READ_URI_PERMISSION else 0) or (if (p.isWritePermission) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)
                context.contentResolver.releasePersistableUriPermission(p.uri, modes)
            }
        }
    }

    /** Every place Android gives an app: its data, the part readable before the first unlock, and its folders on shared storage. */
    private fun clearFiles() {
        listOfNotNull(context.dataDir, context.createDeviceProtectedStorageContext()?.dataDir).distinct().forEach { d ->
            d.listFiles()?.filterNot { it.name in AndroidsOwn }?.forEach(::delete)
        }
        // Where Android put them elsewhere than under the data folder.
        listOf(folders.root, folders.handed.parentFile).forEach { d -> d?.listFiles()?.forEach(::delete) }
        @Suppress("DEPRECATION")
        val shared = context.getExternalFilesDirs(null).toList() + context.externalCacheDirs + context.externalMediaDirs + context.obbDirs
        shared.filterNotNull().forEach { d -> d.listFiles()?.forEach(::delete) }
    }

    /** False when the key store didn't answer: the keys are tried again at the next start. [all] = the app has none of its own yet. */
    private fun deleteKeys(all: Boolean): Boolean = try {
        val store = keys.store()
        store.aliases().toList().filter { all || !it.startsWith(KeystoreAccess.AliasPrefix) }.forEach(store::deleteEntry)
        true
    } catch (_: Exception) { false }

    companion object {
        /** Beside the phone's own few files, while keys that aren't the app's are still in the key store. */
        const val KeysLeft = "keys-left"

        /** What Android itself keeps in an app's data folder: its libraries and compiled code. */
        private val AndroidsOwn = setOf("lib", "code_cache")

        private fun quietly(work: () -> Unit) { try { work() } catch (_: Exception) { } }

        /** Deletes [f] and what is in it; a link is deleted itself, and what it leads to is left alone. */
        fun delete(f: File) {
            val p: Path = f.toPath()
            if (Files.isSymbolicLink(p) || !Files.isDirectory(p)) { quietly { Files.deleteIfExists(p) }; return }
            f.listFiles()?.forEach(::delete)
            quietly { Files.deleteIfExists(p) }
        }
    }
}
