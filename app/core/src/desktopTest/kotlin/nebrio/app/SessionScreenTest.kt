package nebrio.app

import nebrio.manage.testing.Bed
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.wire.JsonObject
import nebrio.talk.SessionPart
import nebrio.talk.Words
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.eventually
import nebrio.testing.jnum
import nebrio.testing.never
import nebrio.testing.o
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a session's screen says of the session: its parts, its state, its helpers, and how it moves to the other agent.
 * On the whole [App].
 */
class SessionScreenTest {
    private val choirbook = SessionId("6b1f0e2a-choirbook")
    private val spokes = SessionId("77aa01c4-spokes")

    @Test fun `each of a session's parts has a short name of one word beside its full one`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("parts") { sc.picture.value.parts.isNotEmpty() }
            assertEquals(SessionPart.entries, sc.picture.value.parts.map { it.part })
            for (t in sc.picture.value.parts) {
                assertFalse("one word: ${t.short}", t.short.contains(' '))
                assertTrue("short: ${t.short}", t.short.length <= 11)
                assertEquals(WordsTalkFrame.partName(t.part), t.label)
            }
            assertEquals(WordsTalkPages.refusedTitle, sc.picture.value.pages.first { it.page == nebrio.talk.SessionPage.Refused }.short)
            assertEquals("Permissions", WordsTalkFrame.partName(SessionPart.Permissions))
        }
    }

    @Test fun `the work's state is spoken without its clock`() {
        Bed().use { b ->
            val l = b.app.session(b.key, spokes)
            eventually("at work") { l.picture.value.work.working && l.picture.value.work.spokenState.isNotBlank() }
            val said = l.picture.value.work.spokenState
            val spoken = l.picture.value.work.spoken
            // A minute on, the turn's clock reads a minute more.
            b.w.clock.advanceBy(60_000)
            eventually("the clock moved the spoken line") { l.picture.value.work.spoken != spoken }
            assertEquals("the state alone stays", said, l.picture.value.work.spokenState)
            assertFalse(said.any { it.isDigit() })
        }
    }

    @Test fun `a turn that stands still for the person has their mark, one that gets on has its own`() {
        Bed().use { b ->
            val waits = b.app.session(b.key, choirbook); val goesOn = b.app.session(b.key, spokes)
            eventually("both known") { waits.picture.value.work.working && goesOn.picture.value.work.working }
            assertTrue(waits.picture.value.work.yoursNow); assertFalse(goesOn.picture.value.work.yoursNow)
        }
    }

    @Test fun `how freely the agent acts has a short name for a narrow band`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("band") { sc.picture.value.header.band.isNotEmpty() }
            val freedom = sc.picture.value.header.band.first { it.part == nebrio.manage.BandPart.Freedom }
            assertEquals(WordsTalkFrame.bandShort(nebrio.manage.BandPart.Freedom), freedom.short)
            assertTrue(freedom.short.length < WordsTalkFrame.bandFreedom.length)
        }
    }

    @Test fun `agents at work inside a workflow open like other helpers`() {
        Bed().use { b ->
            b.live.event("session_activity~helpers-of-a-workflow")
            val sc = b.app.session(b.key, spokes)
            eventually("the workflow") { sc.picture.value.work.workflows.isNotEmpty() }
            val wf = sc.picture.value.work.workflows.single()
            assertEquals(listOf("agent-b11"), wf.agents.map { it.id })
            eventually("in the chat") { sc.picture.value.chat.rows.any { it is nebrio.talk.ChatRow.Workflow } }
            val row = sc.picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Workflow>().single()
            assertEquals(listOf("agent-b11"), row.agents.map { it.helperId })
            assertEquals("Check the dusk rule", row.agents.single().purpose.text)
            sc.chat.openHelper(HelperId(row.agents.single().helperId))
            eventually("its own conversation") { sc.picture.value.chat.helper?.id == "agent-b11" }
            eventually("followed") { b.requestsOf("chat.follow").any { (it.members["conversation"] as? JsonObject)?.s("helperId") == "agent-b11" } }
        }
    }

    @Test fun `a chat quiet for hours says how old its last message is when opened`() {
        Bed().use { b ->
            val fourHours = 4 * 3_600_000L
            b.answer("chat.follow") { _ -> b.ok("chat.follow.answer").copyDeep().also { o ->
                o.a("entries").items.forEach { e -> (e as JsonObject).members["at"] = jnum(b.w.clock.now() - fourHours) }
            } }
            val sc = b.app.session(b.key, choirbook)
            eventually("said") { sc.picture.value.chat.quiet != null }
            assertEquals(Words.lastMessageAgo(fourHours), sc.picture.value.chat.quiet)
            sc.close()
            b.answer("chat.follow") { _ -> b.ok("chat.follow.answer").copyDeep().also { o ->
                o.a("entries").items.forEach { e -> (e as JsonObject).members["at"] = jnum(b.w.clock.now() - 3_600_000L) }
            } }
            val fresh = b.app.session(b.key, spokes)
            eventually("shown") { fresh.picture.value.chat.rows.isNotEmpty() }
            never("not under three hours") { fresh.picture.value.chat.quiet != null }
        }
    }

    @Test fun `handing over offers all of it, the person's own messages with the latest first, or nothing, and asks the server for no more than the models`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("offered") { sc.picture.value.changes.moveAgent.can && sc.picture.value.chat.rows.isNotEmpty() }
            assertNull(sc.picture.value.changes.handOver)
            sc.changes.openHandOver()
            eventually("models read") { sc.picture.value.changes.handOver?.models?.models?.isNotEmpty() == true }
            val v = sc.picture.value.changes.handOver!!
            assertEquals(nebrio.model.common.AgentKind.Codex, v.to)
            assertEquals(sc.picture.value.chat.rows.filterIsInstance<nebrio.talk.ChatRow.Person>().map { it.id }.reversed(), v.from.map { it.entry.value })
            assertTrue(v.from.all { it.words in it.spoken })
            assertEquals("codex", b.requestsOf("models.list").last().s("agent"))
            assertEquals("one level is the usual one", 1, v.cautions.count { it.current })
            sc.changes.closeHandOver()
            eventually("closed") { sc.picture.value.changes.handOver == null }
        }
    }

    @Test fun `the band's memory is the share alone, its sentence for a screen reader`() {
        Bed().use { b ->
            val sc = b.app.session(b.key, choirbook)
            eventually("shown") { sc.picture.value.header.name.text.isNotEmpty() }
            sc.changes.refreshUse()
            eventually("the memory read") { sc.picture.value.header.band.any { it.part == nebrio.manage.BandPart.Memory } }
            val m = sc.picture.value.header.band.first { it.part == nebrio.manage.BandPart.Memory }
            assertEquals("58%", m.brief)
            assertEquals(nebrio.talk.Words.memoryShare(58, true), m.value)
            assertEquals(nebrio.talk.Words.memoryShare(58, true), m.spoken)
            assertEquals("about 58%", nebrio.talk.Words.memoryBrief(58, false))
            val model = sc.picture.value.header.band.first { it.part == nebrio.manage.BandPart.Model }
            assertEquals("elsewhere the brief value is the value", model.value, model.brief)
        }
    }
}
