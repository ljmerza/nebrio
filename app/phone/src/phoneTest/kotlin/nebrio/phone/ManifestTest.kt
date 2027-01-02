package nebrio.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.w3c.dom.Element
import org.xmlpull.v1.XmlPullParser
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

/**
 * Reads what the build made of all manifests, ours and the libraries'. Closed that should be closed: backups, moving to
 * another phone, plain http, storage, and every part that nobody outside calls. The service has its type.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35, 36])
class ManifestTest {
    private val android = "http://schemas.android.com/apk/res/android"

    /** The app's merged manifest (not the test's, which adds the test kit's own activities). */
    private val merged: Element by lazy {
        val f = listOf(
            "build/intermediates/merged_manifests/debug/processDebugManifest/AndroidManifest.xml",
            "build/intermediates/merged_manifest/debug/processDebugMainManifest/AndroidManifest.xml",
        ).map(::File).firstOrNull { it.isFile } ?: error("no merged manifest: the build makes it before the tests")
        DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }.newDocumentBuilder().parse(f).documentElement
    }

    private fun Element.all(tag: String): List<Element> = getElementsByTagName(tag).let { l -> (0 until l.length).map { l.item(it) as Element } }
    private fun Element.a(name: String): String? = getAttributeNS(android, name).takeIf { hasAttributeNS(android, name) }
    private val application get() = merged.all("application").single()

    @Test fun `CS-36 nothing backed up, nothing moved to another phone, no cleartext`() {
        assertEquals("false", application.a("allowBackup"))
        assertEquals("@xml/backup_rules", application.a("fullBackupContent"))
        assertEquals("@xml/data_extraction_rules", application.a("dataExtractionRules"))
        assertEquals("false", application.a("usesCleartextTraffic"))
        assertEquals("@xml/network_security_config", application.a("networkSecurityConfig"))
        assertEquals("true", application.a("enableOnBackInvokedCallback"))
        assertEquals("nebrio.phone.PhoneProcess", application.a("name"))
    }

    private fun xml(id: Int): List<Pair<String, Map<String, String>>> {
        val p = Kit.context.resources.getXml(id)
        val out = mutableListOf<Pair<String, Map<String, String>>>()
        while (p.next() != XmlPullParser.END_DOCUMENT) {
            if (p.eventType != XmlPullParser.START_TAG) continue
            out += p.name to (0 until p.attributeCount).associate { p.getAttributeName(it) to p.getAttributeValue(it) }
        }
        return out
    }

    @Test fun `CS-36 the rules leave out every place, for the cloud and for moving to a new phone (Android 12+), and for Android 10-11`() {
        val domains = setOf("root", "file", "database", "sharedpref", "external")
        val rules = xml(R.xml.data_extraction_rules)
        for (section in listOf("cloud-backup", "device-transfer")) {
            val start = rules.indexOfFirst { it.first == section }
            assertTrue(section, start >= 0)
            val end = rules.drop(start + 1).indexOfFirst { it.first != "exclude" }.let { if (it < 0) rules.size else start + 1 + it }
            val excluded = rules.subList(start + 1, end).map { it.second["domain"] }.toSet()
            assertEquals(section, domains, excluded)
            assertFalse(rules.subList(start + 1, end).any { it.first == "include" })
        }
        val old = xml(R.xml.backup_rules)
        assertEquals(domains, old.filter { it.first == "exclude" }.map { it.second["domain"] }.toSet())
        // Cleartext refused everywhere, and nobody trusted for a certificate, not the system's list either: the app keeps its own pins.
        val nsc = xml(R.xml.network_security_config)
        assertEquals("false", nsc.first { it.first == "base-config" }.second["cleartextTrafficPermitted"])
        assertFalse(nsc.any { it.first == "certificates" })
        assertFalse(nsc.any { it.first == "domain-config" })
        assertTrue(nsc.any { it.first == "trust-anchors" })
    }

    @Test fun `CS-29 only what must be exported is, and everything else needs Android's own permission`() {
        val parts = listOf("activity", "activity-alias", "service", "receiver", "provider").flatMap { application.all(it) }
        val exported = parts.filter { it.a("exported") == "true" }.associate { it.a("name")!! to it.a("permission") }
        // ui-test's ComponentActivity is in debug builds only (debugImplementation); release has none of it.
        val ours = exported.filterKeys { it != "androidx.activity.ComponentActivity" }
        assertEquals(setOf("nebrio.phone.PhoneActivity", "nebrio.phone.WidgetProvider", "androidx.profileinstaller.ProfileInstallReceiver"), ours.keys)
        assertEquals("android.permission.BIND_APPWIDGET", ours["nebrio.phone.WidgetProvider"])
        assertEquals("android.permission.DUMP", ours["androidx.profileinstaller.ProfileInstallReceiver"])
        // What the main activity takes from outside: the launcher, a pairing link, a share. Nothing else.
        val main = parts.single { it.a("name") == "nebrio.phone.PhoneActivity" }
        val actions = main.all("action").map { it.a("name") }.toSet()
        assertEquals(setOf("android.intent.action.MAIN", "android.intent.action.VIEW", "android.intent.action.SEND", "android.intent.action.SEND_MULTIPLE"), actions)
        val data = main.all("data")
        assertEquals(setOf("nebrio"), data.mapNotNull { it.a("scheme") }.toSet())
        assertEquals(setOf("join"), data.mapNotNull { it.a("host") }.toSet())
        // Each of the app's own parts that must not be reached from outside isn't.
        for (n in listOf("nebrio.phone.PageActivity", "nebrio.phone.KeepAliveService", "nebrio.phone.AnswerReceiver",
            "nebrio.phone.InstallReceiver", "nebrio.phone.StartAgainReceiver", "androidx.core.content.FileProvider")) {
            assertEquals(n, "false", parts.single { it.a("name") == n }.a("exported"))
        }
        assertEquals("true", parts.single { it.a("name") == "androidx.core.content.FileProvider" }.a("grantUriPermissions"))
    }

    @Test fun `the lasting service's type, and the permissions it needs, no storage permission at all`() {
        val service = application.all("service").single { it.a("name") == "nebrio.phone.KeepAliveService" }
        assertEquals("specialUse", service.a("foregroundServiceType"))
        assertTrue(service.all("property").any { it.a("name") == "android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" && !it.a("value").isNullOrBlank() })
        val permissions = merged.all("uses-permission").map { it.a("name")!! }.toSet()
        for (p in listOf("FOREGROUND_SERVICE", "FOREGROUND_SERVICE_SPECIAL_USE", "POST_NOTIFICATIONS", "RECEIVE_BOOT_COMPLETED", "INTERNET", "RECORD_AUDIO", "USE_BIOMETRIC"))
            assertTrue(p, "android.permission.$p" in permissions)
        for (p in listOf("READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "MANAGE_EXTERNAL_STORAGE",
            "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "READ_CONTACTS", "QUERY_ALL_PACKAGES", "SYSTEM_ALERT_WINDOW"))
            assertFalse(p, "android.permission.$p" in permissions)
        // The camera and microphone are wanted, not needed: the app installs on phones without them.
        val features = merged.all("uses-feature").associate { it.a("name") to it.a("required") }
        assertEquals("false", features["android.hardware.camera.any"])
    }

    @Test fun `the app is Nebrio, with the id it is installed over by, and a number above every earlier one`() {
        assertEquals("io.github.ljmerza.nebrio.trial", merged.getAttribute("package"))   // The build to try stands beside it.
        assertTrue("android:label=\"Nebrio\"" in File("src/main/AndroidManifest.xml").readText())
        assertEquals("the build to try says which it is", "Nebrio trial", Kit.context.applicationInfo.loadLabel(Kit.context.packageManager).toString())
        val version = merged.a("versionName")!!.split('.').map(String::toInt)
        assertEquals(version[0] * 1_000_000 + version[1] * 1_000 + version[2], merged.a("versionCode")!!.toInt())
        assertTrue(merged.a("versionCode")!!.toInt() >= 1_000_000)
        assertTrue("\"io.github.ljmerza.nebrio\"" in File("build.gradle.kts").readText())
    }

    @Test fun `what the system and other apps know the app by is its own name throughout`() {
        assertEquals("nebrio.phone", R::class.java.name.substringBeforeLast('.'))
        assertEquals(setOf("io.github.ljmerza.nebrio.trial.lent"), application.all("provider").filter { it.a("name") == "androidx.core.content.FileProvider" }.map { it.a("authorities") }.toSet())
        assertEquals("the one the code builds", PhoneOutside.authority(Kit.context), application.all("provider").single { it.a("name") == "androidx.core.content.FileProvider" }.a("authorities"))
        for (part in listOf("activity", "service", "receiver").flatMap { application.all(it) }.mapNotNull { it.a("name") }.filter { !it.startsWith("androidx.") }) assertTrue(part, part.startsWith("nebrio.phone."))
        for (known in listOf(Notifier.ChannelAsks, Notifier.ChannelWaiting, Notifier.ChannelNews, Notifier.ChannelAccounts, Notifier.ChannelUpdates, Notifier.ChannelKeepAlive, Identity.KeyAlias))
            assertTrue(known, known.startsWith("nebrio-phone-"))
        for (said in listOf(PhoneActivity.ActionArrive, PhoneActivity.ActionStanding, AnswerReceiver.ActionAnswer, AnswerReceiver.ActionReply, AnswerReceiver.ActionMoreTime, AnswerReceiver.ActionPutAway, AnswerReceiver.ActionDisconnect, AnswerReceiver.ActionWidget, WidgetProvider.ActionRedraw))
            assertTrue(said, Regex("nebrio\\.phone\\.[A-Z_]+").matches(said))
    }
}
