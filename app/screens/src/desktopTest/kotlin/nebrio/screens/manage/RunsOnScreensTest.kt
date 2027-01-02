package nebrio.screens.manage

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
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
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsRunsOn as W
import nebrio.model.accounts.EntryKind
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.Kit
import nebrio.screens.Room
import nebrio.screens.WholeApp
import nebrio.screens.galleryOf
import nebrio.screens.has
import nebrio.screens.tagged
import nebrio.screens.talk.StartTags
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.talk.WordsTalkFrame
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.jarr
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After

/** What Claude Code runs on as a person meets it: the list, what is added and how, a start, a card, and a session that goes on with another; on a phone and at a computer. */
@OptIn(ExperimentalTestApi::class)
class RunsOnScreensTest {
    private val benches = ArrayList<Bench>()
    @After fun close() { benches.forEach { it.close() } }
    private val spokes = Kit.sid("spokes")
    private val dir = galleryOf("runs-on")

    private inner class On(val t: SkikoComposeUiTest, val b: Bench, val wide: Boolean) {
        fun bring(m: SemanticsMatcher) { if (t.onAllNodes(m, true).fetchSemanticsNodes().isEmpty()) for (i in t.onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices) if (runCatching { t.onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }.isSuccess) return }
        fun sees(words: String) = t.waitFor("“$words” seen") { bring(hasText(words, substring = true)); t.has(words, substring = true) }
        fun not(words: String) = assertTrue(!t.has(words, substring = true), "“$words” isn't there")
        fun press(m: SemanticsMatcher, what: String) {
            t.waitFor("$what to press") { bring(m); t.onAllNodes(m).fetchSemanticsNodes().lastOrNull().let { it != null && SemanticsProperties.Disabled !in it.config } }
            val all = t.onAllNodes(m); val n = all[all.fetchSemanticsNodes().size - 1]; runCatching { n.performScrollTo() }; n.performClick(); t.waitForIdle()
        }
        fun press(words: String) = press((hasText(words) or hasContentDescription(words)) and hasClickAction(), "“$words”")
        fun pressWith(words: String) = press(hasText(words, substring = true) and hasClickAction(), "“$words…”")
        fun write(label: String, words: String) { val m = hasSetTextAction() and (hasText(label) or hasContentDescription(label)); t.waitFor("the field $label") { bring(m); t.onAllNodes(m).fetchSemanticsNodes().isNotEmpty() }; t.onAllNodes(m)[0].performTextReplacement(words); t.waitForIdle() }
        fun sent(type: String, n: Int = 1): JsonObject { t.waitFor("$type sent") { b.requestsOf(type).size >= n }; return b.requestsOf(type)[n - 1] }
        fun owner() { t.waitFor("the owner asked") { b.app.owner.question.value != null }; b.app.owner.yes(); t.waitForIdle() }
        fun shot(name: String) { t.waitForIdle(); Thread.sleep(200); t.waitForIdle(); javax.imageio.ImageIO.write(t.onAllNodes(isRoot()).let { it[it.fetchSemanticsNodes().size - 1] }.captureToImage().toAwtImage(), "png", java.io.File(dir, "${name}_${if (wide) 1400 else 360}.png")) }
    }

