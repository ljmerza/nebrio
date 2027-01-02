package nebrio.screens.talk

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import kotlin.test.assertEquals
import nebrio.sealing.LookPicture
import nebrio.sealing.WordsSealing
import nebrio.testing.s
import org.junit.Test

private fun word(o: nebrio.model.wire.JsonObject, k: String) = nebrio.model.wire.Json.write(o.members[k] as nebrio.model.wire.JsonValue)

/** what a session tells of itself, what it left behind, its MCP servers' switches. */
@OptIn(ExperimentalTestApi::class)
class FactsTest : Shots() {
    @Test fun `what it left behind is good news only when everything was looked at`() {
        for ((f, st) in listOf("sealed-found" to LookPicture.State.Found, "sealed-clean" to LookPicture.State.Clean, "sealed-look-incomplete" to LookPicture.State.Unfinished))
            isolatedBed("session_changed~$f").use { b ->
                val ui = PaneState(); val id = sessionIn("session_changed~$f")
                screen(b, id, ui = ui) {
                    ui.openDetails(); until("the look") { has(FactTags.look) }
                    assertEquals(st, b.screen(id).picture.value.look!!.state)
                    onNodeWithTag(FactTags.look).performScrollTo(); shot("look-$f")
                    assertEquals(st == LookPicture.State.Clean, says(WordsSealing.nothingFound))
                    ui.openDetails(DetailsPart.Session); until("the facts") { has(FactTags.facts) }; onNodeWithTag(FactTags.facts).performScrollTo()
                    shot("facts-$f")
                }
            }
    }

    @Test fun `what Nebrio couldn't put right is dealt with by the person's word, after the server has looked once more`() {
        val f = "session_changed~sealed-to-be-dealt-with"
        isolatedBed(f).use { b ->
            val ui = PaneState(); val id = sessionIn(f)
            screen(b, id, ui = ui) {
                ui.openDetails(); until("the look") { has(FactTags.look) }; onNodeWithTag(FactTags.look).performScrollTo(); shot("look-to-deal-with")
                val asks = nebrio.testing.jobj("cause" to nebrio.testing.jstr("needs_confirmation"), "says" to nebrio.testing.jstr("It still lies there, and Nebrio can't move it."), "retry" to nebrio.testing.jstr("no"),
                    "confirmation" to nebrio.testing.jobj("id" to nebrio.testing.jstr("cf-lf"), "kind" to nebrio.testing.jstr("put_back_sealed_file"), "says" to nebrio.testing.jstr("It still lies there, and Nebrio can't move it."), "expiresAt" to nebrio.testing.jnum(b.w.clock.now() + 600_000)))
                val before = b.s.policy
                b.s.policy = { r -> if (r.s("type") == "sealed.put_back" && (r.members["confirmed"] as? nebrio.model.wire.JsonArray)?.items.isNullOrEmpty()) nebrio.testing.FakeServer.Policy.Refuse(asks) else before(r) }
                pressText(WordsSealing.dealtWith); until("asked by the server") { b.screen(id).picture.value.changes.confirmation?.yes == WordsSealing.dealtWith }
                assertEquals("lf-1", b.got("sealed.put_back").single().s("fileId")); b.screen(id).changes.confirm()
                until("said again with the yes") { b.got("sealed.put_back").size == 2 }
            }
        }
    }

    @Test fun `an MCP server is turned off here, and for new sessions only when ticked`() = isolatedBed().use { b ->
        val ui = PaneState()
        screen(b, Garden, ui = ui) {
            ui.openDetails(DetailsPart.ToolServers)
            until("servers") { b.screen(Garden).picture.value.toolServers.servers.any { it.switch?.turn?.can == true } }
            shot("tool-switches")
            val s = b.screen(Garden).picture.value.toolServers.servers.first { it.switch?.turn?.can == true }
            press(PageTags.switch(s.name)); until("sent") { b.got("session.tool_server.switch").size == 1 }
            assertEquals("${!s.switch!!.on}" to "false", b.got("session.tool_server.switch").single().let { q -> word(q, "on") to word(q, "keepForNewSessions") })
            until("done") { b.screen(Garden).picture.value.toolServers.servers.first { it.name == s.name }.press != nebrio.talk.Press.OnItsWay }
            press(PageTags.keep(s.name)); press(PageTags.switch(s.name)); until("sent again") { b.got("session.tool_server.switch").size == 2 }
            assertEquals("true", word(b.got("session.tool_server.switch").last(), "keepForNewSessions"))
            shot("tool-switch-kept")
        }
    }
}
