package nebrio.demo

import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonNumber
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.testing.FakeServer
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/** What the made-up computers say, without an app. */
class MadeUpTest {
    private fun n(v: JsonValue?): Long = (v as JsonNumber).toLongExactOrNull()!!
    private fun computers(now: Long) = Before(now).let { listOf(Workshop(it), Shed(it)) }

    /** Everything a computer can say, as one object. */
    private fun all(c: Computer): JsonObject {
        val snapshot = jobj("seq" to jnum(1), "serverTime" to jnum(c.before.now), "deviceId" to jstr("d"), "server" to jobj("serverId" to jstr("s"), "speaks" to jarr(), "identity" to jobj("fingerprint" to jstr("f")), "addresses" to jarr()))
        c.into(snapshot)
        return jobj("snapshot" to snapshot, "talks" to jobj(*c.talks.map { it.key to it.value.followed() as JsonValue }.toTypedArray()),
            "boards" to jobj(*c.boards.toList().toTypedArray()), "changes" to jobj(*c.changes.toList().toTypedArray()), "folders" to c.folders)
    }

    /** Each moment in [v] with where it stands. */
    private fun moments(v: JsonValue?, at: String = ""): List<Pair<String, Long>> = when (v) {
        is JsonObject -> v.members.flatMap { (k, x) -> moments(x, "$at/$k") }
        is JsonArray -> v.items.flatMapIndexed { i, x -> moments(x, "$at/$i") }
        is JsonNumber -> v.toLongExactOrNull()?.takeIf { it > 1_000_000_000_000 }?.let { listOf(at to it) }.orEmpty()
        else -> emptyList()
    }

    private val hours = listOf("2027-01-01T00:00:30Z", "2028-02-29T10:24:00Z", "2027-03-28T01:30:00Z", "2030-12-31T23:59:59Z").map { Instant.parse(it).toEpochMilli() } + System.currentTimeMillis()

    @Test fun `whenever it is run, everything happened just as long ago, and only what is to come lies ahead`() {
        val ahead = listOf("/resetsAt", "/notAfter", "/endsAt")
        val told = hours.map { now -> computers(now).map { c ->
            val m = moments(all(c))
            assertTrue("times are told at all", m.size > 20)
            m.forEach { (where, at) -> if (ahead.any(where::endsWith)) assertTrue("$where is over", at > now) else assertTrue("$where lies ahead", at <= now) }
            m.map { (where, at) -> where to at - now }
        } }
        told.forEach { assertEquals(told[0], it) }
    }

    @Test fun `each story is told in its order`() = computers(hours[0]).forEach { c ->
        c.sessions.forEach { s ->
            val id = s.s("id")!!
            val lines = c.talks.getValue(id).followed().a("entries").items.map { it as JsonObject }
            val at = lines.map { n(it.members["at"]) }
            assertEquals("$id: line after line", at.sorted(), at)
            assertTrue("$id: nothing said after its last activity", at.last() <= n(s.members["stirredAt"]))
            (s.members["turn"] as? JsonObject)?.let { turn ->
                assertEquals("$id: the work began with the person's words", n(lines.last { it.s("kind") == "person" }.members["at"]), n(turn.members["startedAt"]))
                s.a("asks").items.forEach { a -> assertEquals("$id: it waits since it asked", n(turn.members["waitingSince"]), n((a as JsonObject).members["openedAt"])) }
            }
            lines.filter { it.s("kind") == "turn_end" }.forEach { assertTrue("$id: the work took no longer than there was time", n(it.members["seconds"]) * 1_000 <= at.last() - at.first()) }
        }
        c.agents.flatMap { it.o("allowance").a("windows").items }.map { it as JsonObject }.forEach { w -> assertTrue("a window ends within its length", n(w.members["resetsAt"]) - c.before.now <= n(w.members["lengthMinutes"]) * 60_000) }
        assertTrue(c.sessions.map { it.s("id") }.containsAll(c.talks.keys + c.boards.keys + c.changes.keys + c.uses.keys + c.terminals.keys + c.activity.keys))
    }

    @Test fun `each start has a new identity, id and code, and the key is nowhere on the disk`() {
        val now = hours.last()
        val (one, two) = listOf(DemoServer(Shed(Before(now)), { now }), DemoServer(Shed(Before(now)), { now }))
        one.use { two.use {
            assertNotEquals(one.fake.fingerprint, two.fake.fingerprint)
            assertNotEquals(one.fake.serverId, two.fake.serverId)
            assertNotEquals(one.link, two.link)
        } }
        assertEquals(emptyList<File>(), Pictures.module.resolve("src").walk().filter { it.isFile && it.extension !in listOf("kt", "ts", "hosts") }.toList())
    }

