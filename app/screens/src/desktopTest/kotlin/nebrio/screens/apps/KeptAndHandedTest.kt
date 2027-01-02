package nebrio.screens.apps

import nebrio.platform.InMemoryFileStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What both apps keep and hand on alike (the joined `nebrio.screens.apps`): their own small files, and files' names and kinds. */
class KeptAndHandedTest {
    @Test fun `an app's small file is written whole and read back, a broken one is nothing`() {
        val store = InMemoryFileStore()
        Kept.write(store, "window.json", mapOf("x" to 10, "big" to 5_000_000_000L, "maximized" to true, "name" to "attic"))
        val o = Kept.read(store, "window.json")!!
        assertEquals(10L, Kept.long(o, "x")); assertEquals(5_000_000_000L, Kept.long(o, "big"))
        assertEquals(true, Kept.bool(o, "maximized")); assertEquals("attic", Kept.str(o, "name"))
        assertNull(Kept.str(o, "x"))
        store.write("broken.json", "{nope".encodeToByteArray())
        assertNull(Kept.read(store, "broken.json")); assertNull(Kept.read(store, "missing.json"))
    }

    @Test fun `the app's mark is made once and kept, and a broken one made again`() {
        val store = InMemoryFileStore()
        var n = 0
        val random: (ByteArray) -> Unit = { b -> for (i in b.indices) b[i] = (n++).toByte() }
        val id = Kept.appMark(store, random)
        assertEquals("app-0001020304050607", id)
        assertEquals(id, Kept.appMark(store, random))
        Kept.write(store, Kept.InstallationFile, mapOf("appMark" to "../../etc"))
        assertTrue(Regex("app-[0-9a-f]{16}").matches(Kept.appMark(store, random)))
    }

    @Test fun `a name from outside is safe as a file name on every system`() {
        assertEquals("report.pdf", Handed.cleanName("/home/x/report.pdf"))
        assertEquals("report.pdf", Handed.cleanName("C:\\Users\\x\\report.pdf"))
        assertEquals("ab.txt", Handed.cleanName("a\u0000<b>.txt"))
        assertEquals("hidden", Handed.cleanName("...hidden"))
        assertEquals("_CON.txt", Handed.cleanName("CON.txt")); assertEquals("_com1", Handed.cleanName("com1"))
        assertEquals("file", Handed.cleanName("../")); assertEquals("download", Handed.cleanName("", "download"))
        // As the server cuts a long one: the beginning, a sign, the end.
        Handed.cleanName("b".repeat(80) + "notes of the 27th of December.tar.gz").let { assertEquals(72, it.length); assertEquals("b".repeat(44) + "~", it.take(45)); assertTrue(it.endsWith("27th of December.tar.gz")) }
        "x".repeat(72).let { assertEquals(it, Handed.cleanName(it)) }
    }

    @Test fun `kinds by name and by first bytes, photos, fresh names and room`() {
        assertEquals("image/jpeg", Handed.typeOfName("IMG.JPG")); assertEquals("text/plain", Handed.typeOfName("notes.md"))
        assertEquals(Handed.Unknown, Handed.typeOfName("archive.xyz"))
        assertEquals("image/jpeg", Handed.sniff(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte())))
        assertEquals("image/png", Handed.sniff(byteArrayOf(0x89.toByte()) + "PNG\r\n".encodeToByteArray()))
        assertEquals("image/gif", Handed.sniff("GIF89a".encodeToByteArray()))
        assertEquals("image/webp", Handed.sniff("RIFF\u0000\u0000\u0000\u0000WEBP".encodeToByteArray()))
        assertEquals("image/heic", Handed.sniff("\u0000\u0000\u0000\u0018ftypheic".encodeToByteArray()))
        assertNull(Handed.sniff(byteArrayOf(1, 2))); assertNull(Handed.sniff(ByteArray(0)))
        assertTrue(Handed.isPhoto("image/jpeg") && Handed.isPhoto("image/heic")); assertFalse(Handed.isPhoto("image/png"))
        val name = Handed.freshName({ it.fill(0xab.toByte()) })
        assertEquals("ab".repeat(12), name)
        assertTrue(Handed.roomFor(10, Handed.Margin + 10)); assertFalse(Handed.roomFor(10, Handed.Margin + 9))
    }
}
