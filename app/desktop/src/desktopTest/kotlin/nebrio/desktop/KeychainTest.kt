package nebrio.desktop

import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import nebrio.model.connection.KeychainTrouble
import nebrio.platform.KeychainException
import nebrio.platform.KeychainLockedException
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Base64

/** The key in the system's keychain, by its own program, never on a command line; locked or refusing is waited for; a file only where there is none. */
class KeychainTest {
    private val s = Substitutes()
    @After fun done() = s.close()

    private val folder = java.io.File(s.root, "keys").toPath()
    private fun door(k: Keychain) = KeychainDoor(k, KeyFile(folder))
    private fun door(system: SystemKind = SystemKind.Linux, timeout: Long? = null) = door(if (timeout == null) Keychain.forSystem(s.programs(system)) else SecretToolKeychain(s.programs(timeout = timeout), timeout))
    /** As after a start of the app: nothing of the key in memory. */
    private fun KeychainDoor.anew() = DesktopKeys(this)
    private val alias = Identity.KeyAlias
    private fun events(door: KeychainDoor): MutableList<KeychainEvent> {
        val got = java.util.concurrent.CopyOnWriteArrayList<KeychainEvent>()
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined)
        scope.launch(start = kotlinx.coroutines.CoroutineStart.UNDISPATCHED) { door.events.collect { got += it } }
        return got
    }
    private suspend fun turnedDown(why: Trouble, what: String = "", ask: suspend () -> Any?) {
        try { ask() } catch (e: KeychainException) { assertEquals(what, why, e.trouble); assertEquals(what, why == Trouble.Locked, e is KeychainLockedException); return }
        fail("answered: $what")
    }
    /** The private half as it would stand in a text, whoever wrote it there. */
    private fun privateHalf(k: nebrio.platform.DeviceKey) = Base64.getEncoder().encodeToString(k.privateKey.encoded).let { it.substring(it.length / 2 - 12, it.length / 2 + 12) }

    /** Every system's keychain, through its stand-in, keeps the key and gives it back, and never sees it as an argument. */
    private fun keepsAndGivesBack(system: SystemKind) = runBlocking {
        val door = door(system)
        val made = door.anew().keyPair(alias)
        door.anew().existing(alias)!!.let { assertEquals(made.publicKey, it.publicKey); assertEquals(made.privateKey, it.privateKey) }
        val all = s.allArguments()
        assertFalse("never an argument ($system)", "nb1." in all || privateHalf(made) in all)
        assertFalse("in the keychain, not in a file", door.inFile.value)
        door.anew().delete(alias)
        assertNull("taken away", door.anew().existing(alias))
        assertNull(door.state.value)
    }

    @Test fun `Linux - secret-tool keeps the key, given on stdin, and gives it back`() { s.secretTool(); keepsAndGivesBack(SystemKind.Linux); assertTrue(s.stdin("secret-tool").startsWith("nb1.")) }
    @Test fun `macOS - security -i takes the command on stdin`() { s.security(); keepsAndGivesBack(SystemKind.Mac); assertTrue(s.stdin("security").startsWith("add-generic-password -U -s nebrio-desktop")) ; assertEquals("-i", s.calls("security").first { "find" !in it }) }
    @Test fun `Windows - PowerShell gets the whole script and value on stdin, kept on this computer only`() {
        s.powershell(); keepsAndGivesBack(SystemKind.Windows)
        val script = java.io.File(s.state, "powershell.script").readText()
        assertTrue("persist local machine, never roaming", script.contains("c.Persist = 2"))
        assertEquals(listOf("-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command -"), s.calls("powershell").distinct())
    }

    @Test fun `a locked keychain is waiting, never gone, and is said - and no other key is made`() = runBlocking {
        s.secretTool()
        val door = door()
        val got = events(door)
        val key = door.anew().keyPair(alias)
        s.mode("secret-tool", "locked")
        turnedDown(Trouble.Locked) { door.anew().existing(alias) }
        assertEquals(KeychainTrouble.Locked, door.state.value)
        assertEquals(KeychainEvent(Trouble.Locked, KeychainEvent.Doing.Reading), got.last())
        turnedDown(Trouble.Locked) { door.anew().keyPair(alias) }
        // Unlocked: the same key, nothing was lost.
        s.mode("secret-tool", "ok")
        assertEquals(key.publicKey, door.anew().keyPair(alias).publicKey)
        assertNull(door.state.value)
    }

    /** No Secret Service answers, or its program isn't there: both are "no keychain". */
    private fun without(system: SystemKind, nobody: () -> Unit) = runBlocking {
        nobody()
        val d = door(system)
        d.look(); assertFalse(d.inFile.value)
        val key = d.anew().keyPair(alias)
        assertTrue("it is said", d.inFile.value)
        assertNull("nothing waits for a keychain", d.state.value)
        // A new start over the same folder: said again, and the same key.
        val again = door(system)
        again.look(); assertTrue(again.inFile.value)
        assertEquals(key.publicKey, again.anew().existing(alias)!!.publicKey)
        // Its owner's alone, in a folder of its owner's alone.
        val kept = java.nio.file.Files.list(folder).use { it.toList() }.single()
        assertEquals("rw-------", java.nio.file.attribute.PosixFilePermissions.toString(java.nio.file.Files.getPosixFilePermissions(kept)))
        assertEquals("rwx------", java.nio.file.attribute.PosixFilePermissions.toString(java.nio.file.Files.getPosixFilePermissions(folder)))
        again.anew().delete(alias)
        assertNull(door(system).anew().existing(alias))
        val left = door(system); left.look()
        assertFalse("nothing secret is left in it", left.inFile.value)
    }

    @Test fun `CS-6 no Secret Service - the key goes to a file only its owner can read, and it is said`() = without(SystemKind.Linux) { s.secretTool(); s.mode("secret-tool", "nodaemon") }
    @Test fun `no keychain program on Linux, a Mac or Windows - a file, said`() {
        without(SystemKind.Linux) { }; without(SystemKind.Mac) { }; without(SystemKind.Windows) { }
    }

    @Test fun `a keychain that is away for a while isn't one that never was - no key is made anew beside the one in it`() = runBlocking {
        s.secretTool()
        val key = door().anew().keyPair(alias)
        s.mode("secret-tool", "nodaemon")
        val away = door()
        turnedDown(Trouble.Missing) { away.anew().keyPair(alias) }
        turnedDown(Trouble.Missing) { away.anew().existing(alias) }
        assertEquals(KeychainTrouble.Missing, away.state.value)
        s.mode("secret-tool", "ok")
        assertEquals(key.publicKey, away.anew().existing(alias)!!.publicKey)
    }

    @Test fun `only where there is none - locked, refusing, hung or lying never puts the key in a file`() = runBlocking {
        s.secretTool()
        for ((mode, why) in listOf("locked" to Trouble.Locked, "lie" to Trouble.Lying, "hang" to Trouble.Silent)) {
            s.mode("secret-tool", mode)
            val d = door(timeout = 800)
            turnedDown(why, mode) { d.keep("key:$alias", "a key", byteArrayOf(1, 2, 3)) }
            assertFalse(d.inFile.value)
        }
        assertTrue(folder.toFile().walkTopDown().filter { it.isFile }.none { "nb1." in it.readText() })
    }

    @Test fun `a file of keys that is damaged is said, never taken for empty and written over`() = runBlocking {
        java.nio.file.Files.createDirectories(folder)
        val torn = "{\"key:$alias\": \"nb1.AA"
        val f = folder.resolve("keys.json").also { java.nio.file.Files.writeString(it, torn) }
        val d = door()
        turnedDown(Trouble.Lying) { d.anew().keyPair(alias) }
        turnedDown(Trouble.Lying) { d.anew().existing(alias) }
        assertEquals(torn, java.nio.file.Files.readString(f))
    }

    @Test fun `a keychain program that hangs is stopped in time and taken as not answering`() = runBlocking {
        s.secretTool(); s.mode("secret-tool", "hang")
        val p = s.programs(timeout = 800)
        val t0 = System.nanoTime()
        turnedDown(Trouble.Silent) { door(SecretToolKeychain(p, 800)).anew().existing(alias) }
        assertTrue("stopped in time", System.nanoTime() - t0 < 5_000_000_000L)
        assertEquals(0, p.runningCount())
    }

    @Test fun `a keychain that keeps something else is caught at once, and no key is used that it doesn't have`() = runBlocking {
        s.secretTool(); s.mode("secret-tool", "lie")
        val keys = door().anew()
        turnedDown(Trouble.Lying) { keys.keyPair(alias) }
        turnedDown(Trouble.Lying, "not held in memory either") { keys.existing(alias) }
    }

    @Test fun `a keychain that gives back something else is not used, and nothing is taken for gone`() = runBlocking {
        s.secretTool()
        val door = door()
        val got = events(door)
        door.anew().keyPair(alias)
        s.mode("secret-tool", "garble")
        turnedDown(Trouble.Lying) { door.anew().existing(alias) }
        assertEquals(Trouble.Lying, got.last().trouble)
    }

    @Test fun `macOS - a locked keychain and a write that says nothing but fails`() = runBlocking {
        s.security()
        val door = door(SystemKind.Mac)
        door.anew().keyPair(alias)
        for (mode in listOf("locked", "putaway")) { s.mode("security", mode); turnedDown(Trouble.Locked, mode) { door.anew().existing(alias) } }
        s.mode("security", "quietfail")
        try { door.anew().keyPair("another"); fail("a failed write taken as kept") } catch (_: KeychainException) { }
    }

    @Test fun `Windows - an error code and a lie`() = runBlocking {
        s.powershell()
        val door = door(SystemKind.Windows)
        door.anew().keyPair(alias)
        s.mode("powershell", "lie")
        try { door.anew().existing(alias); fail() } catch (_: KeychainException) { }
        s.mode("powershell", "error")
        try { door.anew().keyPair("another"); fail() } catch (_: KeychainException) { }
    }

    @Test fun `CS-6 the device key is made once, kept, and read back the same after a restart`() = runBlocking {
        s.secretTool()
        val keys = DesktopKeys(door(Keychain.forSystem(s.programs())))
        assertNull(keys.existing(Identity.KeyAlias))
        val k = keys.keyPair(Identity.KeyAlias)
        assertEquals(k.publicKey, keys.keyPair(Identity.KeyAlias).publicKey)
        // A new app over the same keychain: the same key, which still signs.
        val again = DesktopKeys(door(Keychain.forSystem(s.programs()))).existing(Identity.KeyAlias)!!
        assertEquals(k.publicKey, again.publicKey)
        val sig = java.security.Signature.getInstance("SHA256withECDSA").apply { initSign(again.privateKey); update(byteArrayOf(1, 2, 3)) }.sign()
        assertTrue(java.security.Signature.getInstance("SHA256withECDSA").apply { initVerify(k.publicKey); update(byteArrayOf(1, 2, 3)) }.verify(sig))
        val pkcs8 = Base64.getEncoder().encodeToString(k.privateKey.encoded)
        assertFalse("the key is never an argument", s.allArguments().contains(pkcs8))
        keys.delete(Identity.KeyAlias)
        assertNull(DesktopKeys(door(Keychain.forSystem(s.programs()))).existing(Identity.KeyAlias))
    }

    @Test fun `the seal tells a value that was changed`() {
        val v = KeychainDoor.seal("a", byteArrayOf(1, 2, 3))
        assertArrayEquals(byteArrayOf(1, 2, 3), KeychainDoor.unseal("a", v))
        assertNull(KeychainDoor.unseal("b", v))
        assertNull(KeychainDoor.unseal("a", v.replace('A', 'B')))
        assertNull(KeychainDoor.unseal("a", "plain text"))
    }
}
