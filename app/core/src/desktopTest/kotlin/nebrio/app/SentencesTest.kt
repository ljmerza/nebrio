package nebrio.app

import nebrio.testing.sentences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What VOICE.md rules out for every word, looked for in every file of words the core has. */
class SentencesTest {
    /** Blaming the person, praising the app, and what only a programmer reads. */
    private val never = listOf("successfully", "your fault", "you entered", "you forgot", "you must", "you failed", "you did wrong", "you broke",
        "invalid", "illegal", "incorrect", "error", "failed to", "exception", "null", "undefined", "oops")
    /** `so_written` and `soWritten`: words of the wire and of the source. */
    private val code = listOf(Regex("""\b[a-z]+_[a-z_]+\b"""), Regex("""\b[a-z]+[A-Z][a-zA-Z]+\b"""))

    private fun wrongWith(sentence: String): List<String> = never.filter { it in sentence.lowercase() } + code.mapNotNull { it.find(sentence)?.value }

    @Test fun `no sentence blames the person, shows a word of the wire, or says successfully`() {
        val files = File("src/commonMain/kotlin/nebrio").walkTopDown().filter { it.name.startsWith("Words") || it.name == "StartedBys.kt" }.sorted().toList()
        val said = files.associate { it.name to sentences(it.readText()) }
        // A file with nothing in it was read wrongly, or has moved.
        assertEquals(emptyList<String>(), said.filterValues { it.isEmpty() }.keys.toList())
        assertTrue("${files.size} files, ${said.values.sumOf { it.size }} sentences", files.size > 20 && said.values.sumOf { it.size } > 1_000)
        assertEquals("", said.flatMap { (file, all) -> all.flatMap { s -> wrongWith(s).map { "$file: “$s” ($it)" } } }.joinToString("\n"))
    }

    @Test fun `the sentences are found, without comments, keys, comparisons and what is filled in`() {
        val source = """val a = "Saved successfully"; val q = '"'; val b = when (x) { "time_out" -> "It took ${'$'}{f("a_b")} long" }; // "you entered junk"
            val c = "The file_refused was ${'$'}name"; if (y == "skip_me") Unit; val d = '\''; val e = "last""""
        assertEquals(listOf("Saved successfully", "It took   long", "The file_refused was  ", "last"), sentences(source))
        assertEquals(listOf(listOf("successfully"), emptyList(), listOf("file_refused"), emptyList()), sentences(source).map(::wrongWith))
    }
}
