package nebrio.screens.manage


import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.onNodeWithText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHomeFrame
import nebrio.manage.SetupRow
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsSetup
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.screens.uitest.runComposeUiTest
import nebrio.testing.o
import nebrio.testing.s
import org.junit.After

/** The agent's setup, its update (§1.13) and its health (§1.14). */
@OptIn(ExperimentalTestApi::class)
class SetupScreensTest {
    private val benches = ArrayList<Bench>()
    private fun bench() = Bench().also { benches += it }
    @After fun close() { benches.forEach { it.close() } }

    private fun ComposeUiTest.open(b: Bench, place: Place): ManageHost {
        setContent { PaneAt(b, LastScreen.Screen.Accounts(b.key, AgentKind.ClaudeCode), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(place) }
        return host
    }

    @Test fun `an everyday choice sends one change to the file it lives in, and a stale file is said and read again`() = runComposeUiTest {
        val b = bench()
        open(b, Place.Setup(b.key, AgentKind.ClaudeCode, null))
        sees(WordsSetup.everyday("default_model", null))
        sees("sonnet")
        b.refuse("setup.change") { b.refused("setup.change.answer~stale") }
        val readsBefore = b.requestsOf("setup.read").size
        press("sonnet")
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("setup.change").isNotEmpty() }
        val req = b.requestsOf("setup.change").single()
        assertEquals("set_everyday", req.o("change").s("kind"))
        assertEquals("sonnet", req.o("change").s("value"))
        assertEquals("user", req.s("level"))
        sees(WordsSetup.stale())
        snap("setup-stale")
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("setup.read").size > readsBefore }
    }

    @Test fun `while the setup is being read its parts aren't offered yet, with a number nobody knows, nor move away under a finger`() = runComposeUiTest {
        val b = bench()
        val held = b.s.holdBack { it.s("type") == "setup.read" }
        open(b, Place.Setup(b.key, AgentKind.ClaudeCode, null))
        waitUntil(timeoutMillis = 10_000) { held.count > 0 }
        sees(WordsManageFrame.opening)
        onNodeWithText(WordsManageFrame.toolServers).assertDoesNotExist()
        held.let()
        sees(WordsManageFrame.toolServers)
    }

    @Test fun `the long parts open as pages of their own, rules grouped by list with a would-be-ignored rule marked`() = runComposeUiTest {
        val b = bench()
        val host = open(b, Place.Setup(b.key, AgentKind.ClaudeCode, null))
        sees(WordsHomeFrame.iconMore)
        runOnIdle { host.go(Place.Setup(b.key, AgentKind.ClaudeCode, SetupRow.Section.Rules)) }
        sees("Bash(npm test *)")
        sees(WordsSetup.ruleList("deny"))
        sees(WordsSetup.wouldBeIgnored)
        host.back()
        sees(WordsSetup.everyday("default_model", null))
    }

    @Test fun `a skill's state and an MCP server's state are said in the core's words and changed by their wire names`() = runComposeUiTest {
        val b = bench()
        val host = open(b, Place.Setup(b.key, AgentKind.ClaudeCode, SetupRow.Section.Skills))
        sees("deploy")
        // pdf is on: that choice is the chosen one, said as the core says it.
        waitUntil(timeoutMillis = 10_000) {
            onAllNodes(hasText(WordsSetup.skillState("on")) and isSelected()).fetchSemanticsNodes().isNotEmpty()
        }
        press(WordsSetup.skillState("name_only"))
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("setup.change").isNotEmpty() }
        val skill = b.requestsOf("setup.change").single().o("change")
        assertEquals("skill_set", skill.s("kind")); assertEquals("pdf", skill.s("name")); assertEquals("name_only", skill.s("state"))
        snap("setup-skills-narrow")
        // db waits for approval: that is a project's own matter, so it is offered for a project's folder and says so before.
        runOnIdle { host.go(Place.Setup(b.key, AgentKind.ClaudeCode, SetupRow.Section.ToolServers)) }
        sees(WordsSetup.toolServerState("not_approved"))
        sees(WordsSetup.toolServerState("connected"))
        assertTrue(b.requestsOf("setup.change").none { it.o("change").s("kind") == "tool_server_approve" })
    }

    @Test fun `the server's question for an update is shown whole and saying no sends nothing more`() = runComposeUiTest {
        val b = bench()
        var asked = 0
        b.refuse("agent.update.start") { if (asked++ == 0) b.refused("agent.update.start.answer~needs-confirmation") else null }
        open(b, Place.Update(b.key, nebrio.model.accounts.KeptCurrent.ClaudeCode))
        sees(WordsManageFrame.lookForUpdate)
        press(WordsManageFrame.lookForUpdate)
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.check").isNotEmpty() }
        sees(WordsManageFrame.updateNow)
        snap("update-newer")
        press(WordsManageFrame.updateNow)
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.start").isNotEmpty() }
        sees(nebrio.manage.WordsAgentUpdate.title)
        sees("claude update")
        snap("update-ask")
        press(WordsCommon.keepAsIs)
        waitForIdle()
        assertEquals(1, b.requestsOf("agent.update.start").size)
    }

    @Test fun `health lists each problem with its file, and the path can be copied`() = runComposeUiTest {
        val b = bench()
        open(b, Place.Health(b.key))
        sees("Invalid frontmatter: missing name")
        sees("/home/priya/.claude/skills/pdf/SKILL.md")
        press(WordsManageFrame.copyPath)
        waitUntil(timeoutMillis = 5000) { b.w.parts.clipboard.copied.contains("/home/priya/.claude/skills/pdf/SKILL.md") }
    }
}
