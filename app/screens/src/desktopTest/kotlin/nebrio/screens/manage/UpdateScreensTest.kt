package nebrio.screens.manage

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isToggleable
import androidx.compose.ui.test.onAllNodesWithText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsAgentUpdate
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.screens.uitest.runComposeUiTest
import nebrio.testing.bool
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.After

/** Keeping Claude Code, Codex and Copilot CLI current, as a person uses the page. */
@OptIn(ExperimentalTestApi::class)
class UpdateScreensTest {
    private val benches = ArrayList<Bench>()
    private fun bench() = Bench().also { benches += it }
    @After fun close() { benches.forEach { it.close() } }

    private fun ComposeUiTest.open(b: Bench, place: Place): ManageHost {
        setContent { PaneAt(b, LastScreen.Screen.Accounts(b.key, AgentKind.ClaudeCode), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(place) }
        return host
    }
    private fun ComposeUiTest.not(words: String) = assertTrue(onAllNodesWithText(words, substring = true).fetchSemanticsNodes().isEmpty(), "“$words” isn't there")
    private fun Bench.asks(type: String, question: String) = refuse(type) { if ((it.members["confirmed"] as? JsonArray)?.items.isNullOrEmpty()) refused(question) else null }

    @Test fun `T-17·1 the switch is one press, then the owner, then the server's question whole, and only then it is sent on`() = runComposeUiTest {
        val b = bench()
        b.asks("agent.update.switch", "agent.update.switch.answer~needs-confirmation")
        open(b, Place.Update(b.key, KeptCurrent.ClaudeCode))
        sees(WordsAgentUpdate.keep("Claude Code"))
        snap("update-switch")
        press(WordsAgentUpdate.keep("Claude Code"))
        waitUntil(timeoutMillis = 10_000) { b.app.owner.question.value != null }
        assertTrue(b.requestsOf("agent.update.switch").isEmpty(), "nothing goes before the owner said yes")
        runOnIdle { b.app.owner.yes() }
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.switch").size == 1 }
        val yes = WordsAgentUpdate.keepYes
        sees(yes)
        snap("update-switch-ask")
        press(yes)
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.switch").size == 2 }
        assertEquals(true, b.requestsOf("agent.update.switch").last().bool("on"))
    }

    @Test fun `T-17·5 where a container keeps the program, the reason and the command stand and no switch does`() = runComposeUiTest {
        val b = bench()
        b.live.event(b.fx("agent_changed~cannot-update-here"))
        open(b, Place.Update(b.key, KeptCurrent.ClaudeCode))
        sees(WordsAgentUpdate.runIt)
        sees(WordsAccounts.copyCommand)
        assertTrue(onAllNodes(isToggleable()).fetchSemanticsNodes().isEmpty(), "no switch")
        snap("update-container")
    }

    @Test fun `T-17·4 Copilot CLI has a row on the agent's page and a page of its own, which says that nothing else is done with it`() = runComposeUiTest {
        val b = bench()
        b.live.event(b.fx("companions_changed"))
        eventually("known") { b.app.connections.view(b.key)?.value?.picture?.companions != null }
        val host = open(b, Place.Agents(b.key, AgentKind.ClaudeCode))
        sees("Copilot CLI")
        snap("agents-with-copilot")
        runOnIdle { host.go(Place.Update(b.key, KeptCurrent.Copilot)) }
        sees(WordsAgentUpdate.onlyKept("Copilot CLI"))
        not(WordsHome.newSession)
        snap("update-copilot")
    }

    @Test fun `T-17·2 who else updates the program stands beside the switch, and stopping that is asked with the change it makes`() = runComposeUiTest {
        val b = bench()
        b.asks("agent.update.own", "agent.update.own.answer~needs-confirmation")
        open(b, Place.Update(b.key, KeptCurrent.ClaudeCode))
        sees(WordsAgentUpdate.itself("Claude Code", "yes"))
        press(WordsAgentUpdate.ownStop("Claude Code"))
        waitUntil(timeoutMillis = 10_000) { b.app.owner.question.value != null || b.requestsOf("agent.update.own").isNotEmpty() }
        runOnIdle { b.app.owner.yes() }
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.own").size == 1 }
        sees(WordsAgentUpdate.ownYes)
        snap("update-own-ask")
        press(WordsAgentUpdate.ownYes)
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("agent.update.own").size == 2 }
        assertEquals(false, b.requestsOf("agent.update.own").last().bool("on"))
    }
}
