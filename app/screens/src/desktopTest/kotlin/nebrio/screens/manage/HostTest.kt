package nebrio.screens.manage

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey

/** The pane's stack of places, and which of their minds live. */
class HostTest {
    private class Mind : AutoCloseable { var closed = false; override fun close() { closed = true } }

    private val server = ServerKey("k")
    private val claude = Place.Agents(server, AgentKind.ClaudeCode)
    private val codex = Place.Agents(server, AgentKind.Codex)

    @Test fun `a tab put in another's place closes the mind of the one that went`() {
        val host = ManageHost(claude, onLeave = {}, onLog = {})
        val first = host.mind(claude, claude) { Mind() }
        host.swapTop(codex)
        val second = host.mind(codex, codex) { Mind() }
        assertEquals(listOf(true, false), listOf(first.closed, second.closed))
        assertEquals(listOf<Place>(codex), host.stack.toList())
    }

    @Test fun `a place is never twice in the stack`() {
        val host = ManageHost(claude, onLeave = {}, onLog = {})
        val first = host.mind(claude, claude) { Mind() }
        host.go(codex)
        host.swapTop(claude)
        assertEquals(listOf<Place>(claude), host.stack.toList())
        assertFalse(first.closed)
    }

    @Test fun `a mind two places share closes with the last of them`() {
        val setup = Place.Setup(server, AgentKind.ClaudeCode); val adding = Place.AddTool(server, AgentKind.ClaudeCode)
        val host = ManageHost(setup, onLeave = {}, onLog = {})
        val mind = host.mind(setup, "setup") { Mind() }
        host.go(adding); host.mind(adding, "setup") { Mind() }
        host.back(); assertFalse(mind.closed)
        host.closeAll(); assertEquals(true, mind.closed)
    }
}
