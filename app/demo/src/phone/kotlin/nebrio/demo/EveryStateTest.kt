package nebrio.demo

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import nebrio.home.WordsHomeFrame
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.phone.Limit
import nebrio.phone.uitest.createEmptyComposeRule
import nebrio.screens.home.HomeTags
import nebrio.screens.talk.DetailsTags
import nebrio.screens.talk.StartTags
import nebrio.talk.SessionPart
import nebrio.talk.WordsTalkFrame
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** A picture of every state the app has, for looking through them on a phone: `:demo:states` puts them into `gallery/owner`, with what each shows. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h800dp-port-xxhdpi")
class EveryStateTest {
    @get:Rule val limit = Limit(900)
    @get:Rule val ui = createEmptyComposeRule()
    private val to = File(System.getProperty("nebrio.demo.states") ?: "${Pictures.taken}/states").also { it.mkdirs() }

    private inner class Walk(val p: PhoneSession) {
        /** The line in the list is in a file of its own until all are there: `<number> <file> <tab> <what it shows>`. */
        fun shot(name: String, shows: String) { p.shoot(name).save(to); File(to, "$name.line").writeText("$name.png\t$shows\n") }
        fun tap(tag: String) = p.press(tag, hasTestTag(tag))
        fun part(s: SessionPart) { val m = hasText(WordsTalkFrame.partShort(s)) and hasAnyAncestor(hasTestTag(DetailsTags.parts)); p.press("part $s", m); p.until("settled") { true } }
        fun top(at: Int = 0) = ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToIndex(at)
        fun quiet() = p.until("no banner") { p.app.home.alerts.dismissBanner(); p.app.home.alerts.banner.value == null && !p.seen(hasTestTag("banner")) }
        fun all() { p.app.home.servers.chooseAll(); p.until("all sessions") { p.servers.all { s -> s.computer.sessions.filter { it.members["over"] == null }.all { x -> p.app.home.home.picture.value.lists((x.members["id"] as nebrio.model.wire.JsonString).value) } } }; quiet() }
        fun open(id: String) { p.app.home.nav.open(LastScreen.Screen.Session(p.key(p.servers[0]), nebrio.model.common.SessionId(id))); p.until("session $id") { p.seen(hasTestTag("session:$id")) && p.app.session(p.key(p.servers[0]), nebrio.model.common.SessionId(id)).picture.value.chat.rows.isNotEmpty() }; quiet() }
        fun back() = p.back()
        /** A key of the bar at the foot. */
        fun side(n: Int) { quiet(); ui.onAllNodes(hasAnyAncestor(hasTestTag(HomeTags.pages)) and isSelectable())[n].performClick(); p.until("there") { true } }
    }
    private fun walk(made: (() -> Long) -> List<DemoServer>, look: Walk.() -> Unit) = PhoneSession(ui, Pictures.morning(), made).use { p ->
        nebrio.platform.Here.twelveHours = true
        try { Walk(p).look() } finally { nebrio.platform.Here.twelveHours = false }
    }

    @Test fun groups() = walk(Made::few) { all(); shot("01-home-every-group", "Home with every group at once: needs input, ready for review, working, completed, and one that failed") }

    @Test fun home() = walk(Made::day) {
        all()
        shot("02-home-two-computers", "Home with two computers together, Claude Code and Codex")
        top(6); shot("03-home-scrolled", "Home scrolled down: the list fades out above the bar")
        top()
        tap(HomeTags.search); p.until("the field") { p.seen(hasTestTag(HomeTags.find)) }; shot("06-home-search", "Search opened from the glass in the head")
        ui.onNode(hasSetTextAction() and (hasTestTag(HomeTags.find) or hasAnyAncestor(hasTestTag(HomeTags.find))), useUnmergedTree = true).performTextInput("recipe"); shot("07-home-search-found", "Search with a word in it")
        p.until("closed") { back(); !p.seen(hasTestTag(HomeTags.find)) }
        p.app.home.home.widen(); tap(HomeTags.filter); shot("08-home-filter", "The filter sheet")
        p.press("a project", hasText("recipe-box") and hasAnyAncestor(hasTestTag("filter-sheet")).or(hasText("recipe-box")))
        back(); shot("09-home-filter-on", "A filter that is on: the key in the head shows it")
        p.app.home.home.widen(); tap(HomeTags.sort); shot("10-home-sort", "The sort sheet"); back()
        tap(HomeTags.usage); shot("11-usage", "The usage sheet from the gauge in the head: both computers"); back()
        p.app.home.servers.choose(p.key(p.servers[0])); p.until("one") { true }; quiet(); shot("04-home-one-computer", "Home with one computer chosen")
        tap(HomeTags.computer); shot("05-home-computers", "Choosing the computer"); back()
        side(1); p.until("history") { p.seen(hasText("Dark mode for the shop")) }; shot("50-history", "History")
        side(2); shot("51-settings", "Settings")
        p.app.home.nav.open(LastScreen.Screen.AgentAccounts(p.key(p.servers[0]), AgentKind.ClaudeCode)); p.until("accounts") { p.seen(hasText("Choir")) }; shot("52-runs-on", "What Claude Code runs on")
        p.home(); side(0)
        p.press("a new session", hasContentDescription("New session")); p.until("the form") { p.seen(hasTestTag(StartTags.task)) }
        p.press("the folder", hasTestTag(StartTags.folder)); p.press("a project", hasText("recipe-box")); p.until("chosen") { p.seen(hasTestTag(StartTags.task)) }
        ui.onNode(hasSetTextAction() and (hasTestTag(StartTags.task) or hasAnyAncestor(hasTestTag(StartTags.task))), useUnmergedTree = true).performTextInput("Show a picture of each recipe in the list")
        shot("32-new-session", "New session")
        tap(StartTags.caution); shot("33-new-session-mode", "New session: choosing the permission mode, each with its sign"); back()
        p.app.talk.sheet.sealed(true); p.until("isolated") { p.app.talk.sheet.picture.value?.sealed == true }; shot("34-isolated-session", "New session, isolated")
    }

