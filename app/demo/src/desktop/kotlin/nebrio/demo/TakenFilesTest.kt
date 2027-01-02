package nebrio.demo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Looks at what both halves left, after both: every picture's file, every word, every frame. Nothing is published before this. */
class TakenFilesTest {
    private val taken = Pictures.taken

    @Test fun `every picture is there, of its size, and its file holds nothing beside it`() {
        assertEquals(Pictures.all.map { "$it.png" }.sorted(), taken.listFiles()!!.filter { it.isFile }.map { it.name }.sorted())
        Pictures.all.forEach { name ->
            val f = taken.resolve("$name.png")
            val p = Png.readNothingElse(f.readBytes())
            assertEquals(name, if (name == Pictures.Wide) Pictures.WideWidth to Pictures.WideHeight else Pictures.Width to Pictures.Height, p.width to p.height)
            assertTrue("$name is more than one colour", p.argb.toSet().size > 50)
            if (name == Pictures.Wide) assertTrue("the code host takes no more", f.length() < Pictures.WideMost)
        }
    }

    // ---- nobody's name, path or key

    private val ofThisComputer = listOfNotNull(System.getProperty("user.name"), System.getProperty("user.home"), runCatching { File("/proc/sys/kernel/hostname").readText().trim() }.getOrNull(), File(System.getProperty("nebrio.demo")).absolutePath)
        .filter { it.length > 3 && it.lowercase() !in listOf("root", "user", "home", "/root", "localhost", "build", "runner", "workshop", "shed") }
    // The people and computers of the contract's samples: seen here, a sample came through where the demo's own should stand.
    private val ofTheSamples = listOf("priya", "attic", "choirbook")

    /** How issued keys begin, out of the one list with a source for each, the server's (`key-shapes.ts`), and at least 8 characters after that. */
    private val keys: Regex = run {
        val rows = Regex("^ {2}\\[(?:\"((?:[^\"\\\\]|\\\\.)*)\"|String\\.raw`([^`]*)`), ", RegexOption.MULTILINE).findAll(Pictures.module.resolve("../../server/conversations/src/key-shapes.ts").readText())
        val begins = rows.map { m -> m.groupValues[2].ifEmpty { m.groupValues[1].replace("\\\\", "\\") } }.toList()
        assertTrue("the list has another form now: ${begins.size}", begins.size > 40)
        Regex("(?<![A-Za-z0-9])(?:" + begins.joinToString("|") + ")[A-Za-z0-9_.=+/-]{8,}")
    }

    /** What in [text] could be somebody's. */
    private fun somebodys(text: String): List<String> = buildList {
        (ofThisComputer + ofTheSamples).filter { Regex("(?<![A-Za-z0-9])" + Regex.escape(it) + "(?![A-Za-z0-9])", RegexOption.IGNORE_CASE).containsMatchIn(text) }.forEach { add("the name $it") }
        Regex("(?:/home|/Users)/(?!me\\b)[A-Za-z0-9._-]+|[A-Z]:\\\\+Users\\\\+\\w+").findAll(text).forEach { add("the path ${it.value}") }
        Regex("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\\.[A-Za-z]{2,}").findAll(text).forEach { add("the address ${it.value}") }
        keys.findAll(text).forEach { add("the key ${it.value}") }
        Regex("-----BEGIN|\\bssh-(?:rsa|ed25519) ").findAll(text).forEach { add("the key ${it.value}") }
        Regex("https?://([A-Za-z0-9.-]+)").findAll(text).filterNot { it.groupValues[1].let { h -> h == "localhost" || h == "127.0.0.1" || h.endsWith("example.org") || h.endsWith("example.com") } }.forEach { add("the host ${it.value}") }
        Regex("(?<![\\d.])(\\d{1,3})\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}(?!\\d|\\.\\d)").findAll(text).filterNot { it.groupValues[1] == "127" }.forEach { add("the address ${it.value}") }
    }

    // What proves who is who is made at each start and dies with it (`MadeUpTest`), so it stands in frames and is nobody's.
    private fun frames() = taken.resolve("frames").walk().filter { it.isFile }.toList()

    @Test fun `no name, path or key of anybody is in the demo, its pictures' words or its frames`() {
        val all = Pictures.module.resolve("src/made").walk().filter { it.isFile } + taken.resolve("words").walk().filter { it.isFile } + frames()
        assertEquals(setOf("desktop.txt", "phone.txt"), taken.resolve("words").list()!!.toSet())
        assertEquals(emptyList<String>(), all.flatMap { f -> somebodys(f.readText()).map { "${f.name}: $it" } }.toList())
        // Letters and digits in a long row are taken for a key, unless this file made them.
        val known = Regex("\"(?:digest|fingerprint|sha256|pass|code|secret|requestId|messageId|deviceId|serverId)\":\"[^\"]*\"")
        assertEquals(emptyList<String>(), frames().flatMap { f -> Regex("[A-Za-z0-9+/_-]{32,}").findAll(f.readText().replace(known, "")).map { "${f.name}: ${it.value}" }.filter { it.any(Char::isDigit) && "/" !in it.substringAfter(": ") }.toList() })
    }

    @Test fun `the search finds what it is there to find`() {
        listOf("/home/mira/code", "/Users/mira", "C:\\Users\\mira", "write to mira@example.net", "sk-pears0apples1plums", "ghp_plums4quince7", "-----BEGIN PRIVATE KEY-----", "https://orchardist.dev/x", "at 172.26.3.20", "on Priya's computer")
            .plus(ofThisComputer).forEach { assertTrue(it, somebodys("So: $it.").isNotEmpty()) }
        listOf("/home/me/code/tide-clock", "tide-clock@workshop 3f7c", "http://127.0.0.1:8080", "27.3.1", "https://example.org/a").forEach { assertEquals(it, emptyList<String>(), somebodys(it)) }
    }

    // ---- the contract

    private fun check(folders: List<File>): Pair<Int, String> {
        val copy = taken.resolveSibling("held")
        val p = ProcessBuilder(listOf(System.getProperty("nebrio.node"), Pictures.module.resolve("src/check-frames.ts").path, taken.resolveSibling("contract").path, copy.path) + folders.map { it.path }).redirectErrorStream(true).start()
        val said = p.inputStream.bufferedReader().readText()
        return p.waitFor() to said
    }

    @Test fun `everything the made-up computers say and are asked is as the contract has it`() {
        val (code, said) = check(listOf(taken.resolve("frames/phone"), taken.resolve("frames/desktop")))
        assertEquals(said.takeLast(3_000), 0, code)
        assertTrue(said, "${frames().size} frames of the demo's were among them" in said)
    }

    @Test fun `a frame that isn't as the contract has it is found`() {
        val spoiled = File.createTempFile("spoiled", "").also { it.delete(); it.mkdirs() }
        try {
            val f = frames().first { it.name.startsWith("snapshot~") }
            spoiled.resolve(f.name).writeText(f.readText().replace("\"machine\":", "\"machin\":"))
            val (code, said) = check(listOf(spoiled))
            assertNotEquals(said.takeLast(500), 0, code)
            assertTrue(said.takeLast(3_000), f.name in said)
        } finally { spoiled.deleteRecursively() }
    }
}