    private fun both(block: On.() -> Unit) { for (wide in listOf(false, true)) {
        val b = Bench(name = "attic-box", room = if (wide) Room.SideBySide else Room.One, desktop = wide, edit = { snap ->
            later()(snap); Kit.calm(snap)
            snap.o("server").let { s -> s["features"] = jarr(*(s.a("features").items + jstr("runs_on")).distinct().toTypedArray()) }
            snap["runsOn"] = Fixtures.obj("runs_on_changed").members["runsOn"]
        }).stock().also { benches += it }
        b.answer("runs_on.services") { b.ok("runs_on.services.answer") }
        b.live.event(b.fx("accounts_changed"))
        b.live.event(jobj("type" to jstr("session_changed"), "session" to Kit.session("spokes").also { s -> s["account"] = jobj("accountId" to jstr("ac-choir"), "name" to jstr("Choir committee")); s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); s["turn"] = null }))
        nebrio.testing.eventually("the list") { b.app.connections.view(b.key)?.value?.picture.let { it?.runsOn != null && it.accounts != null && it.sessions[spokes]?.account != null } }
        b.app.home.alerts.dismissBanner()
        runSkikoComposeUiTest(if (wide) Size(1400f, 860f) else Size(360f, 800f), Density(1f)) { setContent { Themed { WholeApp(b.app, b.where) } }; waitForIdle(); On(this, b, wide).block() }
        b.close()
    } }
    private fun On.list() { b.app.home.nav.open(LastScreen.Screen.AgentAccounts(b.key, AgentKind.ClaudeCode)); sees(W.intro) }
    private fun yeses(r: JsonObject) = (r.members["confirmed"] as? JsonArray)?.items.orEmpty()

    @Test fun `the list says of each what it is, who is paid and how it stands, and nothing of an allowance`() = both {
        list(); sees(W.title); shot("list")
        for (w in listOf("Home", W.forNew, W.kind(EntryKind.Subscription), "Choir committee", "Orchard key", "You pay Anthropic for what is used", "Basalt relay", "Insufficient balance.", "Loft computer", "Nobody is paid for a model")) sees(w)
        shot("list-lower"); for (w in listOf("%", "five-hour", "week", "limit")) not(w)
    }

    @Test fun `adding asks what it is, a service fills itself in and says who reads it and who is paid, and the key is written once`() = both {
        b.answer("provider.save") { b.ok("provider.save.answer") }
        list(); press(hasTestTag(AccountTags.add), "add"); t.waitFor("what is it") { t.tagged(AccountTags.choosing) }
        for (k in listOf(EntryKind.Subscription, EntryKind.AnthropicKey, EntryKind.OpenRouter, EntryKind.Service, EntryKind.OwnAddress)) t.waitFor("${k.wire} to choose") { t.tagged(AccountTags.kind(k)) }
        shot("what-is-it"); press(hasTestTag(AccountTags.kind(EntryKind.Service)), "a service")
        sees(W.services); shot("services"); press("Kimi (Moonshot)")
        sees("Moonshot sees what you and Claude Code write"); sees("You pay Moonshot"); shot("form")
        write(WordsManageFrame.key, "pear-key-1"); press(nebrio.home.WordsHome.save); if (b.app.owner.question.value != null) owner()
        val r = sent("provider.save"); assertEquals("kimi", r.s("serviceId")); assertEquals("https://api.moonshot.ai/anthropic", r.s("address")); assertEquals("pear-key-1", r.o("key").s("key"))
        t.waitFor("the key is gone from the field") { !t.has("pear-key-1", substring = true) }
    }

    @Test fun `a new session is started on what was picked from the list`() = both {
        b.answer("session.start") { b.ok("session.start.answer") }
        b.app.home.home.newSession(); t.waitFor("the form") { b.app.talk.sheet.picture.value != null }; b.app.talk.sheet.takeFolder("/home/priya/code/choirbook"); b.app.talk.sheet.type("Water the plum trees")
        press(hasTestTag(StartTags.runsOn), "what it runs on"); sees("You pay OpenRouter"); shot("start-picks"); pressWith("Orchard key")
        t.waitFor("picked") { b.app.talk.sheet.picture.value!!.runsOn.single { it.chosen }.entryId == "pv-direct" }; sees("Orchard key"); shot("start")
        t.waitFor("can start") { b.app.talk.sheet.picture.value!!.start.can }; b.app.talk.sheet.start()
        assertEquals("pv-direct", sent("session.start").s("runsOn"))
    }

    @Test fun `a card names what its session runs on, and going on with another is asked first with who reads and who is paid`() = both {
        b.refuse("session.move_to") { r -> if (yeses(r).isEmpty()) b.refused("session.move_to.answer~needs-confirmation") else null }
        b.answer("session.move_to") { b.ok("session.move_to.answer") }
        t.waitFor("on its card") { runCatching { t.onNode(hasTestTag("home-list")).performScrollToNode(hasText("Choir committee", substring = true)) }; t.has("Choir committee", substring = true) }; shot("card")
        b.app.home.nav.open(LastScreen.Screen.Session(b.key, spokes)); t.waitFor("the session") { t.tagged("session:" + spokes.value) }
        if (!wide) press(WordsTalkFrame.aboutSession)
        press(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session)); press(hasText(W.moveTitle, substring = true) and hasClickAction(), "going on"); sees(W.moveSays); shot("move"); pressWith("Orchard key")
        t.waitFor("asked") { b.app.session(b.key, spokes).picture.value.changes.confirmation != null }
        sees("Claude Code reads the whole conversation again there"); sees("Anthropic sees what you and Claude Code write"); shot("move-asked")
        assertEquals("pv-direct", sent("session.move_to").s("runsOn")); assertEquals(1, b.requestsOf("session.move_to").size)
        press(nebrio.talk.Words.confirmYes(nebrio.model.common.Confirmation.Kind.OtherEntry)); assertEquals(1, yeses(sent("session.move_to", 2)).size)
    }
}
