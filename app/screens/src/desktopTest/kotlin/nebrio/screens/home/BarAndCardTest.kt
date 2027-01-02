package nebrio.screens.home

import nebrio.screens.of
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import nebrio.home.NoticeAction
import nebrio.home.HomeCard
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.home.toolServers
import nebrio.manage.WordsAccounts
import nebrio.model.device.HomeArrangement
import nebrio.model.device.LastScreen
import nebrio.model.sessions.Group
import nebrio.screens.Drawn
import nebrio.screens.Kit
import nebrio.screens.Phone
import nebrio.screens.has
import nebrio.screens.nodes
import nebrio.screens.rect
import nebrio.screens.seek
import nebrio.screens.typeInto
import nebrio.screens.uitest.runSkikoComposeUiTest
import nebrio.screens.waitFor
import nebrio.screens.words
import nebrio.talk.WordsTalkFrame
import nebrio.testing.copyDeep
import nebrio.testing.s
import nebrio.testing.set
import org.junit.After
import org.junit.Test

/**
 * The sessions come first (notices in a line, narrowing only while it narrows, no address), a card no
 * higher than it must be with its last line, the yes under what it is about and the no at the foot, the card's menu with
 * model and effort, the core's words, and the presses on a card.
 */
@OptIn(ExperimentalTestApi::class)
class BarAndCardTest {
    private val kit = Kit()
    @After fun close() = kit.close()

    private fun phone(block: suspend SkikoComposeUiTest.() -> Unit) =
        runSkikoComposeUiTest(Phone, Density(1f)) { setContent { Drawn(kit) }; kit.app.home.alerts.dismissBanner(); block() }

    private val p get() = kit.app.home.home.picture.value
    /** Back, as the phone's Back is routed to the core, pressed once what is on screen has been drawn. */
    private fun SkikoComposeUiTest.back() {
        waitForIdle()
        assertTrue(kit.app.home.nav.back(), "Back was taken")
    }
    private fun card(title: String): HomeCard = p.groups.flatMap { it.cards }.first { it.title.text == title }
    private fun SkikoComposeUiTest.press(words: String) = onAllNodes(hasText(words) or hasContentDescription(words), useUnmergedTree = true)[0].performClick()
    private fun SkikoComposeUiTest.find(m: SemanticsMatcher): List<SemanticsNode> = onAllNodes(m, useUnmergedTree = true).fetchSemanticsNodes()
    private fun SkikoComposeUiTest.cardNode(c: HomeCard): SemanticsNode = find(hasContentDescription(c.spoken)).first()
    private fun SkikoComposeUiTest.inCard(c: HomeCard, m: SemanticsMatcher): SemanticsNode? = find(m and hasAnyAncestor(hasContentDescription(c.spoken))).firstOrNull()
    /** The button (the pressable around the words) in [c]'s card saying [words]. */
    private fun SkikoComposeUiTest.button(c: HomeCard, words: String): SemanticsNode? =
        find(hasClickAction() and hasAnyDescendant(hasText(words)) and hasAnyAncestor(hasContentDescription(c.spoken))).firstOrNull()
    private fun SkikoComposeUiTest.rectOf(text: String): Rect = find(hasText(text) or hasContentDescription(text)).first().rect()
    private fun SkikoComposeUiTest.listEnd(): Float = find(hasTestTag("home-list")).first().rect().bottom

    // ---- the sessions come first

