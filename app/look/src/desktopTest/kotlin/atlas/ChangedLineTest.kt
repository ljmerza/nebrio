package atlas

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ChangedLineTest {
    private fun cut(old: String, new: String) = apart(old, new)?.let { (o, n) -> o?.let(old::substring) to n?.let(new::substring) }

    @Test fun `in two lines that are much alike the whole words that differ are marked`() {
        assertEquals("evening" to "morning", cut("val report = evening()", "val report = morning()"))
        assertEquals("keptOld" to "keptNew", cut("return keptOld.size", "return keptNew.size"), "never a part of a word")
        assertEquals(null to ", limit = 40", cut("read(file)", "read(file, limit = 40)"), "nothing of the old line went")
        assertEquals("😀" to "😁", cut("say(\"hello 😀\")", "say(\"hello 😁\")"), "a letter of two halves stays whole")
        assertEquals(null to null, cut("  close()", "    close()"), "only moved in")
        assertNull(cut("keep(sundays)", "open(the, door)")); assertNull(cut("", "x")); assertNull(cut("  ", "  "))
    }

    @Test fun `a line is paired with the one that took its place, whatever was put between, in the file's order`() {
        fun gone(t: String) = DiffEntry(DiffKind.Removed, t)
        fun new(t: String) = DiffEntry(DiffKind.Added, t)
        val said = listOf(DiffEntry(DiffKind.Context, "a"), gone("rows += parse(line)"), gone("count = rows.size"), new("if (line.isBlank()) continue"), new("rows += parse(line.trim())"), new("count = rows.length"), new("rows += read(line)")).marked()
        assertEquals(listOf(null, null, "size", null, ".trim()", "length", null), said.map { e -> e.marked?.let(e.text::substring) })
        val alone = listOf(gone("rows += parse(line)"), DiffEntry(DiffKind.Context, "}"), new("rows += read(line)"))
        assertEquals(alone, alone.marked(), "apart from one another they are two matters")
    }
}
