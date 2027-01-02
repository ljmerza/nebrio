package nebrio.screens.talk

import kotlin.test.assertEquals
import org.junit.Test

/** What is typed stands at once, the core's echoes of it change nothing, and the core's own words are taken. */
class TypedTest {
    @Test fun `an echo of what was typed before doesn't undo what was typed since`() {
        val typed = Typed()
        for (t in listOf("h", "ho", "h", "how")) typed.typed(t)
        for (echo in listOf("h", "ho", "h")) { typed.core(echo); assertEquals("how", typed.text) }
        typed.core("how"); assertEquals("how", typed.text)
    }

    @Test fun `a field typed in, emptied and typed in again is emptied by the core all the same`() {
        val typed = Typed()
        for (t in listOf("a", "", "again")) typed.typed(t)
        // The core tells only its newest words: those between were never said back.
        typed.core("again")
        typed.core("")
        assertEquals("", typed.text)
    }

    @Test fun `words put in from outside are taken though they were typed once`() {
        val typed = Typed()
        for (t in listOf("a", "ab")) typed.typed(t)
        typed.outside(); typed.core("a")
        assertEquals("a", typed.text)
    }
}
