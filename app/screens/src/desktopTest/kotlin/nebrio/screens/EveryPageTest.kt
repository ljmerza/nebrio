package nebrio.screens

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.Density
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsServers
import nebrio.isolated.WordsIsolated
import nebrio.isolated.WordsIsolatedSettings
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsChoices
import nebrio.manage.WordsManageFrame
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.device.LastScreen
import nebrio.news.WordsNews
import nebrio.screens.home.HomeTags
import nebrio.screens.manage.Bench
import nebrio.screens.manage.Place
import nebrio.screens.manage.PresetTags
import nebrio.screens.manage.Themed
import nebrio.screens.manage.placed
import nebrio.screens.manage.stock
import nebrio.screens.talk.ChangedTags
import nebrio.screens.talk.FactTags
import nebrio.screens.talk.StartMoreTags
import nebrio.screens.talk.WorkPageTags
import nebrio.screens.talk.partThree
import nebrio.screens.talk.sessionIn
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.speaking.WordsSpeaking
import nebrio.testing.eventually
import nebrio.tools.WordsTools
import org.junit.After

/**
 * Every page reached the way a person reaches it: from Home, by pressing what is drawn, on a phone's one pane and in a
 * computer's window. Nothing here opens a page itself; Back (a person's too) is the only other way used.
 */
@OptIn(ExperimentalTestApi::class)
class EveryPageTest {
    private var bench: Bench? = null
    @After fun close() { bench?.close() }

    private inner class Walk(val t: SkikoComposeUiTest, val b: Bench) {
        val at get() = b.app.screen.value
        /** Where the settings' and accounts' pane stands; the last one drawn. */
        val place: Place? get() = Hosts.last?.stack?.lastOrNull()

        private fun match(words: String) = (hasText(words) or hasContentDescription(words)) and hasClickAction()
        private fun like(words: String) = (hasText(words, substring = true) or hasContentDescription(words, substring = true)) and hasClickAction()

        private fun seen(m: SemanticsMatcher) = t.onAllNodes(m).fetchSemanticsNodes().indexOfFirst { it.placed() }

        /** Brings on the screen and presses; [m]s in the order they are looked for. */
        private fun pressFirst(what: String, vararg ms: SemanticsMatcher, last: Boolean = false) {
            t.waitFor("$what to press") {
                ms.any { m ->
                    // On the page beside the list: brought up there, whatever the list shows of the same.
                    if (last) for (i in t.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices.reversed()) if (runCatching { t.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }.isSuccess) break
                    if (seen(m) < 0) for (i in t.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices) if (seen(m) < 0) runCatching { t.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }
                    // Further down a page that isn't a lazy list: there, but not on the screen yet.
                    if (seen(m) < 0) for (i in t.onAllNodes(m).fetchSemanticsNodes().indices) if (seen(m) < 0) runCatching { t.onAllNodes(m)[i].performScrollTo() }
                    seen(m) >= 0
                }
            }
            val m = ms.first { seen(it) >= 0 }
            val n = t.onAllNodes(m)[if (last) t.onAllNodes(m).fetchSemanticsNodes().indexOfLast { it.placed() } else seen(m)]
            runCatching { n.performScrollTo() }
            // What comes from the server a moment later may still move it: pressed once it stands still, as a person does.
            var was: Rect? = null
            t.waitFor("$what stands still") { val now = n.fetchSemanticsNode().boundsInRoot; (now == was).also { was = now; if (!it) Thread.sleep(50) } }
            n.performClick()
            t.waitForIdle()
        }
        fun press(words: String) = pressFirst("“$words”", match(words), like(words))
        /** The same words in the page beside the list, where a computer's list says them too. */
        fun pressOnPage(words: String) = pressFirst("“$words”", match(words), like(words), last = true)
        /** Scrolls to what says [words], as a person looks for it. */
        fun look(words: String) = t.waitFor("$words seen") {
            val m = hasText(words)
            for (i in t.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices) runCatching { t.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }
            seen(m) >= 0
        }
        fun tap(tag: String) = pressFirst(tag, hasTestTag(tag), last = true)

        fun to(what: String, cond: () -> Boolean) = t.waitFor(what, 20_000, cond)
        fun toPlace(p: Place) = to("at $p, but at ${place}") { place == p }
        fun toTag(tag: String) = to("at $tag") { t.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }

        fun back() { assertTrue(b.app.home.nav.back(), "Back does something"); t.waitForIdle() }
        /** Back until the list alone is there, as a person goes home. */
        fun home() {
            var n = 0
            while (at != LastScreen.Screen.Home) { check(n++ < 12) { "Back never comes home: $at" }; back() }
        }

        fun settingsSide() { if (b.app.home.home.picture.value.side != nebrio.model.device.HomeArrangement.Side.Settings) press(nebrio.home.WordsHome.side(nebrio.model.device.HomeArrangement.Side.Settings)); look(WordsHomeFrame.thisApp) }
        fun liveSide() { if (b.app.home.home.picture.value.side != nebrio.model.device.HomeArrangement.Side.Live) press("Back") }
        fun settings() { settingsSide(); press(WordsHomeFrame.preferences); to("the settings") { at == LastScreen.Screen.Settings && place == Place.Settings } }
        fun serverPage() { settingsSide(); press(b.app.home.servers.picture.value.chooser.rows.first().spoken); to("the server's page") { at == LastScreen.Screen.ServerPage(b.key) } }
        fun agent() { serverPage(); press("Claude Code"); toPlace(Place.Agents(b.key, AgentKind.ClaudeCode)) }
    }

