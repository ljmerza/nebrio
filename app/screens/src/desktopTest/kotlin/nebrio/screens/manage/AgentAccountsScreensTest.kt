package nebrio.screens.manage

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.Density
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.manage.WordsAgentAccounts as W
import nebrio.manage.WordsCommon
import nebrio.model.accounts.SharedPart
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.screens.WholeApp
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.testing.a
import nebrio.testing.jnum
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After

/** An agent's accounts as a person uses them, in the whole app: the owner first, the agent's own terminal, and what is never said or offered. */
@OptIn(ExperimentalTestApi::class)
class AgentAccountsScreensTest {
    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }
    private val claude = AgentKind.ClaudeCode

    private inner class On(val t: SkikoComposeUiTest, val b: Bench) {
        fun nodes(words: String) = t.onAllNodes(hasText(words, substring = true) or hasContentDescription(words, substring = true), useUnmergedTree = true)
        fun bring(m: SemanticsMatcher) { if (t.onAllNodes(m, true).fetchSemanticsNodes().isEmpty()) for (i in t.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices) if (runCatching { t.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }.isSuccess) return }
        fun wait(what: String, cond: () -> Boolean) = try { t.waitUntil(timeoutMillis = 15_000) { runCatching(cond).getOrDefault(false) } } catch (e: Throwable) { throw AssertionError("not $what; asked ${b.s.requests.map { it.s("type") }.takeLast(5)}; ${t.allText().take(1200)}", e) }
        fun sees(words: String) = wait("“$words”") { bring(hasText(words, substring = true)); nodes(words).fetchSemanticsNodes().isNotEmpty() }
        fun not(words: String) = assertTrue(nodes(words).fetchSemanticsNodes().isEmpty(), "“$words” isn't there")
        fun press(words: String, within: String? = null) {
            val m = (hasText(words) or hasContentDescription(words)) and hasClickAction() and (within?.let { hasAnyAncestor(hasTestTag(it)) } ?: hasClickAction())
            wait("“$words” to press") { bring(if (within != null) hasTestTag(within) else m); t.onAllNodes(m).fetchSemanticsNodes().lastOrNull().let { it != null && SemanticsProperties.Disabled !in it.config } }
            val all = t.onAllNodes(m); val n = all[all.fetchSemanticsNodes().size - 1]; runCatching { n.performScrollTo() }; n.performClick(); t.waitForIdle()
        }
        fun write(tag: String, words: String) { wait("the field $tag") { bring(hasTestTag(tag)); t.onAllNodes(hasTestTag(tag), true).fetchSemanticsNodes().isNotEmpty() }
            t.onNode(hasSetTextAction() and (hasTestTag(tag) or hasAnyAncestor(hasTestTag(tag))), useUnmergedTree = true).performTextReplacement(words); t.waitForIdle() }
        /** The owner's own question, before anything is sent. */
        fun owner(says: String, type: String) { val had = b.requestsOf(type).size; wait("the owner asked") { b.app.owner.question.value != null }; val q = b.app.owner.question.value!!; assertTrue(says in q.title + q.says, "${q.title} ${q.says}"); sees(q.title); assertEquals(had, b.requestsOf(type).size, "nothing sent before"); press(q.yes) }
        fun sent(type: String, n: Int = 1): JsonObject { wait("$type sent") { b.requestsOf(type).size >= n }; return b.requestsOf(type)[n - 1] }
        fun wrong(says: String) = wait("“$says” at the field") { t.onAllNodes(SemanticsMatcher.expectValue(SemanticsProperties.Error, says), true).fetchSemanticsNodes().isNotEmpty() }
        fun snap(name: String) { t.waitForIdle(); javax.imageio.ImageIO.write(t.onAllNodes(isRoot())[0].captureToImage().toAwtImage(), "png", java.io.File(galleryDir, "$name.png")) }
    }

    private fun page(start: String? = "accounts_changed", agent: AgentKind = claude, wide: Boolean = false, edit: (JsonObject) -> Unit = {}, more: (Bench) -> Unit = {}, block: On.() -> Unit) {
        val b = thirdBench(room = if (wide) nebrio.screens.Room.SideBySide else nebrio.screens.Room.One, desktop = wide).also { benches += it }; more(b)
        start?.let { b.live.event(b.fx(it, edit)); nebrio.testing.eventually("its accounts") { b.app.connections.view(b.key)?.value?.picture?.accounts != null } }
        b.app.home.alerts.dismissBanner(); b.app.home.nav.open(LastScreen.Screen.AgentAccounts(b.key, agent))
        runSkikoComposeUiTest(if (wide) Size(1600f, 900f) else Size(360f, 800f), Density(1f)) {
            setContent { Themed { WholeApp(b.app, b.where) } }
            On(this, b).apply { wait("the page") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Accounts(b.key, agent) } }.block()
        }
    }
    private fun work(e: JsonObject) = (e.a("accounts").items[0] as JsonObject).a("accounts").items[1] as JsonObject

    @Test fun `each account is a folder the agent signs in to, and nothing of a limit or an allowance is beside it`() = page {
        sees(W.intro(claude)); sees("Home"); sees(W.inUse); sees("3 sessions run with it."); sees("Choir committee")
        press(nebrio.home.WordsHomeFrame.iconMore, AccountTags.account("ac-choir"))
        sees("copied once, its own since"); sees("Not copied: village-calendar"); sees(W.removeRunning)
        sees(W.isolatedTitle); sees(W.isolatedWarns)
        for (w in listOf("%", "limit", "week", "five-hour")) not(w)
    }

    @Test fun `an account is added by name with only what was chosen, after the owner, and its terminal opens`() = page(more = { b ->
        b.answer("accounts.add") { b.ok("accounts.add.answer").also { o -> o["attemptId"] = jstr("as-1") } } }) {
        press(W.add); snap("accounts-adding-empty"); write(AccountTags.name, "home"); wrong(W.nameTaken)
        write(AccountTags.name, "Press"); press(W.part(SharedPart.Instructions)); snap("accounts-adding")
        press(W.addYes); owner("Add “Press”?", "accounts.add")
        val r = sent("accounts.add"); assertEquals("Press", r.s("name")); assertEquals(listOf("instructions"), r.a("shares").items.map { (it as nebrio.model.wire.JsonString).value })
        b.live.event(b.fx("accounts_changed~in-its-terminal")); val ft = b.s.awaitTerminal()
        wait("its terminal") { t.onAllNodes(hasTestTag(AccountTags.terminal), true).fetchSemanticsNodes().isNotEmpty() && nodes("34 passed, 2 failed").fetchSemanticsNodes().isNotEmpty() }
        sees(W.terminalNote); snap("accounts-terminal")
        // The page is opened by its host's name, its code is typed into the agent's own terminal.
        press("Open claude.example"); assertEquals(1, b.w.parts.outside.opened.size)
        write("terminal-phone-keys", "CODE-1"); press(nebrio.talk.WordsTalkFrame.iconSend); wait("typed") { ft.typed.joinToString("") == "CODE-1\r" }
        assertTrue(b.s.requests.none { "CODE-1" in it.toString() }, "it goes to the terminal alone")
        b.live.event(b.fx("accounts_changed~signed-in-just-now")); ft.ended("done")
        press(nebrio.screens.parts.ScreenStrings.close); sees(W.intro(claude))
    }

    @Test fun `Back puts the terminal away and stops nothing, and stopping is its own press`() = page("accounts_changed~in-its-terminal", more = { b -> b.answer("accounts.signin.stop") { b.ok("accounts.signin.stop.answer") } }) {
        press(W.showTerminal); assertTrue(b.s.terminals.isEmpty()); owner(W.terminalAskSays, "accounts.signin"); val ft = b.s.awaitTerminal()
        wait("open") { t.onAllNodes(hasTestTag(AccountTags.terminal), true).fetchSemanticsNodes().isNotEmpty() && ft.open }
        assertTrue(b.app.home.nav.back()); wait("the page again") { t.onAllNodes(hasTestTag(AccountTags.terminal), true).fetchSemanticsNodes().isEmpty() && !ft.open }
        assertEquals(0, b.requestsOf("accounts.signin.stop").size); assertEquals(LastScreen.Screen.AgentAccounts(b.key, claude), b.app.screen.value)
        press(W.stop); assertEquals("as-1", sent("accounts.signin.stop").s("attemptId"))
    }

    @Test fun `using another asks the owner, then what the server asks, and says what stays`() = page(more = { b ->
        b.refuse("accounts.use") { if (it.members["confirmed"] == null) b.refused("accounts.use.answer~needs-confirmation") else null }; b.answer("accounts.use") { b.ok("accounts.use.answer") } }) {
        press(W.use, AccountTags.account("ac-choir")); owner("3 sessions that run with another account", "accounts.use"); sent("accounts.use"); sees("stay there"); snap("accounts-use-asked")
        press(W.useYes); assertEquals(1, sent("accounts.use", 2).a("confirmed").items.size); sees("until restarted")
    }

    @Test fun `renaming, making it the main one and removing`() = page(edit = { work(it)["running"] = jnum(0) }, more = { b ->
        b.answer("accounts.rename") { b.ok("accounts.rename.answer") }; b.answer("accounts.set_main") { b.ok("accounts.set_main.answer") }; b.refuse("accounts.remove") { b.refused("accounts.remove.answer~did-not-sign-out") } }) {
        val at = AccountTags.account("ac-choir"); press(nebrio.home.WordsHomeFrame.iconMore, at)
        press(W.rename, at); write(AccountTags.rename, "HOME"); wrong(W.nameTaken); snap("accounts-rename"); write(AccountTags.rename, "Press"); press(nebrio.home.WordsHome.save); assertEquals("Press", sent("accounts.rename").s("name")); sees(W.renamed)
        press(W.makeMain, at); assertEquals("ac-choir", sent("accounts.set_main").s("accountId"))
        press(W.remove, at); owner("Your account with the maker stays", "accounts.remove"); sent("accounts.remove"); sees("couldn't sign out of")
    }

    @Test fun `signing in for isolated sessions says whole what it means, on the page, to the owner and in the server's question`() = page("accounts_changed~isolated-ended", more = { b ->
        b.refuse("accounts.signin") { if (it.members["confirmed"] == null) b.refused("accounts.signin.answer~isolated-needs-confirmation") else null } }) {
        sees(W.isolatedWarns); press(W.signIn, AccountTags.isolated); owner(W.isolatedWarns, "accounts.signin"); assertEquals("isolated", sent("accounts.signin").o("where").s("kind"))
        wait("asked") { nodes(W.isolatedWarns).fetchSemanticsNodes().size >= 1 && t.onAllNodes(hasText(WordsCommon.keepAsIs)).fetchSemanticsNodes().isNotEmpty() }; snap("accounts-isolated-asked")
        press(WordsCommon.keepAsIs); assertEquals(1, b.requestsOf("accounts.signin").size)
    }

    @Test fun `what the agent didn't say is never signed out, and why none can be added is said`() {
        page("accounts_changed~not-known") { sees("didn't say whether it is signed in"); not("Signed out") }
        page("accounts_changed~managed") { sees("decides which account"); snap("accounts-managed") }
    }

    @Test fun `the agent's page leads there and shows nothing of it beside the allowance`() = page {
        b.app.home.nav.open(LastScreen.Screen.Accounts(b.key, claude)); wait("the agent's page") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Agents(b.key, claude) }
        not("Choir committee"); not(W.use); press(W.title); wait("its accounts") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Accounts(b.key, claude) }; sees("Choir committee")
    }

    @Test fun `in a computer's window they stand alone, with no allowance and no word of a limit beside them`() = page(wide = true) {
        b.app.home.nav.open(LastScreen.Screen.Accounts(b.key, claude)); wait("the agent's page") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Agents(b.key, claude) }; sees("100% used")
        press(W.title); wait("its accounts") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Accounts(b.key, claude) && nodes("limit reached").fetchSemanticsNodes().isEmpty() }
        for (w in listOf("%", "limit reached", "allowance", "five-hour")) not(w); assertTrue(t.onAllNodes(hasTestTag("home-list"), true).fetchSemanticsNodes().isEmpty()); snap("side-1600-agent-accounts")
        assertTrue(b.app.home.nav.back()); wait("the agent's page again") { nebrio.screens.Hosts.last?.stack?.lastOrNull() == Place.Agents(b.key, claude) && nodes("limit reached").fetchSemanticsNodes().isNotEmpty() }
    }
}
