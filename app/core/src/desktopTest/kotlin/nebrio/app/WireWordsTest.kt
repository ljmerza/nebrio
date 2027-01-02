package nebrio.app

import nebrio.home.SessionStateLine
import nebrio.manage.testing.Bed
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.talk.SessionPage
import nebrio.testing.eventually
import nebrio.testing.s
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Across the pieces: Home and a session agree, and no word of the wire reaches a picture as it came. */
class WireWordsTest {

    // ---- a session's bar and its card on Home: one state, the same words

    @Test fun `a session's bar has the state Home's card has, connected, out of reach and ended`() {
        Bed().use { b ->
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            val cards = b.home.home.picture.value.groups.flatMap { it.cards }
            val screens = cards.map { b.app.session(b.key, it.sessionId) }
            for ((c, sc) in cards.zip(screens)) {
                eventually("${c.sessionId.value}'s bar") { sc.picture.value.header.state != null }
                assertEquals(c.sessionId.value, c.state, sc.picture.value.header.state)
            }
            assertEquals(setOf(SessionStateLine.Kind.YoursNow, SessionStateLine.Kind.Review, SessionStateLine.Kind.Working, SessionStateLine.Kind.Stopped, SessionStateLine.Kind.HeldBack), cards.map { it.state!!.kind }.toSet())
            val spokes = screens[cards.indexOfFirst { it.sessionId.value.endsWith("spokes") }]
            assertEquals("Humming", spokes.picture.value.header.state!!.word)
            // Its computer out of reach: both say so, the same.
            b.g.refuse(); b.live.drop()
            eventually("all out of reach") {
                val now = b.home.home.picture.value.groups.flatMap { it.cards }
                now.size == 7 && now.all { it.state?.kind == SessionStateLine.Kind.OutOfReach } &&
                    screens.all { it.picture.value.header.state?.kind == SessionStateLine.Kind.OutOfReach }
            }
            val again = b.home.home.picture.value.groups.flatMap { it.cards }.associateBy { it.sessionId }
            for (sc in screens) assertEquals(again[sc.sessionId.value]!!.state, sc.picture.value.header.state)
        }
    }

    @Test fun `a session that has ended says so on its bar`() {
        Bed().use { b ->
            b.answer("session.lookup") { b.ok("session.lookup.answer~gone") }
            val sc = b.app.session(b.key, SessionId("0000dead-gone"))
            eventually("ended") { sc.picture.value.header.state?.kind == SessionStateLine.Kind.Ended }
            assertEquals("Completed", sc.picture.value.header.state!!.words)
        }
    }

    // ---- no value of the contract reaches a picture as it came

    /**
     * Every word the contract's open sets can carry ([nebrio.model.wire] `Vocab.kt`'s known lists and the model's
     * `wire` words). Read from the sources, so a word added there is looked for here too.
     */
    private val wireWords: Set<String> by lazy {
        val src = File("../../contract/kotlin/nebrio/model")
        val out = HashSet<String>()
        src.walkTopDown().filter { it.isFile && it.name.endsWith(".kt") }.forEach { f ->
            val t = f.readText()
            Regex("""Known\(([^)]*)\)""").findAll(t).forEach { m -> Regex("\"([a-z0-9_]+)\"").findAll(m.groupValues[1]).forEach { out += it.groupValues[1] } }
            Regex("""[A-Z][A-Za-z0-9]*\("([a-z][a-z0-9_]*)"\)""").findAll(t).forEach { out += it.groupValues[1] }
        }
        out
    }

    /** Our own words that happen to be spelled as a word of the wire, by the field they are in, and why that is right. */
    private val ours = mapOf(
        "lastActive" to setOf("now"),           // "now": under a minute ago
        "effort" to setOf("low", "medium", "high", "max"),   // the effort, worded short
        "value" to setOf("on", "off"),          // a switch's own state on the setup page (variables, plugins), ours
    )

    /** Our own words for a step's and a helper's state, which are spelled as some words of the wire are. */
    private val ourWords: Set<String> = (nebrio.model.chat.StepState.entries.map(nebrio.talk.Words::stepState) +
        nebrio.model.sessions.HelperState.entries.map(nebrio.talk.Words::helperState)).toSet()

    /** Fields of free text written by the agent or the person (a reply's words, a file's name): shown as written. */
    private val freeText = setOf("text", "name", "markdown", "summary")

    /** Fields that are keys the screens hand back, never shown: an id, a key, the value inside an id or key. */
    private val keys = setOf("id", "key", "dismissKey", "opens",
        "handBack",   // what a setup row hands back in a change (a rule's list, a state); `label`/`value` word it
        "period")   // which of the report's periods is chosen; `periods` words it

    private fun found(where: String, picture: Any?, bad: MutableList<String>) {
        val s = picture.toString()
        // A word with an underscore is never ours.
        // The ids a setup row is changed by; the page shows their labels.
        val shown = s.replace(Regex("""\bchoices=\[[^\]]*]"""), "choices=·").replace(Regex("""\w+(Id|Key)\(value=[^)]*\)"""), "·")
            .replace(Regex("""\b(\w+)=([^,()\[\]]*)""")) { m -> if (m.groupValues[1] in keys) "${m.groupValues[1]}=·" else m.value }
        Regex("""\b[a-z][a-z0-9]*_[a-z0-9_]+\b""").findAll(shown).map { it.value }.filter { it in wireWords }.toSet().forEach { bad += "$where: shows \"$it\"" }
        // A field whose whole value is a word of the wire, as it came.
        Regex("""(\w+)=([a-z][a-z0-9_]*)(?=[,)\]])""").findAll(shown).forEach { m ->
            val (field, value) = m.destructured
            if (value in wireWords && value !in (ours[field] ?: emptySet()) && value !in ourWords && field !in freeText && value != "true" && value != "false" && value != "null") bad += "$where: $field=$value"
        }
    }