    private fun needsSignIn(v: nebrio.model.wire.JsonValue) {
        if (v is nebrio.model.wire.JsonArray) v.items.forEach(::needsSignIn)
        if (v is nebrio.model.wire.JsonObject) {
            if (v.members.values.any { (it as? nebrio.model.wire.JsonString)?.value == "github" } && "state" in v.members) v.members["state"] = nebrio.testing.jstr("needs_sign_in")
            v.members.values.toList().forEach(::needsSignIn)
        }
    }

    /** An isolated session that has ended and left its work. */
    private val left = "session_changed~left-a-patch"

    private fun walk(computer: Boolean, block: Walk.() -> Unit) {
        val b = Bench(room = if (computer) Room.SideBySide else Room.One, desktop = computer, edit = { partThree(it) }).stock().also { bench = it }
        b.answer("release.notes") { _ -> b.ok("release.notes.answer") }
        // One of its MCP servers waits for a sign-in.
        b.answer("setup.read") { _ -> b.ok("setup.read.answer").also(::needsSignIn) }
        b.s.change(left)
        eventually("the copy is known") { b.app.connections.view(b.key)?.value?.picture?.sessions?.get(SessionId(sessionIn(left))) != null }
        b.live.event(b.fx("isolated_choices_changed"))
        eventually("its presets are known") { b.app.connections.view(b.key)?.value?.picture?.isolatedChoices?.presets?.isNotEmpty() == true }
        b.live.event(b.fx("accounts_changed")); eventually("its accounts are known") { b.app.connections.view(b.key)?.value?.picture?.accounts != null }
        b.app.home.alerts.dismissBanner()
        runSkikoComposeUiTest(if (computer) Size(1280f, 800f) else Size(360f, 800f), Density(1f)) {
            setContent { Themed { WholeApp(b.app, b.where) } }
            Walk(this, b).block()
        }
    }

    // ---- the settings, and each server's own

    private fun Walk.settingsPages(computer: Boolean) {
        val k = b.key
        settings(); press(WordsChoices.title); toPlace(Place.Choices); back()
        toPlace(Place.Settings); press(nebrio.manage.WordsLicences.title); toPlace(Place.Licences); press(nebrio.manage.WordsLicences.whole); toPlace(Place.LicenceText(null)); back(); toPlace(Place.Licences); back()
        toPlace(Place.Settings); press(WordsSpeaking.speaking); toPlace(Place.Speaking)
        pressOnPage("Can listen"); toPlace(Place.ServerSpeech(k)); back(); back()
        toPlace(Place.Settings); pressOnPage("heron"); toPlace(Place.OnServer(k))
        pressOnPage(WordsSpeaking.speaking); toPlace(Place.ServerSpeech(k)); back()
        press(WordsNews.title(false)); toPlace(Place.WhatsNew(k, false)); back()
        press(WordsIsolatedSettings.title); toPlace(Place.Sealed(k))
        press(WordsIsolated.keptTitle); toPlace(Place.Kept(k)); back()
        press(nebrio.isolated.WordsOwnQuestions.pageTitle); toPlace(Place.OwnAnswers(k)); back()
        press(WordsIsolatedSettings.presets); toPlace(Place.Presets(k))
        tap(PresetTags.newPreset); toPlace(Place.PresetForm(k, null)); back()
        tap(PresetTags.newList); toPlace(Place.ListForm(k, null)); back()
        look(b.app.connections.view(k)!!.value!!.picture!!.isolatedChoices!!.presets.first().name); press(nebrio.talk.WordsTalkFrame.change); to("a preset's form") { (place as? Place.PresetForm)?.id != null }
        back(); back(); back(); back()
        toPlace(Place.Settings)
        // What's new in the app's own next version, from the offer of it.
        pressOnPage(WordsNews.open); toPlace(Place.WhatsNew(k, true)); back()
        pressOnPage(WordsManageFrame.usage); toPlace(Place.Usage(null)); back()
        press(WordsManageFrame.reportPage); toPlace(Place.Report(null)); back()
        if (!computer) { press(WordsManageFrame.downloads); toPlace(Place.Downloads); back() }
        press(WordsManageFrame.connectionLogPage); to("the log") { at is LastScreen.Screen.ConnectionLog }
        home()
    }
    @Test fun `the settings and each server's own, on a phone`() = walk(false) { settingsPages(false) }
    @Test fun `the settings and each server's own, at a computer`() = walk(true) { settingsPages(true) }

