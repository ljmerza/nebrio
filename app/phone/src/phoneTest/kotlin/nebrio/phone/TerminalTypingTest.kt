package nebrio.phone

import nebrio.screens.apps.KeyPress
import nebrio.screens.apps.KeyPress.Named
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What an on-screen keyboard wishes of a text, made into the keys a person would press in a terminal: each wish as Android's `InputConnection` documents it. */
class TerminalTypingTest {
    /** What the terminal got, in order: words as they are, keys by their first letters. */
    private val got = mutableListOf<String>()
    private val pasted = mutableListOf<String>()
    private val t = TerminalTyping({ got += it }, { got += "<${it.name}>" }, { pasted += it }, { 80 })
    private fun keys(): String = got.joinToString("").also { got.clear() }
    private fun typed(words: String) { t.commit(words); keys() }
    private fun has(before: String, after: String = "", composing: String = "") = assertEquals(listOf(before, after, composing), listOf(t.before, t.after, t.composing))

    @Test fun `what is being composed is shown and not sent, and what is put in takes its place`() {
        t.compose("h"); t.compose("he"); t.compose("hel"); assertEquals("", keys()); has("", composing = "hel")
        t.commit("hello "); assertEquals("hello ", keys()); has("hello ")
        t.compose("wor"); t.commit(""); assertEquals("put in nothing: it is gone", "", keys()); has("hello ")
    }

    @Test fun `finished, what was composed is sent once`() {
        t.compose("é"); t.finish(); t.finish(); assertEquals("é", keys()); has("é")
    }

    @Test fun `deleting around the cursor takes from before and after it, and nothing of what is being composed`() {
        typed("make test"); t.select(5, 5); assertEquals("<Left>".repeat(4), keys()); has("make ", "test")
        t.compose("x"); t.deleteAround(2, 1)
        assertEquals("<Backspace><Backspace><Delete>", keys()); has("mak", "est", "x")
    }

    @Test fun `a character made of two halves is one key, whichever way it is counted`() {
        typed("a🎼b🎼"); t.deleteAround(2, 0); assertEquals("<Backspace>", keys()); has("a🎼b")
        t.deleteAround(2, 0, codePoints = true); assertEquals("<Backspace><Backspace>", keys()); has("a")
        typed("🎼"); t.deleteAround(1, 0); assertEquals("half of one is the whole of it", "<Backspace>", keys()); has("a")
    }

    @Test fun `what was typed before is taken back too, a line at most`() {
        t.deleteAround(3, 0); assertEquals("<Backspace>".repeat(3), keys())
        t.deleteAround(Int.MAX_VALUE, Int.MAX_VALUE); assertEquals("<Backspace>".repeat(80) + "<Delete>".repeat(80), keys())
        t.deleteAround(-1, -5); assertEquals("", keys())
    }

    @Test fun `a word taken up again is replaced where it stands`() {
        typed("teh cat"); t.composeAgain(0, 3); assertEquals("nothing yet", "", keys())
        t.compose("the"); assertEquals("<Left>".repeat(4) + "<Backspace>".repeat(3), keys()); has("", " cat", "the")
        t.finish(); assertEquals("the", keys()); has("the", " cat")
        // Its ends in either order, and beyond the text, as the documents allow.
        t.composeAgain(99, 4); t.commit("dog"); assertEquals("<Right>".repeat(4) + "<Backspace>".repeat(3) + "dog", keys()); has("the dog")
        // Taken up and left as it was: nothing is typed again.
        t.composeAgain(0, 3); t.finish(); assertEquals("", keys()); has("the dog")
    }

    @Test fun `what is selected is what the next words replace`() {
        typed("low tide"); t.select(4, 8); assertEquals("tide", t.selected()); t.commit("2"); assertEquals("<Backspace>".repeat(4) + "2", keys()); has("low 2")
        t.select(3, 99); assertEquals("a place that isn't there", "", keys()); has("low 2")
    }

    @Test fun `the cursor is put where the keyboard says, counted from the words put in`() {
        t.commit("()", 0); assertEquals("0 is before them", "()<Left><Left>", keys()); has("", "()")
        t.commit("[", 2); assertEquals("2 is one past their end", "[<Right>", keys()); has("[(", ")")
        t.commit("x", 50); assertEquals("no further than the text", "x<Right>", keys()); has("[(x)")
    }

    @Test fun `Enter ends the line, and several lines are pasted`() {
        t.commit("ls\n"); assertEquals("ls\r", keys()); has("")
        t.commit("cd a\r\nrm b\n"); assertEquals("", keys()); assertEquals(listOf("cd a\nrm b\n"), pasted); has("")
    }

    @Test fun `keys pressed are followed as far as the line can be known`() {
        fun press(k: KeyPress) = t.pressed(k)
        typed("ab🎼"); press(KeyPress(Named.Left)); has("ab", "🎼"); press(KeyPress(Named.Right)); has("ab🎼")
        press(KeyPress(Named.Backspace)); has("ab"); press(KeyPress(Named.Left)); press(KeyPress(Named.Delete)); has("a")
        press(KeyPress(Named.Up)); has("")
    }

    @Test fun `the keyboard may read back a little of the line, never half a character`() {
        typed("cat 🎼"); t.compose("x")
        assertEquals("x", t.textBefore(2)); assertEquals("🎼x", t.textBefore(3)); assertEquals("", t.textBefore(0)); assertEquals("cat 🎼x", t.textBefore(500))
        t.commit(""); t.select(4, 4); assertEquals("", t.textAfter(1)); assertEquals("🎼", t.textAfter(2))
        typed("y".repeat(2_000)); assertTrue(t.before.length <= 256)
    }

    @Test fun `Backspace first takes from what is being composed`() {
        assertFalse(t.shortenComposing()); t.compose("a🎼"); assertTrue(t.shortenComposing()); has("", composing = "a"); assertEquals("", keys())
    }
}