    @Test fun `no word of the wire reaches Home's or a session's picture as it came`() {
        assertTrue(wireWords.size > 200)
        assertTrue("failing_check" in wireWords && "tool_server" in wireWords && "own" in wireWords)
        val bad = ArrayList<String>()
        Bed().use { b ->
            b.p.device.onScreenFlow.value = false
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            eventually("notifications") { b.showing.size >= 3 }
            found("home", b.home.home.picture.value, bad)
            found("notifications", b.showing, bad)
            found("widget", b.home.widget.picture.value, bad)
            b.home.servers.openPage(b.key)
            eventually("page") { b.home.servers.picture.value.page != null }
            found("server page", b.home.servers.picture.value, bad)
            // Every session's screen, its `/` list open (the commands' answer has where each comes from).
            for (c in b.home.home.picture.value.groups.flatMap { it.cards }) {
                val sc = b.app.session(b.key, c.sessionId)
                eventually("${c.sessionId.value} shown") { sc.picture.value.header.state != null && sc.picture.value.chat.state != nebrio.talk.ChatState.Loading }
                sc.box.type("/")
                eventually("${c.sessionId.value}'s commands") { sc.picture.value.box.commands?.let { it.commands.isNotEmpty() || it.says != null && it.says != nebrio.talk.Words.loading() } == true }
                sc.changes.loadModels()
                eventually("${c.sessionId.value}'s models") { b.requestsOf("models.list").isNotEmpty() }
                found("session ${c.sessionId.value}", sc.picture.value, bad)
            }
        }
        assertTrue(bad.distinct().joinToString("\n"), bad.isEmpty())
    }

    @Test fun `no word of the wire reaches the pictures of the accounts, agents and upkeep as it came`() {
        val bad = ArrayList<String>()
        Bed().use { b ->
            fun <T> look(where: String, type: String?, make: () -> T, picture: (T) -> Any?, load: (T) -> Unit = {}) {
                val before = type?.let { b.requestsOf(it).size } ?: 0
                val screen = make()
                load(screen)
                if (type != null) eventually("$where asked") { b.requestsOf(type).size > before }
                // Looked at once what it shows is in: nothing on it says it is still loading.
                eventually("$where shown") { picture(screen).toString().let { !it.contains("Loading") && !it.contains("loading=true") && !it.contains("OnItsWay") } }
                found(where, picture(screen), bad)
            }
            look("usage", "allowance.refresh", { b.m.usage(b.key) }, { it.picture.value }, { it.refresh() })
            look("claude account", null, { b.m.agentAccount(b.key, AgentKind.ClaudeCode) }, { it.picture.value })
            look("codex account", null, { b.m.agentAccount(b.key, AgentKind.Codex) }, { it.picture.value })
            look("providers", null, { b.m.providers(b.key) }, { it.picture.value })
            look("setup", "setup.read", { b.m.setup(b.key, AgentKind.ClaudeCode) }, { it.picture.value }, { it.read() })
            look("report", "activity.report", { b.m.report(b.key) }, { it.picture.value }, { it.refresh() })
            look("health", "health.read", { b.m.health(b.key) }, { it.picture.value }, { it.read() })
            look("folder", "files.list", { b.m.folder(b.key) }, { it.picture.value })
        }
        assertTrue(bad.distinct().joinToString("\n"), bad.isEmpty())
    }

    @Test fun `no word of the wire reaches a session's rules, MCP servers, background commands, refused calls and links as it came`() {
        val bad = ArrayList<String>()
        Bed().use { b ->
            eventually("cards") { b.home.home.picture.value.groups.sumOf { it.cards.size } == 7 }
            val sc = b.app.session(b.key, SessionId("6b1f0e2a-choirbook"))
            SessionPage.entries.forEach { sc.show(it) }
            eventually("all shown") { sc.picture.value.let { p -> p.rules.rules.isNotEmpty() && p.toolServers.servers.isNotEmpty() && p.background.commands.isNotEmpty() && p.refused.calls.isNotEmpty() } }
            val p = sc.picture.value
            // What an agent, a file or the person wrote stands there as written.
            val written = Regex("""\b(id|page|text|reason|what|tool|name|path|command)=[^,()\[\]]*""")
            for ((where, picture) in listOf("rules" to p.rules, "MCP servers" to p.toolServers, "background" to p.background, "refused" to p.refused, "links" to p.pages))
                picture.toString().replace(written, "·").let { shown ->
                    found(where, shown, bad)
                    Regex("""\b[a-z][a-z0-9]*_[a-z0-9_]+\b""").find(shown)?.let { bad += "$where: shows \"${it.value}\"" }
                }
        }
        assertTrue(bad.distinct().joinToString("\n"), bad.isEmpty())
    }
}
