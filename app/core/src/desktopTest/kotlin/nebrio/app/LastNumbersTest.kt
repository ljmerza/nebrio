package nebrio.app

import nebrio.home.WordsServers
import nebrio.manage.testing.Bed
import nebrio.model.device.LastScreen
import nebrio.platform.AppPlatform
import nebrio.platform.KeptOutOfBackups
import nebrio.platform.OwnerHand
import nebrio.testing.eventually
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The design's numbers no piece's test named: CS-36, AS-17, AS-18. */
class LastNumbersTest {
    @Test fun `CS-36 every name the app writes is named for the platform to keep out of backups, and nothing else is`() {
        // Each kind of file and blob the pieces write (the whole-day test checks a real day's set against the same list).
        val written = listOf("nebrio-phone", "servers.json", "connection-log.json", "picture-s-8cec9a0163d9ec4b.json", "outbox-s-8cec9a0163d9ec4b.json",
            "home.json", "talk-prompts.json", "talk-choices-s-1.json", "talk-commands-s-1.json", "talk-chat-s-1-0a1b.json",
            "manage-appupdate.json", "manage-viewer.json", "manage-debuglog.json", "manage-crashes.json", "manage-downloads.json",
            "home.json.damaged-1797238800000", "servers.json.damaged-12")
        written.forEach { assertTrue(it, KeptOutOfBackups.file(it)) }
        listOf("debug-log.txt", "view-0a1b2c3d4e5f", "dl-00ff00ff00ff", "app-80400.apk").forEach { assertTrue(it, KeptOutOfBackups.blob(it)) }
        // A name nobody writes is not covered by accident.
        listOf("notes.txt", "home.json.bak", "manage-other.json", "../servers.json").forEach { assertFalse(it, KeptOutOfBackups.file(it)) }
        listOf("app-x.apk", "debug-log.txt.old").forEach { assertFalse(it, KeptOutOfBackups.blob(it)) }
    }

    @Test fun `AS-17 a server's page says what to check on the computer if this phone is lost, also while it is away`() {
        Bed().use { b ->
            b.home.servers.openPage(b.key)
            eventually("page") { b.home.servers.picture.value.page != null }
            val said = b.home.servers.picture.value.page!!.lostPhone!!
            for (thing in listOf("Remove it at the computer", "hooks", "helper commands", "MCP servers", "plugins", "environment variables", "rules"))
                assertTrue(thing, said.contains(thing))
            assertEquals(WordsServers.lostPhone(desktop = false), said)
            b.g.refuse(); b.live.drop()
            eventually("away") { b.app.connections.view(b.key)?.value?.live == false }
            eventually("still said") { b.home.servers.picture.value.page?.lostPhone == WordsServers.lostPhone(desktop = false) }
            assertEquals(LastScreen.Screen.ServerPage(b.key), b.app.screen.value)
        }
    }

    @Test fun `AS-18 only the owner's hand can ask for a finger or the screen lock, and signing an agent in never does`() {
        // The platform's parts are all the app can reach (App is made from them alone). Only [OwnerHand] can put the
        // system's own question, for the few things SAFETY gives it (TS-19, TS-26, TS-31); who asks through it is held in
        // AppWindowTest. The phone's own lock is only read (CS-34, VS-18).
        val words = Regex("biometric|fingerprint|authenticat|credential|unlock|pin\\b|passcode|lockscreen|requirelock", RegexOption.IGNORE_CASE)
        val parts = AppPlatform::class.java.declaredFields.map { it.type }.filter { it.isInterface }
        assertTrue(parts.size >= 15)
        val asks = parts.flatMap { p -> p.methods.map { "${p.simpleName}.${it.name}" } }.filter { words.containsMatchIn(it.substringAfter('.')) }
        assertEquals(emptyList<String>(), asks)
        assertEquals(listOf(OwnerHand::class.java), parts.filter { p -> p.methods.any { it.name == "sure" } })
        // And the one place the lock is read: a locked phone is shown less (CS-34), never asked to unlock by the app.
        assertTrue(nebrio.platform.Device::class.java.methods.any { it.name == "getLocked" })
    }
}
