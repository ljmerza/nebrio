package nebrio.screens

import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isSelectable
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.rightClick
import androidx.compose.ui.unit.Density
import atlas.Pointing
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import nebrio.manage.WordsAgentAccounts
import nebrio.model.common.AgentKind
import nebrio.model.device.LastScreen
import nebrio.model.sealed.SealedRunMore.SignIn as SignInAt
import nebrio.screens.talk.FactTags
import nebrio.screens.talk.partThree
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.talk.WordsTalkFrame
import nebrio.testing.Fixtures
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set

/**
 * A session's account by name, the question when it is started afresh, the way to signing in for isolated sessions, nothing of
 * it at a limit, and the sentence about the makers; on a phone and in a computer's window.
 */
@OptIn(ExperimentalTestApi::class)
class AccountsOnSessionsTest {
    private val spokes = Kit.sid("spokes")
    private fun kit(wide: Boolean) = Kit(desktop = wide, pointing = if (wide) Pointing.Pointer else Pointing.Touch)
    private fun drawn(k: Kit, wide: Boolean, body: SkikoComposeUiTest.() -> Unit) = runSkikoComposeUiTest(if (wide) Size(1400f, 860f) else Size(360f, 800f), Density(1f)) { setContent { Drawn(k) }; k.app.home.alerts.dismissBanner(); waitForIdle(); body() }
    private fun paired(k: Kit, accounts: String = "accounts_changed", limit: Boolean = false): Paired {
        val a = k.pair(edit = { if (!limit) Kit.calm(it); partThree(it) })
        a.live.event(Fixtures.obj(accounts)); nebrio.testing.eventually("its accounts") { k.app.connections.view(a.key)?.value?.picture?.accounts != null }
        a.changed(Kit.session("spokes").also { s -> s["account"] = jobj("accountId" to jstr("ac-choir"), "name" to jstr("Choir committee")); s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); s["turn"] = null })
        nebrio.testing.eventually("its state") { k.app.connections.view(a.key)?.value?.picture?.sessions?.get(spokes)?.account?.name == "Choir committee" }
        return a
    }
    private fun SkikoComposeUiTest.press(m: SemanticsMatcher, what: String) {
        waitFor("$what to press") { if (onAllNodes(m).fetchSemanticsNodes().isEmpty()) for (i in onAllNodes(hasScrollToNodeAction()).fetchSemanticsNodes().indices) runCatching { onAllNodes(hasScrollToNodeAction())[i].performScrollToNode(m) }; onAllNodes(m).fetchSemanticsNodes().isNotEmpty() }
        val all = onAllNodes(m); val n = all[all.fetchSemanticsNodes().size - 1]; runCatching { n.performScrollTo() }; n.performClick(); waitForIdle()
    }
    private fun SkikoComposeUiTest.press(words: String) = press((hasText(words) or hasContentDescription(words)) and hasClickAction(), "“$words”")
    private val dir = galleryOf("accounts")
    private fun SkikoComposeUiTest.shot(name: String, wide: Boolean) { waitForIdle(); Thread.sleep(200); waitForIdle(); dir.mkdirs(); javax.imageio.ImageIO.write(onAllNodes(isRoot())[0].captureToImage().toAwtImage(), "png", File(dir, "${name}_${if (wide) 1400 else 360}.png")) }
    private fun asked(a: Paired, type: String) = a.s.requests.filter { it.s("type") == type }

    @Test fun `a session names its account, and started afresh asks which one, on a phone and at a computer`() {
        for (wide in listOf(false, true)) kit(wide).use { k ->
            val a = paired(k)
            drawn(k, wide) {
                waitFor("on its card") { runCatching { onNode(hasTestTag("home-list")).performScrollToNode(hasText(nebrio.talk.WordsSessionAccounts.with("Choir committee"), substring = true)) }; has(nebrio.talk.WordsSessionAccounts.with("Choir committee"), substring = true) }; shot("card", wide)
                k.app.home.nav.open(LastScreen.Screen.Session(a.key, spokes)); waitFor("the session") { tagged("session:" + spokes.value) }
                if (!wide) press(WordsTalkFrame.aboutSession)
                if (!tagged(FactTags.facts)) press(hasText(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Session)) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), "its facts"); waitFor("in its details") { tagged(FactTags.facts) && k.app.session(a.key, spokes).picture.value.facts?.account != null && has(k.app.session(a.key, spokes).picture.value.facts!!.account!!, substring = true) }; onNode(hasTestTag(FactTags.facts), true).performScrollTo(); shot("details", wide)
                if (!wide) { k.app.home.nav.back(); k.app.home.nav.open(LastScreen.Screen.Session(a.key, spokes)); waitFor("the session alone") { tagged("session:" + spokes.value) } }
                k.app.session(a.key, spokes).changes.restart()
                waitFor("asked which") { tagged("account-yes") && has("Home") && has(k.app.session(a.key, spokes).picture.value.changes.account!!.title) }; assertEquals(0, asked(a, "session.restart").size); shot("which", wide)
                press(hasText("Choir committee", substring = true) and hasClickAction() and isSelectable(), "Choir committee")
                waitFor("its own chosen") { k.app.session(a.key, spokes).picture.value.changes.account!!.chosen!!.own }
                press(hasText("Home", substring = true) and hasClickAction() and isSelectable(), "Home")
                waitFor("another chosen") { !k.app.session(a.key, spokes).picture.value.changes.account!!.chosen!!.own }
                press(hasTestTag("account-yes"), "yes"); waitFor("sent") { asked(a, "session.restart").size == 1 }; assertEquals("ac-usual", asked(a, "session.restart").single().s("accountId"))
            }
        }
    }

    @Test fun `at a limit no session names an account and none is asked for`() = kit(true).use { k ->
        val a = paired(k, limit = true)
        drawn(k, true) {
            k.app.home.nav.open(LastScreen.Screen.Session(a.key, spokes)); waitFor("the session") { tagged("session:" + spokes.value) && tagged("session-details") }
            waitFor("no account named") { !has(nebrio.talk.WordsSessionAccounts.with("Choir committee"), substring = true) && !has("“Choir committee”", substring = true) }
            k.app.session(a.key, spokes).changes.restart(); waitFor("it goes as it always did") { asked(a, "session.restart").size == 1 }; assertEquals(null, asked(a, "session.restart").single().members["accountId"]); assertTrue(!tagged("account-yes"))
            shot("at-a-limit", true)
        }
    }

    @Test fun `the button of a session held up by a limit leads to what is left and not to the accounts`() = kit(true).use { k ->
        val a = paired(k)
        a.changed(Kit.session("spokes").also { s -> s["state"] = jobj("kind" to jstr("at_rest"), "outcome" to jstr("done")); s["turn"] = null
            s["stop"] = Fixtures.obj("session_changed~stopped-limit-goes-on").o("session").members["stop"] })
        drawn(k, true) {
            k.app.home.nav.open(LastScreen.Screen.Session(a.key, spokes)); waitFor("the session") { tagged("session:" + spokes.value) }
            waitFor("the way to what is left") { has(nebrio.manage.WordsAccounts.openAccounts) }; assertTrue(!has("Accounts"), "it bears the name of the accounts' page")
            shot("held-up", true)
            press(nebrio.manage.WordsAccounts.openAccounts); waitFor("what is left") { k.app.home.nav.now.value is LastScreen.Screen.Accounts }
        }
    }

    @Test fun `the form says what the sign-in inside means and leads to where the agent signs in, and what was written stays`() {
        for (wide in listOf(false, true)) kit(wide).use { k ->
            val a = paired(k, "accounts_changed~isolated-ended")
            drawn(k, wide) {
                k.app.home.home.newSession(); waitFor("the form") { k.app.talk.sheet.picture.value != null }; k.app.talk.sheet.type("Check the ferry times")
                press(nebrio.isolated.WordsIsolated.session)
                val first = { k.app.talk.sheet.picture.value?.isolated?.signInFirst }
                waitFor("nobody has signed in for them") { first() != null }; waitFor("said") { runCatching { onAllNodes(hasText(first()!!, substring = true), true)[0].performScrollTo() }; has(first()!!, substring = true) && has(k.app.talk.sheet.picture.value!!.isolated!!.signIn!!, substring = true) }; shot("form-first", wide)
                press(WordsAgentAccounts.title); waitFor("the accounts") { k.app.screen.value == LastScreen.Screen.AgentAccounts(a.key, AgentKind.ClaudeCode) && has(WordsAgentAccounts.isolatedWarns, substring = true) || runCatching { onAllNodes(hasScrollToNodeAction())[0].performScrollToNode(hasText(WordsAgentAccounts.isolatedWarns, substring = true)) }.isSuccess }
                assertTrue(onAllNodes(hasTestTag(nebrio.screens.talk.StartTags.task)).fetchSemanticsNodes().isEmpty(), "the form waits"); assertTrue(k.app.home.nav.back()); waitFor("the form as it was") { onAllNodes(hasTestTag(nebrio.screens.talk.StartTags.task)).fetchSemanticsNodes().isNotEmpty() && k.app.talk.sheet.picture.value?.text == "Check the ferry times" }
            }
        }
    }

    @Test fun `the first page says that this isn't the makers' program, and so do the settings`() {
        for (wide in listOf(false, true)) kit(wide).use { k ->
            drawn(k, wide) {
                waitFor("on the first page") { tagged("not-theirs") && has(WordsAgentAccounts.notTheirs) }
                assertTrue(onNode(hasTestTag("not-theirs"), true).fetchSemanticsNode().boundsInRoot.let { it.height > 0 && it.bottom <= 860f }, "seen without a press"); shot("first-page", wide)
                k.app.home.nav.open(LastScreen.Screen.Settings); waitFor("in the settings") { runCatching { onAllNodes(hasScrollToNodeAction())[0].performScrollToNode(hasTestTag("settings:about")) }; tagged("settings:about") && has(WordsAgentAccounts.notTheirs) }; shot("about", wide)
            }
        }
    }

    /** TS-88: drawn on the card and on its page, whole, and an unknown place never as "can't". */
    @Test fun `an isolated session's card and page say whether what runs inside can use the sign-in`() {
        for (wide in listOf(false, true)) kit(wide).use { k ->
            val a = paired(k); val copy = nebrio.model.common.SessionId(nebrio.screens.talk.sessionIn("session_changed~sign-in-inside"))
            drawn(k, wide) {
                for ((f, w) in listOf("sign-in-inside" to SignInAt.Box, "key-outside" to SignInAt.KeyOutside, "unknown-sign-in-place" to SignInAt.Unknown)) {
                    a.live.event(Fixtures.obj("session_changed~$f").also { it["seq"] = null })
                    k.app.home.nav.open(LastScreen.Screen.Home)
                    val short = nebrio.isolated.WordsIsolated.signInShort(w)
                    waitFor("$f on its card") { runCatching { onNode(hasTestTag("home-list")).performScrollToNode(hasContentDescription(short, substring = true)) }; has(short, substring = true) }; shot("inside-card-$f", wide)
                    k.app.home.nav.open(LastScreen.Screen.Session(a.key, copy)); waitFor("the session") { tagged("session:" + copy.value) }
                    if (!wide) press(WordsTalkFrame.aboutSession)
                    press(hasText(WordsTalkFrame.partShort(nebrio.talk.SessionPart.Permissions)) and hasAnyAncestor(hasTestTag(nebrio.screens.talk.DetailsTags.parts)), "what it may do")
                    waitFor("$f on its page") { has(nebrio.isolated.WordsIsolated.signIn(w)) }
                    onAllNodes(hasText(nebrio.isolated.WordsIsolated.signIn(w)), true)[0].performScrollTo(); shot("inside-page-$f", wide)
                }
            }
        }
    }

    @Test fun `started afresh from the list's menu it asks there which account, and saying no sends nothing`() {
        for (wide in listOf(false, true)) kit(wide).use { k ->
            val a = paired(k)
            drawn(k, wide) {
                val card = k.app.home.home.picture.value.groups.flatMap { it.cards }.first { it.sessionId == spokes }
                fun ask() {
                    waitFor("its card") { runCatching { onNode(hasTestTag("home-list")).performScrollToNode(hasContentDescription(card.title.text, substring = true)) }; onAllNodes(hasContentDescription(card.title.text, substring = true)).fetchSemanticsNodes().isNotEmpty() }
                    val at = onAllNodes(hasContentDescription(card.title.text, substring = true))[0]
                    if (wide) at.performMouseInput { rightClick(Offset(30f, 10f)) } else at.performTouchInput { longClick(Offset(30f, 10f)) }
                    waitFor("menu") { k.app.home.home.picture.value.menu != null }
                    press(k.app.home.home.picture.value.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.Restart }.label)
                    waitFor("asked which") { tagged("account-yes") && k.app.home.home.picture.value.account != null }
                }
                ask(); shot("which-from-the-list", wide); k.app.home.home.accountNo(); waitFor("put away") { !tagged("account-yes") }; assertEquals(0, asked(a, "session.restart").size)
                ask(); press(hasTestTag("account-yes"), "yes"); waitFor("sent") { asked(a, "session.restart").size == 1 }
            }
        }
    }
}
