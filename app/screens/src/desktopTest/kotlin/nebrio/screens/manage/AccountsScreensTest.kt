package nebrio.screens.manage


import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import nebrio.home.WordsHome
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.screens.uitest.runComposeUiTest
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After

@OptIn(ExperimentalTestApi::class)
class AccountsScreensTest {
    private val benches = ArrayList<Bench>()
    private fun bench() = Bench().also { benches += it }
    @After fun close() { benches.forEach { it.close() } }
    private fun Bench.accounts(agent: AgentKind = AgentKind.ClaudeCode) = LastScreen.Screen.Accounts(key, agent)

    @Test fun `the account page says what is wrong, what is left and the card's own next steps`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        sees(WordsAccounts.moveToProvider)
        sees(WordsAccounts.usage)
        // The short window's meter, at its limit, and the week with its pace.
        waitUntil(timeoutMillis = 10_000) { onAllNodes(hasContentDescription("limit reached", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        sees("Day ")
        // Both agents are in use here, so each sentence says which it means: a tab for each.
        sees("Codex")
        snap("agents-claude-narrow")
    }

    @Test fun `Codex not signed in gives the exact command, ready to copy`() = runComposeUiTest {
        val b = bench()
        b.live.event(b.fx("agent_changed~never-signed-in"))
        setContent { PaneAt(b, b.accounts(AgentKind.Codex), 360, 800) }
        sees("codex login")
        press(WordsAccounts.copyCommand)
        waitUntil(timeoutMillis = 5000) { b.w.parts.clipboard.copied.contains("codex login") }
    }

    @Test fun `going on with another provider moves the stopped session after one choice`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        press(WordsAccounts.moveToProvider)
        sees("OpenRouter")
        seesNot("Basalt relay") // out of credit: not offered
        snap("go-on")
        onAllNodesWithText("OpenRouter").onFirst().performClick()
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("session.move_provider").isNotEmpty() }
        assertEquals("0d9e8f7a-reports", b.requestsOf("session.move_provider").first().s("sessionId"))
    }

    @Test fun `signing in from the phone, choose the plan, open the page, a half-copied code is caught before it is used`() = runComposeUiTest {
        val b = Bench(edit = { it.members["signIn"] = nebrio.testing.jnull }).also { benches += it }
        b.answer("signin.start") { b.ok("signin.start.answer") }
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        press(WordsAccounts.signIn)
        press(WordsAccounts.kindChoice(true))
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("signin.start").isNotEmpty() }
        snap("sign-in-starting")
        b.live.event(b.fx("signin_changed~page"))
        press(WordsAccounts.openPage)
        waitUntil(timeoutMillis = 5000) { b.w.parts.outside.opened.contains("https://claude.example/oauth/authorize?code=true&client_id=made-up&state=kJ3vQ") }
        onAllNodes(hasSetTextAction()).onFirst().performTextInput("A1b2C3d4")
        press(WordsManageFrame.send)
        sees(WordsAccounts.code(nebrio.model.accounts.CodeOutcome.Incomplete)!!)
        assertTrue(b.requestsOf("signin.code").isEmpty())
        snap("sign-in-code-incomplete")
        sees(WordsAccounts.cancel)
    }

    @Test fun `signing out asks first, and keeping it sends nothing`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        sees(WordsAccounts.moveToProvider)
        b.agent { a -> a["account"] = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr("Max")) }
        // The question is the server's own: it always wants a yes for this.
        b.refuse("agent.sign_out") { jobj("cause" to jstr("needs_confirmation"), "says" to jstr("Signs everybody out."), "retry" to jstr("no"), "confirmation" to
            jobj("id" to jstr("cf-out"), "kind" to jstr("sign_out_everywhere"), "says" to jstr("Every session there stops working."), "expiresAt" to nebrio.testing.jnum(System.currentTimeMillis() + 600_000))) }
        press(WordsAccounts.signOut)
        sees("Every session there stops working.")
        snap("sign-out-ask")
        press(WordsCommon.keepAsIs)
        waitForIdle()
        assertTrue(b.requestsOf("agent.sign_out").size == 1)
    }

    @Test fun `providers list what each sends where, credit as far as known, and trouble`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, LastScreen.Screen.Accounts(b.key, AgentKind.ClaudeCode), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Providers(b.key)) }
        sees(WordsAccounts.subscription)
        sees("OpenRouter"); sees("Basalt relay")
        sees(WordsAccounts.keyStored(true))
    }

    @Test fun `removing a provider asks first with how many sessions stop, and keeping it sends nothing`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Providers(b.key)) }
        sees("Basalt relay")
        sees(WordsAccounts.remove)
        onAllNodesWithText(WordsAccounts.remove).onFirst().performClick()
        sees("Remove Basalt relay?")
        snap("provider-remove-ask")
        press(WordsCommon.keepAsIs)
        assertTrue(b.requestsOf("provider.remove").isEmpty())
    }

    @Test fun `a key is typed once, sent, and never shown again`() = runComposeUiTest {
        val b = bench()
        b.answer("provider.save") { b.ok("provider.save.answer") }
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.ProviderEntry(b.key, null)) }
        sees(WordsManageFrame.key)
        val fields = onAllNodes(hasSetTextAction())
        fields[0].performTextInput("Quill two")
        fields[2].performTextInput("sk-or-v1-secretsecret")
        // The typed key is never drawn as text: the field hides it.
        waitForIdle()
        assertFalse(allText().contains("sk-or-v1-secretsecret"))
        snap("provider-key-typed")
        press(WordsHome.save)
        waitUntil(timeoutMillis = 10_000) { b.requestsOf("provider.save").isNotEmpty() }
        assertTrue(b.requestsOf("provider.save").single().o("key").toString().contains("sk-or-v1-secretsecret"))
        waitUntil(timeoutMillis = 10_000) { onAllNodesWithText(WordsAccounts.saved(), substring = true).fetchSemanticsNodes().isNotEmpty() || onAllNodesWithText("Saved", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertFalse(allText().contains("secretsecret"))
        snap("provider-saved")
    }

    @Test fun `the usage panel has a part per agent with only what exists`() = runComposeUiTest {
        val b = bench()
        setContent { PaneAt(b, b.accounts(), 360, 800) }
        val host = waitHost(b)
        runOnIdle { host.go(Place.Usage(null)) }
        sees("Claude Code · heron")
        sees(WordsAccounts.nothingYet(AgentKind.Codex))
    }
}

/** Every word on screen, editable fields included (for checking that a secret is never drawn). */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.allText(): String {
    fun walk(n: SemanticsNode): List<String> =
        listOfNotNull(n.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }, n.config.getOrNull(SemanticsProperties.EditableText)?.text) + n.children.flatMap(::walk)
    return walk(onRoot(useUnmergedTree = true).fetchSemanticsNode()).joinToString("\n")
}