    @Test fun agents() = walk(Made::families) {
        all()
        fun at(id: String, name: String, shows: String) { ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToNode(hasTestTag("hanging-$id")); shot(name, shows) }
        shot("12-agents-list", "Home with sub-agents and isolated sessions in boxes under those that started them")
        at("ask-par", "13-agents-needs-input", "A sub-agent needs input: its session asks for it, with one line that says who wants it")
        at("deep-par", "14-agents-three-levels", "Three levels deep, isolated sessions among them")
        at("one-par", "15-agents-one", "One sub-agent")
        at("fail-par", "16-agents-failed", "One sub-agent failed, another works on")
        at("over-par", "17-agents-parent-ended", "The session that started it has ended, and the isolated one below still works")
        ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToIndex(0); ui.onNode(hasScrollToNodeAction() and hasTestTag("home-list")).performScrollToNode(hasContentDescription("Labels from the shelf list", substring = true)); shot("18-agents-all-completed", "All sub-agents completed: only their session is left")
    }

    @Test fun working() = walk(Made::calm) { all(); open("s-work"); shot("20-session-working", "A session: Working, with the sub-agents it started") }

    @Test fun sessions() = walk(Made::states) {
        all()
        for ((id, name, shows) in listOf(Triple("s-work", "20b-session-asked-below", "Needs input: what an isolated session under it asks"), Triple("s-cmd", "21-session-command", "Needs input: a command"), Triple("s-edit", "22-session-change", "Needs input: a file change"),
            Triple("s-ques", "23-session-question", "Needs input: a question"), Triple("s-plan", "24-session-plan", "Needs input: a plan"), Triple("s-many", "25-session-several", "Needs input: several at once"), Triple("s-rev", "26-session-review", "Ready for review"),
            Triple("s-done", "27-session-completed", "Completed"), Triple("s-fail", "28-session-failed", "Failed"), Triple("s-stop", "29-session-stopped", "Stopped"), Triple("s-limit", "30-session-limit", "Usage limit reached"))) {
            open(id); shot(name, "A session: $shows")
            if (id == "s-many") { p.press("all asks", hasText(WordsTalkFrame.seeAll)); shot("25b-session-several-all", "All that it asks, one under the other (Approve all 3 follows below the last)"); back() }
            p.home()
        }
        open("s-work"); p.press("details", hasContentDescription(WordsTalkFrame.aboutSession))
        for ((s, name) in listOf(SessionPart.Overview to "Overview", SessionPart.Side to "BTW", SessionPart.Permissions to "Permissions", SessionPart.Agents to "Agents", SessionPart.ToolServers to "MCP", SessionPart.Commands to "Commands", SessionPart.Session to "Session")) {
            part(s); if (s == SessionPart.Agents) p.until("the boxes") { p.seen(hasText("Make the photos smaller")) }; if (s == SessionPart.Commands) p.until("the commands") { p.seen(hasText("npm run dev")) }; if (s == SessionPart.ToolServers) p.until("the servers") { p.seen(hasText("github")) }
            shot("4${SessionPart.entries.indexOf(s) + 1}-details-${name.lowercase()}", "The session's details over the whole screen: $name")
        }
        tap(DetailsTags.mode); shot("48-permission-mode", "Permission mode, each with its sign"); back()
        tap(DetailsTags.model); p.until("models") { p.seen(hasText("Sonnet 5.5")) }; shot("49-model", "Model and effort"); back(); back()
        p.home(); open("s-cmd"); p.servers[0].close(); p.until("away") { p.later(5_000); p.app.session(p.key(p.servers[0]), nebrio.model.common.SessionId("s-cmd")).picture.value.header.state?.kind == nebrio.home.SessionStateLine.Kind.OutOfReach }; shot("31b-session-not-reachable", "A session whose computer can't be reached")
    }

    @Config(sdk = [36], qualifiers = "w1280dp-h800dp-land-hdpi")
    @Test fun tablet() = walk(Made::states) { all(); open("s-work"); shot("60-tablet-session", "Tablet sideways: the list, a session and its details"); open("s-cmd"); shot("61-tablet-question", "Tablet sideways: a session that needs input") }
}
