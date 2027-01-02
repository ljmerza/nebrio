package nebrio.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import kotlinx.coroutines.runBlocking
import nebrio.connection.FolderMark
import nebrio.platform.FullTellingFileStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException
import java.nio.file.Files

/** What another app of the same id may have left on the phone is thrown away unread, and pairing begins. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class FirstStartTest {
    private val context get() = Kit.context
    private val nm get() = context.getSystemService(NotificationManager::class.java)
    @After fun end() = Kit.end()

    private fun File.put(name: String, words: String = "marked words") = File(this, name).also { it.parentFile!!.mkdirs(); it.writeText(words) }

    /** The places Android gives an app, each with something in it. */
    private fun left(): List<File> = listOf(
        File(context.dataDir, "files").put("history/one.txt"), File(context.dataDir, "databases").put("things.db"),
        File(context.dataDir, "shared_prefs").put("settings.xml", "<map><string name=\"server\">192.168.1.77</string></map>"),
        context.dataDir.put("app_pages/Cookies"), context.cacheDir.put("picture.png"), context.noBackupFilesDir.put("tokens.json"),
        // Under the very names this app uses.
        File(context.noBackupFilesDir, "files").put("servers.json", """{"format":1,"servers":[{"name":"not mine"}]}"""),
        File(context.noBackupFilesDir, "phone").put("installation.json", """{"appMark":"app-00000000000000aa"}"""),
        context.createDeviceProtectedStorageContext().dataDir.put("early.txt"),
        context.getExternalFilesDir(null)!!.put("export/all.zip"), context.externalCacheDir!!.put("film.mp4"),
    )

    @Test fun `CS-6 another app's files, keys, notifications, channels and shortcuts are gone before anything is read`() {
        val was = left()
        KeysInMemory.plant("somebody-else")
        nm.createNotificationChannel(NotificationChannel("old-news", "Old news", NotificationManager.IMPORTANCE_LOW))
        nm.notify("old", 7, Notification.Builder(context, "old-news").setSmallIcon(android.R.drawable.ic_menu_add).build())
        ShortcutManagerCompat.setDynamicShortcuts(context, listOf(ShortcutInfoCompat.Builder(context, "old").setShortLabel("Old").setIntent(Intent(Intent.ACTION_MAIN)).build()))

        val phone = Kit.phone().start()

        assertTrue(phone.parts.first)
        assertEquals("nothing of it is left", emptyList<File>(), was.filter { it.exists() && "marked words" in it.readText() })
        assertFalse("nor of its servers", phone.parts.platform.files.read("servers.json")?.let { "not mine" in String(it) } ?: false)
        assertTrue("it begins with pairing", phone.app.connections.views.value.isEmpty())
        assertFalse("an installation of its own", phone.parts.platform.identity.appMark.value == "app-00000000000000aa")
        assertFalse("somebody-else" in KeysInMemory.aliases)
        assertTrue(nm.activeNotifications.isEmpty())
        assertNull(nm.getNotificationChannel("old-news"))
        assertEquals("only channels of the app's own", emptyList<String>(), nm.notificationChannels.map { it.id }.filterNot { it.startsWith(Notifier.ChannelPrefix) })
        assertTrue(ShortcutManagerCompat.getDynamicShortcuts(context).none { it.id == "old" })
    }

    @Test fun `every later start keeps what the app has`() = runBlocking {
        val one = Kit.parts()
        val id = one.platform.identity.appMark
        val key = one.keys.keyPair(Identity.KeyAlias).publicKey
        one.platform.files.write("home.json", "{}".toByteArray())
        one.close()
        val two = Kit.parts()
        assertFalse(two.first)
        assertEquals("{}", String(two.platform.files.read("home.json")!!))
        assertEquals(id, two.platform.identity.appMark)
        assertEquals(key, two.keys.keyPair(Identity.KeyAlias).publicKey)
        two.close()
    }

    @Test fun `ended before it was through, it begins again, and no half of the other's is kept`() {
        left()
        val folders = PhoneFolders(context.noBackupFilesDir, context.cacheDir)
        val keys = KeystoreAccess(KeysInMemory.Name, strongBox = false).also { KeysInMemory.fresh() }
        val own = FullTellingFileStore(folders.own.toPath(), { Long.MAX_VALUE }, {})
        // The phone goes off just before the last thing is written.
        val stopped = FullTellingFileStore(folders.files.toPath(), { Long.MAX_VALUE }, {}) { throw IOException("off") }
        assertTrue(runCatching { FirstStart(context, folders, keys).begin(stopped, own) }.isFailure)
        val half = File(folders.files, "servers.json").apply { parentFile!!.mkdirs(); writeText("not mine") }
        val files = FullTellingFileStore(folders.files.toPath(), { Long.MAX_VALUE }, {})
        assertFalse(FolderMark.FILE in files.list())
        assertTrue("first once more", FirstStart(context, folders, keys).begin(files, own))
        assertFalse(half.exists())
        assertFalse("and only then no more", FirstStart(context, folders, keys).begin(files, own))
    }

    @Test fun `a link that leads out of the app's folders is taken away, and what it leads to isn't touched`() {
        val outside = Files.createTempDirectory("not-the-apps").toFile()
        try {
            val photo = outside.put("photo.jpg")
            val link = File(context.dataDir, "files").also { it.mkdirs() }.resolve("pictures").toPath()
            Files.createSymbolicLink(link, outside.toPath())
            Kit.parts().close()
            assertFalse(Files.isSymbolicLink(link)); assertTrue(photo.isFile)
        } finally { outside.deleteRecursively() }
    }

    @Test fun `CS-6 a key store that doesn't answer at the first start is cleared at a later one, and the app's own keys stay`() = runBlocking {
        KeysInMemory.fresh(); KeysInMemory.plant("somebody-else"); KeysInMemory.mood = KeysInMemory.Mood.Silent
        val one = Kit.parts()
        assertTrue(one.first); assertTrue("somebody-else" in KeysInMemory.aliases)
        KeysInMemory.mood = KeysInMemory.Mood.Answers
        one.keys.keyPair(Identity.KeyAlias)
        one.close()
        Kit.parts().close()
        assertEquals(setOf(Identity.KeyAlias), KeysInMemory.aliases)
        assertFalse("done with", File(context.noBackupFilesDir, "phone/" + FirstStart.KeysLeft).exists())
    }
}
