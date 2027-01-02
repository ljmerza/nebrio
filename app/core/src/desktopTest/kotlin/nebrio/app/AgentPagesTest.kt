package nebrio.app

import nebrio.manage.SetupRow
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsSetup
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.setup.Level
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * An agent's setup and sign-in, and the report of what agents did. On the whole [App].
 */
class AgentPagesTest {
    @Test fun `an agent's setup as a chosen folder sees it, the folder said on the page`() {
        Bed().use { b ->
            val st = b.m.setup(b.key, AgentKind.ClaudeCode)
            eventually("read") { st.picture.value.rows.isNotEmpty() }
            assertEquals(WordsSetup.seenFrom(null), st.picture.value.seenFrom)
            assertNull(b.requestsOf("setup.read").last().s("folder"))
            eventually("folders offered") { st.picture.value.folders.size > 1 }
            assertEquals(null, st.picture.value.folders.first().path)
            assertTrue(st.picture.value.folders.first().chosen)
            assertTrue(st.picture.value.folders.any { it.path == "/home/priya/code/choirbook" })
            st.chooseFolder("/home/priya/code/choirbook")
            eventually("read from there") { b.requestsOf("setup.read").last().s("folder") == "/home/priya/code/choirbook" }
            eventually("said") { st.picture.value.seenFrom == WordsSetup.seenFrom("/home/priya/code/choirbook") }
            assertTrue(st.picture.value.folders.first { it.path == "/home/priya/code/choirbook" }.chosen)
            // The settings file as text is read from that folder too.
            st.showText(nebrio.model.setup.Level.Project)
            eventually("text") { b.requestsOf("setup.text").isNotEmpty() }
            assertEquals("/home/priya/code/choirbook", b.requestsOf("setup.text").last().s("folder"))
            // A session's setup opens on its own folder.
            val st2 = b.m.setup(b.key, AgentKind.ClaudeCode, "/srv/spokes")
            eventually("said") { st2.picture.value.seenFrom == WordsSetup.seenFrom("/srv/spokes") }
        }
    }

    @Test fun `a setup's rows carry their level and the value handed back`() {
        Bed().use { b ->
            val st = b.m.setup(b.key, AgentKind.ClaudeCode)
            st.read()
            eventually("rows") { st.picture.value.rows.isNotEmpty() }
            val rows = st.picture.value.rows
            assertTrue("every row with a level says which", rows.filter { it.section != SetupRow.Section.Plugins && it.section != SetupRow.Section.Skills && it.section != SetupRow.Section.ToolServers }.all { it.at != null })
            val rule = rows.first { it.section == SetupRow.Section.Rules }
            assertTrue(rule.handBack in setOf("allow", "ask", "deny"))
            assertEquals(WordsSetup.ruleList(rule.handBack!!), rule.label)
            assertTrue(rows.filter { it.section == SetupRow.Section.ToolServers || it.section == SetupRow.Section.Skills }.all { it.handBack != null })
            assertTrue(rows.any { it.at == Level.Project })
        }
    }

    @Test fun `a sign-in code on the clipboard is pasted without the screen reading it`() {
        Bed().use { b ->
            val si = b.m.signIn(b.key)
            eventually("page") { si.picture.value.canPaste }
            b.answer("signin.code") { b.ok("signin.code.answer") }
            b.p.clipboard.clipboard = "Q9w8E7r6#ab12"
            si.pasteFromClipboard()
            eventually("sent") { b.requestsOf("signin.code").size == 1 }
            assertEquals("Q9w8E7r6#ab12", b.requestsOf("signin.code").single().s("code"))
        }
    }

    @Test fun `a report with nothing read says so, and is read by itself once a server is listed`() {
        Bed().use { b ->
            // No server is listed when the report is made.
            b.home.servers.confirmForget(b.key); b.home.servers.answer(true)
            eventually("forgotten") { b.app.connections.views.value.isEmpty() }
            val r = b.m.report(null)
            eventually("nothing read, said") { r.picture.value.let { !it.loading && it.nothingRead == WordsManageFrame.reportNothingRead } }
            assertEquals(listOf("fortnight", "year"), r.picture.value.periods.map { it.key })
            assertEquals(WordsManageFrame.period("fortnight"), r.picture.value.periods.first { it.chosen }.label)
            val before = b.requestsOf("activity.report").size
            b.another("vestry-mac")
            eventually("read by itself") { r.picture.value.headline != null && r.picture.value.nothingRead == null }
            assertTrue(b.requestsOf("activity.report").size == before)
        }
    }
}
