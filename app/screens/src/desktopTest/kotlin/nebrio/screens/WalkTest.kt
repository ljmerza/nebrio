package nebrio.screens

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/** `WALK.md` against the tree: every point of the needs has its line, and every line names tests that are there, or says why there is none. */
class WalkTest {
    /** How many points each part of `contract/COVERAGE.md`'s lists N and T has; null: a part `WALK.md` has no lines for (T-20). */
    private val points = mapOf(
        "N" to listOf(7, 4, 5, 5, 3, 5, 7, 3),
        "T" to listOf(7, 6, 5, 3, 7, 7, 1, 1, 7, 2, 9, 11, 5, 3, 4, 5, 5, 8, 5, null, 7, 2))
    private val walk = File("../WALK.md").readText()

    /** The titles of all tests, by class. */
    private val tests: Map<String, List<String>> by lazy {
        val test = Regex("@Test\\b(?:\\s*\\([^)]*\\))?(?:\\s*@\\w+(?:\\([^)]*\\))?)*\\s*fun\\s+(?:`([^`]+)`|(\\w+))")
        listOf("core", "look", "screens", "phone", "desktop").flatMap { File("../$it/src").walkTopDown().filter { f -> f.name.endsWith("Test.kt") } }
            .groupBy({ it.name.removeSuffix(".kt") }, { f -> test.findAll(f.readText()).map { it.groupValues[1] + it.groupValues[2] }.toList() }).mapValues { it.value.flatten() }
    }

    private fun lines(list: String): List<List<String>> = walk.substringAfter("\n# $list\n").substringBefore("\n# ").lines()
        .filter { it.startsWith("| ") && !it.startsWith("| Point") }.map { l -> l.trim('|').split(" | ").map { it.trim() } }
    /** The tests a line names that aren't there. */
    private fun missing(line: List<String>): List<String> = Regex("`(\\w+Test) · ([^`]+)`").findAll(line.last()).map { it.groupValues }
        .filter { (_, c, title) -> tests[c].orEmpty().none { it.startsWith(title) } }.map { "${line[0]}: ${it[1]} · ${it[2]}" }.toList()

    @Test fun `every point of the needs has a line, once`() {
        for ((list, parts) in points) assertEquals(parts.flatMapIndexed { i, n -> (1..(n ?: 0)).map { "${i + 1}.$it" } }, lines(list).map { it[0] }, list)
        assertEquals(6, lines("G").size)
    }

    @Test fun `every test it names is there, and a line without one says why`() {
        val all = (points.keys + "G").flatMap(::lines)
        assertEquals(emptyList(), all.flatMap(::missing))
        assertEquals(emptyList(), all.filter { "Test · " !in it.last() && !it.last().startsWith("Not in the apps") }.map { it[0] })
        assertEquals(listOf("0.0: WalkTest · no such test"), missing(listOf("0.0", "", "`WalkTest · no such test`")))
    }
}
