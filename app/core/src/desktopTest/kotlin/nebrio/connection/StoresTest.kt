package nebrio.connection

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import nebrio.model.common.ClockOffset
import nebrio.model.common.ServerKey
import nebrio.model.wire.Decoded
import nebrio.model.wire.ServerEvent
import nebrio.model.wire.Interpreter
import nebrio.testing.Fixtures
import nebrio.testing.waitReal
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class StoresTest {
    private fun dir(name: String): File = File("build/test-files/$name-${System.nanoTime()}").also { it.mkdirs() }

    @Test fun `the directory store writes whole files, sets damaged ones aside, and cleans up what a stop left`() {
        val d = dir("store")
        val st = DirectoryFileStore(d.toPath())
        st.write("a.json", "one".toByteArray())
        st.write("a.json", "two".toByteArray())
        assertArrayEquals("two".toByteArray(), st.read("a.json"))
        // A stop between the file beside and the rename leaves the old one whole.
        val stopping = DirectoryFileStore(d.toPath()) { step -> if (step == "rename") throw StoppedException() }
        runCatching { stopping.write("a.json", "three".toByteArray()) }
        assertArrayEquals("two".toByteArray(), DirectoryFileStore(d.toPath()).read("a.json"))
        assertEquals(listOf("a.json"), DirectoryFileStore(d.toPath()).list().filter { !it.contains("damaged") })
        st.setAside("a.json", 5)
        assertNull(st.read("a.json"))
        assertTrue(st.list().any { it.startsWith("a.json.damaged") })
        st.delete("nothing")
        val perms = runCatching { Files.getPosixFilePermissions(d.toPath().resolve(st.list().first())) }.getOrNull()
        if (perms != null) assertFalse(perms.any { it.name.startsWith("OTHERS") || it.name.startsWith("GROUP") })
    }

    @Test fun `a write that fails leaves the old file and nothing beside it`() {
        val d = dir("full")
        val st = DirectoryFileStore(d.toPath()) { step -> if (step == "fsync" && File(d, "a.json").exists()) throw java.io.IOException("No space left on device") }
        st.write("a.json", "one".toByteArray())
        repeat(3) { assertTrue(runCatching { st.write("a.json", ByteArray(1000)) }.exceptionOrNull() is java.io.IOException) }
        assertArrayEquals("one".toByteArray(), st.read("a.json"))
        assertEquals("a full disk isn't filled further", listOf("a.json"), d.list()!!.toList())
    }

    /** What the file gives back is held to what the app showed, event by event: two ways to the same picture. */
    @Test fun `after a restart every event has left the picture as it was on the screen`() {
        val names = Fixtures.dir.list()!!.filter { it.endsWith(".json") && !it.contains(".request") && !it.contains(".answer") }.map { it.removeSuffix(".json") }.sorted()
        val snapshots = names.filter { it == "snapshot" || it.startsWith("snapshot~") }
        val events = names.map { it to Fixtures.obj(it) }.filter { (_, o) -> "seq" in o.members && (o.members["type"] as? nebrio.model.wire.JsonString)?.value.let { t -> t != null && t != "snapshot" && t != "answer" } }
        assertTrue("${events.size} events", events.size > 50)
        for (snap in snapshots) {
            val text = Fixtures.text(snap)
            val first = (Interpreter.readEvent(text) as? Decoded.Ok)?.value as? ServerEvent.Snapshot ?: continue
            val files = InMemoryFileStore(); val key = ServerKey("s-loft")
            val cache = PictureCache(files, key)
            cache.snapshot(text, 1000)
            var shown = Pictures.begunFrom(first, 1000, ClockOffset(0))
            var seq = first.seq
            for ((name, o) in events) {
                o.members["seq"] = nebrio.testing.jnum(++seq)
                val t = nebrio.model.wire.Json.write(o)
                val e = (Interpreter.readEvent(t) as? Decoded.Ok)?.value ?: continue
                shown = Pictures.apply(shown, e, 1000 + seq)
                cache.event(t, 1000 + seq); cache.flush()
                // An agent's sign-in under way is never on disk (STORAGE §3).
                val expected = shown.copy(accounts = shown.accounts?.map { it.copy(accounts = it.accounts.map { a -> a.copy(signingIn = null) }, isolated = it.isolated?.copy(signingIn = null)) })
                val back = PictureCache(files, key).load(ClockOffset(0))
                assertEquals("$snap, then $name", expected.sessions.keys.toList(), back?.sessions?.keys?.toList())
                assertEquals("$snap, then $name", expected, back)
            }
        }
    }

    @Test fun `fields a newer version wrote are kept when the server list is rewritten`() {
        val files = InMemoryFileStore()
        val clock = VirtualClock(1_797_000_000_000)
        val rec = nebrio.model.connection.ServerRecord(
            key = ServerKey("s-loft"), serverId = nebrio.model.common.ServerId("srv-loft"), pairedName = "Loft", lastName = null,
            machine = nebrio.model.connection.MachineKind.Unknown, pins = listOf(nebrio.model.connection.ServerRecord.Pin("ab", null, 2_000_000_000_000)),
            directAddresses = listOf(nebrio.model.connection.Address("127.0.0.1", 7000)), pairedAddress = null,
            deviceId = nebrio.model.common.DeviceId("d-1"),
            certificate = nebrio.model.connection.ServerRecord.DeviceCertificate(byteArrayOf(4, 8), 2_000_000_000_000, 1_990_000_000_000), pairedAt = 1, ordinal = 0, unpairedAt = null, disconnectedAt = null,
        )
        ServerStore(files, clock).save(listOf(rec), emptyMap(), emptyList())
        val root = nebrio.model.wire.Json.parse(String(files.read(ServerStore.FILE)!!)) as nebrio.model.wire.JsonObject
        root.members["fromNewer"] = nebrio.model.wire.JsonString("yes")
        ((root.members["servers"] as nebrio.model.wire.JsonArray).items.single() as nebrio.model.wire.JsonObject).members["colour"] = nebrio.model.wire.JsonString("teal")
        files.plant(ServerStore.FILE, nebrio.model.wire.Json.write(root).toByteArray())
        val store = ServerStore(files, clock)
        val saved = store.load()
        assertFalse(saved.damaged)
        store.save(saved.records.map { it.copy(lastName = "Loft by the river") }, emptyMap(), emptyList())
        val after = nebrio.model.wire.Json.parse(String(files.read(ServerStore.FILE)!!)) as nebrio.model.wire.JsonObject
        assertEquals(nebrio.model.wire.JsonString("yes"), after.members["fromNewer"])
        val server = (after.members["servers"] as nebrio.model.wire.JsonArray).items.single() as nebrio.model.wire.JsonObject
        assertEquals(nebrio.model.wire.JsonString("teal"), server.members["colour"])
        assertEquals(nebrio.model.wire.JsonString("Loft by the river"), server.members["lastName"])
        assertEquals("Loft by the river", ServerStore(files, clock).load().records.single().lastName)
    }

    @Test fun `the in-memory store stops between steps like a killed app`() {
        val st = InMemoryFileStore()
        st.write("x", byteArrayOf(1))
        st.stopAfterSteps(1)
        runCatching { st.write("x", byteArrayOf(2)) }
        val after = st.survivor()
        assertArrayEquals(byteArrayOf(1), after.read("x"))
        assertTrue(after.list().any { it.startsWith("x.tmp") })
    }

    @Test fun `the virtual clock wakes waits in time order and only when moved`() = runBlocking {
        val c = VirtualClock(1000)
        val order = java.util.concurrent.CopyOnWriteArrayList<Int>()
        val scope = CoroutineScope(Dispatchers.Default)
        val a = scope.async { c.delayUntil(3000); order += 3 }
        val b = scope.async { c.delayUntil(2000); order += 2 }
        assertTrue(waitReal(2000) { c.pendingWaits() == 2 })
        assertFalse(waitReal(100) { order.isNotEmpty() })
        c.advanceBy(1500)
        b.await()
        assertEquals(listOf(2), order.toList())
        c.advanceTo(3000)
        a.await()
        assertEquals(listOf(2, 3), order.toList())
        assertEquals(3000, c.now())
    }

    @Test fun `the clock offset is the median of the latest readings`() {
        val o = ClockOffsets()
        o.reading(1_000_500, 1_000_000)
        o.reading(1_000_400, 1_000_000)
        val off = o.reading(1_009_000, 1_000_000)
        assertEquals(ClockOffset(500), off)
    }

    @Test fun `the picture cache keeps the snapshot and the events after it`() {
        val files = InMemoryFileStore()
        val key = ServerKey("s-loft")
        val cache = PictureCache(files, key)
        val snap = Fixtures.text("snapshot")
        cache.snapshot(snap, 1000)
        val settled = Fixtures.obj("ask_settled").also { it.members["askId"] = nebrio.testing.jstr("asked-7b"); it.members["seq"] = nebrio.testing.jnum(2) }
        cache.event(nebrio.model.wire.Json.write(settled), 1001)
        cache.flush()
        val p = PictureCache(files, key).load(ClockOffset(0))
        assertNotNull(p)
        val choirbook = p!!.sessions[nebrio.model.common.SessionId("6b1f0e2a-choirbook")]!!
        assertEquals(2, choirbook.asks.size)
        PictureCache(files, key).delete()
        assertNull(PictureCache(files, key).load(ClockOffset(0)))
        // The snapshot fixture is read as a snapshot (sanity for the cache's input).
        assertTrue((Interpreter.readEvent(snap) as Decoded.Ok).value is ServerEvent.Snapshot)
    }

    @Test fun `T-9·5 a folder without this program's mark is emptied unread, one with it is left as it is`() {
        val files = InMemoryFileStore()
        val planted = listOf("servers.json", "installation.json", "connection-log.json", "some-other-file")
        planted.forEach { files.plant(it, "{\"format\":1,\"servers\":[]}".toByteArray()) }
        val read = java.util.concurrent.CopyOnWriteArrayList<String>()
        val watched = object : FileStore by files { override fun read(name: String): ByteArray? { read += name; return files.read(name) } }
        assertFalse(FolderMark.claim(watched))
        assertEquals("unread", emptyList<String>(), read.toList())
        assertEquals("nothing is kept aside either", listOf(FolderMark.FILE), files.list())
        files.write("servers.json", "mine".toByteArray())
        assertTrue(FolderMark.claim(watched))
        assertArrayEquals("mine".toByteArray(), files.read("servers.json"))
    }

    @Test fun `T-9·5 stopped half way, the next start empties the folder again`() {
        val files = InMemoryFileStore()
        listOf("a", "b", "c").forEach { files.plant(it, byteArrayOf(1)) }
        val stopping = object : FileStore by files { override fun delete(name: String) { if (name == "b") throw StoppedException(); files.delete(name) } }
        runCatching { FolderMark.claim(stopping) }
        assertFalse(FolderMark.FILE in files.list())
        assertFalse(FolderMark.claim(files))
        assertEquals(listOf(FolderMark.FILE), files.list())
    }

    @Test fun `a file of a later format is set aside whole, never read as damaged and never written over`() {
        val files = InMemoryFileStore()
        val later = "{\"format\":2,\"servers\":[{\"key\":\"s-1\"}]}".toByteArray()
        files.plant(ServerStore.FILE, later)
        val clock = VirtualClock(1_797_000_000_000)
        ServerStore(files, clock).run { assertTrue(load().damaged); save(emptyList(), emptyMap(), emptyList()) }
        assertArrayEquals(later, files.read(files.list().single { it.startsWith("${ServerStore.FILE}.damaged") }))
    }

    @Test fun `each timing holds what its reason says`() {
        val t = Timings()
        // Counted from the moment it broke, whatever the tries before took; four of them within the half minute until it is said.
        var at = 0L; val tries = (1..9).map { t.nextTry(0, at).also { next -> at = next } }
        assertEquals(listOf(3_000L, 6_000L, 12_000L, 24_000L, 48_000L, 96_000L, 192_000L, 492_000L, 792_000L), tries)
        assertEquals("a try that took long passes over the moments it missed", 48_000L, t.nextTry(0, 24_500))
        assertEquals(30_000L, t.offlineAfterMillis); assertEquals(4, tries.count { it < t.offlineAfterMillis })
        assertEquals("only an update helps", 1_000_000 + 30 * 60_000L, t.nextTry(0, 1_000_000, t.versionsEvery))
        assertEquals("two ticks and ten seconds", 2 * t.tickMillis + 10_000, t.silenceMillis)
        assertTrue("the slow way there and back, and the server's second", t.openedSilenceMillis >= t.httpMillis)
    }
}