    private fun ask(d: DemoServer, digest: String, kind: String = "allow_once") = d.fake.policy(jobj("type" to jstr("ask.answer"), "requestId" to jstr("r"), "sessionId" to jstr(Workshop.Tides), "askId" to jstr("clock-again"), "digest" to jstr(digest), "reply" to jobj("kind" to jstr(kind))))

    @Test fun `a yes counts only for what was shown, and what isn't made up is refused in plain words`() {
        val now = hours.last()
        DemoServer(Workshop(Before(now)), { now }).use { d ->
            val digest = (d.computer.sessions[0].a("asks").items[0] as JsonObject).s("digest")!!
            assertEquals(FakeServer.Policy.Answer, ask(d, digest))
            assertTrue(ask(d, sha256("something else")) is FakeServer.Policy.Refuse)
            assertTrue("a question isn't answered with what it doesn't offer", ask(d, digest, "decline") is FakeServer.Policy.Refuse)
            val no = d.fake.policy(jobj("type" to jstr("files.list"), "requestId" to jstr("r")))
            assertTrue(no is FakeServer.Policy.Refuse)
            assertTrue(DemoServer.NotMadeUp in Json.write(d.frames.last().second))
            assertEquals(listOf("ask.answer", "ask.answer", "files.list"), d.notMadeUp.toList())
        }
    }

    // ---- the tests' own tools: that each of them finds what it is there to find

    private fun picture(vararg words: Words, dot: Int? = null) = Taken("x", 10, 10, IntArray(100) { if (it == dot) -1 else 0xFF000000.toInt() }, words.toList())

    @Test fun `two days are told apart by their times and by nothing else`() {
        val room = { t: String, drawn: Boolean -> Words(t, 0, 0, 5, 5, drawn) }
        assertEquals(emptyList<String>(), TwoDays.beside(picture(room("Monday at 11:59", true)), picture(room("Friday at 09:12", true), dot = 11)))
        assertEquals("a point outside the time's room", 1, TwoDays.beside(picture(room("Monday", true)), picture(room("Friday", true), dot = 99)).size)
        assertEquals("a point where the words are the same", 1, TwoDays.beside(picture(room("Monday", true)), picture(room("Monday", true), dot = 11)).size)
        assertEquals("a point where a time is only heard", 1, TwoDays.beside(picture(room("Monday", false)), picture(room("Friday", false), dot = 11)).size)
        assertEquals("other words", 1, TwoDays.beside(picture(room("3 min", true)), picture(room("4 min", true))).size)
        assertEquals(listOf("192.0.2.1", "2001:db8::1", "example.org"), OnlyHere.elsewhere(linkedSetOf("127.0.0.1", "192.0.2.1", "::1", "2001:db8::1", "example.org")))
    }

    @Test fun `a picture's file has the picture in it and nothing else, and anything else is found`() {
        val f = File.createTempFile("picture", ".png")
        val points = IntArray(35) { 0xFF000000.toInt() or (it * 7_919) }
        Png.write(f, 7, 5, points)
        val bytes = f.readBytes()
        val read = Png.readNothingElse(bytes)
        assertEquals(points.toList(), read.argb.toList())
        val theirs = javax.imageio.ImageIO.read(f)
        assertEquals("another reader sees the same", points.toList(), (0 until 35).map { theirs.getRGB(it % 7, it / 7) })
        f.delete()
        // Words between the parts (as other writers put the program's name there), bytes behind the end, a point one can see through.
        val words = java.io.ByteArrayOutputStream().also { o -> java.io.DataOutputStream(o).run { val b = "tEXtAuthor\u0000somebody".toByteArray(); writeInt(b.size - 4); write(b); writeInt(java.util.zip.CRC32().also { it.update(b) }.value.toInt()) } }.toByteArray()
        val afterHead = 8 + 25
        assertThrows(IllegalArgumentException::class.java) { Png.readNothingElse(bytes.copyOf(afterHead) + words + bytes.drop(afterHead)) }
        assertThrows(IllegalArgumentException::class.java) { Png.readNothingElse(bytes + 0) }
        assertThrows(IllegalArgumentException::class.java) { Png.write(f, 1, 1, intArrayOf(0x7F000000)) }
    }
}
