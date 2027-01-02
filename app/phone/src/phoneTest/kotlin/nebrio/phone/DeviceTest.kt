package nebrio.phone

import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.ProviderInfo
import android.os.Looper
import android.os.PowerManager
import nebrio.model.files.Download
import nebrio.platform.CameraState
import nebrio.platform.SystemHold
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/** The phone as the core sees it, its clipboard, and what it hands to other apps. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class DeviceTest {
    @get:org.junit.Rule val limit = Limit()
    private val context get() = Kit.context
    @After fun end() = Kit.end()

    @Test fun `the installation keeps one id, and says what phone it is`() {
        val parts = Kit.parts()
        val id = parts.platform.identity
        assertTrue(Regex("app-[0-9a-f]{16}").matches(id.appMark.value))
        assertEquals(nebrio.model.connection.Platform.Android, id.platform)
        assertEquals(Identity.KeyAlias, id.keyAlias)
        assertEquals(id.appMark, Identity.of(context, parts.own).appMark)
        assertTrue(id.deviceModel.contains("Android"))
    }

    @Test fun `CS-30 own files and paths are refused, another app's content is not`() {
        val d = Kit.parts().device
        assertTrue(d.ownFile("file:///sdcard/Download/a.txt"))
        assertTrue(d.ownFile("/data/data/${context.packageName}/no_backup/files/servers.json"))
        assertTrue(d.ownFile("content://${context.packageName}.lent/handed/x/a.txt"))
        assertTrue(d.ownFile("android.resource://${context.packageName}/raw/x"))
        assertTrue("no authority", d.ownFile("content:///x"))
        // Another provider of this app's own, whatever its name.
        shadowOf(context.packageManager).addOrUpdateProvider(ProviderInfo().apply { authority = "sneaky.alias"; packageName = context.packageName; name = "X" })
        assertTrue(d.ownFile("content://sneaky.alias/files/servers.json"))
        assertFalse(d.ownFile("content://com.other.app.files/doc/1"))
    }

    @Test fun `locked follows the keyguard, and the screen going off and the person getting past the lock`() {
        val phone = Kit.phone().start()
        val d = phone.parts.device
        val kg = shadowOf(context.getSystemService(KeyguardManager::class.java))
        kg.setKeyguardLocked(true)
        context.sendBroadcast(Intent(Intent.ACTION_SCREEN_OFF))
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(d.locked.value)
        kg.setKeyguardLocked(false)
        context.sendBroadcast(Intent(Intent.ACTION_USER_PRESENT))
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(d.locked.value)
    }

    @Test fun `in front while one of the app's screens is started`() {
        val d = Kit.parts().device
        assertFalse(d.onScreen.value)
        d.activityStarted(); d.activityStarted()
        d.activityStopped()
        assertTrue(d.onScreen.value)
        d.activityStopped()
        assertFalse(d.onScreen.value)
        assertTrue(d.freeBytes() >= 0)
    }

    @Test fun `what may hold a secret is marked sensitive on the clipboard`() {
        val c = PhoneClipboard(context)
        val cm = context.getSystemService(ClipboardManager::class.java)
        c.copy("nebrio://join#speaks=1&code=abcdef")
        assertTrue(cm.primaryClip!!.description.extras!!.getBoolean(PhoneClipboard.ExtraIsSensitive))
        c.copy("ls -la /home")
        assertNull(cm.primaryClip!!.description.extras)
        assertEquals("ls -la /home", c.text())
        assertTrue(PhoneClipboard.looksSecret("token: abc"))
        assertTrue(PhoneClipboard.looksSecret("sk-ant-api03-AbCdEf0123456789AbCdEf0123456789xyz"))
        assertTrue(PhoneClipboard.looksSecret("-----BEGIN PRIVATE KEY-----"))
        assertFalse(PhoneClipboard.looksSecret("/home/priya/code/choirbook/src/importer/Importer.kt"))
        assertFalse(PhoneClipboard.looksSecret("The ferry leaves at nine"))
    }

    @Test fun `the camera is asked for only when wanted, and a no is remembered`() {
        val parts = Kit.parts()
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY, true)
        parts.camera.recheck()
        assertEquals(CameraState.Unasked, parts.camera.state.value)
        kotlinx.coroutines.runBlocking { assertEquals("no screen in front: no", CameraState.Refused, parts.camera.ask()) }
        assertEquals("nobody was asked", CameraState.Unasked, PhoneCamera(context, parts.bridge, parts.own).state.value)
        parts.own.write("camera.json", """{"asked":true}""".toByteArray())
        assertEquals("a no is remembered", CameraState.Refused, PhoneCamera(context, parts.bridge, parts.own).state.value)
        shadowOf(context.packageManager).setSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY, false)
        assertEquals(CameraState.None, PhoneCamera(context, parts.bridge, parts.own).state.value)
    }

    @Test fun `notifications are asked for once, and what the system holds back is told`() {
        val phone = Kit.phone().start()
        val n = phone.parts.notifications
        shadowOf(context).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        shadowOf(context.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(false)
        n.recheck()
        assertTrue(SystemHold.NotificationsHeld in n.holds.value)
        shadowOf(context.getSystemService(NotificationManager::class.java)).setNotificationsEnabled(true)
        n.recheck()
        assertFalse(SystemHold.NotificationsHeld in n.holds.value)
        // Staying connected (the default) while Android may cut the app for battery: said; mended: gone.
        val pm = shadowOf(context.getSystemService(PowerManager::class.java))
        pm.setIgnoringBatteryOptimizations(context.packageName, false)
        n.recheck()
        assertTrue(SystemHold.BatterySaving in n.holds.value)
        pm.setIgnoringBatteryOptimizations(context.packageName, true)
        n.recheck()
        assertFalse(SystemHold.BatterySaving in n.holds.value)
        // Asked once (Android 13+): after the question, never again.
        shadowOf(context).denyPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        assertTrue(n.needAsking)
        phone.parts.own.write("notifications.json", """{"asked":true}""".toByteArray())   // AskingTest has the question itself
        assertFalse(n.needAsking)
        assertFalse(n.trayAvailable)
        n.openMend(SystemHold.NotificationsHeld)
        assertEquals(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS, shadowOf(context).nextStartedActivity.action)
    }

    @Test fun `a downloaded file is handed on by a link that ends`() {
        val parts = Kit.parts()
        File(parts.folders.blobs, "dl-1a").writeText("report")
        assertTrue(parts.outside.hand("dl-1a", "../report.pdf", "application/pdf", Download.Purpose.Share))
        val chooser = shadowOf(context).nextStartedActivity
        assertEquals(Intent.ACTION_CHOOSER, chooser.action)
        val send = androidx.core.content.IntentCompat.getParcelableExtra(chooser, Intent.EXTRA_INTENT, Intent::class.java)!!
        val uri = androidx.core.content.IntentCompat.getParcelableExtra(send, Intent.EXTRA_STREAM, android.net.Uri::class.java)!!
        assertEquals("content", uri.scheme)
        assertEquals("${context.packageName}.lent", uri.authority)
        assertTrue(uri.path!!.endsWith("/report.pdf"))
        assertTrue(send.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals("report", context.contentResolver.openInputStream(uri)!!.bufferedReader().readText())
        // Handed to another app: a VIEW of the same kind of link.
        assertTrue(parts.outside.hand("dl-1a", "report.pdf", "application/pdf", Download.Purpose.OpenIn))
        val view = shadowOf(context).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, view.action)
        assertEquals("application/pdf", view.type)
        // An hour later the links end and the copies go.
        val handed = parts.folders.handed.listFiles()!!
        assertEquals(2, handed.size)
        parts.outside.endOld(System.currentTimeMillis() + PhoneOutside.LinkMillis + 1)
        assertEquals(0, parts.folders.handed.listFiles()!!.size)
        // Nothing for a blob that isn't there or a name that reaches out.
        assertFalse(parts.outside.hand("nope", "x", null, Download.Purpose.Share))
        assertFalse(parts.outside.hand("../files/servers.json", "x", null, Download.Purpose.Share))
        // Save asks Android where, which needs the app in front.
        assertFalse(parts.outside.hand("dl-1a", "report.pdf", "application/pdf", Download.Purpose.Save))
    }

    @Test fun `VS-28 only web addresses go to the browser`() {
        val parts = Kit.parts()
        val app = shadowOf(context)
        for (bad in listOf("javascript:alert(1)", "intent://x#Intent;end", "file:///etc/hosts", "content://x/y", "nebrio://join#x", "https://")) {
            parts.outside.openWeb(bad)
            assertNull(bad, app.nextStartedActivity)
        }
        parts.outside.openWeb("https://example.com/a")
        val i = app.nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, i.action)
        assertTrue(i.hasCategory(Intent.CATEGORY_BROWSABLE))
        assertEquals("https://example.com/a", i.dataString)
        parts.outside.openInApp("http://example.com/")
        assertNull("the viewer opens only https", app.nextStartedActivity)
        parts.outside.openInApp("https://127.0.0.1:6327/p")
        assertEquals(PageActivity::class.java.name, app.nextStartedActivity.component!!.className)
        assertNotNull(PhoneOutside.webAddress("http://example.com"))
    }

    @Test fun `CS-36 every file the app has written is one the core names, or the mark that the folder is its own`() {
        val phone = Kit.phone()
        val paired = Paired(phone)
        try {
            phone.app.debugLog.switchOn(); paired.ask()
            nebrio.testing.eventually("kept") { File(phone.parts.folders.files, "home-arrivals.json").isFile && File(phone.parts.folders.files, "servers.json").isFile }
            val names = phone.parts.folders.files.list()!!.filterNot { ".tmp-" in it }   // one being written this moment
            assertEquals(emptyList<String>(), names.filterNot(nebrio.platform.KeptOutOfBackups::file))
            assertEquals(emptyList<String>(), phone.parts.folders.blobs.list()!!.filterNot(nebrio.platform.KeptOutOfBackups::blob))
        } finally { paired.close() }
    }

    @Test fun `CS-35 a phone has no tray, and nothing is told for one`() {
        val phone = Kit.phone(); val paired = Paired(phone)
        try {
            paired.ask()
            nebrio.testing.eventually("told as a notification") { phone.app.home.alerts.notifications.value.any { it.id == paired.askNotification } }
            assertFalse(phone.parts.notifications.trayAvailable)
            assertTrue(phone.app.home.alerts.desktop.value.isEmpty())
        } finally { paired.close() }
    }
}