    @Test fun `at 360dp the notices take one line, and two asks with their answers and the next group are in sight`() {
        val a = kit.pair(edit = { quiet(it); twoAsks(it) })
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val asks = p.groups.first { it.group == Group.Waiting }.cards.filter { it.ask?.allow != null }.take(2)
            assertEquals(2, asks.size, "the fixture has two asks that can be allowed")
            val bottom = listEnd()
            for (c in asks) {
                val allow = assertNotNull(button(c, c.ask!!.allow!!), "allow on ${c.spoken}")
                val refuse = assertNotNull(button(c, c.ask!!.refuse!!), "refuse on ${c.spoken}")
                assertTrue(allow.rect().bottom <= bottom && refuse.rect().bottom <= bottom, "the answers of ${c.title.text} are in sight: ${allow.rect()} above $bottom")
            }
            // And the next card begins in sight, so that a person sees that the list goes on.
            val cards = p.groups.flatMap { it.cards }
            val after = cards[cards.indexOf(asks.last()) + 1]
            val nextTop = find(hasContentDescription(after.spoken)).firstOrNull()?.rect()?.top
            assertTrue(nextTop != null && nextTop < bottom - 24f, "the next card (${after.title.text}) is in sight: $nextTop, list ends at $bottom")
            // The non-urgent notices are one line together, and nothing on screen names an address.
            val folded = find(hasTestTag("notices-folded"))
            assertEquals(1, folded.size, "one folded line for the notices")
            assertTrue(folded.single().rect().height <= 56f, "one line: ${folded.single().rect()}")
            val host = a.g.address.host
            assertTrue(nodes().none { it.words().contains(host) }, "no address on Home")
            assertTrue(!has(p.top!!.route ?: "-no route-"), "no route line while connected")
        }
    }

    @Test fun `notices that aren't urgent open from their line and fold again, and an urgent one is always whole`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val quiet = p.notices.filter { it.folds }
            assertTrue(quiet.size >= 2, "the calm fixture has several quiet notices: ${p.notices.map { it.title }}")
            val line = find(hasTestTag("notices-folded")).single()
            assertTrue(line.words().contains(quiet.size.toString()), "the line says how many: ${line.words()}")
            // Folded, none of their buttons is there.
            assertTrue(quiet.flatMap { it.actions }.none { has(it.label) }, "folded notices show no buttons")
            onAllNodes(hasTestTag("notices-folded"), useUnmergedTree = true)[0].performClick()
            waitFor("opened") { quiet.all { n -> n.actions.all { has(it.label) } } && find(hasTestTag("notices-folded")).isEmpty() }
            press(WordsHomeFrame.fold)
            waitFor("folded again") { find(hasTestTag("notices-folded")).size == 1 && quiet.flatMap { it.actions }.none { has(it.label) } }
        }
        // An urgent notice (the account's limit in the full fixture) is drawn whole, its button in sight.
        Kit().use { k2 ->
            k2.pair()
            runSkikoComposeUiTest(Phone, Density(1f)) {
                setContent { Drawn(k2) }
                k2.app.home.alerts.dismissBanner()
                val pic = { k2.app.home.home.picture.value }
                waitFor("notices") { pic().notices.isNotEmpty() }
                val urgent = pic().notices.filter { it.urgent }
                assertTrue(urgent.isNotEmpty(), "the full fixture has an urgent notice: ${pic().notices.map { it.title + "/" + it.urgent }}")
                for (n in urgent) waitFor("${n.title} whole") { has(n.title) && n.actions.all { a -> has(a.label) } }
            }
        }
    }

    @Test fun `what narrows Home stands in its field and nowhere else, how many are left out is said below, and one press shows all`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            assertTrue(find(hasTestTag(HomeTags.offers)).isEmpty() && find(hasTestTag(HomeTags.others)).isEmpty(), "nothing narrows yet, and nothing is offered")
            typeInto(HomeTags.find, "spo")
            waitFor("offered") { p.finding.offers.any { it.label == "spokes" } }
            press("Project spokes")
            waitFor("narrowed") { p.finding.words.map { it.label } == listOf("spokes") && p.groups.flatMap { it.cards }.all { it.project == "spokes" } }
            assertTrue(has("Project spokes"), "the word stands in the field")
            seek(p.finding.others!!)
            onNode(hasTestTag(HomeTags.others)).performClick()
            waitFor("all shown") { p.finding.empty && find(hasTestTag(HomeTags.others)).isEmpty() }
        }
    }

    @Test fun `out of reach, the line under the bar says so, and without an address`() {
        val a = kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            a.g.refuse(); a.g.dropAll()
            kit.w.until("offline", 300_000) { p.top?.notConnected != null || p.top?.old != null }
            val said = listOfNotNull(p.top!!.old, p.top!!.notConnected).first()
            waitFor("said under the bar") { has(said) }
            assertTrue(nodes().none { it.words().contains(a.g.address.host) }, "no address")
        }
    }

    // ---- a card

    @Test fun `a card is no higher than its lines, ends in the last of them, and its marks stand beside`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val resting = card("Monthly reports")
            seek(resting.spoken)
            val r = cardNode(resting).rect()
            // Its three lines, the gaps between them and its edges: what is over that would be empty room.
            assertTrue(r.height <= 110f, "a card at rest is at most 110dp high, its two lines among it: $r")
            val ask = p.groups.first { it.group == Group.Waiting }.cards.first { it.ask?.allow != null && it.ask!!.short.cut && it.ask!!.short.covered }
            seek(ask.spoken)
            val ar = cardNode(ask).rect()
            // Two whole rows of answers and the gap between them stand under the card's three lines.
            assertTrue(ar.height <= 230f, "a card with allow and refuse is at most 230dp high: $ar")
            for (c in listOf(resting, ask)) {
                seek(c.spoken)
                val cr = cardNode(c).rect()
                val foot = assertNotNull(inCard(c, hasTestTag("card-foot")), "the last line of ${c.title.text}").rect()
                val model = assertNotNull(inCard(c, hasTestTag("card-model")), "model and effort").rect()
                val ago = assertNotNull(inCard(c, hasTestTag("card-ago")), "how long ago").rect()
                val freedom = assertNotNull(inCard(c, hasTestTag("card-freedom")), "how freely").rect()
                assertTrue(cr.bottom - foot.bottom <= 14f, "the last line ends the card: $foot in $cr")
                assertTrue(model.left - cr.left <= 16f, "model and effort to the left: $model")
                assertTrue(cr.right - freedom.right <= 16f && ago.right <= freedom.left, "how long ago, then how freely, to the right: $ago $freedom")
                assertTrue(kotlin.math.abs(model.center.y - ago.center.y) < 6f, "one line")
            }
            assertEquals("Opus 5.5", ask.model); assertEquals("high", ask.effort)
            val now = assertNotNull(inCard(ask, hasTestTag("card-now"))).rect()
            val marks = assertNotNull(inCard(ask, hasTestTag("card-marks")), "the marks").rect()
            assertTrue(marks.top < now.bottom && marks.left >= now.right - 1f, "marks beside the line, not under: $marks vs $now")
            assertTrue(marks.height <= 20f, "small marks: $marks")
        }
    }

    // ---- allow and refuse

    @Test fun `allowing on a card puts what happens where the buttons were, at their end`() {
        val a = kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val c = p.groups.first { it.group == Group.Waiting }.cards.first { it.ask?.allow != null }
            seek(c.spoken)
            val refuse = assertNotNull(button(c, c.ask!!.refuse!!)).rect()
            val allow = assertNotNull(button(c, c.ask!!.allow!!)).rect()
            val cr = cardNode(c).rect()
            assertTrue(refuse.right + atlas.Metrics.answersApart.value <= allow.left + 1f && kotlin.math.abs(allow.center.y - refuse.center.y) < 1f && allow.top >= assertNotNull(inCard(c, hasTestTag("card-now"))).rect().bottom, "under the command, the no at the start and the yes at the end: $refuse, $allow")
            assertTrue(allow.height in 48f..50f && kotlin.math.abs(allow.width - refuse.width) < 1.5f && kotlin.math.abs(allow.height - refuse.height) < 1f, "no higher than that, the two of one size: $refuse, $allow")
            val held = a.s.holdBack { it.s("type") == "ask.answer" }
            onAllNodes(hasText(c.ask!!.allow!!) and hasAnyAncestor(hasContentDescription(c.spoken)), useUnmergedTree = true)[0].performClick()
            waitFor("on its way") { has(WordsHome.onItsWay) }
            val now = p.groups.flatMap { it.cards }.first { it.sessionId == c.sessionId }
            val state = rectOf(WordsHome.onItsWay)
            assertTrue(inCard(now, hasText(c.ask!!.allow!!)) == null, "the buttons are gone while it goes")
            assertTrue(cr.right - state.right <= 16f, "said at the end: $state in $cr")
            assertTrue(state.top >= allow.top - 2f && state.bottom <= refuse.bottom + 8f, "where the buttons were: $state vs $allow, $refuse")
            held.let()
            waitFor("answer reached the server") { a.s.done.any { it.s("type") == "ask.answer" } }
        }
    }

    // ---- the card's menu

    @Test fun `the card's menu is in its order, with how freely, model and effort and what each is now`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val c = p.groups.first { it.group == Group.Waiting }.cards.first { it.model != null && it.effort != null }
            seek(c.spoken)
            onAllNodes(hasContentDescription(c.spoken), useUnmergedTree = true)[0].performTouchInput { longClick(Offset(width / 2f, 12f)) }
            waitFor("menu") { p.menu != null && has(WordsHome.rename) }
            // The core's items, in the core's order (each whole, with what it is now).
            val items = p.menu!!.items
            val order = items.map { it.label }
            for (must in listOf(WordsHome.rename, WordsTalkFrame.bandModel, WordsTalkFrame.bandEffort, WordsHome.takeOff)) assertTrue(must in order, "the core offers $must: $order")
            waitFor("every row") { order.all { has(it) } }
            val tops = order.map { rectOf(it).top }
            assertEquals(tops.sorted(), tops, "in order: ${order.zip(tops)}")
            for (i in items) i.value?.let { assertTrue(has(it), "what ${i.label} is now: $it") }
            assertTrue(items.any { it.value == c.model } && items.any { it.value == c.effort }, "model and effort with their values: ${items.map { it.label to it.value }}")
            // Rows measured top to top: the first two, and take off apart from the one before it.
            val step = rectOf(order[1]).top - rectOf(order[0]).top
            val takeOff = order.indexOf(WordsHome.takeOff)
            val apart = rectOf(WordsHome.takeOff).top - rectOf(order[takeOff - 1]).top
            assertTrue(apart >= step + 8f, "what can't be undone is apart: $apart against $step")
            press(WordsTalkFrame.bandModel)
            waitFor("the session's screen, the menu gone") { kit.app.screen.value == LastScreen.Screen.Session(c.server, c.sessionId) && p.menu == null }
        }
    }

    // ---- the core's words

    @Test fun `Home's sheets, keys and sides say the core's words`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            for (k in listOf(WordsHomeFrame.iconOrder, WordsHomeFrame.whatIsLeft))
                assertTrue(has(k), "the key $k")
            assertTrue(!has(WordsHome.findHint), "no field until it is asked for")
            press(WordsHomeFrame.iconSearch); waitFor("the field says what it finds") { has(WordsHome.findHint) }; press(WordsHomeFrame.closeSearch)
            press(WordsHomeFrame.iconOrder); waitFor("order sheet") { has(WordsHomeFrame.orderTitle) }
            kit.app.home.nav.back(); waitFor("closed") { nebrio.screens.home.HomeUi.of(kit.app).sheet.value == null }
            press(WordsHomeFrame.whatIsLeft); waitFor("usage sheet") { onAllNodes(hasTestTag("usage-block"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            kit.app.home.nav.back()
            press(WordsHome.side(HomeArrangement.Side.Settings))
            seek(WordsHomeFrame.thisApp, "settings-side")
            seek(WordsHomeFrame.debugLogOn, "settings-side")
        }
    }

    // ---- presses

    @Test fun `the usage sheet has the accounts' blocks and nothing more`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            press(WordsHomeFrame.whatIsLeft)
            waitFor("blocks") { onAllNodes(hasTestTag("usage-block"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
            assertTrue(!has(WordsAccounts.openAccounts), "no way on to the accounts here")
        }
    }

    @Test fun `a notice's buttons do what they say once it is opened, and restarting jobs asks first`() {
        val a = kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            onAllNodes(hasTestTag("notices-folded"), useUnmergedTree = true)[0].performClick()
            val jobs = p.notices.first { n -> n.actions.any { it.does == NoticeAction.Does.RestartJobs } }
            val restart = jobs.actions.first { it.does == NoticeAction.Does.RestartJobs }
            waitFor("opened") { has(restart.label) }
            press(restart.label)
            waitFor("asked first") { p.confirming != null && has(p.confirming!!.yes) && nodes().count { it.words() == p.confirming!!.yes } >= 1 }
            val yes = p.confirming!!.yes
            // The yes is the last button with these words (the notice's own button says the same).
            onAllNodes(hasText(yes), useUnmergedTree = true).fetchSemanticsNodes().let { assertTrue(it.isNotEmpty()) }
            onAllNodes(hasText(yes), useUnmergedTree = true).let { it[it.fetchSemanticsNodes().size - 1].performClick() }
            waitFor("sent") { a.s.done.any { it.s("type") == "jobs.restart_behind" } }
            val page = p.notices.firstOrNull { n -> n.actions.any { it.does == NoticeAction.Does.OpenServerPage } }
            if (page != null) {
                val act = page.actions.first { it.does == NoticeAction.Does.OpenServerPage }
                waitFor("its button") { has(act.label) }
                press(act.label)
                waitFor("the server's page") { kit.app.screen.value is LastScreen.Screen.ServerPage }
            }
        }
    }

    @Test fun `the menu's restart, take off, mark read and MCP servers each do what they say, and End says why not`() {
        val a = kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            val c = card("Monthly reports")
            fun menu() {
                seek(c.spoken)
                onAllNodes(hasContentDescription(c.spoken), useUnmergedTree = true)[0].performTouchInput { longClick() }
                waitFor("menu") { p.menu != null && has(WordsHome.takeOff) }
            }
            menu()
            val end = p.menu!!.items.first { it.does == nebrio.home.MenuItem.Does.End }
            assertNotNull(end.why); assertTrue(has(end.why!!), "End says why not")
            press(WordsHome.end)
            assertTrue(p.menu != null, "an End that can't apply does nothing")
            press(WordsHome.restart)
            waitFor("restart sent") { a.s.done.any { it.s("type") == "session.restart" } }
            menu(); press(WordsHome.markRead); waitFor("menu gone") { p.menu == null }
            menu(); press(WordsHome.toolServers)
            waitFor("its screen") { kit.app.screen.value == LastScreen.Screen.Session(c.server, c.sessionId) }
            back()
            waitFor("home") { kit.app.screen.value == LastScreen.Screen.Home }
            // Last, and on this screen further down than the sheet shows at first.
            menu(); onAllNodes(hasText(WordsHome.takeOff), useUnmergedTree = true)[0].performScrollTo(); press(WordsHome.takeOff)
            waitFor("take off sent") { a.s.done.any { it.s("type") == "session.take_off" } }
        }
    }

    @Test fun `a found card opens its session, the settings row opens the app's settings, and the chooser adds another`() {
        kit.pair(edit = ::quiet)
        phone {
            waitFor("groups") { kit.app.home.home.picture.value.groups.any { it.group == Group.Waiting } }
            typeInto(HomeTags.find, "garden")
            waitFor("found") { p.groups.sumOf { it.cards.size } == 1 }
            val f = p.groups.flatMap { it.cards }.single()
            onAllNodes(hasContentDescription(f.spoken), useUnmergedTree = true)[0].performClick()
            waitFor("opened") { kit.app.screen.value == LastScreen.Screen.Session(f.server, f.sessionId) }
            back()
            waitFor("home") { kit.app.screen.value == LastScreen.Screen.Home }
            assertEquals("garden", p.finding.typed, "what was looked for is still there")
            kit.app.home.home.widen()
            press(WordsHome.side(HomeArrangement.Side.Settings))
            seek(WordsHomeFrame.preferences, "settings-side")
            onAllNodes(hasText(WordsHomeFrame.preferences) and hasAnyAncestor(hasTestTag("settings-side")), useUnmergedTree = true)[0].performClick()
            waitFor("the app's settings") { kit.app.screen.value == LastScreen.Screen.Settings }
            back()
            waitFor("home") { kit.app.screen.value == LastScreen.Screen.Home }
            press(WordsHome.side(HomeArrangement.Side.Live))
            waitFor("live side") { p.side == HomeArrangement.Side.Live }
            press(WordsHomeFrame.closeSearch)
            onAllNodes(hasTestTag("home-computer"), useUnmergedTree = true)[0].performClick()
            val ch = kit.app.home.servers.picture.value.chooser
            waitFor("chooser") { has(ch.title) && has(ch.addAnother) }
            press(ch.addAnother)
            waitFor("adding another") { kit.app.home.welcome.picture.value.showing !is nebrio.home.WelcomePicture.Showing.Nothing }
        }
    }
}