    // ---- a server's page and its agents

    private fun Walk.serverPages() {
        val k = b.key; val cc = AgentKind.ClaudeCode
        serverPage()
        tap(HomeTags.waiting); to("what waits") { at == LastScreen.Screen.Waiting(k) }; back()
        press(WordsIsolatedSettings.title); toPlace(Place.Sealed(k)); back()
        tap(HomeTags.serverSettings); toPlace(Place.OnServer(k)); back()
        pressOnPage(b.app.home.servers.picture.value.page!!.connectionLog!!); to("its log") { at == LastScreen.Screen.ConnectionLog(k) }; back()
        home()
        settingsSide(); tap(HomeTags.waiting); to("what waits anywhere") { at == LastScreen.Screen.Waiting() }; home()
        settingsSide(); press(WordsServers.connectionLog); to("the whole log") { at == LastScreen.Screen.ConnectionLog() }; home()
        agent()
        press(nebrio.manage.WordsAgentAccounts.title); toPlace(Place.Accounts(k, cc)); back()
        press(WordsManageFrame.updatePage); toPlace(Place.Update(k, nebrio.model.accounts.KeptCurrent.ClaudeCode)); back()
        press(WordsManageFrame.healthPage); toPlace(Place.Health(k)); back()
        press(WordsManageFrame.providersPage); toPlace(Place.Providers(k))
        press(WordsManageFrame.newProvider); toPlace(Place.ProviderEntry(k, null)); back()
        press(nebrio.talk.WordsTalkFrame.change); to("a provider's form") { (place as? Place.ProviderEntry)?.id != null }; back(); back()
        press(nebrio.home.WordsServers.serverSettings); toPlace(Place.OnServer(k)); back()
        pressOnPage(WordsManageFrame.usage); toPlace(Place.Usage(k)); back()
        press(WordsManageFrame.reportPage); toPlace(Place.Report(k)); back()
        press(WordsManageFrame.setupPage); toPlace(Place.Setup(k, cc))
        press(WordsManageFrame.toolServers); toPlace(Place.Setup(k, cc, nebrio.manage.SetupRow.Section.ToolServers))
        press(WordsTools.addTitle); toPlace(Place.AddTool(k, cc)); back()
        press("github"); toPlace(Place.ToolServer(k, cc, "github"))
        press(WordsAccounts.signIn); to("an MCP server's sign-in") { place is Place.ToolSignIn }
        home()
    }
    @Test fun `a server's page and its agents, on a phone`() = walk(false) { serverPages() }
    @Test fun `a server's page and its agents, at a computer`() = walk(true) { serverPages() }

    // ---- a session's pages, a project's files and changes, starting one

    private fun Walk.talkPages(computer: Boolean) {
        val copy = SessionId(sessionIn(left))
        liveSide()
        val card = b.app.home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == copy }
        if (card != null) press(card.title.text) else error("the copy has no card: ${b.app.home.home.picture.value.groups.flatMap { it.cards }.map { it.sessionId.value }}")
        to("the session") { at == LastScreen.Screen.Session(b.key, copy) }
        for ((row, page) in listOf(FactTags.work to WorkPageTags.page)) {
            // Beside the session in a computer's window; behind its key on a phone.
            if (t.onAllNodes(hasTestTag(row), useUnmergedTree = true).fetchSemanticsNodes().isEmpty()) press(nebrio.talk.WordsTalkFrame.aboutSession)
            tap(row); toTag(page); back()
        }
        home(); liveSide()
        // The files of a session's folder and what changed there, from its card's menu.
        fun menu() { b.app.home.home.longPress(b.key, SessionId("77aa01c4-spokes")); eventually("menu") { b.app.home.home.picture.value.menu != null } }
        menu(); press(nebrio.home.WordsHomeFrame.openFiles); to("the folder's files") { at is LastScreen.Screen.Folder || place is Place.Folder }
        home()
        menu(); press(nebrio.changes.WordsChanges.title); toTag(ChangedTags.page); back()
        home()
        // Starting one, isolated.
        press("New session"); press(nebrio.isolated.WordsIsolated.session); toTag(StartMoreTags.reach)
        assertEquals(LastScreen.Screen.Home, at)
    }
    @Test fun `a session's pages, a project's and the form, on a phone`() = walk(false) { talkPages(false) }
    @Test fun `a session's pages, a project's and the form, at a computer`() = walk(true) { talkPages(true) }
}
