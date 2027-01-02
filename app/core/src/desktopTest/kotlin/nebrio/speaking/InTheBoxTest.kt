package nebrio.speaking

import org.junit.Test
import kotlin.random.Random
import nebrio.testing.say.assertEquals
import nebrio.testing.say.assertTrue

/** Where spoken words go in a box, and how they stay one piece (DESIGN.md §10.6). */
class InTheBoxTest {
    private fun put(box: String, words: String, start: Int = box.length, end: Int = start) = InTheBox.put(box, TextPlace(start, end), words)

    @Test fun `T-16·4 a blank stands before and after where a word would touch another, and nowhere else`() {
        assertEquals("low tide", put("low", "tide").text); assertEquals("low tide", put("low ", "tide").text); assertEquals("tide", put("", " tide ").text)
        assertEquals("new one", put("one", "new", 0).text); assertEquals("a new one", put("a one", "new", 2).text); assertEquals("a new one", put("a  one", "new", 2).text)
        assertEquals("Look: here", put("Look:", "here").text); assertEquals("(here)", put("()", "here", 1).text); assertEquals("so here.", put("so .", "here", 3).text); assertEquals("one, two", put("one", ", two").text)
        assertEquals("\u201Chere\u201D", put("\u201C\u201D", "here", 1).text); assertEquals("line\nnext", put("line\n", "next").text)
    }

    @Test fun `what is selected is replaced, from whichever side it was selected, and no words change nothing`() {
        assertEquals("sort the photos today", put("sort the files today", "photos", 9, 14).text); assertEquals("sort the photos today", put("sort the files today", "photos", 14, 9).text)
        assertEquals("all", put("one two", "all", 0, 7).text); assertEquals("one two", put("one two", "  ", 0, 7).text); assertEquals("one two", put("one", "two", 40).text)
    }

    @Test fun `what is typed meanwhile stands before or behind the piece, never in it`() {
        val was = "a one two b"; val piece = TextPlace(2, 9)
        fun now(t: String) = InTheBox.changed(was, piece, t)
        assertEquals(InTheBox.Changed("a one two! b", piece), now("a one two! b")); assertEquals(InTheBox.Changed("ab one two b", TextPlace(3, 10)), now("ab one two b"))
        assertEquals(InTheBox.Changed("a one twox b", piece), now("a onex two b")); assertEquals(InTheBox.Changed("a one twoo b", piece), now("a one twoo b"))
        assertEquals(null, now("a one 2 b").piece); assertEquals(null, now("").piece); assertEquals(InTheBox.Changed("one two b", TextPlace(0, 7)), now("one two b"))
        assertEquals(InTheBox.Changed("so, one two c", TextPlace(4, 11)), now("so, one two c"))
        // Nothing was said yet: what is typed at the cursor stands behind what is still to come.
        assertEquals(InTheBox.Changed("Hellox", TextPlace(5)), InTheBox.changed("Hello", TextPlace(5), "Hellox"))
    }

    @Test fun `however the person types round it, taking the piece out leaves exactly what is theirs`() {
        val dice = Random(16)
        repeat(400) {
            val box = List(dice.nextInt(9)) { "ab ,".random(dice) }.joinToString(""); val a = dice.nextInt(box.length + 1); val b = dice.nextInt(a, box.length + 1)
            val p = InTheBox.put(box, TextPlace(a, b), "XYZ"); var text = p.text; var piece = TextPlace(p.start, p.end)
            assertEquals(InTheBox.Put(box, a, b), InTheBox.without(text, piece, box.substring(a, b), p.lead, p.trail))
            repeat(6) {
                val at = dice.nextInt(text.length + 1); val c = InTheBox.changed(text, piece, text.substring(0, at) + "ab ".random(dice) + text.substring(at)); piece = c.piece!!; text = c.text
                assertEquals("XYZ", text.substring(piece.start, piece.end))
            }
            assertTrue("X" !in InTheBox.without(text, piece, box.substring(a, b), p.lead, p.trail).text)
        }
    }
}
