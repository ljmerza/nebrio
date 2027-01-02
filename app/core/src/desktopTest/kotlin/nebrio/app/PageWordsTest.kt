package nebrio.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The words around the pages (`Words…Frame`), which the screens take as they are: what one of them says is written nowhere
 * else in the core, or the two would drift apart. A word that takes another's (`= WordsHome.restart`) is that one.
 */
class PageWordsTest {
    /** What a button or a field of its own says in a word or two: the same press on different things, which may come to read differently. */
    private val mayRecur = setOf("Start", "Stop", "Open", "Close", "Back", "Add", "Copy", "Edit", "Try again", "More", "Settings", "Name", "Model", "Effort", "Tools",
        "New session", "Other folder", "Send later", "Needs a newer app",
        "Permission mode")

    private data class Word(val of: String, val name: String, val says: String)

    /** The constants written out in [source], by the object they stand in. */
    private fun written(source: String): List<Word> {
        var of = ""
        return source.lines().mapNotNull { l ->
            Regex("""^(?:internal )?object (\w+)""").find(l)?.let { of = it.groupValues[1] }
            Regex("""^ {4}(?:internal )?(?:const )?val (\w+)(?:: String)? = "([^"$]*)"$""").find(l)?.let { Word(of, it.groupValues[1], it.groupValues[2]) }
        }
    }

    private fun twice(words: List<Word>): List<String> = words.groupBy { it.says }.values
        .filter { same -> same.size > 1 && same.any { it.of.endsWith("Frame") } }
        .map { same -> "“${same[0].says}”: " + same.joinToString { "${it.of}.${it.name}" } }

    @Test fun `what a word around the pages says is written in one place`() {
        val words = File("src/commonMain/kotlin/nebrio").walk().filter { it.name.startsWith("Words") }.sorted().flatMap { written(it.readText()) }.toList()
        assertEquals(setOf("WordsHomeFrame", "WordsManageFrame", "WordsTalkFrame"), words.map { it.of }.filter { it.endsWith("Frame") }.toSet())
        assertTrue("${words.size} words read", words.size > 500)
        assertEquals("", twice(words.filter { it.says !in mayRecur }).joinToString("\n"))
        // One that is written once by now has no place on that list.
        assertEquals(mayRecur, twice(words).map { it.substringAfter('“').substringBefore('”') }.toSet().intersect(mayRecur))
    }

    @Test fun `one written twice is found, one that takes another's isn't`() {
        val source = "object WordsA {\n    const val go = \"Low water\"\n    const val stop = \"High water\"\n}\ninternal object WordsBFrame {\n    const val on = \"Low water\"\n    const val halt = WordsA.stop\n}\nobject WordsC {\n    val stop: String = \"High water\"\n}"
        assertEquals(listOf("“Low water”: WordsA.go, WordsBFrame.on"), twice(written(source)))
    }
}
