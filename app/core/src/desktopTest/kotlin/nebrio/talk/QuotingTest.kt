package nebrio.talk

import org.junit.Assert.assertEquals
import org.junit.Test

/** Quoted words join what is being written, where it is being written. */
class QuotingTest {
    private fun at(marked: String) = marked.indexOf('|').let { marked.replace("|", "") to it }
    private fun into(marked: String, words: String) = at(marked).let { (t, c) -> Quoting.into(t, c, words) }.let { it.text.substring(0, it.cursor) + "|" + it.text.substring(it.cursor) }

    @Test fun `a few words go into the sentence at the cursor`() {
        assertEquals("“the alto part” |", into("|", "the alto part"))
        assertEquals("What do you mean by “the alto part”|?", into("What do you mean by|?", "the alto part"))
        assertEquals("By “the alto part” |do you mean this one?", into("By |do you mean this one?", " the alto part\n"))
    }

    @Test fun `more than that stands by itself, and the person goes on below it`() {
        assertEquals("The tide table:\n> Low water at four.\n>\n> The ferry waits.\n|is it still right?", into("The tide table: |is it still right?", "Low water at four.\n\nThe ferry waits."))
        val long = "a".repeat(81)
        assertEquals("> $long\n|", into("|", long))
    }

    @Test fun `without a cursor it goes to the end, and nothing is lost whatever the place`() {
        assertEquals("Look: “x” ", Quoting.into("Look:", null, "x").text)
        assertEquals("Look: “x” ", Quoting.into("Look:", 99, "x").text)
        assertEquals(Quoting.Joined("Look", 2), Quoting.into("Look", 2, " \n"))
    }

    @Test fun `a message is taken apart by its paragraphs, and code stays whole`() {
        val rota = "```\nMon  Ines\n\nThu  Tomo\n```"
        assertEquals(listOf("Who has the lantern?\nI don't.", "1. oil\n2. wick", rota), Quoting.parts("Who has the lantern?\nI don't.\n\n1. oil\n2. wick\n\n\n$rota\n"))
        assertEquals(emptyList<String>(), Quoting.parts(" \n"))
    }
}