/** The calm fixture without its provider (a calm Home has no provider trouble): accounts fine, nothing urgent. */
internal fun quiet(snap: nebrio.model.wire.JsonObject) {
    Kit.calm(snap)
    (snap.members["providers"] as? nebrio.model.wire.JsonArray)?.items?.clear()
}

/** A Home with two asks that can be allowed: the ferry session's question becomes a tool ask like choirbook's second. */
internal fun twoAsks(snap: nebrio.model.wire.JsonObject) {
    val sessions = (snap.members["sessions"] as nebrio.model.wire.JsonArray).items.map { it as nebrio.model.wire.JsonObject }
    val choirbook = sessions.first { it.s("id")!!.endsWith("choirbook") }
    val ferry = sessions.firstOrNull { it.s("id")!!.endsWith("ferry") } ?: return
    val ask = ((choirbook.members["asks"] as nebrio.model.wire.JsonArray).items[1] as nebrio.model.wire.JsonObject).copyDeep()
    ask["id"] = nebrio.testing.jstr("ask-ferry-1")
    ask["sessionId"] = nebrio.testing.jstr(ferry.s("id")!!)
    ask.members.remove("helper")
    ferry["asks"] = nebrio.model.wire.JsonArray(arrayListOf(ask))
    ferry["state"] = nebrio.testing.jobj("kind" to nebrio.testing.jstr("asks_you"), "by" to nebrio.testing.jstr("ask"))
}
