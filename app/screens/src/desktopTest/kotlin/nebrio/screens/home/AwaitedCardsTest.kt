package nebrio.screens.home

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import nebrio.home.AskButtons
import nebrio.home.NoticeCard
import nebrio.home.HomeCard
import nebrio.model.common.HelperId
import nebrio.model.common.SessionId
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.wire.JsonObject
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Paired
import nebrio.screens.has
import nebrio.screens.of
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.testing.Fixtures
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jnum
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Test

/** What a card, a notice, the ended list and the third pane show as the core has it: what is waited for, whose words they are, what is left out. */
@OptIn(ExperimentalTestApi::class)
class AwaitedCardsTest {
    private val kit = Kit()
    @After fun close() = kit.close()
    private val book = SessionId("6b1f0e2a-choirbook")

    private fun drawn(k: Kit = kit, w: Float = 360f, h: Float = 1600f, block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Size(w, h), Density(1f)) { setContent { Drawn(k) }; k.app.home.alerts.dismissBanner(); waitForIdle(); block() }
    private fun SkikoComposeUiTest.said(tag: String) = onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes()
    private fun card(id: SessionId = book): HomeCard? = kit.app.home.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId == id }
    private fun Paired.hears(name: String, edit: (JsonObject) -> Unit = {}) = live.event(Fixtures.obj(name).copyDeep().also { it["seq"] = null; edit(it.o("session")) })

    @Test fun `a card says what its session waits for, and beside it what still runs`() {
        val a = kit.pair(sessions = listOf("choirbook"))
        drawn {
            a.hears("session_changed~waits-for-several")
            waitFor("what it waits for") { has("Waits for three agents, one piece of work and more", substring = true) }
            waitFor("what runs beside it") { said("card-now-more").isNotEmpty() }
            assertEquals("Waits for 3 agents, 1 piece of work and more", card()!!.now?.text)
        }
    }

    @Test fun `a command that asks is drawn as one while its computer is away too, without a button`() {
        val a = kit.pair(sessions = listOf("choirbook"))
        drawn {
            waitFor("the ask") { card()?.ask?.kind == AskButtons.Kind.Tool }
            waitFor("as a command") { said("card-command").size == 1 }
            a.g.refuse(); a.g.dropAll(); kit.w.until("offline", 300_000) { card()?.faded == true }
            waitFor("still a command, nothing to press") { said("card-command").size == 1 && !has(Kit.allowWords) }
        }
    }

    @Test fun `VS-17 a secret in a command is covered on the card, and nowhere on Home does it stand whole`() {
        kit.pair(sessions = listOf("choirbook"))
        drawn {
            waitFor("the ask") { card()?.ask?.short?.covered == true }
            waitFor("covered") { has("⟦hidden⟧", substring = true) }
            assertEquals(false, has("made-up-russet", substring = true))
        }
    }

    @Test fun `what the server found in its files is quoted as its words`() {
        val a = kit.pair(sessions = listOf("choirbook"))
        a.live.event(Fixtures.obj("server_changed~changed-outside").copyDeep().also { it["seq"] = null })
        drawn {
            waitFor("the notice") { kit.app.home.home.picture.value.notices.any { it.kind == NoticeCard.Kind.ServerSays } }
            HomeUi.of(kit.app).noticesOpen.value = true
            waitFor("its words") { has("The server's settings were changed outside Nebrio.", substring = true) }
        }
    }

    @Test fun `ended sessions the computer left out are counted under their part, and it says how they are found`() {
        val a = kit.pair()
        val before = a.s.answerOk
        a.s.answerOk = { req -> if (req.s("type") == "history.page") Fixtures.obj("history.page.answer").copyDeep().o("ok").also { (it.a("days").items[0] as JsonObject)["more"] = jnum(7) } else before(req) }
        drawn {
            kit.app.home.home.side(HomeArrangement.Side.Ended)
            waitFor("their part says so") { said("ended-more-then").isNotEmpty() }
        }
    }

    @Test fun `T-6·2 in a wide window a helper is read beside its session, and closed by the pane's key`() {
        val k = Kit(desktop = true, pointing = atlas.Pointing.Pointer); k.use {
            val a = k.pair(edit = Kit::calm)
            drawn(k, 1600f, 900f) {
                k.app.home.nav.open(LastScreen.Screen.Session(a.key, book)); waitFor("the session") { said("session").isNotEmpty() || has("choirbook", substring = true) }
                k.app.openHelper(a.key, book, HelperId("agent-a41"))
                waitFor("the helper beside it") { said("helper-pane").size == 1 }
                k.app.window.escape(); waitFor("closed") { said("helper-pane").isEmpty() }
                assertEquals(LastScreen.Screen.Session(a.key, book), k.app.home.nav.now.value)
            }
        }
    }
}
