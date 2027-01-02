package nebrio.app

import nebrio.testing.Fixtures
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the contract lets an app ask for, somebody in this app asks for: a request nobody sends is something the owner can't do. */
class EveryRequestTest {
    private val asked = Fixtures.dir.list()!!.filter { ".request" in it && it.endsWith(".json") }.map { it.substringBefore(".request") }.toSet()

    /** The three that go over HTTP have no class with a type: they are known by their way. */
    private val ways = mapOf("http.pair" to "/v1/join", "http.certificate" to "/v1/certificate", "http.hello" to "/v1/hello")

    /** Each request's class in the model, by the type it goes under. */
    private val classes: Map<String, String> = File("../../contract/kotlin/nebrio/model/wire").listFiles()!!.filter { it.name.startsWith("Frames") }.flatMap { file ->
        val text = file.readText()
        Regex("""data class (\w+)\(\s*override val requestId""").findAll(text).map { c ->
            Regex("""override val type = "([a-z_.]+)"""").find(text, c.range.last)!!.groupValues[1] to c.groupValues[1]
        }
    }.toMap()

    private val source = Sources.walkTopDown().filter { it.name.endsWith(".kt") }.joinToString("\n") { it.readText() }
    /** Whatever is made or called anywhere outside the model, and the ways written there. */
    private val made = Regex("""\b([A-Z]\w*)\(""").findAll(source).map { it.groupValues[1] }.toSet()
    private val gone = ways.values.filter { "\"$it" in source || "$it\"" in source }.toSet()

    private fun unsent(made: Set<String>, gone: Set<String>): Set<String> = asked.filterNot { type -> ways[type]?.let { it in gone } ?: (classes[type] in made) }.toSet()

    @Test fun `every request of the contract has someone who sends it`() {
        assertTrue("the contract's requests are there: ${asked.size}", asked.size > 70)
        assertEquals("each has its class", emptySet<String>(), asked - ways.keys - classes.keys)
        assertEquals("nobody sends these", emptySet<String>(), unsent(made, gone))
    }

    @Test fun `one that nobody sends is found, whichever it is`() {
        for (type in asked) assertEquals(setOf(type), unsent(made - setOfNotNull(classes[type]), gone - setOfNotNull(ways[type])))
    }

    private companion object { val Sources = File("src/commonMain/kotlin/nebrio") }
}
